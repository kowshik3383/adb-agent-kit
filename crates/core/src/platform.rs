//! Platform-neutral facade. Android is implemented; iOS is intentionally a stub with the
//! same surface so a future driver does not require changes in callers.
use crate::{
    device::{Controls, Device, DeviceError, Screenshot},
    protocol::AdbAddress,
    snapshot::Snapshot,
    steps::{format_result, run_steps},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

pub use crate::device::Mode;

#[derive(Debug, Error)]
pub enum PlatformError {
    #[error("{0}")]
    Unsupported(String),
    #[error("{0}")]
    NotImplemented(&'static str),
    #[error(transparent)]
    Device(#[from] DeviceError),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub snapshot: bool,
    pub tap: bool,
    #[serde(rename = "type")]
    pub r#type: bool,
    pub screenshot: bool,
    pub multi_device: bool,
    pub persistent_shell: bool,
    pub on_device_server: bool,
    pub stub: bool,
}

impl Default for Capabilities {
    fn default() -> Self {
        Self {
            snapshot: true,
            tap: true,
            r#type: true,
            screenshot: true,
            multi_device: true,
            persistent_shell: false,
            on_device_server: false,
            stub: false,
        }
    }
}

pub struct AndroidPlatform {
    device: Device,
}

impl AndroidPlatform {
    pub fn new(device: Device) -> Self {
        Self { device }
    }

    pub async fn connect(
        addr: AdbAddress,
        serial: Option<&str>,
        mode: Mode,
    ) -> Result<Self, PlatformError> {
        Ok(Self::new(Device::connect(addr, serial, mode).await?))
    }

    pub fn serial(&self) -> &str {
        self.device.serial()
    }

    pub fn device(&self) -> &Device {
        &self.device
    }

    pub fn device_mut(&mut self) -> &mut Device {
        &mut self.device
    }

    pub fn capabilities(&self) -> Capabilities {
        Capabilities {
            persistent_shell: true,
            on_device_server: self.device.has_server(),
            ..Capabilities::default()
        }
    }

    pub async fn snapshot(&mut self, diff: bool) -> Result<Snapshot, PlatformError> {
        Ok(self.device.snapshot(diff).await?)
    }

    pub async fn act(
        &mut self,
        steps: &[Value],
        stop_on_error: bool,
    ) -> Result<Value, PlatformError> {
        Ok(run_steps(&mut self.device, steps, stop_on_error).await?)
    }

    pub async fn screenshot(&mut self, opts: &Screenshot) -> Result<Vec<u8>, PlatformError> {
        Ok(self.device.screenshot(opts).await?)
    }

    pub async fn controls(&mut self, opts: Controls) -> Result<Value, PlatformError> {
        Ok(self.device.controls(opts).await?)
    }

    pub async fn close(&mut self) {
        self.device.close().await;
    }

    pub fn format(result: &Value) -> String {
        format_result(result)
    }
}

pub struct IosPlatform;

impl IosPlatform {
    pub async fn connect() -> Result<Self, PlatformError> {
        Err(PlatformError::Unsupported(
            "iOS is not implemented yet. The Android driver is the reference; implement a WebDriverAgent/XCUITest transport with the same Platform interface. See the roadmap.".into(),
        ))
    }

    pub fn capabilities() -> Capabilities {
        Capabilities {
            snapshot: false,
            tap: false,
            r#type: false,
            screenshot: false,
            multi_device: false,
            persistent_shell: false,
            on_device_server: false,
            stub: true,
        }
    }
}

pub async fn create_platform(
    platform: &str,
    addr: AdbAddress,
    serial: Option<&str>,
    mode: Mode,
) -> Result<AndroidPlatform, PlatformError> {
    match platform {
        "android" => AndroidPlatform::connect(addr, serial, mode).await,
        "ios" => {
            IosPlatform::connect().await?;
            unreachable!()
        }
        other => Err(PlatformError::Unsupported(format!(
            "unknown platform: {other}. Known: android, ios (stub)"
        ))),
    }
}
