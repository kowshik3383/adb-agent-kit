#![recursion_limit = "256"]

pub mod schema;

use adb_agent_kit::{
    device::{Controls, Device, DeviceError, Mode, Screenshot},
    privacy::{check_paths, paths_disabled},
    protocol::AdbAddress,
    replay::{format_replay, record_steps, replay_steps, ReplayOptions},
    steps::{format_result, run_steps},
};
use base64::Engine;
use serde_json::{json, Value};
use std::{collections::HashMap, path::Path, time::Duration};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader};

pub use schema::{all_tools, validate_tool_call};

fn backend_mode() -> Mode {
    match std::env::var("ADBK_BACKEND").as_deref() {
        Ok("shell") => Mode::Shell,
        Ok("server") => Mode::Server,
        Ok("instrumentation") => Mode::Instrumentation,
        _ => Mode::Auto,
    }
}

fn observe_only() -> bool {
    std::env::var("ADBK_OBSERVE_ONLY").as_deref() == Ok("1")
}

fn ocr_enabled() -> bool {
    std::env::var("ADBK_OCR").as_deref() == Ok("1")
}

fn idle_timeout() -> Option<Duration> {
    let ms = std::env::var("ADBK_IDLE_TIMEOUT_MS")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(300_000);
    (ms > 0).then(|| Duration::from_millis(ms))
}

fn text_result(s: impl Into<String>, is_error: bool) -> Value {
    let mut out = json!({
        "content": [{ "type": "text", "text": s.into() }]
    });
    if is_error {
        out["isError"] = json!(true);
    }
    out
}

fn json_result(v: &Value) -> Value {
    text_result(
        serde_json::to_string_pretty(v).unwrap_or_else(|_| "{}".to_owned()),
        false,
    )
}

fn format_device_err(err: DeviceError) -> Value {
    match &err {
        DeviceError::Missing { snapshot, .. } => {
            text_result(format!("Error: {err}\n\nScreen:\n{}", snapshot.text), true)
        }
        _ => text_result(format!("Error: {err}"), true),
    }
}

struct McpState {
    devices: HashMap<String, Device>,
    observe_only: bool,
}

impl McpState {
    fn new() -> Self {
        Self {
            devices: HashMap::new(),
            observe_only: observe_only(),
        }
    }

    fn visible_tools(&self) -> Vec<Value> {
        let tools = all_tools();
        if self.observe_only {
            tools
                .into_iter()
                .filter(|t| {
                    matches!(
                        t["name"].as_str(),
                        Some("list_devices" | "device_info" | "snapshot")
                    )
                })
                .collect()
        } else {
            tools
        }
    }

    async fn get_device(&mut self, serial: Option<&str>) -> Result<&mut Device, DeviceError> {
        let key = serial.unwrap_or_default().to_owned();
        if !self.devices.contains_key(&key) {
            let addr = AdbAddress::from_env()?;
            let dev = Device::connect(addr, serial, backend_mode()).await?;
            self.devices.insert(key.clone(), dev);
        }
        Ok(self.devices.get_mut(&key).expect("device inserted"))
    }

    async fn close_all(&mut self) {
        let mut devs: Vec<Device> = self.devices.drain().map(|(_, d)| d).collect();
        for d in &mut devs {
            d.close().await;
        }
    }

    async fn call_tool(&mut self, name: &str, raw_args: Option<Value>) -> Value {
        let mut args = raw_args.unwrap_or_else(|| json!({}));
        if self.observe_only && !matches!(name, "list_devices" | "device_info" | "snapshot") {
            return text_result("Error: Observation-only mode", true);
        }
        if let Err(msg) = validate_tool_call(name, &args) {
            return text_result(format!("Error: {msg}"), true);
        }
        if check_paths(&args, paths_disabled()).is_err() {
            return text_result("Error: File paths disabled by host", true);
        }
        if name == "snapshot" && args["ocr"] == true && !ocr_enabled() {
            return text_result("Error: OCR disabled by host", true);
        }

        if name == "list_devices" {
            return match AdbAddress::from_env() {
                Ok(addr) => match addr.list_devices().await {
                    Ok(devs) => {
                        if devs.is_empty() {
                            text_result(
                                "No devices. Start an emulator or connect a phone with USB debugging on.",
                                false,
                            )
                        } else {
                            let lines: Vec<String> = devs
                                .iter()
                                .map(|d| format!("{}\t{}", d.serial, d.state))
                                .collect();
                            text_result(lines.join("\n"), false)
                        }
                    }
                    Err(e) => text_result(format!("Error: {e}"), true),
                },
                Err(e) => text_result(format!("Error: {e}"), true),
            };
        }

        if name == "replay" {
            if let Some(path) = args.get("path").and_then(Value::as_str).map(str::to_owned) {
                let raw = match tokio::fs::read_to_string(&path).await {
                    Ok(s) => s,
                    Err(_) => return text_result("Error: invalid recording file", true),
                };
                let recording: Value = match serde_json::from_str(&raw) {
                    Ok(v) => v,
                    Err(_) => return text_result("Error: invalid recording file", true),
                };
                if let Some(obj) = args.as_object_mut() {
                    obj.remove("path");
                    obj.insert("recording".to_owned(), recording);
                }
                if let Err(msg) = validate_tool_call(name, &args) {
                    return text_result(format!("Error: {msg}"), true);
                }
                if check_paths(&args, paths_disabled()).is_err() {
                    return text_result("Error: File paths disabled by host", true);
                }
            }
        }

        let serial = args
            .get("serial")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let dev = match self.get_device(serial.as_deref()).await {
            Ok(d) => d,
            Err(e) => return format_device_err(e),
        };

        match name {
            "snapshot" => {
                let diff = args["diff"] == true;
                let ocr = args["ocr"] == true;
                let res = if ocr {
                    dev.snapshot_with_ocr(diff).await
                } else {
                    dev.snapshot(diff).await
                };
                match res {
                    Ok(snap) => {
                        let mut out = snap.text;
                        if let Some(Some(d)) = snap.diff {
                            out.push_str("\n\nChange:\n");
                            out.push_str(&d.format(40));
                        }
                        text_result(out, false)
                    }
                    Err(e) => format_device_err(e),
                }
            }
            "act" => {
                let steps = args["steps"].as_array().cloned().unwrap_or_default();
                match run_steps(dev, &steps, true).await {
                    Ok(res) => {
                        let ok = res["ok"] == true;
                        text_result(format_result(&res), !ok)
                    }
                    Err(e) => format_device_err(e),
                }
            }
            "screenshot" => {
                let opts: Screenshot = match serde_json::from_value(args.clone()) {
                    Ok(o) => o,
                    Err(e) => return text_result(format!("Error: {e}"), true),
                };
                let mime = match opts.format {
                    adb_agent_kit::device::ImageFormat::Jpeg => "image/jpeg",
                    adb_agent_kit::device::ImageFormat::Png => "image/png",
                };
                match dev.screenshot(&opts).await {
                    Ok(bytes) => {
                        let data = base64::engine::general_purpose::STANDARD.encode(&bytes);
                        json!({
                            "content": [{
                                "type": "image",
                                "data": data,
                                "mimeType": mime
                            }]
                        })
                    }
                    Err(e) => format_device_err(e),
                }
            }
            "device_info" => match dev.device_info().await {
                Ok(info) => json_result(&info),
                Err(e) => format_device_err(e),
            },
            "controls" => {
                let opts: Controls = match serde_json::from_value(args.clone()) {
                    Ok(c) => c,
                    Err(e) => return text_result(format!("Error: {e}"), true),
                };
                match dev.controls(opts).await {
                    Ok(res) => json_result(&res),
                    Err(e) => format_device_err(e),
                }
            }
            "record" => {
                let Some(path) = args["path"].as_str() else {
                    return text_result("Error: record needs path", true);
                };
                let steps = args["steps"].as_array().cloned().unwrap_or_default();
                match record_steps(dev, &steps, Some(Path::new(path)), true).await {
                    Ok(rec) => {
                        let count = rec["steps"].as_array().map_or(0, Vec::len);
                        let suffix = if rec["ok"] == true {
                            ""
                        } else {
                            " (some steps failed)"
                        };
                        text_result(format!("Recorded {count} steps to {path}{suffix}"), false)
                    }
                    Err(e) => format_device_err(e),
                }
            }
            "replay" => {
                let opts = ReplayOptions {
                    heal: args.get("heal").and_then(Value::as_bool).unwrap_or(true),
                    allow_coordinates: args.get("allowCoordinates").and_then(Value::as_bool)
                        == Some(true),
                    stop_on_error: args
                        .get("stopOnError")
                        .and_then(Value::as_bool)
                        .unwrap_or(true),
                    vars: args.get("vars").cloned().unwrap_or_else(|| json!({})),
                };
                match replay_steps(dev, &args["recording"], &opts).await {
                    Ok(res) => {
                        let ok = res["ok"] == true;
                        text_result(format_replay(&res), !ok)
                    }
                    Err(e) => format_device_err(e),
                }
            }
            _ => text_result(format!("unknown tool {name}"), true),
        }
    }

    async fn handle_line(&mut self, line: &str) -> Option<Value> {
        if line.trim().is_empty() {
            return None;
        }
        let msg: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => {
                return Some(json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": "parse error" }
                }));
            }
        };
        let Some(obj) = msg.as_object() else {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": null,
                "error": { "code": -32600, "message": "invalid request" }
            }));
        };
        let Some(id) = obj.get("id").cloned() else {
            return None; // notification
        };
        let method = obj.get("method").and_then(Value::as_str).unwrap_or("");
        let params = obj.get("params");

        let response = match method {
            "initialize" => {
                let proto = params
                    .and_then(|p| p.get("protocolVersion"))
                    .and_then(Value::as_str)
                    .unwrap_or("2024-11-05");
                json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": proto,
                        "capabilities": { "tools": {} },
                        "serverInfo": {
                            "name": "adb-agent-kit",
                            "version": env!("CARGO_PKG_VERSION")
                        }
                    }
                })
            }
            "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            "tools/list" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": self.visible_tools() }
            }),
            "tools/call" => {
                let name = params
                    .and_then(|p| p.get("name"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let args = params.and_then(|p| p.get("arguments")).cloned();
                let res = self.call_tool(name, args).await;
                json!({ "jsonrpc": "2.0", "id": id, "result": res })
            }
            _ => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("method not found: {method}") }
            }),
        };
        Some(response)
    }
}

pub async fn serve<R, W>(reader: R, mut writer: W) -> std::io::Result<()>
where
    R: AsyncBufRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut lines = reader.lines();
    let mut state = McpState::new();
    let idle = idle_timeout();

    loop {
        let next = if !state.devices.is_empty() {
            if let Some(dur) = idle {
                tokio::select! {
                    line = lines.next_line() => line?,
                    _ = tokio::time::sleep(dur) => {
                        state.close_all().await;
                        continue;
                    }
                }
            } else {
                lines.next_line().await?
            }
        } else {
            lines.next_line().await?
        };

        let Some(line) = next else {
            break;
        };

        if let Some(resp) = state.handle_line(&line).await {
            let encoded = serde_json::to_string(&resp)?;
            writer.write_all(encoded.as_bytes()).await?;
            writer.write_all(b"\n").await?;
            writer.flush().await?;
        }
    }

    state.close_all().await;
    Ok(())
}

pub async fn serve_stdio() -> std::io::Result<()> {
    let stdin = BufReader::new(tokio::io::stdin());
    let stdout = tokio::io::stdout();
    serve(stdin, stdout).await
}
