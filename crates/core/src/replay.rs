//! Version 1 recordings. Target recovery happens strictly before input dispatch.
use crate::{
    device::{invalid, Device, DeviceError},
    privacy::{paths_disabled, public_result, stored_recording, write_private},
    protocol::AdbError,
    snapshot::Snapshot,
    steps::{format_rows, fresh, preflight, run_step, selector, SELECTORS},
    ui::{find_matches, find_node, Node},
};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{path::Path, sync::LazyLock, time::Instant};
use time::{macros::format_description, OffsetDateTime};

type Result<T> = std::result::Result<T, DeviceError>;

#[derive(Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct ReplayOptions {
    pub heal: bool,
    pub allow_coordinates: bool,
    pub stop_on_error: bool,
    pub vars: Value,
}
impl Default for ReplayOptions {
    fn default() -> Self {
        Self {
            heal: true,
            allow_coordinates: false,
            stop_on_error: true,
            vars: json!({}),
        }
    }
}

fn aim(step: &Value, into: bool) -> Option<Value> {
    let source = if into { &step["into"] } else { step };
    if let Some(text) = source.as_str() {
        return Some(json!({"text":text}));
    }
    let sel = selector(source, true);
    sel.as_object()
        .is_some_and(|m| !m.is_empty())
        .then_some(sel)
}
async fn recent(device: &mut Device) -> Result<&Snapshot> {
    if !device.last().is_some_and(fresh) {
        device.snapshot(false).await?;
    }
    device.last().ok_or_else(|| invalid("missing snapshot"))
}
fn path_allowed() -> Result<()> {
    if paths_disabled() {
        Err(invalid("File paths disabled by host"))
    } else {
        Ok(())
    }
}

pub async fn record_steps(
    device: &mut Device,
    steps: &[Value],
    file: Option<&Path>,
    stop_on_error: bool,
) -> Result<Value> {
    if let Some(path) = file {
        path_allowed()?;
        if path.as_os_str().is_empty() {
            return Err(invalid("invalid recording path"));
        }
    }
    for step in steps {
        preflight(step)?;
        if !step.is_object() {
            return Err(invalid("invalid recording step"));
        }
    }
    let created = OffsetDateTime::now_utc()
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
        ))
        .map_err(|_| invalid("invalid recording time"))?;
    let mut screen = Value::Null;
    let mut saved = vec![];
    let mut ok = true;
    for original in steps {
        let mut step = original.clone();
        let into = step["action"] == "type" && !step["into"].is_null();
        if let Some(sel) = aim(original, into) {
            let snap = recent(device).await?;
            if screen.is_null() {
                screen = json!(snap.screen);
            }
            if let Some(n) = find_node(&snap.items, &sel, false)? {
                step["target"] = json!({"id":n.id,"text":n.text,"desc":n.desc,"cls":n.cls,"at":{"x":n.cx,"y":n.cy},"screen":snap.screen,"kind":if into{"into"}else{"main"}});
            }
        }
        match run_step(device, original).await {
            Ok(detail) => {
                step["ok"] = json!(true);
                step["detail"] = detail;
            }
            Err(e) => {
                ok = false;
                step["ok"] = json!(false);
                step["error"] = json!(e.to_string());
                if let DeviceError::Missing { snapshot, .. } = &e {
                    step["screenAtFailure"] = json!(snapshot.text);
                } else if e.code() == "ASSERTION_FAILED" {
                    step["screenAtFailure"] = json!(device.last().map(|s| &s.text));
                }
            }
        }
        saved.push(step);
        if !ok && stop_on_error {
            break;
        }
    }
    let rec = json!({"version":1,"createdAt":created,"serial":device.serial,"screen":screen,"steps":saved,"ok":ok});
    if let Some(path) = file {
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(AdbError::Io)?;
        }
        let bytes = serde_json::to_vec_pretty(&stored_recording(&rec))
            .map_err(|_| invalid("invalid recording"))?;
        write_private(path, &bytes).map_err(AdbError::Io)?;
    }
    Ok(rec)
}

fn substitute(value: &mut Value, vars: &Value) -> Result<()> {
    static MARKER: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\{\{([A-Za-z0-9_.-]+)\}\}").unwrap());
    match value {
        Value::String(s) => {
            let mut output = String::new();
            let mut end = 0;
            for cap in MARKER.captures_iter(s) {
                let m = cap.get(0).unwrap();
                let v = vars
                    .get(&cap[1])
                    .ok_or_else(|| invalid(&format!("missing replay variable: {}", m.as_str())))?;
                output.push_str(&s[end..m.start()]);
                if let Some(text) = v.as_str() {
                    output.push_str(text);
                } else {
                    output.push_str(&v.to_string());
                }
                end = m.end();
            }
            if end > 0 {
                output.push_str(&s[end..]);
                *s = output;
            }
        }
        Value::Object(map) => {
            for v in map.values_mut() {
                substitute(v, vars)?;
            }
        }
        Value::Array(array) => {
            for v in array {
                substitute(v, vars)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn candidates(target: &Value) -> Vec<Value> {
    let mut options = Vec::new();
    if let Some(id) = target["id"].as_str().filter(|v| !v.is_empty()) {
        options.push(json!({"id":id}));
        if let Some((_, short)) = id.rsplit_once('/').filter(|(_, s)| !s.is_empty()) {
            options.push(json!({"id":short}));
        }
    }
    if let Some(text) = target["text"].as_str().filter(|v| !v.is_empty()) {
        options.push(json!({"text":text}));
        options.push(json!({"textContains":text}));
    }
    if let Some(desc) = target["desc"].as_str().filter(|v| !v.is_empty()) {
        options.push(json!({"desc":desc}));
    }
    options
}
fn apply(step: &mut Value, into: bool, choice: &Value) {
    if into {
        step["into"] = choice.clone();
        return;
    }
    if let Some(map) = step.as_object_mut() {
        for key in SELECTORS {
            map.shift_remove(key);
        }
        if let Some(fields) = choice.as_object() {
            map.extend(fields.clone());
        }
    }
}
fn unique<'a>(items: &'a [Node], sel: &Value) -> Result<Option<&'a Node>> {
    let found = find_node(items, sel, true)?;
    if found.is_none() && !sel["index"].is_null() {
        let count = find_matches(items, sel)?.len();
        if count > 0 {
            return Err(invalid(&format!(
                "selector index {} is out of range ({count} matches)",
                sel["index"]
            )));
        }
    }
    Ok(found)
}
fn heal(
    step: &mut Value,
    target: &Value,
    snap: &Snapshot,
    screen: &Value,
    coordinates: bool,
) -> Result<Option<Value>> {
    let into = target["kind"] == "into";
    let mut unresolved = None;
    if let Some(original) = aim(step, into) {
        match unique(&snap.items, &original) {
            Ok(Some(_)) => return Ok(None),
            Err(e) => unresolved = Some(e),
            _ => {}
        }
    }
    for choice in candidates(target) {
        match unique(&snap.items, &choice) {
            Ok(Some(node)) => {
                apply(step, into, &choice);
                return Ok(Some(
                    json!({"method":"selector","selector":choice,"matched":node.describe()}),
                ));
            }
            Err(e) => {
                unresolved.get_or_insert(e);
            }
            _ => {}
        }
    }
    if let Some(e) = unresolved {
        return Err(e);
    }
    let base = if target["screen"].is_object() {
        &target["screen"]
    } else {
        screen
    };
    if coordinates && target["at"].is_object() && snap.screen.w > 0 {
        let scale = |axis: &str, dimension: &str, current: i32| -> Result<u32> {
            let old = base[dimension]
                .as_f64()
                .filter(|v| *v > 0.)
                .ok_or_else(|| invalid("invalid recording screen"))?;
            let raw = target["at"][axis]
                .as_f64()
                .filter(|v| *v >= 0.)
                .ok_or_else(|| invalid("invalid recorded coordinates"))?;
            let scaled = (raw * (f64::from(current) / old)).round();
            if !(0.0..=u32::MAX as f64).contains(&scaled) {
                return Err(invalid("invalid scaled coordinates"));
            }
            Ok(scaled as u32)
        };
        let at = json!({"x":scale("x","w",snap.screen.w)?,"y":scale("y","h",snap.screen.h)?});
        apply(step, into, &at);
        return Ok(Some(json!({"method":"coordinates","at":at})));
    }
    Err(invalid("replay target not found; coordinate fallback is disabled (pass allowCoordinates:true to opt in)"))
}

pub async fn replay_file(
    device: &mut Device,
    path: &Path,
    options: &ReplayOptions,
) -> Result<Value> {
    path_allowed()?;
    let data = tokio::fs::read(path).await.map_err(AdbError::Io)?;
    let recording = serde_json::from_slice(&data).map_err(|_| invalid("invalid recording JSON"))?;
    replay_steps(device, &recording, options).await
}

pub async fn replay_steps(
    device: &mut Device,
    recording: &Value,
    options: &ReplayOptions,
) -> Result<Value> {
    preflight(recording)?;
    let mut steps = recording["steps"]
        .as_array()
        .ok_or_else(|| invalid("not a recording: expected { version, steps: [...] }"))?
        .clone();
    // Resolve all variables and file permissions before even the first key event.
    for step in &mut steps {
        if !step.is_object() {
            return Err(invalid("invalid recording step"));
        }
        substitute(step, &options.vars)?;
        preflight(step)?;
    }
    let mut results = vec![];
    let mut healed = vec![];
    let mut ok = true;
    for (i, saved) in steps.iter().enumerate() {
        let mut step = saved.clone();
        let map = step.as_object_mut().unwrap();
        for k in [
            "ok",
            "detail",
            "error",
            "screenAtFailure",
            "target",
            "targetKind",
        ] {
            map.shift_remove(k);
        }
        if options.heal && !saved["target"].is_null() {
            let snap = recent(device).await?;
            match heal(
                &mut step,
                &saved["target"],
                snap,
                &recording["screen"],
                options.allow_coordinates,
            ) {
                Ok(Some(mut h)) => {
                    h["step"] = json!(i);
                    h["action"] = step["action"].clone();
                    healed.push(h);
                }
                Ok(None) => {}
                Err(e) => {
                    ok = false;
                    let mut row = json!({"step":step,"ok":false,"ms":0,"error":e.to_string()});
                    if e.code() != "INVALID_ARGUMENT" {
                        row["code"] = json!(e.code());
                    }
                    results.push(row);
                    if options.stop_on_error {
                        break;
                    }
                    continue;
                }
            }
        }
        let start = Instant::now();
        // Once dispatched, even a failed destination wait must never trigger another attempt.
        match run_step(device, &step).await {
            Ok(detail) => results.push(
                json!({"step":step,"ok":true,"ms":start.elapsed().as_millis(),"detail":detail}),
            ),
            Err(e) => {
                ok = false;
                results.push(json!({"step":step,"ok":false,"ms":start.elapsed().as_millis(),"error":e.to_string()}));
                if options.stop_on_error {
                    break;
                }
            }
        }
        if steps.get(i + 1).is_some_and(|s| !s["target"].is_null()) {
            device.snapshot(false).await?;
        }
    }
    if device.last().is_none() {
        let _ = device.snapshot(false).await;
    }
    Ok(json!({"ok":ok,"healed":healed,"results":results,"screen":device.last().map(|s|&s.text)}))
}

pub fn format_replay(result: &Value) -> String {
    let r = public_result(result);
    let mut out = format_rows(&r, true);
    if let Some(entries) = r["healed"].as_array().filter(|a| !a.is_empty()) {
        out.push_str("\nHealed:");
        for h in entries {
            out.push_str(&format!(
                "\n- step {} via {}",
                h["step"].as_u64().unwrap_or_default().saturating_add(1),
                h["method"].as_str().unwrap_or_default()
            ));
            if !h["selector"].is_null() {
                out.push_str(&format!(" {}", h["selector"]));
            } else if !h["at"].is_null() {
                out.push_str(&format!(" @{},{}", h["at"]["x"], h["at"]["y"]));
            }
        }
    }
    if let Some(screen) = r["screen"].as_str().filter(|s| !s.is_empty()) {
        out.push_str(&format!("\n\nScreen:\n{screen}"));
    }
    out
}
