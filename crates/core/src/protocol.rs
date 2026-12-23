//! ADB smart sockets. One deadline covers selection, dispatch and output.
mod session;
use serde::Serialize;
pub use session::ShellSession;
use std::{env, io, time::Duration};
use thiserror::Error;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

#[derive(Debug, Error)]
pub enum AdbError {
    #[error("adb: timed out")]
    Timeout,
    #[error("{0}")]
    Busy(&'static str),
    #[error("{0}")]
    Session(String),
    #[error("cannot connect to adb at {0}:{1}. Run adb start-server: {2}")]
    Connect(String, u16, #[source] io::Error),
    #[error("{0}")]
    Rejected(String),
    #[error("{0}")]
    Protocol(String),
    #[error("adb: {0}")]
    Io(#[from] io::Error),
    #[error("{0}")]
    OutcomeUnknown(#[source] Box<AdbError>),
}
impl AdbError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Timeout => "TIMEOUT",
            Self::Busy(_) => "SERVER_BUSY",
            Self::Session(_) => "SHELL_SESSION_ERROR",
            Self::OutcomeUnknown(_) => "COMMAND_OUTCOME_UNKNOWN",
            _ => "ADB_ERROR",
        }
    }
}
type Result<T> = std::result::Result<T, AdbError>;
#[derive(Debug, Clone)]
pub struct AdbAddress {
    pub host: String,
    pub port: u16,
}
impl Default for AdbAddress {
    fn default() -> Self {
        Self {
            host: "127.0.0.1".into(),
            port: 5037,
        }
    }
}
impl AdbAddress {
    pub fn from_env() -> Result<Self> {
        let mut a = Self::default();
        if let Some(host) = env::var("ANDROID_ADB_SERVER_ADDRESS")
            .ok()
            .filter(|s| !s.is_empty())
        {
            a.host = host;
        }
        if let Some(port) = env::var("ANDROID_ADB_SERVER_PORT")
            .ok()
            .filter(|s| !s.is_empty())
        {
            a.port = port
                .parse()
                .map_err(|_| AdbError::Protocol("invalid ADB port".into()))?;
        }
        Ok(a)
    }
    async fn connect(&self) -> Result<TcpStream> {
        TcpStream::connect((self.host.as_str(), self.port))
            .await
            .map_err(|e| AdbError::Connect(self.host.clone(), self.port, e))
    }
    pub async fn host_query(&self, service: &str, limit: Duration) -> Result<String> {
        timeout(limit, async {
            let mut socket = self.connect().await?;
            request(&mut socket, service).await?;
            message(&mut socket).await
        })
        .await
        .map_err(|_| AdbError::Timeout)?
    }
    pub async fn list_devices(&self) -> Result<Vec<DeviceInfo>> {
        let body = self
            .host_query("host:devices", Duration::from_secs(5))
            .await?;
        body.lines()
            .filter(|s| !s.is_empty())
            .map(|s| {
                let mut parts = s.split('\t');
                let serial = parts.next().unwrap_or_default().into();
                let state = parts
                    .next()
                    .ok_or_else(|| AdbError::Protocol("invalid device row".into()))?
                    .into();
                Ok(DeviceInfo { serial, state })
            })
            .collect()
    }
    async fn transport(&self, serial: &str) -> Result<TcpStream> {
        let mut socket = self.connect().await?;
        let service = if serial.is_empty() {
            "host:transport-any".into()
        } else {
            format!("host:transport:{serial}")
        };
        request(&mut socket, &service).await?;
        Ok(socket)
    }
    pub async fn run_shell(
        &self,
        serial: &str,
        cmd: &str,
        options: ShellOptions,
    ) -> Result<ShellOutput> {
        let mut dispatched = false;
        let result = timeout(options.timeout, async {
            if options.v2 {
                let mut socket = self.transport(serial).await?;
                let service = format!("shell,v2,raw:{cmd}");
                let bytes = encode(&service)?;
                dispatched = true;
                match send(&mut socket, &bytes).await {
                    Ok(()) => return read_v2(&mut socket).await,
                    // Only an explicit service rejection permits another dispatch.
                    Err(AdbError::Rejected(_)) => dispatched = false,
                    Err(e) => return Err(e),
                }
            }
            let mut socket = self.transport(serial).await?;
            let bytes = encode(&format!("exec:{cmd}"))?;
            dispatched = true;
            send(&mut socket, &bytes).await?;
            let mut stdout = Vec::new();
            socket.read_to_end(&mut stdout).await?;
            Ok(ShellOutput {
                stdout,
                stderr: vec![],
                code: None,
                used_v2: false,
            })
        })
        .await
        .unwrap_or(Err(AdbError::Timeout));
        result.map_err(|e| {
            if dispatched && !matches!(e, AdbError::Rejected(_)) {
                AdbError::OutcomeUnknown(Box::new(e))
            } else {
                e
            }
        })
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct DeviceInfo {
    pub serial: String,
    pub state: String,
}
#[derive(Debug, Clone, Copy)]
pub struct ShellOptions {
    pub timeout: Duration,
    pub v2: bool,
}
impl Default for ShellOptions {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(15),
            v2: true,
        }
    }
}
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellOutput {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub code: Option<u32>,
    pub used_v2: bool,
}

fn encode(service: &str) -> Result<Vec<u8>> {
    if service.len() > 0xffff {
        return Err(AdbError::Protocol("adb: request too long".into()));
    }
    Ok(format!("{:04x}{service}", service.len()).into_bytes())
}
async fn read(socket: &mut TcpStream, buf: &mut [u8]) -> Result<()> {
    socket.read_exact(buf).await.map_err(|e| {
        if e.kind() == io::ErrorKind::UnexpectedEof {
            AdbError::Protocol("adb: connection closed early".into())
        } else {
            e.into()
        }
    })?;
    Ok(())
}
async fn message(socket: &mut TcpStream) -> Result<String> {
    let mut h = [0; 4];
    read(socket, &mut h).await?;
    if !h.iter().all(u8::is_ascii_hexdigit) {
        return Err(AdbError::Protocol("adb: invalid response length".into()));
    }
    let len = u16::from_str_radix(&String::from_utf8_lossy(&h), 16).expect("four hex digits");
    let mut body = vec![0; len as usize];
    read(socket, &mut body).await?;
    Ok(String::from_utf8_lossy(&body).into_owned())
}
async fn request(socket: &mut TcpStream, service: &str) -> Result<()> {
    send(socket, &encode(service)?).await
}
async fn send(socket: &mut TcpStream, bytes: &[u8]) -> Result<()> {
    socket.write_all(bytes).await?;
    status(socket).await
}
async fn status(socket: &mut TcpStream) -> Result<()> {
    let mut h = [0; 4];
    read(socket, &mut h).await?;
    match &h {
        b"OKAY" => Ok(()),
        b"FAIL" => Err(AdbError::Rejected(message(socket).await?)),
        _ => Err(AdbError::Protocol(format!(
            "adb: unexpected reply {:?}",
            String::from_utf8_lossy(&h)
        ))),
    }
}
async fn frame(socket: &mut TcpStream) -> Result<(u8, Vec<u8>)> {
    let mut h = [0; 5];
    read(socket, &mut h).await?;
    let len = u32::from_le_bytes([h[1], h[2], h[3], h[4]]);
    if h[0] == 3 && !matches!(len, 1 | 4) {
        return Err(AdbError::Protocol("invalid shell exit frame".into()));
    }
    if len > 64 * 1024 * 1024 {
        return Err(AdbError::Protocol("oversized shell frame".into()));
    }
    let mut data = vec![0; len as usize];
    read(socket, &mut data).await?;
    Ok((h[0], data))
}
async fn read_v2(socket: &mut TcpStream) -> Result<ShellOutput> {
    let mut stdout = vec![];
    let mut stderr = vec![];
    loop {
        let (id, data) = frame(socket).await?;
        match id {
            1 => stdout.extend(data),
            2 => stderr.extend(data),
            3 => {
                let code = if data.len() == 1 {
                    data[0] as u32
                } else {
                    u32::from_le_bytes(data.try_into().expect("validated exit length"))
                };
                return Ok(ShellOutput {
                    stdout,
                    stderr,
                    code: Some(code),
                    used_v2: true,
                });
            }
            _ => {}
        }
    }
}

mod transfer;
pub use transfer::{PushResult, SERVER_JAR};

impl AdbAddress {
    async fn forward_command(&self, serial: &str, service: String, limit: Duration) -> Result<()> {
        let mut dispatched = false;
        let result = timeout(limit, async {
            let host = if serial.is_empty() {
                "host".to_owned()
            } else {
                format!("host-serial:{serial}")
            };
            let payload = encode(&format!("{host}:{service}"))?;
            let mut socket = self.connect().await?;
            dispatched = true;
            send(&mut socket, &payload).await?;
            if !serial.is_empty() {
                status(&mut socket).await?;
            }
            Ok(())
        })
        .await
        .unwrap_or(Err(AdbError::Timeout));
        result.map_err(|e| {
            if dispatched && !matches!(e, AdbError::Rejected(_)) {
                AdbError::OutcomeUnknown(Box::new(e))
            } else {
                e
            }
        })
    }

    pub async fn forward(
        &self,
        serial: &str,
        local: u16,
        remote: u16,
        no_rebind: bool,
        limit: Duration,
    ) -> Result<()> {
        let mode = if no_rebind { "norebind:" } else { "" };
        self.forward_command(
            serial,
            format!("forward:{mode}tcp:{local};tcp:{remote}"),
            limit,
        )
        .await
    }
    pub async fn remove_forward(&self, serial: &str, local: u16, limit: Duration) -> Result<()> {
        self.forward_command(serial, format!("killforward:tcp:{local}"), limit)
            .await
    }
}
pub mod ownership;
