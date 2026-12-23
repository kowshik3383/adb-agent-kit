use adb_agent_kit::protocol::AdbAddress;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    task::JoinHandle,
    time::{timeout, Duration},
};

pub type Exchange = (&'static str, Vec<u8>);
pub fn packet(id: u8, data: &[u8]) -> Vec<u8> {
    let mut bytes = vec![id];
    bytes.extend((data.len() as u32).to_le_bytes());
    bytes.extend(data);
    bytes
}
pub fn shell(reply: Vec<u8>) -> Vec<Exchange> {
    vec![
        ("host:transport:emu-5554", b"OKAY".to_vec()),
        ("shell,v2,raw:x", reply),
    ]
}
pub struct Fake {
    pub addr: AdbAddress,
    task: JoinHandle<()>,
}
impl Fake {
    pub async fn start(connections: Vec<Vec<Exchange>>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = AdbAddress {
            port: listener.local_addr().unwrap().port(),
            ..Default::default()
        };
        let task = tokio::spawn(async move {
            for script in connections {
                let (mut socket, _) = listener.accept().await.unwrap();
                for (expected, reply) in script {
                    let mut header = [0; 4];
                    socket.read_exact(&mut header).await.unwrap();
                    assert_eq!(
                        header.as_slice(),
                        format!("{:04x}", expected.len()).as_bytes()
                    );
                    let mut buffer = vec![0; expected.len()];
                    socket.read_exact(&mut buffer).await.unwrap();
                    assert_eq!(buffer, expected.as_bytes());
                    for chunk in reply.chunks(3) {
                        socket.write_all(chunk).await.unwrap();
                        tokio::task::yield_now().await;
                    }
                }
            }
            // Keep the port open long enough to detect an unexpected reconnect.
            assert!(timeout(Duration::from_millis(50), listener.accept())
                .await
                .is_err());
        });
        Self { addr, task }
    }
    pub async fn verify(self) {
        timeout(Duration::from_secs(3), self.task)
            .await
            .unwrap()
            .unwrap();
    }
}
