//! The action vocabulary shared by scripted runs, recording and replay.
use crate::{
    device::{invalid, Device, DeviceError, Gesture, Screenshot, TapOptions},
    privacy::{check_paths, paths_disabled, public_result},
    snapshot::{Diff, Snapshot},
};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

type Result<T> = std::result::Result<T, DeviceError>;
pub const STEP_ACTIONS: [&str; 20] = [
    "tap",
    "double_tap",
    "long_press",
    "type",
    "key",
    "back",
    "scroll",
    "swipe",
    "launch",
    "open_url",
    "clear",
    "grant",
    "revoke",
    "wait_for",
    "wait_idle",
    "animations",
    "controls",
    "observe",
    "assert_text",
    "screenshot",
];
pub(crate) const SELECTORS: [&str; 8] = [
    "text",
    "textContains",
    "id",
    "desc",
    "index",
    "ref",
    "x",
    "y",
];
pub(crate) fn selector(step: &Value, stable: bool) -> Value {
    let mut out = json!({});
    for key in SELECTORS.iter().take(if stable { 5 } else { 8 }) {
        if !step[*key].is_null() {
            out[*key] = step[*key].clone();
        }
    }
    out
}
fn mutating(action: &str) -> bool {
    !matches!(
        action,
        "wait_for" | "wait_idle" | "observe" | "assert_text" | "screenshot"
    )
}
fn number(v: &Value, default: f64) -> Result<f64> {
    let n = if v.is_null() {
        default
    } else {
        v.as_f64().unwrap_or(f64::NAN)
    };
    if n.is_finite() && n >= 0. {
        Ok(n)
    } else {
        Err(invalid("invalid numeric step argument"))
    }
}
fn duration(v: &Value, default: f64) -> Result<Duration> {
    Duration::try_from_secs_f64(number(v, default)? / 1000.).map_err(|_| invalid("invalid timeout"))
}
pub(crate) fn preflight(input: &Value) -> Result<()> {
    check_paths(input, paths_disabled()).map_err(|_| invalid("File paths disabled by host"))
}
pub(crate) fn fresh(s: &Snapshot) -> bool {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .saturating_sub(s.at)
        < 400
}
fn changed(a: Option<&Snapshot>, b: Option<&Snapshot>) -> Option<String> {
    let (a, b) = (a?, b?);
    (a.hash != b.hash).then(|| Diff::between(a, b, 40).format(40))
}
pub async fn run_step(d: &mut Device, s: &Value) -> Result<Value> {
    preflight(s)?;
    let action = s["action"]
        .as_str()
        .ok_or_else(|| invalid("missing action"))?;
    let optional = |k: &str| s.get(k).filter(|v| !v.is_null());
    let string = |k: &str| {
        s[k].as_str()
            .ok_or_else(|| invalid(&format!("invalid {k}")))
    };
    let timeout = |ms| duration(&s["timeoutMs"], ms);
    let settle = s["settle"] != false;
    match action {
        "tap" | "double_tap" | "long_press" => {
            let mut opts = TapOptions {
                timeout: timeout(5000.)?,
                settle,
                ..Default::default()
            };
            let gesture = match action {
                "tap" => {
                    opts.until = optional("until").cloned();
                    opts.stable = duration(&s["stableMs"], 180.)?;
                    opts.settle_timeout = duration(&s["settleTimeout"], 2000.)?;
                    Gesture::Tap
                }
                "double_tap" => Gesture::DoubleTap,
                _ => Gesture::LongPress(number(&s["ms"], 700.)?),
            };
            d.gesture(gesture, &selector(s, false), opts).await
        }
        "type" => {
            d.type_with_timeout(
                if s["value"].is_null() {
                    ""
                } else {
                    string("value")?
                },
                optional("into"),
                s["submit"] == true,
                settle,
                timeout(5000.)?,
            )
            .await
        }
        "key" => d.key(&s["key"]).await,
        "back" => d.key(&json!("back")).await,
        "scroll" => {
            d.scroll(
                s["direction"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("down"),
                number(&s["amount"], 0.5)?,
            )
            .await
        }
        "swipe" => {
            let arg = |k: &str| number(&s[k], f64::NAN);
            d.swipe(
                arg("x1")?,
                arg("y1")?,
                arg("x2")?,
                arg("y2")?,
                number(&s["ms"], 300.)?,
            )
            .await
        }
        "launch" => d.launch(string("package")?).await,
        "open_url" => d.open_url(string("url")?).await,
        "clear" => d.clear(string("package")?, false).await,
        "grant" => d.grant(string("package")?, string("permission")?).await,
        "revoke" => d.revoke(string("package")?, string("permission")?).await,
        "wait_for" => {
            let gone = s["gone"] == true;
            d.wait_for(
                &selector(s, false),
                timeout(5000.)?,
                Duration::from_millis(150),
                gone,
            )
            .await?;
            Ok(json!({"ok":if gone{"gone"}else{"present"}}))
        }
        "wait_idle" => {
            let snap = d
                .wait_idle(
                    duration(&s["stableMs"], 300.)?,
                    timeout(3000.)?,
                    optional("until"),
                )
                .await?;
            Ok(json!({"settled":snap.settled}))
        }
        "animations" => d.animations(s["off"] != false).await,
        "controls" => {
            d.controls(serde_json::from_value(s.clone()).map_err(|_| invalid("invalid controls"))?)
                .await
        }
        "observe" => {
            let snap = d.snapshot(true).await?;
            Ok(json!({"diff":snap.diff.flatten().map(|v|v.format(40)),"text":snap.text}))
        }
        "assert_text" => {
            let snap = d.snapshot(false).await?;
            let label = optional("text")
                .or_else(|| optional("textContains"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let needle = label.to_lowercase();
            if !snap.items.iter().any(|n| {
                format!("{} {}", n.text, n.desc)
                    .to_lowercase()
                    .contains(&needle)
            }) {
                return Err(DeviceError::Failure {
                    code: "ASSERTION_FAILED",
                    message: format!("assert_text failed: {} not on screen", json!(label)),
                });
            }
            Ok(json!({"asserted":label}))
        }
        "screenshot" => {
            let options: Screenshot = serde_json::from_value(s.clone())
                .map_err(|_| invalid("invalid screenshot options"))?;
            let buf = d.screenshot(&options).await?;
            Ok(json!({"bytes":buf.len(),"format":options.format.name(),"path":options.path}))
        }
        _ => Err(invalid(&format!(
            "unknown action \"{action}\". Known: {}",
            STEP_ACTIONS.join(", ")
        ))),
    }
}
async fn attempt(d: &mut Device, step: &Value, mutation: bool) -> Result<Value> {
    let retries = step["retries"].as_u64().unwrap_or(0).min(4);
    if mutation && retries > 0 {
        return Err(invalid(&format!(
            "refusing retries on mutating action {}",
            step["action"]
        )));
    }
    for i in 0..=retries {
        match run_step(d, step).await {
            Err(_) if i < retries => continue,
            result => return result,
        }
    }
    unreachable!()
}
pub async fn run_steps(d: &mut Device, steps: &[Value], stop_on_error: bool) -> Result<Value> {
    for step in steps {
        preflight(step)?;
    }
    let first = d.last().cloned();
    let mut results = Vec::new();
    let mut ok = true;
    let mut evidence = None;
    for step in steps {
        let action = step["action"].as_str().unwrap_or_default();
        let mutation = mutating(action);
        let before = d.last().cloned();
        let start = Instant::now();
        let result = attempt(d, step, mutation).await;
        let ms = start.elapsed().as_millis();
        match result {
            Ok(detail) => {
                let mut row = json!({"step":step,"ok":true,"ms":ms,"detail":detail});
                if mutation {
                    if let Some(diff) = changed(before.as_ref(), d.last()) {
                        row["diff"] = json!(diff);
                    }
                }
                results.push(row);
            }
            Err(e) => {
                ok = false;
                evidence = match &e {
                    DeviceError::Missing { snapshot, .. } => Some(snapshot.as_ref().clone()),
                    _ => d.last().cloned(),
                };
                results.push(json!({"step":step,"ok":false,"ms":ms,"error":e.to_string()}));
                if stop_on_error {
                    break;
                }
            }
        }
    }
    let mut snap = evidence.or_else(|| d.last().filter(|s| fresh(s)).cloned());
    if snap.is_none() {
        snap = d.snapshot(false).await.ok();
    }
    Ok(
        json!({"ok":ok,"results":results,"screen":snap.as_ref().map(|s|&s.text),"diff":changed(first.as_ref(),snap.as_ref())}),
    )
}

pub(crate) fn format_rows(result: &Value, replay: bool) -> String {
    let mut lines = Vec::new();
    for (i, row) in result["results"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let step = &row["step"];
        let action = step["action"].as_str().unwrap_or_default();
        let args = if replay {
            String::new()
        } else {
            let fields = step
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(k, _)| k.as_str() != "action")
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>();
            format!("{} ", fields.join(" "))
        };
        let outcome = if row["ok"] == true {
            "✓".into()
        } else {
            format!("✗ {}", row["error"].as_str().unwrap_or_default())
        };
        lines.push(format!(
            "{}. {action} {args}{outcome} ({} ms)",
            i + 1,
            row["ms"]
        ));
    }
    format!(
        "{}\n{}",
        if result["ok"] == true { "OK" } else { "FAILED" },
        lines.join("\n")
    )
}
pub fn format_result(result: &Value) -> String {
    let r = public_result(result);
    let mut out = format_rows(&r, false);
    for (key, title) in [("diff", "Change"), ("screen", "Screen")] {
        if let Some(v) = r[key].as_str().filter(|s| !s.is_empty()) {
            out.push_str(&format!("\n\n{title}:\n{v}"));
        }
    }
    out
}
