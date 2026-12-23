mod support;
use adb_agent_kit::protocol::{AdbAddress, DeviceInfo, ShellOptions, ShellOutput};
use std::time::Duration;
use support::{packet, shell, Fake};

#[tokio::test]
async fn devices() {
    let body = "a\tdevice\nb\tunauthorized\n";
    let f = Fake::start(vec![vec![(
        "host:devices",
        format!("OKAY{:04x}{body}", body.len()).into_bytes(),
    )]])
    .await;
    assert_eq!(
        f.addr.list_devices().await.unwrap(),
        [
            DeviceInfo {
                serial: "a".into(),
                state: "device".into()
            },
            DeviceInfo {
                serial: "b".into(),
                state: "unauthorized".into()
            }
        ]
    );
    f.verify().await;
}
async fn run(f: &Fake) -> Result<ShellOutput, adb_agent_kit::protocol::AdbError> {
    f.addr
        .run_shell("emu-5554", "x", ShellOptions::default())
        .await
}
#[tokio::test]
async fn separates_streams_and_exit() {
    let f = Fake::start(vec![shell(
        [
            b"OKAY".to_vec(),
            packet(1, b"out"),
            packet(2, b"boom"),
            packet(3, &[3]),
        ]
        .concat(),
    )])
    .await;
    assert_eq!(
        run(&f).await.unwrap(),
        ShellOutput {
            stdout: b"out".to_vec(),
            stderr: b"boom".to_vec(),
            code: Some(3),
            used_v2: true
        }
    );
    f.verify().await;
}
#[tokio::test]
async fn binary_and_wide_exit() {
    let png = b"\x89PNG\r\n\x1a\n\0\xff";
    let f = Fake::start(vec![shell(
        [
            b"OKAY".to_vec(),
            packet(1, png),
            packet(3, &257u32.to_le_bytes()),
        ]
        .concat(),
    )])
    .await;
    let out = run(&f).await.unwrap();
    assert_eq!(out.stdout, png);
    assert_eq!(out.code, Some(257));
    f.verify().await;
}
#[tokio::test]
async fn only_service_rejection_falls_back() {
    let f = Fake::start(vec![
        shell(b"FAIL000funknown service".to_vec()),
        vec![
            ("host:transport:emu-5554", b"OKAY".to_vec()),
            ("exec:x", b"OKAYlegacy".to_vec()),
        ],
    ])
    .await;
    let out = run(&f).await.unwrap();
    assert!(!out.used_v2);
    assert_eq!(out.code, None);
    assert_eq!(out.stdout, b"legacy");
    f.verify().await;
}
#[tokio::test]
async fn missing_device() {
    let f = Fake::start(vec![vec![(
        "host:transport:emu-5554",
        b"FAIL0009not found".to_vec(),
    )]])
    .await;
    assert_eq!(run(&f).await.unwrap_err().to_string(), "not found");
    f.verify().await;
}
#[tokio::test]
async fn unreachable() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = AdbAddress {
        port: listener.local_addr().unwrap().port(),
        ..Default::default()
    };
    drop(listener);
    assert!(addr
        .list_devices()
        .await
        .unwrap_err()
        .to_string()
        .contains("adb start-server"));
}
#[tokio::test]
async fn no_retry_after_lost_ack_or_invalid_exit() {
    for reply in [
        vec![],
        [b"OKAY".to_vec(), packet(1, b"partial")].concat(),
        [b"OKAY".to_vec(), packet(3, &[])].concat(),
        b"OKAY\x01\xff\xff\xff\xff".to_vec(),
    ] {
        let f = Fake::start(vec![shell(reply)]).await;
        assert_eq!(run(&f).await.unwrap_err().code(), "COMMAND_OUTCOME_UNKNOWN");
        f.verify().await;
    }
}
#[tokio::test]
async fn deadline_closes_stalled_connection() {
    use tokio::io::AsyncReadExt;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = AdbAddress {
        port: listener.local_addr().unwrap().port(),
        ..Default::default()
    };
    let task = tokio::spawn(async move {
        let (mut s, _) = listener.accept().await.unwrap();
        let mut data = vec![];
        s.read_to_end(&mut data).await.unwrap();
        assert_eq!(data, b"000chost:version");
    });
    assert_eq!(
        addr.host_query("host:version", Duration::from_millis(150))
            .await
            .unwrap_err()
            .code(),
        "TIMEOUT"
    );
    tokio::time::timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap();
}
#[path = "protocol/device.rs"]
mod device;
#[path = "protocol/session.rs"]
mod session;
#[path = "protocol/transfer.rs"]
mod transfer;
