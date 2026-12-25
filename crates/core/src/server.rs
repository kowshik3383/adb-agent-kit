//! Authenticated, serialized ADBK/1 transport.
use crate::protocol::AdbError;
use std::{io, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
    time::timeout,
};

type Result<T> = std::result::Result<T, AdbError>;
fn error(message: impl Into<String>) -> AdbError {
    AdbError::Protocol(message.into())
}
const CONNECT: Duration = Duration::from_secs(5);
const COMMAND: Duration = Duration::from_secs(20);
type Stream = BufReader<TcpStream>;

async fn line(socket: &mut Stream) -> Result<String> {
    let mut data = Vec::new();
    loop {
        match socket.read_u8().await? {
            b'\n' => {
                return String::from_utf8(data)
                    .map_err(|_| error("invalid on-device server header"))
            }
            b if data.len() < 65536 => data.push(b),
            _ => return Err(error("oversized on-device server header")),
        }
    }
}

async fn exchange(socket: &mut Stream, command: &str) -> Result<Vec<u8>> {
    socket.write_all(format!("{command}\n").as_bytes()).await?;
    let header = line(socket).await?;
    let mut fields = header.split(' ');
    if fields.next() != Some("OK") {
        return Err(error(format!("on-device server: {header}")));
    }
    let length = fields
        .next()
        .filter(|v| v.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|s| s.parse::<usize>().ok())
        .filter(|n| *n <= 64 * 1024 * 1024)
        .ok_or_else(|| error("invalid on-device server response length"))?;
    let mut body = vec![0; length];
    socket.read_exact(&mut body).await?;
    if let Some(detail) = body.strip_prefix(b"ERR ") {
        return Err(error(format!(
            "on-device server: {}",
            String::from_utf8_lossy(detail)
        )));
    }
    Ok(body)
}

/// Exclusive access prevents a second request from consuming an earlier reply.
pub struct Channel {
    socket: Option<Stream>,
}
impl Channel {
    pub async fn connect(port: u16, token: &str) -> Result<Self> {
        if token.is_empty() || token.contains(['\r', '\n']) {
            return Err(error("invalid server token"));
        }
        let tcp = timeout(CONNECT, TcpStream::connect(("127.0.0.1", port)))
            .await
            .map_err(|_| AdbError::Timeout)??;
        tcp.set_nodelay(true)?;
        let mut socket = BufReader::new(tcp);
        let magic = timeout(CONNECT, line(&mut socket))
            .await
            .map_err(|_| AdbError::Timeout)??;
        let version = magic
            .trim()
            .strip_prefix("ADBK/")
            .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|s| s.parse::<u32>().ok())
            .ok_or_else(|| error("unexpected on-device server banner"))?;
        if version != 1 {
            return Err(error(format!(
                "unsupported on-device server protocol ADBK/{version} (expected ADBK/1)"
            )));
        }
        let ready = timeout(CONNECT, async {
            socket.write_all(format!("{token}\n").as_bytes()).await?;
            line(&mut socket).await
        })
        .await
        .map_err(|_| AdbError::Timeout)??;
        if ready != "READY" {
            return Err(error("on-device server rejected the token"));
        }
        let mut channel = Self {
            socket: Some(socket),
        };
        if channel.command("ping", COMMAND).await? != b"pong" {
            return Err(error("on-device server ping failed"));
        }
        Ok(channel)
    }

    pub fn active(&self) -> bool {
        self.socket.as_ref().is_some_and(|s|s.buffer().is_empty() && matches!(s.get_ref().try_read(&mut [0]),Err(e) if e.kind()==io::ErrorKind::WouldBlock))
    }

    pub async fn command(&mut self, command: &str, limit: Duration) -> Result<Vec<u8>> {
        if command.contains(['\n', '\r']) {
            return Err(error("expected one server command"));
        }
        // On cancellation or framing failure the connection cannot return to the queue.
        let mut socket = self
            .socket
            .take()
            .ok_or_else(|| error("on-device server is not connected"))?;
        let response = timeout(limit, exchange(&mut socket, command))
            .await
            .unwrap_or(Err(AdbError::Timeout));
        let body = response.map_err(|e| AdbError::OutcomeUnknown(Box::new(e)))?;
        self.socket = Some(socket);
        Ok(body)
    }
}
mod lifecycle;
pub use lifecycle::{Backend, OnDeviceServer, Recovery};
mod tree;
