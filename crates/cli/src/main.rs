use adb_agent_kit::{
    device::{Device, Mode},
    privacy::write_private,
    protocol::AdbAddress,
    replay::{format_replay, replay_steps, ReplayOptions},
    reporter::{to_json_report, to_junit_xml},
    steps::{format_result, run_steps},
};
use serde_json::Value;
use std::{path::Path, process::ExitCode};

const USAGE: &str = "\
adb-agent — Android UI automation CLI

Usage:
  adb-agent devices
  adb-agent info [--serial <id>]
  adb-agent run <flow.json> [--serial <id>] [--json] [--junit <out.xml>] [--allow-coordinates]";

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .map(String::as_str)
}

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first().map(String::as_str) else {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    };

    if matches!(cmd, "--help" | "-h") {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }

    match run_cmd(cmd, &args).await {
        Ok(code) => code,
        Err((code, msg)) => {
            eprintln!("{msg}");
            code
        }
    }
}

async fn run_cmd(cmd: &str, args: &[String]) -> Result<ExitCode, (ExitCode, String)> {
    let fail1 = |e: Box<dyn std::fmt::Display>| (ExitCode::from(1), e.to_string());

    match cmd {
        "devices" => {
            let addr = AdbAddress::from_env().map_err(|e| fail1(Box::new(e)))?;
            let devs = addr.list_devices().await.map_err(|e| fail1(Box::new(e)))?;
            for d in devs {
                println!("{}\t{}", d.serial, d.state);
            }
            Ok(ExitCode::SUCCESS)
        }
        "info" => {
            let addr = AdbAddress::from_env().map_err(|e| fail1(Box::new(e)))?;
            let serial = flag(args, "--serial");
            let mut dev = Device::connect(addr, serial, Mode::Auto)
                .await
                .map_err(|e| fail1(Box::new(e)))?;
            let info = dev.device_info().await;
            dev.close().await;
            let info = info.map_err(|e| fail1(Box::new(e)))?;
            println!(
                "{}",
                serde_json::to_string_pretty(&info).unwrap_or_else(|_| "{}".to_owned())
            );
            Ok(ExitCode::SUCCESS)
        }
        "run" => {
            let Some(file) = args.get(1).map(String::as_str) else {
                return Err((
                    ExitCode::from(2),
                    "Usage: adb-agent run <flow.json> [--serial <id>] [--json] [--junit <out.xml>]"
                        .to_owned(),
                ));
            };
            if file.starts_with("--") {
                return Err((
                    ExitCode::from(2),
                    "Usage: adb-agent run <flow.json> [--serial <id>] [--json] [--junit <out.xml>]"
                        .to_owned(),
                ));
            }
            let raw = std::fs::read_to_string(file).map_err(|e| fail1(Box::new(e)))?;
            let data: Value = serde_json::from_str(&raw).map_err(|e| fail1(Box::new(e)))?;
            let is_steps = data.is_array();
            let has_recording_steps = data.get("steps").and_then(Value::as_array).is_some();
            if !is_steps && !has_recording_steps {
                return Err((
                    ExitCode::from(1),
                    "flow.json must be an array of steps or a recording object { version, steps }"
                        .to_owned(),
                ));
            }

            let addr = AdbAddress::from_env().map_err(|e| fail1(Box::new(e)))?;
            let serial = flag(args, "--serial");
            let mut dev = Device::connect(addr, serial, Mode::Auto)
                .await
                .map_err(|e| fail1(Box::new(e)))?;

            let res = if let Some(steps) = data.as_array() {
                run_steps(&mut dev, steps, true).await
            } else {
                let vars: Value = match std::env::var("ADBK_REPLAY_VARS") {
                    Ok(s) if !s.trim().is_empty() => {
                        serde_json::from_str(&s).map_err(|e| fail1(Box::new(e)))?
                    }
                    _ => serde_json::json!({}),
                };
                let opts = ReplayOptions {
                    allow_coordinates: has_flag(args, "--allow-coordinates"),
                    vars,
                    ..ReplayOptions::default()
                };
                replay_steps(&mut dev, &data, &opts).await
            };
            dev.close().await;
            let res = res.map_err(|e| fail1(Box::new(e)))?;

            if let Some(junit_path) = flag(args, "--junit") {
                write_private(
                    Path::new(junit_path),
                    to_junit_xml(&res, Some(file)).as_bytes(),
                )
                .map_err(|e| fail1(Box::new(e)))?;
            }
            if has_flag(args, "--json") {
                println!("{}", to_json_report(&res));
            } else if is_steps {
                println!("{}", format_result(&res));
            } else {
                println!("{}", format_replay(&res));
            }
            Ok(if res["ok"] == true {
                ExitCode::SUCCESS
            } else {
                ExitCode::from(1)
            })
        }
        other => Err((
            ExitCode::from(2),
            format!("Unknown command: {other}. Run adb-agent --help."),
        )),
    }
}
