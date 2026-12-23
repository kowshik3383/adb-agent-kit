use super::{frame, request, AdbAddress, AdbError, Result, ShellOutput};
use std::{io, time::Duration};
use tokio::{io::AsyncWriteExt, net::TcpStream, sync::Mutex, time::timeout};

/// One serialized, reusable shell per device. A failed command is never replayed.
pub struct ShellSession {
    addr: AdbAddress,
    serial: String,
    limit: Duration,
    connection: Mutex<Option<TcpStream>>,
}

impl ShellSession {
    pub fn new(addr: AdbAddress, serial: impl Into<String>, limit: Duration) -> Self {
        Self {
            addr,
            serial: serial.into(),
            limit,
            connection: Mutex::new(None),
        }
    }

    async fn acquire(&self, cached: Option<TcpStream>) -> Result<TcpStream> {
        if let Some(socket) = cached {
            // EOF or unsolicited bytes mean this idle stream cannot be reused.
            if matches!(socket.try_read(&mut [0]), Err(e) if e.kind()==io::ErrorKind::WouldBlock) {
                return Ok(socket);
            }
        }
        let mut socket = timeout(self.limit, self.addr.transport(&self.serial))
            .await
            .map_err(|_| AdbError::Timeout)??;
        timeout(self.limit, request(&mut socket, "shell,v2,raw:sh"))
            .await
            .unwrap_or(Err(AdbError::Timeout))
            .map_err(|e| {
                AdbError::Session(format!("device does not support an interactive shell: {e}"))
            })?;
        let probe = execute(&mut socket, "true", Duration::from_secs(3)).await?;
        if probe.code != Some(0) {
            return Err(AdbError::Session("shell handshake failed".into()));
        }
        Ok(socket)
    }

    pub async fn open(&self) -> Result<()> {
        let mut slot = self.connection.lock().await;
        let socket = self.acquire(slot.take()).await?;
        *slot = Some(socket);
        Ok(())
    }

    pub async fn close(&self) {
        self.connection.lock().await.take();
    }

    pub async fn exec(&self, command: &str) -> Result<ShellOutput> {
        self.exec_with_timeout(command, self.limit).await
    }

    pub async fn exec_with_timeout(&self, command: &str, limit: Duration) -> Result<ShellOutput> {
        let mut slot = self.connection.lock().await;
        // Keep the socket out of the cache until completion, including on cancellation.
        let mut socket = self.acquire(slot.take()).await?;
        let output = execute(&mut socket, command, limit).await?;
        *slot = Some(socket);
        Ok(output)
    }
}

async fn execute(socket: &mut TcpStream, command: &str, limit: Duration) -> Result<ShellOutput> {
    let nonce = getrandom::u64().map_err(|e| AdbError::Session(e.to_string()))?;
    let begin = format!("adbk{nonce:016x}B");
    let end = format!("adbk{nonce:016x}E:");
    let script = format!("printf '%s\\n' '{begin}'\n(\n{command}\n)\nprintf '%s\\n' \"{end}$?\"\n");
    let length =
        u32::try_from(script.len()).map_err(|_| AdbError::Session("command too long".into()))?;
    let mut packet = Vec::with_capacity(5 + script.len());
    packet.push(0);
    packet.extend(length.to_le_bytes());
    packet.extend(script.as_bytes());
    timeout(limit, async {
        socket.write_all(&packet).await?;
        let mut out = Vec::new();
        let mut stderr = Vec::new();
        loop {
            let (id, data) = frame(socket).await?;
            match id {
                1 => {
                    let start = out.len().saturating_sub(end.len() + 16);
                    out.extend(data);
                    let Some(pos) = out[start..]
                        .windows(end.len())
                        .rposition(|w| w == end.as_bytes())
                        .map(|n| n + start)
                    else {
                        continue;
                    };
                    let suffix = &out[pos + end.len()..];
                    let Some(newline) = suffix.iter().position(|b| *b == b'\n') else {
                        if suffix.len() > 16 {
                            return Err(AdbError::Session("invalid exit marker".into()));
                        }
                        continue;
                    };
                    let digits = String::from_utf8_lossy(&suffix[..newline]);
                    let code = digits
                        .trim()
                        .parse::<u32>()
                        .ok()
                        .filter(|_| digits.trim().bytes().all(|b| b.is_ascii_digit()))
                        .ok_or_else(|| AdbError::Session("invalid exit marker".into()))?;
                    let text = String::from_utf8_lossy(&out[..pos]);
                    let body = text.split_once(&begin).map_or(text.as_ref(), |(_, rest)| {
                        rest.strip_prefix("\r\n")
                            .or_else(|| rest.strip_prefix('\n'))
                            .unwrap_or(rest)
                    });
                    let body = body
                        .strip_suffix("\r\n")
                        .or_else(|| body.strip_suffix('\n'))
                        .unwrap_or(body);
                    return Ok(ShellOutput {
                        stdout: body.as_bytes().to_vec(),
                        stderr,
                        code: Some(code),
                        used_v2: true,
                    });
                }
                2 => stderr.extend(data),
                3 => {
                    return Err(AdbError::Session(format!(
                        "shell session closed (exit {}) before the command completed",
                        data[0]
                    )))
                }
                _ => {}
            }
        }
    })
    .await
    .unwrap_or(Err(AdbError::Timeout))
    .map_err(|e| {
        AdbError::OutcomeUnknown(Box::new(AdbError::Session(format!(
            "shell session failed: {e}"
        ))))
    })
}
