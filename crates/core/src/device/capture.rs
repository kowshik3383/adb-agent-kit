use super::{invalid, Device, DeviceError, Result, READ};
use crate::{
    ocr, privacy,
    protocol::{AdbError, ShellOptions},
    snapshot::Snapshot,
};
use serde::Deserialize;
use std::{path::PathBuf, time::Duration};

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    #[default]
    Png,
    Jpeg,
}
impl ImageFormat {
    pub fn name(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpeg",
        }
    }
    fn validate(self, bytes: &[u8]) -> Result<()> {
        let signature: &[u8] = match self {
            Self::Png => b"\x89PNG\r\n\x1a\n",
            Self::Jpeg => b"\xff\xd8\xff",
        };
        if !bytes.starts_with(signature) {
            return Err(AdbError::Protocol(format!(
                "screenshot is not {}",
                self.name().to_uppercase()
            ))
            .into());
        }
        Ok(())
    }
}
#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Screenshot {
    pub format: ImageFormat,
    pub max_width: f64,
    pub quality: f64,
    pub path: Option<PathBuf>,
}
impl Default for Screenshot {
    fn default() -> Self {
        Self {
            format: ImageFormat::Png,
            max_width: 0.,
            quality: 80.,
            path: None,
        }
    }
}
impl Device {
    pub async fn screenshot(&mut self, opts: &Screenshot) -> Result<Vec<u8>> {
        if let Some(path) = &opts.path {
            if privacy::paths_disabled() {
                return Err(invalid("File paths disabled by host"));
            }
            if path.as_os_str().is_empty() || path.as_os_str().as_encoded_bytes().contains(&0) {
                return Err(invalid("invalid screenshot path"));
            }
        }
        if [opts.quality, opts.max_width]
            .iter()
            .any(|v| !v.is_finite() || *v < 0.)
        {
            return Err(invalid("invalid screenshot options"));
        }
        let mut captured = None;
        if self.ensure().await? {
            let cmd = format!(
                "shot {} {} {}",
                opts.format.name(),
                opts.max_width.round(),
                opts.quality.round()
            );
            match self.server.command(&cmd, Duration::from_secs(30)).await {
                Ok(data) => {
                    opts.format.validate(&data)?;
                    captured = Some(data);
                }
                Err(_) => self.ready = false,
            }
        }
        let bytes = if let Some(data) = captured {
            data
        } else {
            // The interactive shell is text framed and cannot carry screenshots.
            let out = self
                .addr
                .run_shell(
                    &self.serial,
                    "screencap -p",
                    ShellOptions {
                        timeout: READ,
                        v2: self.v2,
                    },
                )
                .await?;
            self.v2 = out.used_v2;
            if out.stdout.len() < 8 || !out.stdout.starts_with(b"\x89PNG") {
                return Err(AdbError::Protocol("screencap did not return a PNG".into()).into());
            }
            out.stdout
        };
        if let Some(path) = &opts.path {
            privacy::write_private(path, &bytes).map_err(AdbError::Io)?;
        }
        Ok(bytes)
    }
    pub async fn snapshot_with_ocr(&mut self, diff: bool) -> Result<Snapshot> {
        let mut snap = self.snapshot(diff).await?;
        if snap
            .items
            .iter()
            .any(|n| !n.text.trim().is_empty() || !n.desc.trim().is_empty())
        {
            return Ok(snap);
        }
        let png = self.screenshot(&Screenshot::default()).await?;
        if png.len() < 24 || &png[12..16] != b"IHDR" {
            return Err(invalid("invalid OCR screenshot"));
        }
        let width = u32::from_be_bytes(png[16..20].try_into().unwrap());
        let height = u32::from_be_bytes(png[20..24].try_into().unwrap());
        let tsv = ocr::recognize(&png)
            .await
            .map_err(|message| DeviceError::Failure {
                code: "OCR_FAILED",
                message,
            })?;
        ocr::annotate(&mut snap, &tsv, width, height);
        Ok(snap)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validate_full_signatures() {
        for bytes in [b"".as_slice(), b"\x89PNG", b"\x89PNG\0\0\0\0"] {
            assert_eq!(
                ImageFormat::Png.validate(bytes).unwrap_err().code(),
                "ADB_ERROR"
            );
        }
        for bytes in [b"\xff".as_slice(), b"\xff\0\0\0"] {
            assert!(ImageFormat::Jpeg.validate(bytes).is_err());
        }
        ImageFormat::Png.validate(b"\x89PNG\r\n\x1a\n").unwrap();
        ImageFormat::Jpeg.validate(b"\xff\xd8\xff\xe0").unwrap();
    }
}
