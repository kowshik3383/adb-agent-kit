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
