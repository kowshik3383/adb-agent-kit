//! Benchmark runner matching bench/bench.js.
//! Run with: cargo run --release --example bench -- [--serial <id>] [--iters 6] [--backend auto] [--json bench/bench-after-rust.json]
use adb_agent_kit::{
    device::{Device, ImageFormat, Mode, Screenshot, TapOptions},
    metrics::summarize,
    protocol::AdbAddress,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    path::Path,
    time::{Duration, Instant},
};
use tokio::time::sleep;

fn opt(args: &[String], name: &str, default: &str) -> String {
    let flag = format!("--{name}");
    args.iter()
        .position(|a| a == &flag)
        .and_then(|i| args.get(i + 1))
        .map(String::as_str)
        .unwrap_or(default)
        .to_owned()
}

fn round1(ms: f64) -> f64 {
    (ms * 10.0).round() / 10.0
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let serial = opt(&args, "serial", "");
    let iters: usize = opt(&args, "iters", "6").parse().unwrap_or(6);
    let backend = match opt(&args, "backend", "auto").as_str() {
        "shell" => Mode::Shell,
        "server" => Mode::Server,
        "instrumentation" => Mode::Instrumentation,
        _ => Mode::Auto,
    };
    let out_path = opt(&args, "json", "bench/bench-after-rust.json");

    let addr = AdbAddress::from_env()?;
    let serial_opt = (!serial.is_empty()).then_some(serial.as_str());
    let mut d = Device::connect(addr, serial_opt, backend).await?;

    d.animations(true).await?;
    d.launch("com.android.settings").await?;
    sleep(Duration::from_millis(400)).await;
    d.snapshot(false).await?;
    let info = d.device_info().await?;

    let mut samples: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut rec = |op: &str, ms: f64| {
        samples.entry(op.to_owned()).or_default().push(round1(ms));
    };

    for i in 0..=iters {
        let t = Instant::now();
        d.snapshot(false).await?;
        if i > 0 {
            rec("snapshot", t.elapsed().as_secs_f64() * 1000.0);
        }
    }

    for i in 0..=iters {
        d.key(&json!("home")).await?;
        sleep(Duration::from_millis(250)).await;
        let t = Instant::now();
        d.launch("com.android.settings").await?;
        if i > 0 {
            rec("launch", t.elapsed().as_secs_f64() * 1000.0);
        }
        sleep(Duration::from_millis(250)).await;
    }

    for i in 0..=iters {
        let t = Instant::now();
        d.tap(&json!({"text": "Wi-Fi"}), TapOptions::default())
            .await?;
        if i > 0 {
            rec("tap", t.elapsed().as_secs_f64() * 1000.0);
        }
        d.key(&json!("back")).await?;
        sleep(Duration::from_millis(300)).await;
    }

    d.open_url("https://example.com").await?;
    sleep(Duration::from_millis(1200)).await;
    let url_bar = json!({"id": "url_bar"});
    d.tap(
        &url_bar,
        TapOptions {
            settle: false,
            ..TapOptions::default()
        },
    )
    .await?;
    for i in 0..=iters {
        let t = Instant::now();
        d.type_text("bench", None, false, false).await?;
        if i > 0 {
            rec("type", t.elapsed().as_secs_f64() * 1000.0);
        }
        d.key(&json!("escape")).await?;
        sleep(Duration::from_millis(100)).await;
        d.tap(
            &url_bar,
            TapOptions {
                settle: false,
                ..TapOptions::default()
            },
        )
        .await?;
    }

    for i in 0..=iters {
        let t = Instant::now();
        d.screenshot(&Screenshot::default()).await?;
        if i > 0 {
            rec("screenshot", t.elapsed().as_secs_f64() * 1000.0);
        }
    }

    for i in 0..=iters {
        let t = Instant::now();
        d.screenshot(&Screenshot {
            format: ImageFormat::Jpeg,
            max_width: 360.0,
            quality: 70.0,
            path: None,
        })
        .await?;
        if i > 0 {
            rec("screenshot_jpeg_360", t.elapsed().as_secs_f64() * 1000.0);
        }
    }

    let summary = summarize(&samples);
    let out: Value = json!({
        "env": {
            "host": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "device": format!("{} {}", info["manufacturer"].as_str().unwrap_or(""), info["model"].as_str().unwrap_or("")),
            "android": format!("{} (SDK {})", info["android"].as_str().unwrap_or(""), info["sdk"]),
            "resolution": format!("{}x{}", info["screen"]["w"], info["screen"]["h"]),
            "backend": info["backend"],
            "persistent": info["persistent"],
            "note": "v0.3.0 Rust host; same scenarios as bench-before.json",
        },
        "iters": iters,
        "samples": samples,
        "summary": summary,
    });

    println!(
        "{}",
        serde_json::to_string_pretty(&out["summary"]).unwrap_or_else(|_| "{}".to_owned())
    );
    if let Some(parent) = Path::new(&out_path).parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&out_path, serde_json::to_string_pretty(&out)?)?;
    d.close().await;
    Ok(())
}
