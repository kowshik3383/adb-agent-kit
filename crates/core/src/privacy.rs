//! Private artifacts use a trusted parent directory and an exclusive sibling file.
use serde_json::{json, Value};
#[cfg(unix)]
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::Path,
};

pub fn paths_disabled() -> bool {
    std::env::var("ADBK_DISABLE_FILE_PATHS").as_deref() == Ok("1")
}
pub fn check_paths(value: &Value, disabled: bool) -> io::Result<()> {
    if !disabled {
        return Ok(());
    }
    let has = match value {
        Value::Object(map) => map.iter().any(|(k, v)| {
            k == "path" && !v.is_null()
                || matches!(k.as_str(), "steps" | "recording") && check_paths(v, true).is_err()
        }),
        Value::Array(a) => a.iter().any(|v| check_paths(v, true).is_err()),
        _ => false,
    };
    if has {
        Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "File paths disabled by host",
        ))
    } else {
        Ok(())
    }
}

pub fn write_private(target: &Path, data: &[u8]) -> io::Result<()> {
    if paths_disabled() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "File paths disabled by host",
        ));
    }
    match fs::symlink_metadata(target) {
        Ok(m) if !m.is_file() => return Err(io::Error::other("output must be a regular file")),
        Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
        _ => {}
    }
    let mut nonce = [0; 16];
    getrandom::fill(&mut nonce).map_err(|e| io::Error::other(e.to_string()))?;
    let tmp = target.with_file_name(format!(".adbk-{:032x}", u128::from_be_bytes(nonce)));
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    options.mode(0o600);
    let mut file = options.write(true).create_new(true).open(&tmp)?;
    let result = file.write_all(data);
    drop(file);
    let result = result.and_then(|_| fs::rename(&tmp, target));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

pub fn append_trace(path: &Path, event: &Value) -> io::Result<()> {
    if fs::symlink_metadata(path).is_ok_and(|m| !m.is_file()) {
        return Ok(());
    }
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    options
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let mut file = options.append(true).create(true).open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Ok(());
    }
    #[cfg(unix)]
    if meta.nlink() != 1 || meta.mode() & 0o077 != 0 {
        return Ok(());
    }
    file.write_all(format!("{event}\n").as_bytes())
}

pub fn public_result(result: &Value) -> Value {
    let rows = result["results"].as_array().map_or(&[][..], Vec::as_slice);
    if !rows.iter().any(|r| r["step"]["action"] == "type") {
        return result.clone();
    }
    let results: Vec<_> = rows
        .iter()
        .map(|r| {
            let mut row = json!({"step":{"action":r["step"]["action"]},"ok":r["ok"],"ms":r["ms"]});
            if let Some(code) = r.get("code") {
                row["code"] = code.clone();
            }
            if r["ok"] != true {
                row["error"] = json!(r["code"].as_str().unwrap_or("step failed (private flow)"));
            }
            row
        })
        .collect();
    let healed: Vec<_> = result["healed"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|h| json!({"step":h["step"],"method":h["method"]}))
        .collect();
    json!({"ok":result["ok"],"results":results,"healed":healed})
}

fn scrub(v: &mut Value, inputs: &[(String, String)]) {
    match v {
        Value::String(s) => {
            let mut rest = s.as_str();
            let mut output = String::new();
            while !rest.is_empty() {
                if let Some((key, marker)) = inputs.iter().find(|(key, _)| rest.starts_with(key)) {
                    output.push_str(marker);
                    rest = &rest[key.len()..];
                } else {
                    let ch = rest.chars().next().unwrap();
                    output.push(ch);
                    rest = &rest[ch.len_utf8()..];
                }
            }
            *s = output;
        }
        Value::Array(items) => items.iter_mut().for_each(|v| scrub(v, inputs)),
        Value::Object(map) => map.values_mut().for_each(|v| scrub(v, inputs)),
        _ => {}
    }
}

pub fn stored_recording(recording: &Value) -> Value {
    let mut output = recording.clone();
    let Some(steps) = output["steps"].as_array_mut() else {
        return output;
    };
    let mut inputs = Vec::new();
    for (index, step) in steps.iter_mut().enumerate() {
        let Some(map) = step.as_object_mut() else {
            continue;
        };
        for k in ["error", "screenAtFailure", "detail"] {
            map.shift_remove(k);
        }
        if step["action"] == "type" {
            if let Some(value) = step["value"].as_str().filter(|s| !s.is_empty()) {
                let marker = format!("{{{{input{}}}}}", index + 1);
                inputs.push((value.to_owned(), marker.clone()));
                step["value"] = json!(marker);
            }
        }
    }
    inputs.reverse();
    inputs.sort_by_key(|(s, _)| std::cmp::Reverse(s.len()));
    if !inputs.is_empty() {
        for step in steps {
            for k in ["text", "textContains", "desc", "into", "until", "target"] {
                if let Some(v) = step.get_mut(k) {
                    scrub(v, &inputs);
                }
            }
        }
    }
    output
}
