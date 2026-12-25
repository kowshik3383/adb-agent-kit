use adb_agent_kit::{
    protocol::{ownership::forward_candidates, AdbAddress},
    server::{Backend, OnDeviceServer, Recovery},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::{timeout, Duration},
};
const LIMIT: Duration = Duration::from_secs(5);
async fn request(s: &mut TcpStream) -> String {
    let mut h = [0; 4];
    s.read_exact(&mut h).await.unwrap();
    let n = usize::from_str_radix(std::str::from_utf8(&h).unwrap(), 16).unwrap();
    let mut buf = vec![0; n];
    s.read_exact(&mut buf).await.unwrap();
    String::from_utf8(buf).unwrap()
}
async fn shell(l: &TcpListener, serial: &str) -> (TcpStream, String) {
    let (mut s, _) = l.accept().await.unwrap();
    assert_eq!(request(&mut s).await, format!("host:transport:{serial}"));
    s.write_all(b"OKAY").await.unwrap();
    let cmd = request(&mut s).await;
    s.write_all(b"OKAY").await.unwrap();
    (s, cmd.strip_prefix("shell,v2,raw:").unwrap().to_string())
}
async fn respond(l: &TcpListener, serial: &str, expected: &str, reply: &str) {
    let (mut s, cmd) = shell(l, serial).await;
    assert!(cmd.contains(expected), "{cmd}");
    if cmd.contains("setsid") || cmd.contains("kill ") || cmd.contains("force-stop") {
        assert!(cmd.starts_with("[ -f /data/local/tmp/adbk-server.owner/"));
    }
    s.write_u8(1).await.unwrap();
    s.write_u32_le(reply.len() as u32).await.unwrap();
    s.write_all(reply.as_bytes()).await.unwrap();
    s.write_all(&[3, 1, 0, 0, 0, 0]).await.unwrap();
}
async fn acquire(l: &TcpListener, serial: &str) -> TcpStream {
    let (mut s, cmd) = shell(l, serial).await;
    assert!(cmd.contains("adbk-server.owner"));
    s.write_all(&[1, 1, 0, 0, 0, b'A']).await.unwrap();
    s
}
async fn expect(s: &mut TcpStream, text: &str) {
    let mut buf = vec![0; text.len()];
    s.read_exact(&mut buf).await.unwrap();
    assert_eq!(buf, text.as_bytes());
}
async fn cycle(l: &TcpListener, serial: &str, apk: bool, interrupt: bool) {
    let mut owner = acquire(l, serial).await;
    let cleanup = if apk {
        "am force-stop"
    } else {
        "grep -Fxq 'com.adbk.Server#testServer'"
    };
    if apk {
        respond(
            l,
            serial,
            "pm path io.adbk.instrumentation",
            "package:installed",
        )
        .await;
    } else {
        respond(
            l,
            serial,
            "sha256sum ",
            "1014c2c294764bd30ebb0cc820719f81b89a97fe98f15e7334a7d22cee5a140d",
        )
        .await;
    }
    respond(l, serial, cleanup, "").await;
    respond(
        l,
        serial,
        if apk {
            "setsid am instrument"
        } else {
            "setsid uiautomator runtest"
        },
        "",
    )
    .await;
    respond(
        l,
        serial,
        if apk {
            "run-as io.adbk.instrumentation cat files/adbk-server.port"
        } else {
            "cat /data/local/tmp/adbk-server.port"
        },
        "7474",
    )
    .await;
    respond(l, serial, "adbk-server.token", "secret").await;
    let mut candidates = forward_candidates(serial);
    let first = candidates.next().unwrap();
    let (mut rejected, _) = l.accept().await.unwrap();
    assert_eq!(
        request(&mut rejected).await,
        format!("host-serial:{serial}:forward:norebind:tcp:{first};tcp:7474")
    );
    rejected.write_all(b"OKAYFAIL0004busy").await.unwrap();
    let port = candidates.next().unwrap();
    let forward = TcpListener::bind(("127.0.0.1", port)).await.unwrap();
    let (mut s, _) = l.accept().await.unwrap();
    assert_eq!(
        request(&mut s).await,
        format!("host-serial:{serial}:forward:norebind:tcp:{port};tcp:7474")
    );
    s.write_all(b"OKAYOKAY").await.unwrap();
    let (mut peer, _) = forward.accept().await.unwrap();
    peer.write_all(b"ADBK/1\n").await.unwrap();
    expect(&mut peer, "secret\n").await;
    peer.write_all(b"READY\n").await.unwrap();
    expect(&mut peer, "ping\n").await;
    peer.write_all(b"OK 4\npong").await.unwrap();
    expect(&mut peer, "snap 0\n").await;
    let frame = "tree 1 0 0\n<hierarchy></hierarchy>";
    peer.write_all(format!("OK {}\n{frame}", frame.len()).as_bytes())
        .await
        .unwrap();
    expect(&mut peer, "snap 1\n").await;
    let delta = "tree 2 23 0\n";
    peer.write_all(format!("OK {}\n{delta}", delta.len()).as_bytes())
        .await
        .unwrap();
    if serial == "actions" {
        expect(&mut peer, "tap 11 20\n").await;
        peer.write_all(b"OK 0\n").await.unwrap();
        for (changed, label) in [(0, "Start"), (1, "Done")] {
            let mut line = Vec::new();
            loop {
                let b = peer.read_u8().await.unwrap();
                if b == 10 {
                    break;
                }
                line.push(b);
            }
            let line = String::from_utf8(line).unwrap();
            let fields: Vec<_> = line.split(' ').collect();
            assert_eq!(&fields[..2], ["settle", "25"]);
            assert!((1..=2000).contains(&fields[2].parse::<u64>().unwrap()));
            assert_eq!(fields[3], changed.to_string());
            let reply = format!(
                r#"idle
<hierarchy><node text="{label}" bounds="[0,0][100,100]"/></hierarchy>"#
            );
            peer.write_all(format!("OK {}\n{reply}", reply.len()).as_bytes())
                .await
                .unwrap();
        }
        expect(&mut peer, "type b64:5p2x5Lqs\n").await;
        peer.write_all(b"OK 0\n").await.unwrap();
        expect(&mut peer, "quit\n").await;
        peer.write_all(b"OK 0\n").await.unwrap();
    } else if serial == "lost" {
        expect(&mut peer, "size\n").await;
        owner.shutdown().await.unwrap();
        peer.write_all(b"OK 3\n1x2").await.unwrap();
        assert_eq!(peer.read(&mut [0]).await.unwrap(), 0);
    } else if interrupt {
        expect(&mut peer, "tap 1 2\n").await;
    } else {
        expect(&mut peer, "size\n").await;
        peer.write_all(b"OK 3\n1x2").await.unwrap();
        expect(&mut peer, "quit\n").await;
        peer.write_all(b"OK 0\n").await.unwrap();
    }
    drop(peer);
    drop(forward);
    let (mut remove, _) = l.accept().await.unwrap();
    assert_eq!(
        request(&mut remove).await,
        format!("host-serial:{serial}:killforward:tcp:{port}")
    );
    remove.write_all(b"OKAYOKAY").await.unwrap();
    if serial == "lost" {
        return;
    }
    respond(l, serial, cleanup, "").await;
    let mut release = [0; 6];
    owner.read_exact(&mut release).await.unwrap();
    assert_eq!(release, [0, 1, 0, 0, 0, 10]);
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
async fn shared_startup_interrupted_action_recovery_and_graceful_close() {
    for (backend, serial) in [(Backend::Server, "jar"), (Backend::Instrumentation, "apk")] {
        let (l, addr) = endpoint().await;
        let peer = tokio::spawn(async move {
            cycle(&l, serial, backend == Backend::Instrumentation, true).await;
            cycle(&l, serial, backend == Backend::Instrumentation, false).await;
        });
        let server = OnDeviceServer::new(addr, serial, backend, Recovery::default());
        timeout(Duration::from_secs(12), async {
            let (a, b) = tokio::join!(server.ensure(), server.ensure());
            a.unwrap();
            read_tree(&server).await;
            b.unwrap();
            assert_eq!(
                server.command("tap 1 2", LIMIT).await.unwrap_err().code(),
                "COMMAND_OUTCOME_UNKNOWN"
            );
            assert!(server.command("tap 3 4", LIMIT).await.is_err());
            server.ensure().await.unwrap();
            read_tree(&server).await;
            assert_eq!(server.command("size", LIMIT).await.unwrap(), b"1x2");
            server.close().await;
            server.close().await;
            peer.await.unwrap();
        })
        .await
        .unwrap();
    }
}
#[tokio::test]
async fn missing_apk_releases_lock_and_enforces_cooldown_and_budget() {
    let (l, addr) = endpoint().await;
    let task = tokio::spawn(async move {
        for _ in 0..2 {
            let mut owner = acquire(&l, "missing").await;
            respond(&l, "missing", "pm path", "").await;
            let mut buf = [0; 6];
            owner.read_exact(&mut buf).await.unwrap();
        }
    });
    let server = OnDeviceServer::new(
        addr,
        "missing",
        Backend::Instrumentation,
        Recovery {
            max_restarts: 1,
            cooldown: Duration::from_millis(200),
        },
    );
    assert!(server
        .ensure()
        .await
        .unwrap_err()
        .to_string()
        .contains("Install"));
    assert!(server
        .ensure()
        .await
        .unwrap_err()
        .to_string()
        .contains("cooldown"));
    tokio::time::sleep(Duration::from_millis(220)).await;
    assert!(server
        .ensure()
        .await
        .unwrap_err()
        .to_string()
        .contains("Install"));
    assert!(server
        .ensure()
        .await
        .unwrap_err()
        .to_string()
        .contains("limit"));
    task.await.unwrap();
}

#[tokio::test]
async fn lost_lease_blocks_mutation_and_orphan_cleanup() {
    let (l, addr) = endpoint().await;
    let task = tokio::spawn(async move {
        cycle(&l, "lost", false, false).await;
    });
    let server = OnDeviceServer::new(addr, "lost", Backend::Server, Recovery::default());
    timeout(LIMIT, async {
        server.ensure().await.unwrap();
        read_tree(&server).await;
        assert_eq!(server.command("size", LIMIT).await.unwrap(), b"1x2");
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(server
            .command("tap 1 2", LIMIT)
            .await
            .unwrap_err()
            .to_string()
            .contains("lease disconnected"));
        task.await.unwrap();
    })
    .await
    .unwrap();
}
async fn read_tree(server: &OnDeviceServer) {
    for _ in 0..2 {
        assert_eq!(
            server.snapshot_xml().await.unwrap(),
            "<hierarchy></hierarchy>"
        );
    }
}

#[tokio::test]
async fn server_gesture_destination_events_and_unicode() {
    use adb_agent_kit::device::{Device, Mode, TapOptions};
    use serde_json::json;
    let (l, addr) = endpoint().await;
    let task = tokio::spawn(async move { cycle(&l, "actions", false, false).await });
    let mut device = Device::new(addr, "actions".into(), Mode::Server);
    timeout(LIMIT, async {
        for _ in 0..2 {
            assert_eq!(device.snapshot(false).await.unwrap().via, "server");
        }
        let result = device
            .tap(
                &json!({"x":10.5,"y":20}),
                TapOptions {
                    stable: Duration::from_millis(25),
                    until: Some(json!("Done")),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(result["settled"], true);
        assert_eq!(result["via"], "server");
        assert_eq!(device.last().unwrap().items[0].text, "Done");
        device.type_text("東京", None, false, false).await.unwrap();
        device.close().await;
        task.await.unwrap();
    })
    .await
    .unwrap();
}
