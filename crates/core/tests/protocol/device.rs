use super::support::{packet, Exchange, Fake};
use adb_agent_kit::device::{Device, DeviceError, Gesture, Mode, TapOptions};
use serde_json::json;
use std::time::Duration;
fn reply(service: &'static str, body: &str) -> Vec<Exchange> {
    vec![
        ("host:transport:emu-5554", b"OKAY".to_vec()),
        (
            service,
            [
                b"OKAY".to_vec(),
                packet(1, body.as_bytes()),
                packet(3, &[0]),
            ]
            .concat(),
        ),
    ]
}
fn dump(text: &str, enabled: bool) -> Vec<Exchange> {
    reply(
        "shell,v2,raw:uiautomator dump /dev/tty",
        &format!(
            r#"<hierarchy><node bounds="[0,0][100,200]"/><node text="{text}" enabled="{enabled}" bounds="[10,20][20,50]"/></hierarchy>"#
        ),
    )
}
fn device(fake: &Fake) -> Device {
    Device::new(fake.addr.clone(), "emu-5554".into(), Mode::Shell)
}
fn fast() -> TapOptions {
    TapOptions {
        settle: false,
        ..Default::default()
    }
}
#[tokio::test]
async fn refs_require_fresh_identical_attributes() {
    let f = Fake::start(vec![
        dump("Save", true),
        dump("Save", true),
        dump("Save", false),
    ])
    .await;
    let mut d = device(&f);
    assert_eq!(
        d.tap(&json!({"ref":0}), fast()).await.unwrap_err().code(),
        "STALE_REF"
    );
    let mut first = d.snapshot(true).await.unwrap();
    first.items[0].text.clear();
    first.screen.w = 0;
    first.items[0].bounds.x1 = 0;
    let second = d.snapshot(true).await.unwrap();
    assert_eq!(second.items[0].text, "Save");
    assert_eq!(second.screen.w, 100);
    assert_eq!(second.items[0].bounds.x1, 10);
    assert!(second.diff.unwrap().unwrap().same);
    assert_eq!(
        d.tap(&json!({"ref":0}), fast()).await.unwrap_err().code(),
        "STALE_REF"
    );
    assert!(!d.last().unwrap().items[0].enabled);
    d.close().await;
    assert!(d.last().is_none());
    f.verify().await;
}
#[tokio::test]
async fn tap_waits_for_destination_not_just_quiet_source() {
    let f = Fake::start(vec![
        dump("Save", true),
        reply("shell,v2,raw:input tap 15 35", ""),
        dump("Save", true),
        dump("Save", true),
        dump("Done", true),
        dump("Done", true),
    ])
    .await;
    let mut d = device(&f);
    let result = d
        .tap(
            &json!("Save"),
            TapOptions {
                stable: Duration::ZERO,
                until: Some(json!("Done")),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(result["settled"], true);
    assert_eq!(d.last().unwrap().items[0].text, "Done");
    f.verify().await;
}
#[tokio::test]
async fn gone_and_timeout_evidence() {
    let f = Fake::start(vec![
        dump("Banner", true),
        dump("Gone", true),
        dump("Source", true),
    ])
    .await;
    let mut d = device(&f);
    assert!(d
        .wait_for(
            &json!("Banner"),
            Duration::from_secs(1),
            Duration::ZERO,
            true
        )
        .await
        .unwrap()
        .is_none());
    let err = d
        .wait_idle(Duration::ZERO, Duration::ZERO, Some(&json!("Done")))
        .await
        .unwrap_err();
    assert_eq!(err.code(), "ELEMENT_NOT_FOUND");
    let DeviceError::Missing { snapshot, .. } = err else {
        panic!()
    };
    assert_eq!(snapshot.items[0].text, "Source");
    f.verify().await;
}
#[tokio::test]
async fn gestures_keys_and_escaping() {
    let f = Fake::start(vec![
        reply("shell,v2,raw:input swipe 1 2 3 4 300", ""),
        reply("shell,v2,raw:input swipe 5 8 5 8 700", ""),
        reply("shell,v2,raw:input tap 5 8", ""),
        reply("shell,v2,raw:input tap 5 8", ""),
        reply(
            "shell,v2,raw:wm size",
            "Physical size: 222x333\nOverride size: 100x200\n",
        ),
        reply("shell,v2,raw:input swipe 50 140 50 60 300", ""),
        reply("shell,v2,raw:input text 'it'\\''s%sok'", ""),
        reply("shell,v2,raw:input keyevent 66", ""),
    ])
    .await;
    let mut d = device(&f);
    for x in [f64::NAN, f64::INFINITY, -1.] {
        assert!(d.swipe(0., 0., 0., 0., x).await.is_err());
        assert!(d
            .gesture(Gesture::LongPress(x), &json!({"x":1,"y":1}), fast())
            .await
            .is_err());
    }
    for until in [
        json!(""),
        json!({}),
        json!({"ref":1}),
        json!({"id":"ok","index":-1}),
    ] {
        assert!(d
            .tap(
                &json!("Save"),
                TapOptions {
                    until: Some(until),
                    ..fast()
                }
            )
            .await
            .is_err());
    }
    assert!(d.key(&json!("KEYCODE_A;exit")).await.is_err());
    assert!(d.type_text("東京", None, false, false).await.is_err());
    assert!(d.tap(&json!({"x":"1; exit","y":2}), fast()).await.is_err());
    d.swipe(1.1, 2., 3., 4., 300.).await.unwrap();
    let p = json!({"x":5,"y":8});
    d.gesture(Gesture::LongPress(700.), &p, fast())
        .await
        .unwrap();
    d.gesture(Gesture::DoubleTap, &p, fast()).await.unwrap();
    d.scroll("down", 0.5).await.unwrap();
    d.type_text("it's ok", None, true, false).await.unwrap();
    f.verify().await;
}
#[tokio::test]
async fn interrupted_double_tap_does_not_send_second_input() {
    let f = Fake::start(vec![vec![
        ("host:transport:emu-5554", b"OKAY".to_vec()),
        ("shell,v2,raw:input tap 5 8", b"OKAY".to_vec()),
    ]])
    .await;
    let mut d = device(&f);
    assert_eq!(
        d.gesture(Gesture::DoubleTap, &json!({"x":5,"y":8}), fast())
            .await
            .unwrap_err()
            .code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    f.verify().await;
}
#[tokio::test]
async fn connect_filters_offline_and_reports_ambiguity() {
    for (body, code) in [
        ("a\tunauthorized\n", Some("DEVICE_UNAUTHORIZED")),
        ("a\tdevice\nb\tdevice\n", Some("AMBIGUOUS_DEVICE")),
        ("a\toffline\nb\tdevice\n", None),
    ] {
        let f = Fake::start(vec![vec![(
            "host:devices",
            format!("OKAY{:04x}{body}", body.len()).into_bytes(),
        )]])
        .await;
        assert_eq!(
            Device::connect(f.addr.clone(), None, Mode::Shell)
                .await
                .err()
                .map(|e| e.code().to_owned()),
            code.map(str::to_owned)
        );
        f.verify().await;
    }
}

#[tokio::test]
async fn package_and_control_operations_validate_before_transport() {
    let f=Fake::start(vec![
 reply("shell,v2,raw:pm grant com.demo android.permission.CAMERA",""),
 reply("shell,v2,raw:pm revoke com.demo android.permission.CAMERA",""),
 reply("shell,v2,raw:pm clear com.demo","Success"),
 reply("shell,v2,raw:am start -a android.intent.action.VIEW -d 'demo://a'\\''b'",""),
 reply("shell,v2,raw:settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0",""),
 reply("shell,v2,raw:svc power stayon false",""),reply("shell,v2,raw:input keyevent 224",""),
 reply("shell,v2,raw:wm dismiss-keyguard",""),
 reply("shell,v2,raw:settings put system accelerometer_rotation 0; settings put system user_rotation 1",""),
 reply("shell,v2,raw:settings put global policy_control null",""),
 ]).await;
    let mut d = device(&f);
    for pkg in [
        "android",
        "com.android.systemui",
        "com.android.providers.settings",
        "app;exit",
    ] {
        assert!(d.clear(pkg, false).await.is_err());
    }
    for url in ["invalid", "http://a\nb", "demo:\0"] {
        assert!(d.open_url(url).await.is_err());
    }
    assert!(d.launch("x;exit").await.is_err());
    assert!(d.grant("app", "bad permission").await.is_err());
    assert!(d.orientation("unknown").await.is_err());
    d.grant("com.demo", "android.permission.CAMERA")
        .await
        .unwrap();
    d.revoke("com.demo", "android.permission.CAMERA")
        .await
        .unwrap();
    d.clear("com.demo", false).await.unwrap();
    d.open_url("demo://a'b").await.unwrap();
    let opts = json!({"animations":true,"stayAwake":false,"wake":true,"unlock":true,"orientation":"landscape","immersive":false});
    let result = d
        .controls(serde_json::from_value(opts).unwrap())
        .await
        .unwrap();
    assert_eq!(
        result,
        json!({"animations":"off","stayAwake":false,"wake":true,"unlock":true,"orientation":"landscape","immersive":false})
    );
    f.verify().await;
}
#[tokio::test]
async fn interrupted_launch_does_not_inject_another_event() {
    let f=Fake::start(vec![
 reply("shell,v2,raw:cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER com.demo","com.demo/.Main\n"),
 vec![("host:transport:emu-5554",b"OKAY".to_vec()),("shell,v2,raw:am start -W -n 'com.demo/.Main'",b"OKAY".to_vec())]
 ]).await;
    assert_eq!(
        device(&f).launch("com.demo").await.unwrap_err().code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    f.verify().await;
}
#[tokio::test]
async fn command_failure_carries_exit_code() {
    let f = Fake::start(vec![vec![
        ("host:transport:emu-5554", b"OKAY".to_vec()),
        (
            "shell,v2,raw:input keyevent 4",
            [b"OKAY".to_vec(), packet(2, b"denied"), packet(3, &[7])].concat(),
        ),
    ]])
    .await;
    let e = device(&f).key(&json!("back")).await.unwrap_err();
    assert_eq!(e.code(), "COMMAND_FAILED");
    assert!(e.to_string().contains("exit 7"));
    f.verify().await;
}

#[tokio::test]
async fn launch_reuses_then_evicts_a_component_after_explicit_failure() {
    use adb_agent_kit::protocol::AdbAddress;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::{TcpListener, TcpStream},
        time::timeout,
    };
    async fn request(socket: &mut TcpStream) -> String {
        let mut header = [0; 4];
        socket.read_exact(&mut header).await.unwrap();
        let n = usize::from_str_radix(std::str::from_utf8(&header).unwrap(), 16).unwrap();
        let mut data = vec![0; n];
        socket.read_exact(&mut data).await.unwrap();
        socket.write_all(b"OKAY").await.unwrap();
        String::from_utf8(data).unwrap()
    }
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = AdbAddress {
        port: listener.local_addr().unwrap().port(),
        ..Default::default()
    };
    let peer = tokio::spawn(async move {
        let mut log = vec![];
        loop {
            let (mut s, _) = listener.accept().await.unwrap();
            assert_eq!(request(&mut s).await, "host:transport:test");
            let service = request(&mut s).await;
            let cmd = service.strip_prefix("shell,v2,raw:").unwrap();
            let body = if cmd.starts_with("cmd package resolve-activity ") {
                log.push("resolve");
                "com.demo/.Main"
            } else if cmd == "am start -W -n 'com.demo/.Main'" {
                log.push("start");
                if log.len() == 3 {
                    "Error: Activity not started"
                } else {
                    "Status: ok"
                }
            } else if cmd == "monkey -p com.demo -c android.intent.category.LAUNCHER 1" {
                log.push("monkey");
                "Events injected: 1"
            } else if cmd == "uiautomator dump /dev/tty" {
                "<hierarchy></hierarchy>"
            } else if cmd == "input keyevent 4" {
                s.write_all(&packet(3, &[0])).await.unwrap();
                return log;
            } else {
                panic!("unexpected command {cmd}")
            };
            s.write_all(&[packet(1, body.as_bytes()), packet(3, &[0])].concat())
                .await
                .unwrap();
        }
    });
    let mut d = Device::new(addr, "test".into(), Mode::Shell);
    timeout(Duration::from_secs(10), async {
        for _ in 0..3 {
            assert_eq!(d.launch("com.demo").await.unwrap()["settled"], true);
        }
        // End the scripted peer after the final polling interval.
        d.key(&json!("back")).await.unwrap();
        assert_eq!(
            peer.await.unwrap(),
            ["resolve", "start", "start", "monkey", "resolve", "start"]
        );
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn accessible_label_skips_ocr_and_binary_capture_preserves_bytes() {
    let png = b"\x89PNG\r\n\x1a\n\0\xff";
    let f = Fake::start(vec![
        dump("Continue", true),
        vec![
            ("host:transport:emu-5554", b"OKAY".to_vec()),
            (
                "shell,v2,raw:screencap -p",
                [b"OKAY".to_vec(), packet(1, png), packet(3, &[0])].concat(),
            ),
        ],
        reply("shell,v2,raw:screencap -p", "invalid"),
    ])
    .await;
    let mut d = device(&f);
    assert!(d.snapshot_with_ocr(false).await.unwrap().ocr.is_none());
    assert_eq!(d.screenshot(&Default::default()).await.unwrap(), png);
    assert_eq!(
        d.screenshot(&Default::default()).await.unwrap_err().code(),
        "ADB_ERROR"
    );
    f.verify().await;
}

#[tokio::test]
async fn batch_retries_only_reads_and_preserves_failure_screen() {
    use adb_agent_kit::steps::{format_result, run_steps};
    let f = Fake::start(vec![dump("Loading", true), dump("Ready", true)]).await;
    let mut d = device(&f);
    let steps = [
        json!({"action":"assert_text","text":"ready","retries":2}),
        json!({"action":"tap","text":"Ready","retries":1}),
        json!({"action":"back"}),
    ];
    let result = run_steps(&mut d, &steps, true).await.unwrap();
    assert_eq!(result["ok"], false);
    assert_eq!(result["results"].as_array().unwrap().len(), 2);
    assert_eq!(result["results"][0]["ok"], true);
    assert!(format_result(&result).contains("refusing retries on mutating action"));
    assert!(result["screen"].as_str().unwrap().contains("Ready"));
    f.verify().await;
}
#[tokio::test]
async fn batch_continues_and_redacts_private_flow() {
    use adb_agent_kit::steps::{format_result, run_steps};
    let f = Fake::start(vec![
        reply("shell,v2,raw:input text 'secret'", ""),
        dump("secret", true),
    ])
    .await;
    let mut d = device(&f);
    let result = run_steps(
        &mut d,
        &[
            json!({"action":"type","value":"secret"}),
            json!({"action":"invalid"}),
            json!({"action":"observe"}),
        ],
        false,
    )
    .await
    .unwrap();
    assert_eq!(result["results"][2]["ok"], true);
    assert!(!format_result(&result).contains("secret"));
    f.verify().await;
}

mod recording {
    use super::*;
    use adb_agent_kit::replay::{
        format_replay, record_steps, replay_file, replay_steps, ReplayOptions,
    };
    use serde_json::Value;

    fn ui(labels: &[(&str, &str)]) -> Vec<Exchange> {
        let mut xml = String::from("<hierarchy><node bounds=\"[0,0][100,200]\"/>");
        for (i, (text, id)) in labels.iter().enumerate() {
            xml.push_str(&format!(
                r#"<node text="{text}" resource-id="{id}" bounds="[{},20][{},50]"/>"#,
                10 + 40 * i,
                20 + 40 * i
            ));
        }
        xml.push_str("</hierarchy>");
        reply("shell,v2,raw:uiautomator dump /dev/tty", &xml)
    }
    fn recording() -> Value {
        json!({"version":1,"screen":{"w":200,"h":400},"steps":[{"action":"tap","text":"Save","settle":false,"target":{"kind":"main","id":"old:id/save","text":"Save","at":{"x":30,"y":70}}}]})
    }
    fn coordinates() -> ReplayOptions {
        ReplayOptions {
            allow_coordinates: true,
            ..Default::default()
        }
    }
    #[tokio::test]
    async fn record_target_then_heal_renamed_button() {
        let old = || ui(&[("Save", "demo:id/save")]);
        let new = || ui(&[("Submit", "demo:id/save")]);
        let tap = || reply("shell,v2,raw:input tap 15 35", "");
        let f = Fake::start(vec![old(), old(), tap(), new(), new(), tap()]).await;
        let mut d = device(&f);
        let rec = record_steps(
            &mut d,
            &[json!({"action":"tap","text":"Save","settle":false})],
            None,
            false,
        )
        .await
        .unwrap();
        assert_eq!(rec["version"], 1);
        assert_eq!(rec["createdAt"].as_str().unwrap().len(), 24);
        assert_eq!(
            rec["steps"][0]["target"],
            json!({"kind":"main","text":"Save","id":"demo:id/save","cls":"","desc":"","screen":{"w":100,"h":200},"at":{"x":15,"y":35}})
        );
        let result = replay_steps(&mut device(&f), &rec, &Default::default())
            .await
            .unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(
            result["healed"][0]["selector"],
            json!({"id":"demo:id/save"})
        );
        assert!(format_replay(&result).contains("step 1 via selector"));
        f.verify().await;
    }
    #[tokio::test]
    async fn coordinate_fallback_requires_opt_in_and_scales() {
        let f = Fake::start(vec![
            dump("Other", true),
            dump("Other", true),
            reply("shell,v2,raw:input tap 15 35", ""),
        ])
        .await;
        let rec = recording();
        let denied = replay_steps(&mut device(&f), &rec, &Default::default())
            .await
            .unwrap();
        assert_eq!(denied["ok"], false);
        let accepted = replay_steps(&mut device(&f), &rec, &coordinates())
            .await
            .unwrap();
        assert_eq!(accepted["ok"], true);
        assert_eq!(accepted["healed"][0]["at"], json!({"x":15,"y":35}));
        f.verify().await;
    }
    #[tokio::test]
    async fn ambiguous_target_needs_unique_evidence_even_with_coordinate_opt_in() {
        let screen = || ui(&[("Save", "a"), ("Save", "b")]);
        let f = Fake::start(vec![
            screen(),
            screen(),
            screen(),
            reply("shell,v2,raw:input tap 55 35", ""),
        ])
        .await;
        let mut rec = recording();
        rec["steps"][0]["target"]["id"] = json!("missing");
        let first = replay_steps(&mut device(&f), &rec, &coordinates())
            .await
            .unwrap();
        assert_eq!(first["results"][0]["code"], "AMBIGUOUS_SELECTOR");
        rec["steps"][0]["target"]["id"] = json!("b");
        let second = replay_steps(&mut device(&f), &rec, &coordinates())
            .await
            .unwrap();
        assert_eq!(second["ok"], true);
        assert_eq!(second["healed"][0]["selector"], json!({"id":"b"}));
        f.verify().await;
    }
    #[tokio::test]
    async fn failed_destination_wait_cannot_retry_tap() {
        let f = Fake::start(vec![
            dump("Save", true),
            dump("Save", true),
            reply("shell,v2,raw:input tap 15 35", ""),
            dump("Save", true),
        ])
        .await;
        let mut rec = recording();
        rec["steps"][0]["settle"] = json!(true);
        rec["steps"][0]["until"] = json!("Done");
        rec["steps"][0]["settleTimeout"] = json!(0);
        let result = replay_steps(&mut device(&f), &rec, &coordinates())
            .await
            .unwrap();
        assert_eq!(result["ok"], false);
        assert!(result["results"][0]["error"]
            .as_str()
            .unwrap()
            .contains("element not found"));
        f.verify().await;
    }
    #[tokio::test]
    async fn private_recording_roundtrip_and_preflight() {
        let f = Fake::start(vec![
            reply("shell,v2,raw:input text 'secret'", ""),
            reply("shell,v2,raw:input text 'replacement'", ""),
            dump("replacement", true),
        ])
        .await;
        let mut d = device(&f);
        let dir = std::env::temp_dir().join(format!("adbk-rec-{}", getrandom::u64().unwrap()));
        let file = dir.join("flow.json");
        let rec = json!({"steps":[{"action":"key","key":"back"},{"action":"type","value":"{{constructor}}"}]});
        let e = replay_steps(&mut d, &rec, &Default::default())
            .await
            .unwrap_err();
        assert!(e.to_string().contains("missing replay variable"));
        record_steps(
            &mut d,
            &[json!({"action":"type","value":"secret"})],
            Some(&file),
            false,
        )
        .await
        .unwrap();
        let raw = std::fs::read_to_string(&file).unwrap();
        assert!(!raw.contains("secret"));
        assert!(raw.contains("{{input1}}"));
        assert!(!raw.contains("detail"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&file).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        assert!(replay_file(&mut d, &file, &Default::default())
            .await
            .is_err());
        let result = replay_file(
            &mut d,
            &file,
            &ReplayOptions {
                vars: json!({"input1":"replacement"}),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(result["ok"], true);
        assert!(!format_replay(&result).contains("replacement"));
        std::fs::remove_dir_all(dir).unwrap();
        f.verify().await;
    }
}

#[tokio::test]
async fn replay_recording_saved_by_node() {
    use adb_agent_kit::replay::{replay_file, ReplayOptions};
    let f = Fake::start(vec![
        reply("shell,v2,raw:input text 'example'", ""),
        dump("Done", true),
    ])
    .await;
    let opts = ReplayOptions {
        vars: json!({"input1":"example"}),
        ..Default::default()
    };
    let path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/node-recording.json");
    let result = replay_file(&mut device(&f), &path, &opts).await.unwrap();
    assert_eq!(result["ok"], true);
    f.verify().await;
}
