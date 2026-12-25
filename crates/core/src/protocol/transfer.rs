use super::{read, request, AdbAddress, AdbError, Result, ShellOptions};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncWriteExt, net::TcpStream, time::timeout};

pub const SERVER_JAR: &[u8] = include_bytes!("../../../../assets/adbk-server.jar");

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub pushed: String,
    pub bytes: usize,
    pub via: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_error: Option<String>,
}

async fn write_block(socket: &mut TcpStream, id: &[u8; 4], bytes: &[u8]) -> Result<()> {
    let len = u32::try_from(bytes.len())
        .map_err(|_| AdbError::Protocol("sync block too large".into()))?;
    socket.write_all(id).await?;
    socket.write_u32_le(len).await?;
    socket.write_all(bytes).await?;
    Ok(())
}

async fn send_file(socket: &mut TcpStream, remote: &str, data: &[u8]) -> Result<()> {
    write_block(socket, b"SEND", remote.as_bytes()).await?;
    for part in data.chunks(65536) {
        write_block(socket, b"DATA", part).await?;
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    socket.write_all(b"DONE").await?;
    socket.write_u32_le(now.as_secs() as u32).await?;
    let mut status = [0; 4];
    read(socket, &mut status).await?;
    match &status {
        b"OKAY" => Ok(()),
        b"FAIL" => {
            let mut size = [0; 4];
            read(socket, &mut size).await?;
            let len = u32::from_le_bytes(size);
            if len > 65536 {
                return Err(AdbError::Protocol("oversized sync error".into()));
            }
            let mut detail = vec![0; len as usize];
            read(socket, &mut detail).await?;
            Err(AdbError::Rejected(format!(
                "push failed: {}",
                String::from_utf8_lossy(&detail)
            )))
        }
        _ => Err(AdbError::Protocol(format!(
            "push failed: {}",
            String::from_utf8_lossy(&status)
        ))),
    }
}

fn quote(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

impl AdbAddress {
    pub async fn push_file(
        &self,
        serial: &str,
        local: impl AsRef<Path>,
        remote: &str,
        limit: Duration,
    ) -> Result<PushResult> {
        let data = tokio::fs::read(local).await?;
        self.push_bytes(serial, &data, remote, limit).await
    }

    pub async fn push_bytes(
        &self,
        serial: &str,
        data: &[u8],
        remote: &str,
        limit: Duration,
    ) -> Result<PushResult> {
        let mut writing = false;
        let mut selected = false;
        let result = timeout(limit, async {
            let mut socket = self.transport(serial).await?;
            selected = true;
            request(&mut socket, "sync:").await?;
            writing = true;
            send_file(&mut socket, remote, data).await
        })
        .await
        .unwrap_or(Err(AdbError::Timeout));
        let mut receipt = PushResult {
            pushed: remote.to_owned(),
            bytes: data.len(),
            via: "sync",
            sync_error: None,
        };
        let reason = match result {
            Ok(()) => return Ok(receipt),
            Err(AdbError::Rejected(reason)) if selected => reason,
            // A partial SEND or lost DONE acknowledgement cannot safely be replayed.
            Err(e) if writing => return Err(AdbError::OutcomeUnknown(Box::new(e))),
            Err(e) => return Err(e),
        };
        let tmp = quote(&format!("{remote}.b64"));
        let target = quote(remote);
        let run = |cmd: String| async move {
            let output = self
                .run_shell(
                    serial,
                    &cmd,
                    ShellOptions {
                        timeout: limit,
                        v2: true,
                    },
                )
                .await?;
            if output.code.unwrap_or_default() != 0 {
                let detail = if output.stderr.is_empty() {
                    output.stdout
                } else {
                    output.stderr
                };
                return Err(AdbError::Protocol(format!(
                    "push failed: {}",
                    String::from_utf8_lossy(&detail)
                        .trim()
                        .chars()
                        .take(200)
                        .collect::<String>()
                )));
            }
            Ok(())
        };
        run(format!("rm -f {tmp}")).await?;
        // 3000 input bytes produce 4000 base64 characters without intermediate padding.
        for part in data.chunks(3000) {
            run(format!("printf '%s' '{}' >> {tmp}", STANDARD.encode(part))).await?;
        }
        run(format!("base64 -d {tmp} > {target} && rm -f {tmp}")).await?;
        receipt.via = "shell";
        receipt.sync_error = Some(reason);
        Ok(receipt)
    }
}
