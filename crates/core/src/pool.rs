//! Multi-device pool with round-robin leases, bounded concurrency, and drain-on-close.
use crate::{
    device::{Device, DeviceError, Mode},
    protocol::AdbAddress,
};
use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    future::Future,
    pin::Pin,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
};
use thiserror::Error;
use tokio::sync::{Mutex, Notify};

pub trait PoolDevice: Send + 'static {
    fn serial(&self) -> &str;
    fn close(&mut self) -> Pin<Box<dyn Future<Output = ()> + Send + '_>>;
}

impl PoolDevice for Device {
    fn serial(&self) -> &str {
        Device::serial(self)
    }

    fn close(&mut self) -> Pin<Box<dyn Future<Output = ()> + Send + '_>> {
        Box::pin(Device::close(self))
    }
}

#[derive(Debug, Error)]
pub enum PoolError {
    #[error("concurrency must be a positive integer")]
    InvalidConcurrency,
    #[error("DevicePool.connect needs serials: [serial, ...]")]
    MissingSerials,
    #[error("duplicate device serial")]
    DuplicateSerial,
    #[error("device pool is closed")]
    Closed,
    #[error("device {0} is not in the pool")]
    NotFound(String),
    #[error("no free device in the pool")]
    NoFreeDevice,
    #[error("device {0} is busy")]
    Busy(String),
    #[error(transparent)]
    Device(#[from] DeviceError),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunOutcome<T> {
    Ok(T),
    Err(String),
}

struct PoolInner<D: PoolDevice> {
    slots: Vec<Arc<Mutex<D>>>,
    serials: Vec<String>,
    busy: HashSet<String>,
    cursor: usize,
    closed: bool,
}

pub struct DevicePool<D: PoolDevice = Device> {
    inner: Arc<Mutex<PoolInner<D>>>,
    drain_notify: Arc<Notify>,
    close_once: Mutex<Option<Arc<tokio::sync::OnceCell<()>>>>,
}

pub struct Lease<D: PoolDevice> {
    serial: String,
    device: Arc<Mutex<D>>,
    inner: Arc<Mutex<PoolInner<D>>>,
    drain_notify: Arc<Notify>,
    released: AtomicBool,
}

impl<D: PoolDevice> Lease<D> {
    pub fn serial(&self) -> &str {
        &self.serial
    }

    pub fn device(&self) -> &Arc<Mutex<D>> {
        &self.device
    }

    pub async fn release(&self) {
        if self.released.swap(true, Ordering::SeqCst) {
            return;
        }
        let mut guard = self.inner.lock().await;
        guard.busy.remove(&self.serial);
        if guard.busy.is_empty() {
            self.drain_notify.notify_waiters();
        }
    }
}

impl<D: PoolDevice> Drop for Lease<D> {
    fn drop(&mut self) {
        if self.released.swap(true, Ordering::SeqCst) {
            return;
        }
        let inner = Arc::clone(&self.inner);
        let notify = Arc::clone(&self.drain_notify);
        let serial = self.serial.clone();
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                let mut guard = inner.lock().await;
                guard.busy.remove(&serial);
                if guard.busy.is_empty() {
                    notify.notify_waiters();
                }
            });
        }
    }
}

pub fn validate_concurrency(value: usize) -> Result<(), PoolError> {
    if value < 1 {
        Err(PoolError::InvalidConcurrency)
    } else {
        Ok(())
    }
}

impl<D: PoolDevice> DevicePool<D> {
    pub fn new(devices: Vec<D>) -> Result<Self, PoolError> {
        let mut seen = HashSet::with_capacity(devices.len());
        let mut serials = Vec::with_capacity(devices.len());
        let mut slots = Vec::with_capacity(devices.len());
        for d in devices {
            let s = d.serial().to_owned();
            if !seen.insert(s.clone()) {
                return Err(PoolError::DuplicateSerial);
            }
            serials.push(s);
            slots.push(Arc::new(Mutex::new(d)));
        }
        Ok(Self {
            inner: Arc::new(Mutex::new(PoolInner {
                slots,
                serials,
                busy: HashSet::new(),
                cursor: 0,
                closed: false,
            })),
            drain_notify: Arc::new(Notify::new()),
            close_once: Mutex::new(None),
        })
    }

    pub async fn size(&self) -> usize {
        self.inner.lock().await.slots.len()
    }

    pub async fn available(&self) -> Vec<String> {
        let guard = self.inner.lock().await;
        if guard.closed {
            return Vec::new();
        }
        guard
            .serials
            .iter()
            .filter(|s| !guard.busy.contains(*s))
            .cloned()
            .collect()
    }

    pub async fn acquire(&self, serial: Option<&str>) -> Result<Lease<D>, PoolError> {
        let mut guard = self.inner.lock().await;
        if guard.closed {
            return Err(PoolError::Closed);
        }
        let idx = if let Some(target) = serial {
            guard
                .serials
                .iter()
                .position(|s| s == target)
                .ok_or_else(|| PoolError::NotFound(target.to_owned()))?
        } else {
            let len = guard.serials.len();
            let mut found = None;
            for offset in 0..len {
                let candidate = (guard.cursor + offset) % len;
                if !guard.busy.contains(&guard.serials[candidate]) {
                    guard.cursor = (candidate + 1) % len;
                    found = Some(candidate);
                    break;
                }
            }
            found.ok_or(PoolError::NoFreeDevice)?
        };
        let chosen_serial = guard.serials[idx].clone();
        if guard.busy.contains(&chosen_serial) {
            return Err(PoolError::Busy(chosen_serial));
        }
        guard.busy.insert(chosen_serial.clone());
        let device = Arc::clone(&guard.slots[idx]);
        Ok(Lease {
            serial: chosen_serial,
            device,
            inner: Arc::clone(&self.inner),
            drain_notify: Arc::clone(&self.drain_notify),
            released: AtomicBool::new(false),
        })
    }

    pub async fn run<F, Fut, T, E>(&self, serial: Option<&str>, f: F) -> Result<T, String>
    where
        F: FnOnce(Arc<Mutex<D>>) -> Fut,
        Fut: Future<Output = Result<T, E>>,
        E: std::fmt::Display,
    {
        let lease = self.acquire(serial).await.map_err(|e| e.to_string())?;
        let res = f(Arc::clone(lease.device())).await;
        lease.release().await;
        res.map_err(|e| e.to_string())
    }

    pub async fn run_on_all<F, Fut, T, E>(
        &self,
        concurrency: Option<usize>,
        f: F,
    ) -> Result<BTreeMap<String, RunOutcome<T>>, PoolError>
    where
        F: Fn(Arc<Mutex<D>>) -> Fut + Send + Sync,
        Fut: Future<Output = Result<T, E>> + Send,
        T: Send,
        E: std::fmt::Display + Send,
    {
        let (serials, closed) = {
            let guard = self.inner.lock().await;
            (guard.serials.clone(), guard.closed)
        };
        let limit = concurrency.unwrap_or_else(|| serials.len().max(1));
        validate_concurrency(limit)?;
        if closed {
            return Err(PoolError::Closed);
        }

        let queue = Arc::new(Mutex::new(VecDeque::from(serials)));
        let out = Arc::new(Mutex::new(BTreeMap::new()));
        let worker_count = limit.min(queue.lock().await.len().max(1));
        let f = &f;

        let workers: Vec<_> = (0..worker_count)
            .map(|_| {
                let queue = Arc::clone(&queue);
                let out = Arc::clone(&out);
                async move {
                    loop {
                        let next = queue.lock().await.pop_front();
                        let Some(serial) = next else {
                            return;
                        };
                        let outcome = match self.run(Some(&serial), |dev| f(dev)).await {
                            Ok(v) => RunOutcome::Ok(v),
                            Err(e) => RunOutcome::Err(e),
                        };
                        out.lock().await.insert(serial, outcome);
                    }
                }
            })
            .collect();

        futures_join_all(workers).await;
        let map = Arc::try_unwrap(out)
            .map_err(|_| PoolError::Closed)?
            .into_inner();
        Ok(map)
    }

    pub async fn close(&self) {
        let cell = {
            let mut guard = self.close_once.lock().await;
            Arc::clone(guard.get_or_insert_with(|| Arc::new(tokio::sync::OnceCell::new())))
        };
        cell.get_or_init(|| async {
            loop {
                let notified = self.drain_notify.notified();
                {
                    let mut guard = self.inner.lock().await;
                    guard.closed = true;
                    if guard.busy.is_empty() {
                        break;
                    }
                }
                notified.await;
            }
            let slots = {
                let guard = self.inner.lock().await;
                guard.slots.clone()
            };
            for slot in slots {
                let mut dev = slot.lock().await;
                dev.close().await;
            }
        })
        .await;
    }
}

impl DevicePool<Device> {
    pub async fn connect_with<F, Fut>(
        serials: &[String],
        concurrency: Option<usize>,
        connector: F,
    ) -> Result<Self, PoolError>
    where
        F: Fn(String) -> Fut + Send + Sync,
        Fut: Future<Output = Result<Device, DeviceError>> + Send,
    {
        let connector = &connector;
        Self::connect_generic(serials, concurrency, |serial| async move {
            connector(serial).await.map_err(PoolError::from)
        })
        .await
    }

    pub async fn connect(
        addr: AdbAddress,
        serials: &[String],
        concurrency: Option<usize>,
        mode: Mode,
    ) -> Result<Self, PoolError> {
        Self::connect_generic(serials, concurrency, move |serial| {
            let addr = addr.clone();
            async move {
                Device::connect(addr, Some(&serial), mode)
                    .await
                    .map_err(PoolError::from)
            }
        })
        .await
    }
}

impl<D: PoolDevice> DevicePool<D> {
    pub async fn connect_generic<F, Fut, E>(
        serials: &[String],
        concurrency: Option<usize>,
        connector: F,
    ) -> Result<Self, E>
    where
        F: Fn(String) -> Fut + Send + Sync,
        Fut: Future<Output = Result<D, E>> + Send,
        E: From<PoolError> + Send,
    {
        if serials.is_empty() || serials.iter().any(|s| s.trim().is_empty()) {
            return Err(PoolError::MissingSerials.into());
        }
        let mut seen = HashSet::with_capacity(serials.len());
        for s in serials {
            if !seen.insert(s.as_str()) {
                return Err(PoolError::DuplicateSerial.into());
            }
        }
        let limit = concurrency.unwrap_or(serials.len());
        validate_concurrency(limit)?;

        let slots: Arc<Mutex<Vec<Option<D>>>> =
            Arc::new(Mutex::new((0..serials.len()).map(|_| None).collect()));
        let next = Arc::new(AtomicUsize::new(0));
        let failed = Arc::new(AtomicBool::new(false));
        let first_err: Arc<Mutex<Option<E>>> = Arc::new(Mutex::new(None));
        let worker_count = limit.min(serials.len());
        let connector = &connector;

        let workers: Vec<_> = (0..worker_count)
            .map(|_| {
                let slots = Arc::clone(&slots);
                let next = Arc::clone(&next);
                let failed = Arc::clone(&failed);
                let first_err = Arc::clone(&first_err);
                async move {
                    while !failed.load(Ordering::SeqCst) {
                        let idx = next.fetch_add(1, Ordering::SeqCst);
                        if idx >= serials.len() {
                            return;
                        }
                        match connector(serials[idx].clone()).await {
                            Ok(dev) => {
                                slots.lock().await[idx] = Some(dev);
                            }
                            Err(e) => {
                                if !failed.swap(true, Ordering::SeqCst) {
                                    *first_err.lock().await = Some(e);
                                }
                                return;
                            }
                        }
                    }
                }
            })
            .collect();

        futures_join_all(workers).await;

        let mut connected = slots.lock().await;
        if let Some(err) = first_err.lock().await.take() {
            for maybe_dev in connected.iter_mut() {
                if let Some(mut dev) = maybe_dev.take() {
                    dev.close().await;
                }
            }
            return Err(err);
        }

        let devices: Vec<D> = connected.iter_mut().filter_map(Option::take).collect();
        Ok(Self::new(devices)?)
    }
}

async fn futures_join_all<F: Future>(futs: Vec<F>) -> Vec<F::Output> {
    let mut pinned: Vec<Pin<Box<F>>> = futs.into_iter().map(Box::pin).collect();
    let mut outputs: Vec<Option<F::Output>> = (0..pinned.len()).map(|_| None).collect();
    std::future::poll_fn(|cx| {
        let mut all_done = true;
        for (i, fut) in pinned.iter_mut().enumerate() {
            if outputs[i].is_none() {
                match fut.as_mut().poll(cx) {
                    std::task::Poll::Ready(val) => outputs[i] = Some(val),
                    std::task::Poll::Pending => all_done = false,
                }
            }
        }
        if all_done {
            std::task::Poll::Ready(())
        } else {
            std::task::Poll::Pending
        }
    })
    .await;
    outputs.into_iter().map(Option::unwrap).collect()
}
