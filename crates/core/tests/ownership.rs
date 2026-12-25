use adb_agent_kit::protocol::{ownership::Ownership, AdbAddress};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};
async fn request(s: &mut TcpStream) -> String {
    let mut h = [0; 4];
    s.read_exact(&mut h).await.unwrap();
    let n = usize::from_str_radix(std::str::from_utf8(&h).unwrap(), 16).unwrap();
    let mut buf = vec![0; n];
    s.read_exact(&mut buf).await.unwrap();
    s.write_all(b"OKAY").await.unwrap();
    String::from_utf8(buf).unwrap()
}
#[tokio::test]
async fn busy_retry_only_on_reconnect_and_release() {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = AdbAddress {
        port: l.local_addr().unwrap().port(),
        ..Default::default()
    };
    let task = tokio::spawn(async move {
        for status in b"BBBBBBXBA" {
            let (mut s, _) = l.accept().await.unwrap();
            assert_eq!(request(&mut s).await, "host:transport:x");
            let script = request(&mut s).await;
            assert!(script.starts_with("shell,v2,raw:\nowner="));
            s.write_all(&[1, 1, 0, 0, 0, *status]).await.unwrap();
            if *status == b'A' {
                let mut buf = [0; 6];
                s.read_exact(&mut buf).await.unwrap();
                assert_eq!(buf, [0, 1, 0, 0, 0, 10]);
            }
        }
    });
    for retry in [false, true] {
        assert_eq!(
            Ownership::acquire(&addr, "x", retry)
                .await
                .err()
                .unwrap()
                .code(),
            "SERVER_BUSY"
        );
    }
    assert_eq!(
        Ownership::acquire(&addr, "x", true)
            .await
            .err()
            .unwrap()
            .code(),
        "ADB_ERROR"
    );
    let owner = Ownership::acquire(&addr, "x", true).await.unwrap();
    assert!(owner.active());
    assert_eq!(
        Ownership::acquire(&addr, "x", false)
            .await
            .err()
            .unwrap()
            .code(),
        "SERVER_BUSY"
    );
    owner.release().await.unwrap();
    task.await.unwrap();
}
