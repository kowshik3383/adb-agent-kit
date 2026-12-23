use super::{packet, AdbAddress, Duration, Fake};
use adb_agent_kit::protocol::ShellSession;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
};

async fn daemon() -> (ShellSession, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = AdbAddress {
        port: listener.local_addr().unwrap().port(),
        ..Default::default()
    };
    (
        ShellSession::new(addr, "emu-5554", Duration::from_secs(2)),
        listener,
    )
}
async fn script(s: &mut TcpStream, cmd: &str) -> String {
    assert_eq!(s.read_u8().await.unwrap(), 0);
    let len = s.read_u32_le().await.unwrap();
    let mut data = vec![0; len as usize];
    s.read_exact(&mut data).await.unwrap();
    let text = String::from_utf8(data).unwrap();
    let id = text
        .strip_prefix("printf '%s\\n' '")
        .unwrap()
        .split_once("B'")
        .unwrap()
        .0;
    assert_eq!(id.len(), 20);
    assert_eq!(
        text,
        format!("printf '%s\\n' '{id}B'\n(\n{cmd}\n)\nprintf '%s\\n' \"{id}E:$?\"\n")
    );
    id.to_owned()
}
async fn respond(s: &mut TcpStream, cmd: &str, body: &str, status: &str) {
    let id = script(s, cmd).await;
    let data = [
        packet(2, b"warning"),
        packet(1, format!("noise{id}B\r\n{body}\r\n{id}E").as_bytes()),
        packet(1, format!(":{status}").as_bytes()),
        packet(1, b"\n"),
    ]
    .concat();
    s.write_all(&data).await.unwrap();
}
async fn accept(listener: &TcpListener) -> TcpStream {
    let (mut s, _) = timeout(Duration::from_secs(3), listener.accept())
        .await
        .unwrap()
        .unwrap();
    for service in ["host:transport:emu-5554", "shell,v2,raw:sh"] {
        let mut buf = vec![0; 4 + service.len()];
        s.read_exact(&mut buf).await.unwrap();
        assert_eq!(buf, format!("{:04x}{service}", service.len()).as_bytes());
        s.write_all(b"OKAY").await.unwrap();
    }
    respond(&mut s, "true", "", "0").await;
    s
}
#[tokio::test]
async fn concurrent_commands_reuse_socket_and_wait_for_complete_marker() {
    let (session, listener) = daemon().await;
    let peer = tokio::spawn(async move {
        let mut s = accept(&listener).await;
        respond(&mut s, "split", "résultat", "17").await;
        respond(&mut s, "true", "", "0").await;
        assert_eq!(s.read(&mut [0]).await.unwrap(), 0);
    });
    session.open().await.unwrap();
    let (first, second) = tokio::join!(biased;session.exec("split"),session.exec("true"));
    let first = first.unwrap();
    assert_eq!(first.code, Some(17));
    assert_eq!(first.stdout, "résultat".as_bytes());
    assert_eq!(first.stderr, b"warning");
    assert_eq!(second.unwrap().code, Some(0));
    session.close().await;
    peer.await.unwrap();
}
#[tokio::test]
async fn lost_tap_never_replayed() {
    let (session, listener) = daemon().await;
    let peer = tokio::spawn(async move {
        let mut s = accept(&listener).await;
        script(&mut s, "input tap 10 20").await;
        drop(s);
        let mut s = accept(&listener).await;
        respond(&mut s, "echo ok", "ok", "0").await;
    });
    assert_eq!(
        session.exec("input tap 10 20").await.unwrap_err().code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    assert_eq!(session.exec("echo ok").await.unwrap().stdout, b"ok");
    peer.await.unwrap();
}
#[tokio::test]
async fn idle_disconnect_reopens_before_dispatch() {
    let (session, listener) = daemon().await;
    let peer = tokio::spawn(async move {
        let mut s = accept(&listener).await;
        respond(&mut s, "echo old", "old", "0").await;
        drop(s);
        listener
    });
    assert_eq!(session.exec("echo old").await.unwrap().stdout, b"old");
    let listener = peer.await.unwrap();
    tokio::time::sleep(Duration::from_millis(30)).await;
    let peer = tokio::spawn(async move {
        let mut s = accept(&listener).await;
        respond(&mut s, "echo new", "new", "0").await;
    });
    assert_eq!(session.exec("echo new").await.unwrap().stdout, b"new");
    peer.await.unwrap();
}
#[tokio::test]
async fn invalid_marker_and_timeout_discard_stream() {
    let (session, listener) = daemon().await;
    let peer = tokio::spawn(async move {
        let mut s = accept(&listener).await;
        respond(&mut s, "first", "", "oops").await;
        let mut s = accept(&listener).await;
        script(&mut s, "second").await;
        assert_eq!(s.read(&mut [0]).await.unwrap(), 0);
    });
    assert_eq!(
        session.exec("first").await.unwrap_err().code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    assert_eq!(
        session
            .exec_with_timeout("second", Duration::from_millis(150))
            .await
            .unwrap_err()
            .code(),
        "COMMAND_OUTCOME_UNKNOWN"
    );
    peer.await.unwrap();
}
#[tokio::test]
async fn unsupported_shell_is_pre_dispatch_error() {
    let f = Fake::start(vec![vec![
        ("host:transport-any", b"OKAY".to_vec()),
        ("shell,v2,raw:sh", b"FAIL000funknown service".to_vec()),
    ]])
    .await;
    let session = ShellSession::new(f.addr.clone(), "", Duration::from_secs(2));
    assert_eq!(
        session.exec("tap").await.unwrap_err().code(),
        "SHELL_SESSION_ERROR"
    );
    f.verify().await;
}
