use adb_agent_kit::pool::{DevicePool, PoolDevice, PoolError, RunOutcome};
use std::{
    future::Future,
    pin::Pin,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
};
use tokio::sync::{Mutex, Notify};

struct FakeDevice {
    serial: String,
    closed: Arc<Mutex<Vec<String>>>,
}

impl FakeDevice {
    fn new(serial: &str, closed: Arc<Mutex<Vec<String>>>) -> Self {
        Self {
            serial: serial.to_owned(),
            closed,
        }
    }
}

impl PoolDevice for FakeDevice {
    fn serial(&self) -> &str {
        &self.serial
    }

    fn close(&mut self) -> Pin<Box<dyn Future<Output = ()> + Send + '_>> {
        Box::pin(async move {
            self.closed.lock().await.push(self.serial.clone());
        })
    }
}

#[tokio::test]
async fn round_robin_and_idempotent_release() {
    let closed = Arc::new(Mutex::new(Vec::new()));
    let pool = DevicePool::new(vec![
        FakeDevice::new("a", Arc::clone(&closed)),
        FakeDevice::new("b", Arc::clone(&closed)),
    ])
    .unwrap();

    let a = pool.acquire(None).await.unwrap();
    assert_eq!(a.serial(), "a");
    a.release().await;

    let b = pool.acquire(None).await.unwrap();
    assert_eq!(b.serial(), "b");
    b.release().await;

    let next = pool.acquire(None).await.unwrap();
    assert_eq!(next.serial(), "a");
    a.release().await; // idempotent

    let err = pool.acquire(Some("a")).await.err().unwrap();
    assert!(matches!(err, PoolError::Busy(_)));
    next.release().await;
}

#[tokio::test]
async fn run_on_all_respects_existing_leases_and_validates_concurrency() {
    let closed = Arc::new(Mutex::new(Vec::new()));
    let pool = DevicePool::new(vec![
        FakeDevice::new("a", Arc::clone(&closed)),
        FakeDevice::new("b", Arc::clone(&closed)),
    ])
    .unwrap();

    let lease = pool.acquire(Some("a")).await.unwrap();
    let result = pool
        .run_on_all(None, |dev| async move {
            Ok::<_, &str>(dev.lock().await.serial().to_owned())
        })
        .await
        .unwrap();

    assert!(matches!(result["a"], RunOutcome::Err(_)));
    assert_eq!(result["b"], RunOutcome::Ok("b".to_owned()));
    lease.release().await;

    let err = pool
        .run_on_all(Some(0), |_dev| async { Ok::<_, &str>(()) })
        .await
        .err()
        .unwrap();
    assert!(matches!(err, PoolError::InvalidConcurrency));
}

#[tokio::test]
async fn connect_bounds_concurrency_and_cleans_up_on_failure() {
    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let closed = Arc::new(Mutex::new(Vec::new()));

    let serials = vec!["a".into(), "bad".into(), "c".into()];
    let err = DevicePool::connect_generic(&serials, Some(2), |serial| {
        let active = Arc::clone(&active);
        let peak = Arc::clone(&peak);
        let closed = Arc::clone(&closed);
        async move {
            let cur = active.fetch_add(1, Ordering::SeqCst) + 1;
            peak.fetch_max(cur, Ordering::SeqCst);
            tokio::task::yield_now().await;
            active.fetch_sub(1, Ordering::SeqCst);
            if serial == "bad" {
                Err(PoolError::NotFound("connection failed".into()))
            } else {
                Ok(FakeDevice::new(&serial, closed))
            }
        }
    })
    .await
    .err()
    .unwrap();

    assert!(err.to_string().contains("connection failed"));
    assert_eq!(peak.load(Ordering::SeqCst), 2);
    assert!(closed.lock().await.contains(&"a".to_owned()));
    assert_eq!(active.load(Ordering::SeqCst), 0);

    let dup = DevicePool::connect_generic(&["a".into(), "a".into()], None, |s| {
        let closed = Arc::clone(&closed);
        async move { Ok::<_, PoolError>(FakeDevice::new(&s, closed)) }
    })
    .await
    .err()
    .unwrap();
    assert!(matches!(dup, PoolError::DuplicateSerial));

    let empty = DevicePool::connect_generic(&[], None, |s| {
        let closed = Arc::clone(&closed);
        async move { Ok::<_, PoolError>(FakeDevice::new(&s, closed)) }
    })
    .await
    .err()
    .unwrap();
    assert!(matches!(empty, PoolError::MissingSerials));
}

#[tokio::test]
async fn close_is_idempotent_and_drains_active_leases() {
    let closed = Arc::new(Mutex::new(Vec::new()));
    let pool = Arc::new(
        DevicePool::new(vec![
            FakeDevice::new("a", Arc::clone(&closed)),
            FakeDevice::new("b", Arc::clone(&closed)),
        ])
        .unwrap(),
    );

    let manual = pool.acquire(Some("b")).await.unwrap();
    let gate = Arc::new(Notify::new());
    let gate_clone = Arc::clone(&gate);
    let pool_run = Arc::clone(&pool);
    let running = tokio::spawn(async move {
        pool_run
            .run(Some("a"), |_dev| async move {
                gate_clone.notified().await;
                Ok::<_, &str>("done")
            })
            .await
    });
    tokio::task::yield_now().await;

    let pool_c1 = Arc::clone(&pool);
    let pool_c2 = Arc::clone(&pool);
    let c1 = tokio::spawn(async move { pool_c1.close().await });
    let c2 = tokio::spawn(async move { pool_c2.close().await });
    tokio::task::yield_now().await;

    assert!(matches!(pool.acquire(None).await, Err(PoolError::Closed)));
    assert!(matches!(
        pool.run_on_all(None, |_| async { Ok::<_, &str>(()) }).await,
        Err(PoolError::Closed)
    ));
    assert!(closed.lock().await.is_empty());

    gate.notify_one();
    assert_eq!(running.await.unwrap().unwrap(), "done");
    assert!(closed.lock().await.is_empty());

    manual.release().await;
    c1.await.unwrap();
    c2.await.unwrap();

    let mut got = closed.lock().await.clone();
    got.sort();
    assert_eq!(got, vec!["a", "b"]);
}
