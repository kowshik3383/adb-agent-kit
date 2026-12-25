use adb_agent_kit::{
    device::Mode,
    platform::{create_platform, IosPlatform, PlatformError},
    protocol::AdbAddress,
};

#[tokio::test]
async fn ios_is_explicit_stub_and_unknown_platform_errors() {
    let caps = IosPlatform::capabilities();
    assert!(caps.stub);
    assert!(!caps.snapshot);
    assert!(!caps.tap);
    assert!(!caps.multi_device);

    let err = IosPlatform::connect().await.err().unwrap();
    assert!(matches!(err, PlatformError::Unsupported(_)));
    assert!(err.to_string().contains("iOS is not implemented yet"));

    let addr = AdbAddress::parse("127.0.0.1", 5037);
    let err2 = create_platform("ios", addr.clone(), None, Mode::Auto)
        .await
        .err()
        .unwrap();
    assert!(err2.to_string().contains("iOS is not implemented yet"));

    let err3 = create_platform("windows", addr, None, Mode::Auto)
        .await
        .err()
        .unwrap();
    assert!(err3.to_string().contains("unknown platform: windows"));
}
