//! One mutable device handle serializes observations and input dispatch.
use crate::{
    protocol::{AdbAddress, AdbError, ShellOptions, ShellOutput, ShellSession},
    server::{Backend, OnDeviceServer, Recovery},
    snapshot::{Diff, Snapshot},
    ui::{find_node, Node, SelectorError},
};
use serde_json::Value;
use std::time::{Duration, Instant};
use thiserror::Error;
use tokio::time::sleep;

const READ: Duration = Duration::from_secs(20);
#[derive(Debug, Error)]
pub enum DeviceError {
    #[error(transparent)]
    Adb(#[from] AdbError),
    #[error(transparent)]
    Selector(#[from] SelectorError),
    #[error("{message}")]
    Failure { code: &'static str, message: String },
    #[error("{what} failed (exit {exit_code}): {detail}")]
    Command {
        what: String,
        exit_code: u32,
        detail: String,
    },
    #[error("{message}: {selector}")]
    Missing {
        message: &'static str,
        selector: Value,
        snapshot: Box<Snapshot>,
        gone: bool,
    },
}
impl DeviceError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Adb(e) => e.code(),
            Self::Selector(e) => e.code(),
            Self::Failure { code, .. } => code,
            Self::Command { .. } => "COMMAND_FAILED",
            Self::Missing { gone: true, .. } => "ELEMENT_STILL_PRESENT",
            Self::Missing { .. } => "ELEMENT_NOT_FOUND",
        }
    }
}
pub(crate) fn invalid(message: &str) -> DeviceError {
    DeviceError::Failure {
        code: "INVALID_ARGUMENT",
        message: message.into(),
    }
}
fn missing(sel: &Value, snap: Snapshot, gone: bool) -> DeviceError {
    DeviceError::Missing {
        message: if gone {
            "element still present"
        } else {
            "element not found"
        },
        selector: sel.clone(),
        snapshot: Box::new(snap),
        gone,
    }
}
type Result<T> = std::result::Result<T, DeviceError>;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Auto,
    Shell,
    Server,
    Instrumentation,
}
pub struct Device {
    launch_cache: std::collections::HashMap<String, String>,
    addr: AdbAddress,
    pub(crate) serial: String,
    mode: Mode,
    session: Option<ShellSession>,
    server: OnDeviceServer,
    last: Option<Snapshot>,
    file_dump: bool,
    v2: bool,
    ready: bool,
}
impl Device {
    pub async fn connect(addr: AdbAddress, serial: Option<&str>, mode: Mode) -> Result<Self> {
        let devices = addr.list_devices().await?;
        let offline = |unauthorized: bool, message: String| DeviceError::Failure {
            code: if unauthorized {
                "DEVICE_UNAUTHORIZED"
            } else {
                "DEVICE_OFFLINE"
            },
            message,
        };
        let serial = if let Some(name) = serial.filter(|s| !s.is_empty()) {
            let d = devices
                .iter()
                .find(|d| d.serial == name)
                .ok_or_else(|| offline(false, format!("device {name} not found")))?;
            if d.state != "device" {
                return Err(offline(d.state=="unauthorized",format!("device {name} is \"{}\" (unauthorized? accept the USB debugging prompt on the phone)",d.state)));
            }
            name.to_owned()
        } else {
            let online: Vec<_> = devices
                .iter()
                .filter(|d| d.state == "device")
                .map(|d| d.serial.as_str())
                .collect();
            match online.as_slice() {
                [] => {
                    return Err(offline(
                        devices.iter().any(|d| d.state == "unauthorized"),
                        "no online Android device".into(),
                    ))
                }
                [one] => one.to_string(),
                _ => {
                    return Err(DeviceError::Failure {
                        code: "AMBIGUOUS_DEVICE",
                        message: format!(
                            "multiple devices connected, pass a serial: {}",
                            online.join(", ")
                        ),
                    })
                }
            }
        };
        Ok(Self::new(addr, serial, mode))
    }
    pub fn new(addr: AdbAddress, serial: String, mode: Mode) -> Self {
        let server = OnDeviceServer::new(
            addr.clone(),
            &serial,
            if mode == Mode::Instrumentation {
                Backend::Instrumentation
            } else {
                Backend::Server
            },
            Recovery::default(),
        );
        let session = (mode != Mode::Shell)
            .then(|| ShellSession::new(addr.clone(), &serial, Duration::from_secs(15)));
        Self {
            addr,
            serial,
            mode,
            session,
            server,
            last: None,
            launch_cache: Default::default(),
            file_dump: false,
            v2: true,
            ready: false,
        }
    }
    pub fn serial(&self) -> &str {
        &self.serial
    }
    pub fn has_server(&self) -> bool {
        self.ready
    }
    pub async fn device_info(&mut self) -> Result<Value> {
        let out = self
            .run(
                "getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk; wm size",
                Duration::from_secs(15),
            )
            .await?;
        let text = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        let mut screen = Value::Null;
        for line in &lines {
            if let Some((w_str, h_str)) = line
                .split_whitespace()
                .last()
                .and_then(|tok| tok.split_once('x'))
            {
                if let (Ok(w), Ok(h)) = (w_str.parse::<u32>(), h_str.parse::<u32>()) {
                    screen = serde_json::json!({ "w": w, "h": h });
                }
            }
        }
        let sdk = lines
            .get(3)
            .and_then(|s| s.parse::<u32>().ok())
            .map(Value::from)
            .unwrap_or(Value::Null);
        let backend = if self.ready { "server" } else { "shell" };
        let server_mode = if self.ready {
            Value::String(
                if self.mode == Mode::Instrumentation {
                    "instrumentation"
                } else {
                    "uiautomator"
                }
                .to_owned(),
            )
        } else {
            Value::Null
        };
        Ok(serde_json::json!({
            "serial": self.serial,
            "manufacturer": lines.first().copied().unwrap_or(""),
            "model": lines.get(1).copied().unwrap_or(""),
            "android": lines.get(2).copied().unwrap_or(""),
            "sdk": sdk,
            "screen": screen,
            "backend": backend,
            "persistent": self.session.is_some(),
            "serverMode": server_mode,
        }))
    }
    pub fn last(&self) -> Option<&Snapshot> {
        self.last.as_ref()
    }
    pub async fn close(&mut self) {
        self.server.close().await;
        if let Some(s) = &self.session {
            s.close().await;
        }
        self.last = None;
        self.ready = false;
    }
    async fn ensure(&mut self) -> Result<bool> {
        if self.mode == Mode::Shell {
            return Ok(false);
        }
        if self.mode == Mode::Auto {
            let Some(session) = &self.session else {
                return Ok(false);
            };
            if session.open().await.is_err() {
                self.session = None;
                return Ok(false);
            }
        }
        self.ready = match self.server.ensure().await {
            Ok(()) => true,
            Err(e)
                if self.mode == Mode::Auto
                    && !matches!(e, AdbError::Busy(_) | AdbError::OutcomeUnknown(_)) =>
            {
                false
            }
            Err(e) => return Err(e.into()),
        };
        Ok(self.ready)
    }
    pub async fn run(&mut self, cmd: &str, timeout: Duration) -> Result<ShellOutput> {
        if let Some(s) = &self.session {
            match s.exec_with_timeout(cmd, timeout).await {
                Ok(out) => return Ok(out),
                Err(AdbError::Session(_)) => self.session = None,
                Err(e) => return Err(e.into()),
            }
        }
        let result = self
            .addr
            .run_shell(
                &self.serial,
                cmd,
                ShellOptions {
                    timeout,
                    v2: self.v2,
                },
            )
            .await?;
        self.v2 = result.used_v2;
        Ok(result)
    }
    async fn run_ok(&mut self, cmd: &str, what: &str) -> Result<ShellOutput> {
        let out = self.run(cmd, Duration::from_secs(15)).await?;
        if let Some(exit_code) = out.code.filter(|v| *v != 0) {
            let bytes = if out.stderr.is_empty() {
                &out.stdout
            } else {
                &out.stderr
            };
            return Err(DeviceError::Command {
                what: what.into(),
                exit_code,
                detail: String::from_utf8_lossy(bytes)
                    .trim()
                    .chars()
                    .take(200)
                    .collect(),
            });
        }
        Ok(out)
    }
    async fn dump(&mut self) -> Result<String> {
        fn extract(out: &ShellOutput) -> Option<String> {
            let text = String::from_utf8_lossy(&out.stdout);
            let xml = &text[text.find("<hierarchy")?..];
            Some(xml[..xml.find("</hierarchy>").map_or(xml.len(), |i| i + 12)].to_string())
        }
        if !self.file_dump {
            if let Ok(out) = self.run("uiautomator dump /dev/tty", READ).await {
                if let Some(xml) = extract(&out) {
                    return Ok(xml);
                }
            }
            self.file_dump = true;
        }
        let path = format!("/data/local/tmp/adbk-{}.xml", std::process::id());
        let out = self
            .run(
                &format!(
                    "uiautomator dump {path} >/dev/null 2>&1; cat {path} 2>/dev/null; rm -f {path}"
                ),
                READ,
            )
            .await?;
        extract(&out).ok_or_else(|| AdbError::Protocol("uiautomator dump failed".into()).into())
    }
    fn observe_xml(
        &mut self,
        xml: &str,
        via: &'static str,
        start: Instant,
        diff: bool,
    ) -> Snapshot {
        let mut snap = Snapshot::parse(xml, via, start);
        if diff {
            snap.diff = Some(self.last.as_ref().map(|p| Diff::between(p, &snap, 40)));
        }
        self.last = Some(snap.clone());
        snap
    }
    pub async fn snapshot(&mut self, diff: bool) -> Result<Snapshot> {
        let server = self.ensure().await?;
        let start = Instant::now();
        if server {
            match self.server.snapshot_xml().await {
                Ok(xml) => return Ok(self.observe_xml(&xml, "server", start, diff)),
                Err(_) => self.ready = false,
            }
        }
        let xml = self.dump().await?;
        Ok(self.observe_xml(&xml, "shell", start, diff))
    }
    pub async fn wait_for(
        &mut self,
        sel: &Value,
        timeout: Duration,
        interval: Duration,
        gone: bool,
    ) -> Result<Option<Node>> {
        let start = Instant::now();
        loop {
            let snap = self.snapshot(false).await?;
            let n = find_node(&snap.items, sel, false)?;
            if gone == n.is_none() {
                return Ok(n.cloned());
            }
            if start.elapsed() >= timeout {
                return Err(missing(sel, snap, gone));
            }
            sleep(interval).await;
        }
    }
    async fn resolve(&mut self, sel: &Value, limit: Duration) -> Result<(f64, f64, String)> {
        if !sel["x"].is_null() && !sel["y"].is_null() {
            let x = number(&sel["x"])?;
            let y = number(&sel["y"])?;
            return Ok((x, y, format!("({x},{y})")));
        }
        let node = if !sel["ref"].is_null() {
            let reference = &sel["ref"];
            let i = reference.as_u64().and_then(|i| usize::try_from(i).ok());
            let old = self.last.as_ref().and_then(|s| s.items.get(i?)).cloned();
            if let (Some(i), Some(n)) = (i, old) {
                let current = self.snapshot(false).await?;
                if current.items.get(i) == Some(&n) {
                    return Ok((n.cx.into(), n.cy.into(), n.describe()));
                }
            }
            return Err(SelectorError::Stale {
                reference: reference.clone(),
                count: self.last.as_ref().map_or(0, |s| s.items.len()),
            }
            .into());
        } else {
            self.wait_for(sel, limit, Duration::from_millis(150), false)
                .await?
                .ok_or(SelectorError::Invalid)?
        };
        Ok((node.cx.into(), node.cy.into(), node.describe()))
    }
}
fn number(v: &Value) -> Result<f64> {
    v.as_f64()
        .filter(|n| n.is_finite() && *n >= 0.)
        .ok_or_else(|| invalid("invalid coordinate"))
}
fn validate_destination(until: Option<&Value>) -> Result<()> {
    let Some(v) = until else { return Ok(()) };
    let valid = if let Some(s) = v.as_str() {
        !s.trim().is_empty()
    } else if let Some(m) = v.as_object() {
        m.keys().any(|k| k != "index")
            && m.iter().all(|(k, v)| match k.as_str() {
                "index" => v.is_u64(),
                "text" | "textContains" | "id" | "desc" => {
                    v.as_str().is_some_and(|s| !s.trim().is_empty())
                }
                _ => false,
            })
    } else {
        false
    };
    if valid {
        Ok(())
    } else {
        Err(invalid("invalid destination selector: use text, textContains, id or desc and an optional nonnegative index"))
    }
}
mod actions;
pub use actions::{Gesture, TapOptions};
mod controls;
pub use controls::Controls;
mod capture;
pub use capture::{ImageFormat, Screenshot};
