use super::{error, Channel, Result, COMMAND, CONNECT};
use crate::protocol::{
    ownership::{forward_candidates, Ownership},
    AdbAddress, AdbError, ShellOptions, ShellOutput, SERVER_JAR,
};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::{
    sync::Mutex,
    time::{sleep, timeout, Instant},
};

const JAR: &str = "/data/local/tmp/adbk-server.jar";
const APK: &str = "io.adbk.instrumentation";
const SHORT: Duration = Duration::from_secs(3);
const LAUNCH: Duration = Duration::from_secs(8);
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Server,
    Instrumentation,
}
pub struct Recovery {
    pub max_restarts: usize,
    pub cooldown: Duration,
}
impl Default for Recovery {
    fn default() -> Self {
        Self {
            max_restarts: 2,
            cooldown: Duration::from_secs(2),
        }
    }
}
#[derive(Default)]
struct State {
    tree: super::tree::Tree,
    owner: Option<Ownership>,
    channel: Option<Channel>,
    forward: Option<u16>,
    launched: bool,
    tried: bool,
    restarts: usize,
    retry_at: Option<Instant>,
}
impl State {
    fn guard(&self) -> Result<String> {
        let owner = self
            .owner
            .as_ref()
            .filter(|o| o.active())
            .ok_or_else(|| error("device lease disconnected"))?;
        Ok(format!("[ -f {} ] || exit 1; ", owner.marker()))
    }
}
/// Call ensure before a new operation. A failed operation never starts a replacement.
pub struct OnDeviceServer {
    addr: AdbAddress,
    serial: String,
    backend: Backend,
    recovery: Recovery,
    state: Mutex<State>,
}
impl OnDeviceServer {
    pub fn new(
        addr: AdbAddress,
        serial: impl Into<String>,
        backend: Backend,
        recovery: Recovery,
    ) -> Self {
        Self {
            addr,
            serial: serial.into(),
            backend,
            recovery,
            state: Mutex::new(State::default()),
        }
    }

    async fn run(&self, cmd: &str, limit: Duration) -> Result<ShellOutput> {
        self.addr
            .run_shell(
                &self.serial,
                cmd,
                ShellOptions {
                    timeout: limit,
                    v2: true,
                },
            )
            .await
    }

    async fn text(&self, cmd: &str) -> Result<String> {
        Ok(String::from_utf8_lossy(&self.run(cmd, SHORT).await?.stdout)
            .trim()
            .to_owned())
    }

    async fn deploy(&self) -> Result<()> {
        if self.backend == Backend::Instrumentation {
            if !self
                .text(&format!("pm path {APK}"))
                .await?
                .starts_with("package:")
            {
                return Err(error("Install the optional io.adbk.instrumentation test APK before selecting instrumentation"));
            }
            return Ok(());
        }
        let check = format!("sha256sum {JAR} 2>/dev/null");
        let hash = format!("{:x}", Sha256::digest(SERVER_JAR));
        if !self.text(&check).await?.starts_with(&hash) {
            self.run("mkdir -p /data/local/tmp", SHORT).await?;
            let pushed = self
                .addr
                .push_bytes(&self.serial, SERVER_JAR, JAR, Duration::from_secs(30))
                .await?;
            if !self.text(&check).await?.starts_with(&hash) {
                return Err(error(format!(
                    "jar push verification failed ({})",
                    pushed.via
                )));
            }
        }
        Ok(())
    }

    async fn cleanup(&self, state: &mut State) -> Result<()> {
        let guard = state.guard()?;
        let (cmd,limit)=match self.backend{
 Backend::Instrumentation=>(format!("{guard}am force-stop {APK} && run-as {APK} rm -f files/adbk-server.port files/adbk-server.token"),LAUNCH),
 Backend::Server=>(format!(r#"{guard}pid=$(cat /data/local/tmp/adbk-server.pid 2>/dev/null); case "$pid" in ''|0*|*[!0-9]*) ;; *) if [ "$pid" -gt 1 ] && tr '\000' '\n' < /proc/"$pid"/cmdline 2>/dev/null | grep -Fxq 'com.adbk.Server#testServer'; then kill "$pid" 2>/dev/null || true; fi ;; esac; rm -f /data/local/tmp/adbk-server.port /data/local/tmp/adbk-server.token /data/local/tmp/adbk-server.pid"#),SHORT)
 };
        if self.run(&cmd, limit).await?.code.unwrap_or_default() != 0 {
            return Err(error("server metadata cleanup failed"));
        }
        state.launched = false;
        Ok(())
    }

    async fn metadata(&self) -> Result<(u16, String)> {
        let prefix = match self.backend {
            Backend::Instrumentation => format!("run-as {APK} cat files/adbk-server."),
            Backend::Server => "cat /data/local/tmp/adbk-server.".to_string(),
        };
        loop {
            let port = self.text(&format!("{prefix}port 2>/dev/null")).await?;
            let token = self.text(&format!("{prefix}token 2>/dev/null")).await?;
            if let Ok(port) = port.parse::<u16>() {
                if port != 0 && !token.is_empty() {
                    return Ok((port, token));
                }
            }
            sleep(Duration::from_millis(100)).await;
        }
    }

    async fn start(&self, state: &mut State, limit: Duration) -> Result<()> {
        state.owner = Some(Ownership::acquire(&self.addr, &self.serial, state.restarts > 0).await?);
        self.deploy().await?;
        self.cleanup(state).await?;
        let guard = state.guard()?;
        let launch = match self.backend {
            Backend::Server => format!("uiautomator runtest {JAR} -c com.adbk.Server#testServer"),
            Backend::Instrumentation => {
                format!("am instrument -w {APK}/com.adbk.InstrumentationServer")
            }
        };
        state.launched = true;
        let cmd=format!("{guard}umask 077; setsid {launch} >/data/local/tmp/adbk-server.log 2>&1 < /dev/null & echo $! > /data/local/tmp/adbk-server.pid");
        if self.run(&cmd, LAUNCH).await?.code.unwrap_or_default() != 0 {
            return Err(error("device lease lost before launch"));
        }
        let (remote, token) = timeout(limit, self.metadata())
            .await
            .map_err(|_| error("on-device server did not start"))??;
        let mut last = error("could not create adb forward");
        for port in forward_candidates(&self.serial) {
            match self
                .addr
                .forward(&self.serial, port, remote, true, CONNECT)
                .await
            {
                Ok(()) => {
                    state.forward = Some(port);
                    state.channel = Some(Channel::connect(port, &token).await?);
                    state.guard()?;
                    return Ok(());
                }
                Err(e @ AdbError::Rejected(_)) => last = e,
                Err(e) => return Err(e),
            }
        }
        Err(last)
    }

    async fn release(&self, state: &mut State) {
        state.tree = Default::default();
        state.channel = None;
        if let Some(port) = state.forward.take() {
            let _ = self.addr.remove_forward(&self.serial, port, CONNECT).await;
        }
        if state.launched {
            let _ = self.cleanup(state).await;
        }
        state.launched = false;
        if let Some(owner) = state.owner.take() {
            let _ = owner.release().await;
        }
    }

    pub async fn ensure(&self) -> Result<()> {
        self.ensure_with_timeout(COMMAND).await
    }
    pub async fn ensure_with_timeout(&self, limit: Duration) -> Result<()> {
        let mut state = self.state.lock().await;
        if state.channel.as_ref().is_some_and(Channel::active) && state.guard().is_ok() {
            return Ok(());
        }
        self.release(&mut state).await;
        if state.tried {
            if state.restarts >= self.recovery.max_restarts {
                return Err(error("server restart limit reached"));
            }
            if state.retry_at.is_some_and(|t| t > Instant::now()) {
                return Err(error("server restart cooldown"));
            }
            state.restarts += 1;
        }
        state.tried = true;
        if let Err(e) = self.start(&mut state, limit).await {
            self.release(&mut state).await;
            if matches!(e, AdbError::Busy(_)) {
                state.tried = false;
            } else {
                state.retry_at = Instant::now().checked_add(self.recovery.cooldown);
            }
            return Err(e);
        }
        state.retry_at = None;
        Ok(())
    }

    pub async fn command(&self, line: &str, limit: Duration) -> Result<Vec<u8>> {
        let mut state = self.state.lock().await;
        self.exchange(&mut state, line, limit).await
    }

    pub async fn snapshot_xml(&self) -> Result<String> {
        let mut state = self.state.lock().await;
        let request = format!("snap {}", state.tree.revision);
        let body = self.exchange(&mut state, &request, COMMAND).await?;
        let xml = state.tree.update(&body);
        if xml.is_err() {
            self.release(&mut state).await;
        }
        xml
    }

    async fn exchange(&self, state: &mut State, line: &str, limit: Duration) -> Result<Vec<u8>> {
        if let Err(e) = state.guard() {
            self.release(state).await;
            return Err(e);
        }
        let channel = state
            .channel
            .as_mut()
            .ok_or_else(|| error("on-device server is not connected"))?;
        let result = channel.command(line, limit).await;
        if result.is_err() {
            self.release(state).await;
        }
        result
    }

    pub async fn close(&self) {
        let mut state = self.state.lock().await;
        if state.guard().is_ok() {
            if let Some(c) = state.channel.as_mut().filter(|c| c.active()) {
                let _ = c.command("quit", Duration::from_secs(2)).await;
            }
        }
        self.release(&mut state).await;
        *state = State::default();
    }
}
