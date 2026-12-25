use super::{invalid, missing, validate_destination, Device, Result, READ};
use crate::{
    snapshot::Snapshot,
    ui::{find_node, Screen},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::time::sleep;

pub enum Gesture {
    Tap,
    DoubleTap,
    LongPress(f64),
}
pub struct TapOptions {
    pub timeout: Duration,
    pub settle: bool,
    pub stable: Duration,
    pub settle_timeout: Duration,
    pub until: Option<Value>,
}
impl Default for TapOptions {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(5),
            settle: true,
            stable: Duration::from_millis(180),
            settle_timeout: Duration::from_secs(2),
            until: None,
        }
    }
}
fn valid(x: f64) -> bool {
    x.is_finite() && x >= 0.
}
fn rounded(x: f64) -> f64 {
    (x + 0.5).floor() + 0.0
}

impl Device {
    async fn event_snapshot(
        &mut self,
        stable: Duration,
        left: Duration,
        change: bool,
    ) -> Option<(Snapshot, bool)> {
        let start = Instant::now();
        let cmd = format!(
            "settle {} {} {}",
            stable.as_millis(),
            left.as_millis(),
            u8::from(change)
        );
        let bytes = self
            .server
            .command(&cmd, left.saturating_add(Duration::from_secs(5)))
            .await
            .ok()?;
        let text = std::str::from_utf8(&bytes).ok()?;
        let (state, xml) = text.split_once('\n')?;
        if !matches!(state, "idle" | "busy")
            || !xml.contains("<hierarchy")
            || !xml.ends_with("</hierarchy>")
        {
            return None;
        }
        Some((
            self.observe_xml(xml, "server", start, false),
            state == "idle",
        ))
    }

    pub async fn wait_idle(
        &mut self,
        stable: Duration,
        timeout: Duration,
        until: Option<&Value>,
    ) -> Result<Snapshot> {
        validate_destination(until)?;
        let start = Instant::now();
        let mut events = self.ready;
        let mut change = false;
        let mut previous: Option<(String, Instant)> = None;
        loop {
            let left = timeout.saturating_sub(start.elapsed());
            if events && !left.is_zero() {
                if let Some((mut snap, idle)) = self.event_snapshot(stable, left, change).await {
                    let settled = idle && start.elapsed() <= timeout;
                    snap.settled = Some(settled);
                    if let Some(sel) = until {
                        if find_node(&snap.items, sel, false)?.is_none() {
                            if !settled || start.elapsed() >= timeout {
                                return Err(missing(sel, snap, false));
                            }
                            change = true;
                            continue;
                        }
                    }
                    self.last = Some(snap.clone());
                    return Ok(snap);
                }
                events = false;
            }
            let mut snap = self.snapshot(false).await?;
            let absent = if let Some(sel) = until {
                find_node(&snap.items, sel, false)?.is_none()
            } else {
                false
            };
            if absent {
                if start.elapsed() >= timeout {
                    return Err(missing(until.expect("destination checked"), snap, false));
                }
                previous = None;
            } else {
                let settled = match &previous {
                    Some((hash, since)) if *hash == snap.hash => since.elapsed() >= stable,
                    _ => {
                        previous = Some((snap.hash.clone(), Instant::now()));
                        false
                    }
                };
                if settled || start.elapsed() >= timeout {
                    snap.settled = Some(settled);
                    self.last = Some(snap.clone());
                    return Ok(snap);
                }
            }
            sleep(Duration::from_millis(40)).await;
        }
    }

    // Transport is selected before dispatch. A failed mutation never falls through to shell.
    async fn input(&mut self, server: &str, shell: &str, what: &str) -> Result<bool> {
        if self.ensure().await? {
            self.server.command(server, READ).await?;
            Ok(true)
        } else {
            self.run_ok(shell, what).await?;
            Ok(false)
        }
    }

    pub async fn tap(&mut self, sel: &Value, options: TapOptions) -> Result<Value> {
        self.gesture(Gesture::Tap, sel, options).await
    }
    pub async fn gesture(
        &mut self,
        gesture: Gesture,
        sel: &Value,
        options: TapOptions,
    ) -> Result<Value> {
        validate_destination(options.until.as_ref())?;
        if matches!(gesture,Gesture::LongPress(ms) if !valid(ms)) {
            return Err(invalid("invalid duration"));
        }
        let (x, y, label) = self.resolve(sel, options.timeout).await?;
        let point = format!("{} {}", rounded(x), rounded(y));
        let mut result = match gesture {
            Gesture::Tap => {
                let server = self
                    .input(
                        &format!("tap {point}"),
                        &format!("input tap {x} {y}"),
                        "tap",
                    )
                    .await?;
                json!({"tapped":label,"via":if server{"server"}else{"shell"}})
            }
            Gesture::DoubleTap => {
                let shell = format!("input tap {x} {y}");
                if !self.input(&format!("dtap {point}"), &shell, "tap").await? {
                    sleep(Duration::from_millis(90)).await;
                    self.run_ok(&shell, "tap").await?;
                }
                json!({"doubleTapped":label})
            }
            Gesture::LongPress(ms) => {
                self.input(
                    &format!("long {point} {}", rounded(ms)),
                    &format!("input swipe {x} {y} {x} {y} {ms}"),
                    "long_press",
                )
                .await?;
                json!({"longPressed":label})
            }
        };
        if options.settle {
            if !self.ready || options.until.is_none() {
                sleep(Duration::from_millis(80)).await;
            }
            let snap = self
                .wait_idle(
                    options.stable,
                    options.settle_timeout,
                    options.until.as_ref(),
                )
                .await?;
            result["settled"] = json!(snap.settled);
        }
        Ok(result)
    }

    pub async fn swipe(&mut self, x1: f64, y1: f64, x2: f64, y2: f64, ms: f64) -> Result<Value> {
        let args = [x1, y1, x2, y2, ms];
        if !args.into_iter().all(valid) {
            return Err(invalid("invalid swipe coordinate or duration"));
        }
        let line = args.map(|v| rounded(v).to_string()).join(" ");
        self.input(
            &format!("swipe {line}"),
            &format!("input swipe {line}"),
            "swipe",
        )
        .await?;
        Ok(json!({"swiped":[x1,y1,x2,y2]}))
    }
    pub async fn screen_size(&mut self) -> Result<Screen> {
        if let Some(s) = self.last().filter(|s| s.screen.w != 0) {
            return Ok(s.screen);
        }
        fn size(s: &str) -> Option<Screen> {
            let (w, h) = s.split_once('x')?;
            Some(Screen {
                w: w.parse().ok()?,
                h: h.parse().ok()?,
            })
        }
        if self.ensure().await? {
            if let Ok(body) = self.server.command("size", READ).await {
                if let Some(screen) = size(&String::from_utf8_lossy(&body)).filter(|s| s.w > 0) {
                    return Ok(screen);
                }
            }
        }
        let output = self.run("wm size", READ).await?;
        String::from_utf8_lossy(&output.stdout)
            .split_whitespace()
            .rev()
            .find_map(size)
            .ok_or_else(|| invalid("could not read screen size"))
    }
    pub async fn scroll(&mut self, direction: &str, amount: f64) -> Result<Value> {
        if !valid(amount) || !matches!(direction, "up" | "down" | "left" | "right") {
            return Err(invalid("invalid scroll"));
        }
        let screen = self.screen_size().await?;
        let (w, h) = (f64::from(screen.w), f64::from(screen.h));
        let (x, y) = (w / 2., h / 2.);
        let (dx, dy) = (w * amount * 0.4, h * amount * 0.4);
        let [a, b, c, d] = match direction {
            "down" => [x, y + dy, x, y - dy],
            "up" => [x, y - dy, x, y + dy],
            "left" => [x - dx, y, x + dx, y],
            _ => [x + dx, y, x - dx, y],
        };
        self.swipe(a, b, c, d, 300.).await
    }
    pub async fn key(&mut self, name: &Value) -> Result<Value> {
        let code = if let Some(n) = name.as_u64() {
            n.to_string()
        } else {
            let raw = name.as_str().ok_or_else(|| invalid("unknown key"))?;
            match raw.to_ascii_lowercase().as_str() {
                "back" => "4",
                "home" => "3",
                "enter" => "66",
                "tab" => "61",
                "delete" | "backspace" => "67",
                "search" => "84",
                "menu" => "82",
                "recents" => "187",
                "power" => "26",
                "volume_up" => "24",
                "volume_down" => "25",
                "dpad_up" => "19",
                "dpad_down" => "20",
                "dpad_left" => "21",
                "dpad_right" => "22",
                "escape" => "111",
                "wakeup" => "224",
                _ if raw.strip_prefix("KEYCODE_").is_some_and(|s| {
                    !s.is_empty()
                        && s.bytes()
                            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
                }) =>
                {
                    raw
                }
                _ => return Err(invalid("unknown key")),
            }
            .to_owned()
        };
        self.input(
            &format!("key {code}"),
            &format!("input keyevent {code}"),
            "key",
        )
        .await?;
        Ok(json!({"key":name}))
    }
    pub async fn type_text(
        &mut self,
        text: &str,
        into: Option<&Value>,
        submit: bool,
        settle: bool,
    ) -> Result<Value> {
        self.type_with_timeout(text, into, submit, settle, Duration::from_secs(5))
            .await
    }
    pub(crate) async fn type_with_timeout(
        &mut self,
        text: &str,
        into: Option<&Value>,
        submit: bool,
        settle: bool,
        timeout: Duration,
    ) -> Result<Value> {
        if let Some(sel) = into {
            self.tap(
                sel,
                TapOptions {
                    settle: false,
                    timeout,
                    ..Default::default()
                },
            )
            .await?;
            sleep(Duration::from_millis(80)).await;
        }
        let server = self.ensure().await?;
        if server {
            self.server
                .command(&format!("type b64:{}", STANDARD.encode(text)), READ)
                .await?;
        } else {
            if !text.bytes().all(|b| (32..=126).contains(&b)) {
                return Err(invalid("type(): non-ASCII needs the on-device server"));
            }
            let escaped = text.replace(' ', "%s").replace('\'', "'\\''");
            self.run_ok(&format!("input text '{escaped}'"), "type")
                .await?;
        }
        if submit {
            self.key(&json!("enter")).await?;
        }
        let mut result = json!({"typed":format!("{} chars",text.encode_utf16().count()),"via":if server{"server"}else{"shell"}});
        if settle && server {
            let snap = self
                .wait_idle(
                    Duration::from_millis(120),
                    Duration::from_millis(1200),
                    None,
                )
                .await?;
            result["settled"] = json!(snap.settled);
        }
        Ok(result)
    }
}
