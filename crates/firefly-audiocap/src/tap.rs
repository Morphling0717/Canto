use crate::dsp::{LinearAudioFrame, SpectrumAnalyzer, SpectrumFrame};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::thread::{JoinHandle, Thread};
use std::time::{Duration, Instant};
use tokio::sync::watch;

/// Fixed power-of-2 ring capacity (32,768 f32 samples = 128 KiB, ~341ms @ 48kHz stereo).
/// Pre-allocated once at `SpectrumHub::new()` so real-time audio callbacks perform 0 heap allocations.
const PCM_RING_CAP: usize = 32_768;
const PCM_RING_MASK: usize = PCM_RING_CAP - 1;

/// Pre-serialized spectrum broadcast packet shared across ALL `/ws/spectrum` clients via `Arc`
/// so JSON serialization happens ONCE at the DSP source (~33fps) instead of N times per subscriber.
#[derive(Debug, Clone)]
pub struct SpectrumBroadcast {
    pub frame: SpectrumFrame,
    pub json: Arc<str>,
}

impl SpectrumBroadcast {
    pub fn from_frame(frame: SpectrumFrame) -> Arc<Self> {
        let json_str = serde_json::to_string(&frame).unwrap_or_else(|_| "{}".to_string());
        Arc::new(Self {
            frame,
            json: Arc::from(json_str),
        })
    }

    pub fn silence(ts_ms: i64) -> Arc<Self> {
        Self::from_frame(SpectrumFrame::silence(ts_ms))
    }
}

/// Lock-free single-producer / single-consumer (with non-blocking multi-producer try-guard)
/// PCM sample ring buffer. Zero heap allocations and zero mutexes on `push_pcm()`.
struct LockFreePcmRing {
    samples: Box<[AtomicU32]>,
    write_pos: AtomicUsize,
    read_pos: AtomicUsize,
    /// Packed `((sample_rate as u64) << 16) | (channels as u64)`.
    format_meta: AtomicU64,
    /// Generation stamped when the latest PCM chunk was written (guards against stale post-reset audio).
    write_gen: AtomicU64,
    /// Non-blocking single-instruction producer exclusion flag (always uncontended in real audio).
    producer_busy: AtomicBool,
    /// True while DSP worker thread is parked waiting for PCM or reset.
    worker_sleeping: AtomicBool,
    shutdown: AtomicBool,
}

impl LockFreePcmRing {
    fn new() -> Self {
        let samples: Vec<AtomicU32> = (0..PCM_RING_CAP).map(|_| AtomicU32::new(0)).collect();
        Self {
            samples: samples.into_boxed_slice(),
            write_pos: AtomicUsize::new(0),
            read_pos: AtomicUsize::new(0),
            format_meta: AtomicU64::new((48_000u64 << 16) | 2),
            write_gen: AtomicU64::new(0),
            producer_busy: AtomicBool::new(false),
            worker_sleeping: AtomicBool::new(false),
            shutdown: AtomicBool::new(false),
        }
    }

    #[inline]
    fn pack_format(sample_rate: u32, channels: u16) -> u64 {
        ((sample_rate.max(8_000) as u64) << 16) | (channels.max(1) as u64)
    }

    #[inline]
    fn unpack_format(packed: u64) -> (u32, u16) {
        let sr = ((packed >> 16) as u32).max(8_000);
        let ch = ((packed & 0xFFFF) as u16).max(1);
        (sr, ch)
    }

    /// Push interleaved PCM samples without allocating or blocking.
    /// Returns `true` if at least one sample was written.
    #[inline]
    fn try_push(&self, gen: u64, sample_rate: u32, channels: u16, pcm: &[f32]) -> bool {
        if pcm.is_empty() {
            return false;
        }
        if self
            .producer_busy
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
        {
            return false;
        }

        let ch = (channels.max(1)) as usize;
        let write = self.write_pos.load(Ordering::Relaxed);
        let read = self.read_pos.load(Ordering::Acquire);
        let used = write.wrapping_sub(read);
        let avail = PCM_RING_CAP.saturating_sub(used);

        // Keep strictly frame-aligned writes so stereo/5.1 channels never skew.
        let to_write = (pcm.len().min(avail) / ch) * ch;
        let written = if to_write > 0 {
            let new_fmt = Self::pack_format(sample_rate, channels);
            self.format_meta.store(new_fmt, Ordering::Relaxed);
            self.write_gen.store(gen, Ordering::Relaxed);
            for (i, &sample) in pcm[..to_write].iter().enumerate() {
                let idx = write.wrapping_add(i) & PCM_RING_MASK;
                self.samples[idx].store(sample.to_bits(), Ordering::Relaxed);
            }
            self.write_pos
                .store(write.wrapping_add(to_write), Ordering::Release);
            true
        } else {
            false
        };

        self.producer_busy.store(false, Ordering::Release);
        written
    }

    /// Discard all buffered unread samples (called by consumer when resetting silence or when no subscribers).
    #[inline]
    fn drain_discard(&self) {
        let write = self.write_pos.load(Ordering::Acquire);
        self.read_pos.store(write, Ordering::Release);
    }

    #[inline]
    fn is_empty(&self) -> bool {
        self.write_pos.load(Ordering::Acquire) == self.read_pos.load(Ordering::Relaxed)
    }

    /// Drain up to `max_samples` frame-aligned samples into `out` (reusing caller's buffer -> 0 allocs).
    fn pop_into(&self, out: &mut Vec<f32>, max_samples: usize) -> Option<(u32, u16, u64)> {
        let write = self.write_pos.load(Ordering::Acquire);
        let read = self.read_pos.load(Ordering::Relaxed);
        let avail = write.wrapping_sub(read);
        if avail == 0 {
            return None;
        }
        let (sr, ch) = Self::unpack_format(self.format_meta.load(Ordering::Relaxed));
        let gen = self.write_gen.load(Ordering::Relaxed);
        let ch_usize = ch as usize;
        let count = (avail.min(max_samples) / ch_usize) * ch_usize;
        if count == 0 {
            // Incomplete partial frame -> drop to prevent wedging
            if avail < ch_usize {
                self.read_pos.store(write, Ordering::Release);
            }
            return None;
        }
        out.clear();
        for i in 0..count {
            let idx = read.wrapping_add(i) & PCM_RING_MASK;
            let bits = self.samples[idx].load(Ordering::Relaxed);
            out.push(f32::from_bits(bits));
        }
        self.read_pos
            .store(read.wrapping_add(count), Ordering::Release);
        Some((sr, ch, gen))
    }
}

/// RAII subscription handle for `/ws/spectrum` clients.
/// Automatically increments active subscriber count on creation and decrements on Drop so
/// `SpectrumHub` incurs 0% CPU and 0 allocations when no spectrum visualizer is connected.
pub struct SpectrumSubscription {
    rx: watch::Receiver<Arc<SpectrumBroadcast>>,
    subscribers: Arc<AtomicUsize>,
    sub_lock: Arc<Mutex<()>>,
    sub_count_tx: watch::Sender<usize>,
    watch_tx: watch::Sender<Arc<SpectrumBroadcast>>,
    reset_gen: Arc<AtomicU64>,
    ring: Arc<LockFreePcmRing>,
    worker_thread: Arc<OnceLock<Thread>>,
}

impl SpectrumSubscription {
    pub fn latest(&self) -> SpectrumFrame {
        self.rx.borrow().frame.clone()
    }

    pub fn latest_broadcast(&self) -> Arc<SpectrumBroadcast> {
        Arc::clone(&self.rx.borrow())
    }

    pub async fn next_frame(&mut self) -> Option<SpectrumFrame> {
        self.rx.changed().await.ok()?;
        Some(self.rx.borrow_and_update().frame.clone())
    }

    pub async fn next_broadcast(&mut self) -> Option<Arc<SpectrumBroadcast>> {
        self.rx.changed().await.ok()?;
        Some(Arc::clone(&self.rx.borrow_and_update()))
    }
}

impl Drop for SpectrumSubscription {
    fn drop(&mut self) {
        let _guard = self.sub_lock.lock();
        let prev = self.subscribers.fetch_sub(1, Ordering::AcqRel);
        let now_count = prev.saturating_sub(1);
        let _ = self.sub_count_tx.send(now_count);
        if now_count == 0 {
            // Last subscriber disconnected: invalidate stale visual state so the next subscriber
            // never inherits a frozen active frame from an earlier playback session.
            self.reset_gen.fetch_add(1, Ordering::AcqRel);
            let _ = self
                .watch_tx
                .send(SpectrumBroadcast::silence(chrono::Utc::now().timestamp_millis()));
            if self.ring.worker_sleeping.swap(false, Ordering::AcqRel) {
                if let Some(t) = self.worker_thread.get() {
                    t.unpark();
                }
            }
        }
    }
}

/// Thread-safe, zero-backpressure Drop-Oldest hub distributing real-time audio spectrum frames.
///
/// - Backed by `tokio::sync::watch<Arc<SpectrumBroadcast>>`: JSON is pre-serialized ONCE at the
///   DSP source (~33fps) and shared across all `/ws/spectrum` clients via `Arc<str>`.
/// - Backed by a lock-free SPSC ring buffer + dedicated DSP thread: audio callback threads perform
///   **0 heap allocations and 0 mutex locks**; when idle/unsubscribed, the DSP thread parks
///   indefinitely (**0 empty wakeups/sec**).
pub struct SpectrumHub {
    watch_tx: watch::Sender<Arc<SpectrumBroadcast>>,
    linear_latest: Arc<Mutex<LinearAudioFrame>>,
    ring: Arc<LockFreePcmRing>,
    subscribers: Arc<AtomicUsize>,
    sub_lock: Arc<Mutex<()>>,
    sub_count_tx: watch::Sender<usize>,
    reset_gen: Arc<AtomicU64>,
    worker_thread: Arc<OnceLock<Thread>>,
    worker_handle: Mutex<Option<JoinHandle<()>>>,
}

impl Default for SpectrumHub {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for SpectrumHub {
    fn drop(&mut self) {
        self.ring.shutdown.store(true, Ordering::Release);
        if let Some(t) = self.worker_thread.get() {
            t.unpark();
        }
        if let Some(handle) = self.worker_handle.lock().take() {
            let _ = handle.join();
        }
    }
}

impl SpectrumHub {
    pub fn new() -> Self {
        let initial = SpectrumBroadcast::silence(chrono::Utc::now().timestamp_millis());
        let (watch_tx, _rx) = watch::channel(initial);
        let linear_latest = Arc::new(Mutex::new(LinearAudioFrame::default()));
        let (sub_count_tx, _sub_rx) = watch::channel(0usize);
        let ring = Arc::new(LockFreePcmRing::new());
        let subscribers = Arc::new(AtomicUsize::new(0));
        let sub_lock = Arc::new(Mutex::new(()));
        let reset_gen = Arc::new(AtomicU64::new(0));
        let worker_thread = Arc::new(OnceLock::new());

        let worker_ring = Arc::clone(&ring);
        let worker_tx = watch_tx.clone();
        let worker_linear = Arc::clone(&linear_latest);
        let worker_subs = Arc::clone(&subscribers);
        let worker_gen = Arc::clone(&reset_gen);
        let handle = std::thread::Builder::new()
            .name("firefly-spectrum-dsp".into())
            .spawn(move || {
                dsp_worker_loop(
                    worker_ring,
                    worker_tx,
                    worker_linear,
                    worker_subs,
                    worker_gen,
                )
            })
            .expect("spawn firefly spectrum DSP thread");
        let _ = worker_thread.set(handle.thread().clone());

        Self {
            watch_tx,
            linear_latest,
            ring,
            subscribers,
            sub_lock,
            sub_count_tx,
            reset_gen,
            worker_thread,
            worker_handle: Mutex::new(Some(handle)),
        }
    }

    #[inline]
    pub fn has_subscribers(&self) -> bool {
        self.subscribers.load(Ordering::Relaxed) > 0
    }

    #[inline]
    pub fn subscriber_count(&self) -> usize {
        self.subscribers.load(Ordering::Relaxed)
    }

    /// Subscribe to real-time Drop-Oldest `SpectrumFrame` / pre-serialized `SpectrumBroadcast` updates.
    pub fn subscribe(&self) -> SpectrumSubscription {
        let _guard = self.sub_lock.lock();
        let now_count = self.subscribers.fetch_add(1, Ordering::AcqRel) + 1;
        let _ = self.sub_count_tx.send(now_count);
        SpectrumSubscription {
            rx: self.watch_tx.subscribe(),
            subscribers: Arc::clone(&self.subscribers),
            sub_lock: Arc::clone(&self.sub_lock),
            sub_count_tx: self.sub_count_tx.clone(),
            watch_tx: self.watch_tx.clone(),
            reset_gen: Arc::clone(&self.reset_gen),
            ring: Arc::clone(&self.ring),
            worker_thread: Arc::clone(&self.worker_thread),
        }
    }

    /// Observe live subscriber count transitions (0 <-> N) so Process Loopback helpers wake/sleep
    /// immediately on demand with 0% idle CPU.
    pub fn watch_subscriber_count(&self) -> watch::Receiver<usize> {
        self.sub_count_tx.subscribe()
    }

    #[inline]
    fn wake_worker_if_sleeping(&self) {
        if self.ring.worker_sleeping.swap(false, Ordering::AcqRel) {
            if let Some(t) = self.worker_thread.get() {
                t.unpark();
            }
        }
    }

    /// Non-blocking, zero-allocation, lock-free PCM push from the real-time audio playback tap.
    /// Zero work when `has_subscribers() == false`.
    #[inline]
    pub fn push_pcm(&self, sample_rate: u32, channels: u16, samples: &[f32]) {
        if !self.has_subscribers() || samples.is_empty() {
            return;
        }
        let gen = self.reset_gen.load(Ordering::Acquire);
        if self.ring.try_push(gen, sample_rate, channels, samples) {
            self.wake_worker_if_sleeping();
        }
    }

    /// Immediately broadcast silence and reset analyzer state (called on pause / stop / track end).
    /// Guaranteed lossless via monotonic `reset_gen`.
    pub fn reset_silence(&self) {
        self.reset_gen.fetch_add(1, Ordering::AcqRel);
        let ts = chrono::Utc::now().timestamp_millis();
        *self.linear_latest.lock() = LinearAudioFrame::silence(ts);
        let _ = self.watch_tx.send(SpectrumBroadcast::silence(ts));
        self.wake_worker_if_sleeping();
    }

    /// Latest frame snapshot (handy for diagnostics & tests).
    pub fn latest_frame(&self) -> SpectrumFrame {
        self.watch_tx.borrow().frame.clone()
    }

    /// Latest 512-bin linear amplitude snapshot (for PlayerCap `/audio-ws` binary encoding).
    pub fn latest_linear_frame(&self) -> LinearAudioFrame {
        self.linear_latest.lock().clone()
    }
}

fn dsp_worker_loop(
    ring: Arc<LockFreePcmRing>,
    watch_tx: watch::Sender<Arc<SpectrumBroadcast>>,
    linear_latest: Arc<Mutex<LinearAudioFrame>>,
    subscribers: Arc<AtomicUsize>,
    reset_gen: Arc<AtomicU64>,
) {
    let mut analyzer = SpectrumAnalyzer::new();
    let mut scratch = Vec::<f32>::with_capacity(4096);
    let mut last_emit: Option<Instant> = None;
    let min_interval = Duration::from_millis(30); // ~33 fps cap
    let mut last_pcm_at = Instant::now();
    let mut active = false;
    let mut seen_gen = reset_gen.load(Ordering::Acquire);

    loop {
        if ring.shutdown.load(Ordering::Acquire) {
            break;
        }

        let latest_gen = reset_gen.load(Ordering::Acquire);
        if latest_gen != seen_gen {
            seen_gen = latest_gen;
            ring.drain_discard();
            analyzer.reset();
            active = false;
        }

        let sub_count = subscribers.load(Ordering::Acquire);
        if sub_count == 0 {
            ring.drain_discard();
            if active {
                analyzer.reset();
                active = false;
            }
            // Completely idle with 0 subscribers -> block indefinitely with 0 empty wakeups/s!
            ring.worker_sleeping.store(true, Ordering::Release);
            if !ring.shutdown.load(Ordering::Acquire)
                && subscribers.load(Ordering::Acquire) == 0
                && ring.is_empty()
                && reset_gen.load(Ordering::Acquire) == seen_gen
            {
                std::thread::park();
            }
            ring.worker_sleeping.store(false, Ordering::Relaxed);
            continue;
        }

        let mut processed_any = false;
        while let Some((sr, ch, gen)) = ring.pop_into(&mut scratch, 4096) {
            let cur_gen = reset_gen.load(Ordering::Acquire);
            if cur_gen != seen_gen {
                seen_gen = cur_gen;
                ring.drain_discard();
                analyzer.reset();
                active = false;
                break;
            }
            if gen < cur_gen || subscribers.load(Ordering::Relaxed) == 0 {
                continue;
            }
            processed_any = true;
            let now = Instant::now();
            last_pcm_at = now;
            active = true;
            analyzer.ingest_interleaved(sr, ch, &scratch);
            if last_emit.is_none_or(|t| now.duration_since(t) >= min_interval) {
                last_emit = Some(now);
                let ts_ms = chrono::Utc::now().timestamp_millis();
                let frame = analyzer.compute_frame(ts_ms);
                *linear_latest.lock() = analyzer.last_linear_frame().clone();
                let _ = watch_tx.send(SpectrumBroadcast::from_frame(frame));
            }
        }

        if processed_any {
            continue;
        }

        if active {
            // Audio stopped arriving while active -> smoothly decay bars to 0, then enter zero-wakeup park!
            if last_pcm_at.elapsed() >= Duration::from_millis(160) {
                let ts_ms = chrono::Utc::now().timestamp_millis();
                let silent = analyzer.process_interleaved(48_000, 2, &[], ts_ms);
                *linear_latest.lock() = analyzer.last_linear_frame().clone();
                let all_zero = silent.bands.iter().all(|&b| b == 0)
                    && silent.rms == 0
                    && silent.peak_l == 0
                    && silent.peak_r == 0;
                let _ = watch_tx.send(SpectrumBroadcast::from_frame(silent));
                if all_zero {
                    active = false;
                    continue;
                }
            }
            ring.worker_sleeping.store(true, Ordering::Release);
            if !ring.shutdown.load(Ordering::Acquire)
                && ring.is_empty()
                && reset_gen.load(Ordering::Acquire) == seen_gen
            {
                std::thread::park_timeout(Duration::from_millis(50));
            }
            ring.worker_sleeping.store(false, Ordering::Relaxed);
        } else {
            // Silent (already decayed to 0) -> infinite park with 0 empty wakeups/s!
            ring.worker_sleeping.store(true, Ordering::Release);
            if !ring.shutdown.load(Ordering::Acquire)
                && ring.is_empty()
                && reset_gen.load(Ordering::Acquire) == seen_gen
            {
                std::thread::park();
            }
            ring.worker_sleeping.store(false, Ordering::Relaxed);
        }
    }
}
