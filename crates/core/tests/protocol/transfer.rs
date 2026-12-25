use super::{packet, AdbAddress, Duration, Fake};
use adb_agent_kit::protocol::SERVER_JAR;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

const LIMIT: Duration = Duration::from_secs(3);
#[tokio::test]
async fn forwarding_checks_serial_bind_status() {
    let f = Fake::start(vec![
        vec![(
            "host-serial:x:forward:norebind:tcp:1234;tcp:7474",
            b"OKAYFAIL0004busy".to_vec(),
        )],
        vec![(
            "host-serial:x:forward:tcp:1234;tcp:7474",
            b"OKAYOKAY".to_vec(),
        )],
        vec![("host-serial:x:killforward:tcp:1234", b"OKAYOKAY".to_vec())],
        vec![("host:killforward:tcp:1234", b"OKAY".to_vec())],
        vec![("host-serial:x:forward:tcp:1234;tcp:7474", b"OKAY".to_vec())],
    ])
    .await;
    assert_eq!(
        f.addr
            .forward("x", 1234, 7474, true, LIMIT)
            .await
            .unwrap_err()
            .to_string(),
        "busy"
    );
    f.addr.forward("x", 1234, 7474, false, LIMIT).await.unwrap();
    f.addr.remove_forward("x", 1234, LIMIT).await.unwrap();
    f.addr.remove_forward("", 1234, LIMIT).await.unwrap();
    assert_eq!(
        f.addr
            .forward("x", 1234, 7474, false, LIMIT)
            .await
            .unwrap_err()
            .code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    f.verify().await;
}
async fn expect(s: &mut TcpStream, bytes: &[u8]) {
    let mut buf = vec![0; bytes.len()];
    s.read_exact(&mut buf).await.unwrap();
    assert_eq!(buf, bytes);
}
async fn service(l: &TcpListener, name: &str) -> TcpStream {
    let (mut s, _) = l.accept().await.unwrap();
    for req in ["host:transport:x", name] {
        expect(&mut s, format!("{:04x}{req}", req.len()).as_bytes()).await;
        s.write_all(b"OKAY").await.unwrap();
    }
    s
}
async fn receive(l: &TcpListener, data: &[u8]) -> TcpStream {
    let mut s = service(l, "sync:").await;
    expect(&mut s, b"SEND").await;
    assert_eq!(s.read_u32_le().await.unwrap(), 4);
    expect(&mut s, b"/a'b").await;
    for chunk in data.chunks(65536) {
        expect(&mut s, b"DATA").await;
        assert_eq!(s.read_u32_le().await.unwrap() as usize, chunk.len());
        expect(&mut s, chunk).await;
    }
    expect(&mut s, b"DONE").await;
    assert!(s.read_u32_le().await.unwrap() > 0);
    s
}
async fn endpoint() -> (TcpListener, AdbAddress) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = AdbAddress {
        port: l.local_addr().unwrap().port(),
        ..Default::default()
    };
    (l, addr)
}
#[tokio::test]
async fn jar_and_multiblock_transfer() {
    let (l, addr) = endpoint().await;
    let data = SERVER_JAR.repeat(8);
    assert!(data.len() > 65536);
    let peer = tokio::spawn(async move {
        for bytes in [SERVER_JAR, SERVER_JAR.repeat(8).as_slice()] {
            let mut s = receive(&l, bytes).await;
            s.write_all(b"OKAY\0\0\0\0").await.unwrap();
        }
    });
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/adbk-server.jar");
    let result = addr.push_file("x", path, "/a'b", LIMIT).await.unwrap();
    assert_eq!(result.via, "sync");
    assert_eq!(result.bytes, SERVER_JAR.len());
    let result = addr.push_bytes("x", &data, "/a'b", LIMIT).await.unwrap();
    assert!(result.sync_error.is_none());
    peer.await.unwrap();
}
#[tokio::test]
async fn no_shell_after_lost_done() {
    let (l, addr) = endpoint().await;
    let peer = tokio::spawn(async move {
        drop(receive(&l, b"tap").await);
        assert!(tokio::time::timeout(Duration::from_millis(150), l.accept())
            .await
            .is_err());
    });
    assert_eq!(
        addr.push_bytes("x", b"tap", "/a'b", LIMIT)
            .await
            .unwrap_err()
            .code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    peer.await.unwrap();
}
#[tokio::test]
async fn sync_rejection_uses_quoted_chunked_shell() {
    let (l, addr) = endpoint().await;
    let peer = tokio::spawn(async move {
        let mut s = receive(&l, &[0; 3001]).await;
        s.write_all(b"FAIL\x03\0\0\0old").await.unwrap();
        drop(s);
        let tmp = "'/a'\\''b.b64'";
        for cmd in [
            format!("rm -f {tmp}"),
            format!("printf '%s' '{}' >> {tmp}", "A".repeat(4000)),
            format!("printf '%s' 'AA==' >> {tmp}"),
            format!("base64 -d {tmp} > '/a'\\''b' && rm -f {tmp}"),
        ] {
            let mut s = service(&l, &format!("shell,v2,raw:{cmd}")).await;
            s.write_all(&packet(3, &[0])).await.unwrap();
        }
    });
    let receipt = addr
        .push_bytes("x", &[0; 3001], "/a'b", LIMIT)
        .await
        .unwrap();
    assert_eq!(receipt.via, "shell");
    assert_eq!(receipt.sync_error.as_deref(), Some("push failed: old"));
    peer.await.unwrap();
}
#[tokio::test]
async fn service_rejection_stops_on_shell_error() {
    let target = ("host:transport:x", b"OKAY".to_vec());
    let f = Fake::start(vec![
        vec![target.clone(), ("sync:", b"FAIL0003old".to_vec())],
        vec![
            target,
            (
                "shell,v2,raw:rm -f '/tmp.b64'",
                [b"OKAY".to_vec(), packet(2, b"denied"), packet(3, &[1])].concat(),
            ),
        ],
    ])
    .await;
    assert_eq!(
        f.addr
            .push_bytes("x", b"x", "/tmp", LIMIT)
            .await
            .unwrap_err()
            .to_string(),
        "push failed: denied"
    );
    f.verify().await;
}
