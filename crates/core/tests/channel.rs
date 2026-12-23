use adb_agent_kit::server::Channel;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    time::{timeout, Duration},
};
const LIMIT: Duration = Duration::from_secs(2);
async fn peer(script: Vec<(&'static str, &'static [u8])>) -> (u16, tokio::task::JoinHandle<()>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    let task = tokio::spawn(async move {
        let (mut s, _) = l.accept().await.unwrap();
        s.set_nodelay(true).unwrap();
        for (expected, response) in script {
            let mut buf = vec![0; expected.len()];
            s.read_exact(&mut buf).await.unwrap();
            assert_eq!(buf, expected.as_bytes());
            for bytes in response.chunks(2) {
                s.write_all(bytes).await.unwrap();
                tokio::task::yield_now().await;
            }
        }
        assert_eq!(timeout(LIMIT, s.read(&mut [0])).await.unwrap().unwrap(), 0);
    });
    (port, task)
}
fn handshake() -> Vec<(&'static str, &'static [u8])> {
    vec![
        ("", b"ADBK/1\n"),
        ("secret\n", b"READY\n"),
        ("ping\n", b"OK 4\npong"),
    ]
}
#[tokio::test]
async fn rejects_wrong_banner_before_token() {
    for banner in [b"ADBK/2\n".as_slice(), b"wrong\n"] {
        let (port, task) = peer(vec![("", banner)]).await;
        assert!(Channel::connect(port, "secret").await.is_err());
        task.await.unwrap();
    }
}
#[tokio::test]
async fn requires_ready_and_pong() {
    let mut bad = handshake();
    bad[2].1 = b"OK 4\nnope";
    for script in [
        vec![("", b"ADBK/1\n".as_slice()), ("secret\n", b"DENIED\n")],
        bad,
    ] {
        let (port, task) = peer(script).await;
        assert!(Channel::connect(port, "secret").await.is_err());
        task.await.unwrap();
    }
}
#[tokio::test]
async fn fragmented_binary_frames() {
    let mut script = handshake();
    script.extend([
        ("shot\n", b"OK 5\n\x89PNG\0".as_slice()),
        ("quit\n", b"OK 0\n"),
    ]);
    let (port, task) = peer(script).await;
    let mut c = Channel::connect(port, "secret").await.unwrap();
    assert_eq!(c.command("shot", LIMIT).await.unwrap(), b"\x89PNG\0");
    assert!(c.command("quit", LIMIT).await.unwrap().is_empty());
    drop(c);
    task.await.unwrap();
}
#[tokio::test]
async fn invalid_responses_drop_stream_before_queued_mutation() {
    for reply in [
        b"OK -1\n".as_slice(),
        b"OK 67108865\n",
        b"OK 5\nERR x",
        b"FAIL x\n",
        b"OK 6\nx",
    ] {
        let mut script = handshake();
        script.push(("tap 1 2\n", reply));
        let (port, task) = peer(script).await;
        let mut c = Channel::connect(port, "secret").await.unwrap();
        assert_eq!(
            c.command("tap 1 2", Duration::from_millis(150))
                .await
                .unwrap_err()
                .code(),
            "COMMAND_OUTCOME_UNKNOWN"
        );
        assert!(c.command("tap 2 3", LIMIT).await.is_err());
        task.await.unwrap();
    }
}
