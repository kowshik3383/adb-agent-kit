//! Both the host lease and the device shell must remain alive while serving.
use super::{read, request, AdbAddress, AdbError, Result};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicBool, Ordering};
use std::{io, time::Duration};
use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpStream},
    time::{sleep, timeout},
};

/// Match the Node client’s serial-based port allocation.
pub fn forward_candidates(serial: &str) -> std::ops::Range<u16> {
    let hash = md5::Md5::digest(serial.as_bytes());
    let base = 17474 + u16::from_be_bytes([hash[0], hash[1]]) % 200;
    base..base + 8
}

fn lease_port(addr: &AdbAddress, serial: &str) -> u16 {
    let host = match addr.host.as_str() {
        "localhost" | "::1" => "127.0.0.1",
        other => other,
    };
    let key =
        serde_json::to_vec(&(host, addr.port, serial)).expect("strings and port are serializable");
    let digest = Sha256::digest(key);
    20000 + u16::from_be_bytes([digest[0], digest[1]]) % 12000
}

fn script(token: &str) -> String {
    format!(
        "\n{}",
        include_str!("owner.sh").replacen("${token}", token, 1)
    )
}

pub struct Ownership {
    _lease: TcpListener,
    stream: TcpStream,
    marker: String,
    lost: AtomicBool,
}
impl Ownership {
    pub async fn acquire(addr: &AdbAddress, serial: &str, reconnecting: bool) -> Result<Self> {
        let lease = TcpListener::bind(("127.0.0.1", lease_port(addr, serial)))
            .await
            .map_err(|e| {
                if e.kind() == io::ErrorKind::AddrInUse {
                    AdbError::Busy("device server lease busy")
                } else {
                    e.into()
                }
            })?;
        let mut delays = [50, 100, 200, 400].into_iter();
        loop {
            match timeout(Duration::from_secs(5), claim(addr, serial))
                .await
                .map_err(|_| AdbError::Timeout)?
            {
                Ok((stream, marker)) => {
                    return Ok(Self {
                        _lease: lease,
                        stream,
                        marker,
                        lost: AtomicBool::new(false),
                    })
                }
                Err(e @ AdbError::Busy(_)) if reconnecting => {
                    let Some(ms) = delays.next() else {
                        return Err(e);
                    };
                    sleep(Duration::from_millis(ms)).await;
                }
                Err(e) => return Err(e),
            }
        }
    }
    pub fn marker(&self) -> &str {
        &self.marker
    }
    pub fn active(&self) -> bool {
        if self.lost.load(Ordering::Relaxed) {
            return false;
        }
        if matches!(self.stream.try_read(&mut [0]), Err(e) if e.kind()==io::ErrorKind::WouldBlock) {
            return true;
        }
        self.lost.store(true, Ordering::Relaxed);
        false
    }
    pub async fn release(mut self) -> Result<()> {
        if !self.active() {
            return Ok(());
        }
        timeout(Duration::from_secs(3), async {
            self.stream.write_all(&[0, 1, 0, 0, 0, 10]).await?;
            tokio::io::copy(&mut self.stream, &mut tokio::io::sink()).await?;
            Ok(())
        })
        .await
        .map_err(|_| AdbError::Timeout)?
    }
}

async fn claim(addr: &AdbAddress, serial: &str) -> Result<(TcpStream, String)> {
    let mut stream = addr.transport(serial).await?;
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|e| AdbError::Protocol(e.to_string()))?;
    bytes[6] = bytes[6] & 15 | 64;
    bytes[8] = bytes[8] & 63 | 128;
    let hex = format!("{:032x}", u128::from_be_bytes(bytes));
    let token = format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    );
    request(&mut stream, &format!("shell,v2,raw:{}", script(&token))).await?;
    let mut header = [0; 5];
    read(&mut stream, &mut header).await?;
    if header != [1, 1, 0, 0, 0] {
        return Err(AdbError::Protocol("unexpected device lock response".into()));
    }
    let mut status = [0];
    read(&mut stream, &mut status).await?;
    match status[0] {
        b'A' => Ok((stream, format!("/data/local/tmp/adbk-server.owner/{token}"))),
        b'B' => Err(AdbError::Busy("device server owned by another client")),
        _ => Err(AdbError::Protocol("device lock unavailable".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_node_lease() {
        assert_eq!(forward_candidates("emu-5554"), 17581..17589);
        for host in ["localhost", "::1", "127.0.0.1"] {
            assert_eq!(
                lease_port(
                    &AdbAddress {
                        host: host.into(),
                        port: 5037
                    },
                    "emu-5554"
                ),
                31849
            );
        }
    }
    #[cfg(unix)]
    #[test]
    fn owner_rejects_rivals_recovers_dead_pid_and_releases_on_eof() {
        use std::{
            fs,
            io::Read,
            process::{Command, Stdio},
        };
        let dir = std::env::temp_dir().join(format!("adbk-{}", getrandom::u64().unwrap()));
        fs::create_dir(&dir).unwrap();
        let claim = |name: &str, expected: u8| {
            let cmd = script(name).replace("/data/local/tmp", dir.to_str().unwrap());
            let mut child = Command::new("sh")
                .args(["-c", &cmd])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let mut out = [0];
            child.stdout.take().unwrap().read_exact(&mut out).unwrap();
            assert_eq!(out[0], expected);
            child
        };
        let mut owner = claim("first", b'A');
        claim("second", b'B').wait().unwrap();
        assert!(dir.join("adbk-server.owner/first").exists());
        owner.kill().unwrap();
        owner.wait().unwrap();
        let mut next = claim("third", b'A');
        drop(next.stdin.take());
        next.wait().unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
