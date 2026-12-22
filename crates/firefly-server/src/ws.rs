//! WebSocket endpoints split cleanly by privilege tier:
//! - `GET /ws` (Tier 0 — OBS Renderer): read-only state push + strictly scoped BV video playback
//!   progress/EOF feedback (`video_progress`, `video_ended`). General playback control commands
//!   are structurally absent and cannot be executed on `/ws`.
//! - `GET /ws/control` (Tier 1 — Remote Controller, behind `require_control_token` middleware):
//!   redacted state push + authenticated playback control commands.
//! - `GET /ws/spectrum` (Tier 0 — OBS Renderer): read-only real-time 5-band/FFT audio frames.

use crate::auth::{is_allowed_ws_origin, redact_event, ControlCaller};
use crate::remote::RemoteHub;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, Extensions, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use firefly_core::config::{AutoPlayMode, CompositePlane, PlayOrderMode};
use firefly_core::event::EngineEvent;
use firefly_core::model::StageSourceKind;
use firefly_core::FireflyEngine;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Eq)]
enum WsCoalesceKind {
    Snapshot,
    ProgressTick,
    StageProgressTick(String),
    QueueUpdated,
    Other,
}

/// Pre-serialized WebSocket broadcast payload shared across ALL `/ws` & `/ws/control` clients
/// via `Arc<str>` so `redact_event` + `serde_json::to_string` execute ONCE at the source instead
/// of N times across desktop, OBS overlays, Spout2 channels, and mobile remotes.
#[derive(Debug, Clone)]
pub(crate) struct SerializedWsEvent {
    kind: WsCoalesceKind,
    standard_json: Arc<str>,
    mobile_json: Option<Arc<str>>,
}

impl SerializedWsEvent {
    fn from_engine_event(ev: EngineEvent, build_mobile: bool) -> Option<Self> {
        let kind = match &ev {
            EngineEvent::Snapshot(_) => WsCoalesceKind::Snapshot,
            EngineEvent::ProgressTick { .. } => WsCoalesceKind::ProgressTick,
            EngineEvent::StageProgressTick { source_id, .. } => {
                WsCoalesceKind::StageProgressTick(source_id.clone())
            }
            EngineEvent::QueueUpdated(_) => WsCoalesceKind::QueueUpdated,
            _ => WsCoalesceKind::Other,
        };
        let safe = redact_event(ev);
        let standard_str = serde_json::to_string(&safe).ok()?;
        let standard_json: Arc<str> = Arc::from(standard_str);
        let needs_mobile_trim = matches!(
            safe,
            EngineEvent::Snapshot(_) | EngineEvent::StageOutputChanged { .. }
        );
        let mobile_json = if !needs_mobile_trim {
            Some(Arc::clone(&standard_json))
        } else if build_mobile {
            let slim = match safe {
                EngineEvent::Snapshot(snap) => EngineEvent::Snapshot(slim_snapshot_for_mobile(snap)),
                EngineEvent::StageOutputChanged {
                    mut auto_view,
                    capture,
                    ..
                } => {
                    if let Some(ref mut st) = auto_view {
                        if st.source == StageSourceKind::Internal {
                            st.lyrics = std::sync::Arc::new(Vec::new());
                        }
                    }
                    EngineEvent::StageOutputChanged {
                        auto_view,
                        wesing_view: None,
                        capture,
                    }
                }
                other => other,
            };
            serde_json::to_string(&slim).ok().map(Arc::from)
        } else {
            None
        };
        Some(Self {
            kind,
            standard_json,
            mobile_json,
        })
    }

    #[inline]
    fn json_for(&self, is_mobile: bool) -> &Arc<str> {
        if is_mobile {
            self.mobile_json.as_ref().unwrap_or(&self.standard_json)
        } else {
            &self.standard_json
        }
    }
}

pub struct WsEventFanout {
    engine: Arc<FireflyEngine>,
    tx: tokio::sync::broadcast::Sender<SerializedWsEvent>,
    started: AtomicBool,
    mobile_clients: Arc<AtomicUsize>,
}

struct MobileClientCounterGuard(Arc<AtomicUsize>);
impl Drop for MobileClientCounterGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

impl WsEventFanout {
    pub fn new(engine: Arc<FireflyEngine>) -> Self {
        let (tx, _) = tokio::sync::broadcast::channel(256);
        Self {
            engine,
            tx,
            started: AtomicBool::new(false),
            mobile_clients: Arc::new(AtomicUsize::new(0)),
        }
    }

    fn subscribe(
        self: &Arc<Self>,
        is_mobile: bool,
    ) -> (
        tokio::sync::broadcast::Receiver<SerializedWsEvent>,
        Option<MobileClientCounterGuard>,
    ) {
        let mobile_guard = if is_mobile {
            self.mobile_clients.fetch_add(1, Ordering::AcqRel);
            Some(MobileClientCounterGuard(Arc::clone(&self.mobile_clients)))
        } else {
            None
        };
        let rx = self.tx.subscribe();
        if !self.started.swap(true, Ordering::AcqRel) {
            let engine = Arc::clone(&self.engine);
            let tx = self.tx.clone();
            let mobile_clients = Arc::clone(&self.mobile_clients);
            let mut src_rx = engine.events.subscribe();
            tokio::spawn(async move {
                loop {
                    match src_rx.recv().await {
                        Ok(ev) => {
                            if tx.receiver_count() == 0 {
                                continue;
                            }
                            let has_mobile = mobile_clients.load(Ordering::Acquire) > 0;
                            if let Some(pkt) = SerializedWsEvent::from_engine_event(ev, has_mobile) {
                                let _ = tx.send(pkt);
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            if tx.receiver_count() == 0 {
                                continue;
                            }
                            tracing::warn!(
                                skipped,
                                "WsEventFanout lagged behind engine events; broadcasting fresh snapshot"
                            );
                            let has_mobile = mobile_clients.load(Ordering::Acquire) > 0;
                            if let Some(pkt) = SerializedWsEvent::from_engine_event(
                                EngineEvent::Snapshot(engine.snapshot()),
                                has_mobile,
                            ) {
                                let _ = tx.send(pkt);
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            });
        }
        (rx, mobile_guard)
    }
}

/// Narrow feedback-only command subset accepted from OBS `/overlay.html?widget=video` on `/ws`.
#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum WsVideoFeedbackCommand {
    VideoProgress {
        track_id: String,
        position_secs: f64,
        duration_secs: f64,
        #[serde(default)]
        from_obs: Option<bool>,
    },
    VideoEnded {
        track_id: String,
    },
}

/// Full remote playback control command set accepted ONLY on authenticated `/ws/control`.
#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum WsControlCommand {
    /// Lightweight NTP-style round-trip clock sync for low-latency wireless teleprompter.
    SyncPing {
        client_ms: i64,
    },
    PlayNext,
    TogglePause,
    Pause,
    Resume,
    Stop,
    SetVolume {
        volume: f32,
    },
    SetVideoVolume {
        volume: f32,
    },
    SetMuted {
        muted: bool,
    },
    SetPitch {
        semitones: i8,
        #[serde(default)]
        preserve_formants: Option<bool>,
    },
    AdjustPitch {
        delta: i8,
    },
    ResetPitch,
    ToggleStageLyricPlane {
        #[serde(default)]
        plane: Option<CompositePlane>,
    },
    Seek {
        secs: f64,
    },
    SetGlobalVideoEnabled {
        enabled: bool,
    },
    ResyncVideo,
    SetOrderMode {
        mode: PlayOrderMode,
    },
    SetAutoPlayMode {
        mode: AutoPlayMode,
    },
    PromoteQueue {
        id: String,
    },
    RemoveQueue {
        id: String,
    },
    PlayQueueItem {
        id: String,
    },
    ClearQueue,
    ClearAlbumQueue,
    SwitchEffectMode {
        mode: String,
    },
    SwitchBoardTheme {
        theme: String,
    },
    ToggleDesktopLyrics,
    VideoProgress {
        track_id: String,
        position_secs: f64,
        duration_secs: f64,
        #[serde(default)]
        from_obs: Option<bool>,
    },
    VideoEnded {
        track_id: String,
    },
}

#[derive(Debug, Deserialize)]
pub struct SpectrumQuery {
    #[serde(default)]
    pub source: Option<String>,
    /// Optional server-side frame decimation (`10..=60` fps) for mobile Wi-Fi clients.
    #[serde(default)]
    pub fps: Option<u8>,
}

pub(crate) fn parse_spectrum_min_interval(fps: Option<u8>) -> Option<Duration> {
    fps.map(|raw| {
        let clamped = u64::from(raw.clamp(10, 60));
        Duration::from_millis((1000 / clamped).max(16))
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SpectrumSourceFilter {
    Auto,
    Internal,
    WeSing,
    External,
}

fn parse_spectrum_source(raw: Option<&str>) -> SpectrumSourceFilter {
    match raw.unwrap_or("auto").trim().to_ascii_lowercase().as_str() {
        "internal" => SpectrumSourceFilter::Internal,
        "wesing" => SpectrumSourceFilter::WeSing,
        "external" => SpectrumSourceFilter::External,
        _ => SpectrumSourceFilter::Auto,
    }
}

struct SpectrumDisconnectGuard(Arc<FireflyEngine>);
impl Drop for SpectrumDisconnectGuard {
    fn drop(&mut self) {
        self.0.notify_spectrum_subscribers_changed();
    }
}

/// Tier 0 OBS Renderer WebSocket (`/ws`): read-only events + strictly scoped video progress/EOF.
pub async fn ws_readonly_handler(
    ws: WebSocketUpgrade,
    ext: Extensions,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    let fanout = ext.get::<Arc<WsEventFanout>>().cloned();
    ws.on_upgrade(move |socket| handle_ws_connection(socket, engine, fanout, false, None))
}

/// Tier 1 Authenticated Control WebSocket (`/ws/control`): mounted behind `require_control_token`.
pub async fn ws_control_handler(
    ws: WebSocketUpgrade,
    ext: Extensions,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    let fanout = ext.get::<Arc<WsEventFanout>>().cloned();
    let device_session = match (ext.get::<ControlCaller>(), ext.get::<Arc<RemoteHub>>()) {
        (Some(ControlCaller::Device(dev_id)), Some(hub)) => {
            let peer_ip = ext
                .get::<ConnectInfo<SocketAddr>>()
                .map(|ConnectInfo(sa)| sa.ip().to_string());
            Some((Arc::clone(hub), dev_id.clone(), peer_ip))
        }
        _ => None,
    };
    ws.on_upgrade(move |socket| handle_ws_connection(socket, engine, fanout, true, device_session))
}

/// Tier 0 Spectrum WebSocket (`/ws/spectrum`): read-only FFT spectrum frames.
pub async fn ws_spectrum_handler(
    ws: WebSocketUpgrade,
    Query(q): Query<SpectrumQuery>,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    let filter = parse_spectrum_source(q.source.as_deref());
    let min_interval = parse_spectrum_min_interval(q.fps);
    ws.on_upgrade(move |socket| handle_ws_spectrum(socket, engine, filter, min_interval))
}

async fn handle_ws_spectrum(
    socket: WebSocket,
    engine: Arc<FireflyEngine>,
    filter: SpectrumSourceFilter,
    min_interval: Option<Duration>,
) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let send_timeout = Duration::from_secs(5);

    // Ensure any early return still wakes `reconcile_stage_router` to stop idle WASAPI helper!
    let _disconnect_guard = SpectrumDisconnectGuard(Arc::clone(&engine));
    let _auto_guard = match filter {
        SpectrumSourceFilter::Auto => Some(engine.register_auto_spectrum_watcher()),
        SpectrumSourceFilter::WeSing => Some(engine.register_wesing_spectrum_watcher()),
        _ => None,
    };
    let mut stage_rx = engine.watch_active_stage_source();

    let mut sub: Option<firefly_audiocap::SpectrumSubscription> = match filter {
        SpectrumSourceFilter::Internal => Some(engine.spectrum.subscribe()),
        SpectrumSourceFilter::External => {
            let s = engine.external_spectrum.subscribe();
            engine.notify_spectrum_subscribers_changed();
            Some(s)
        }
        SpectrumSourceFilter::Auto => {
            if *stage_rx.borrow() != StageSourceKind::Internal {
                let s = engine.external_spectrum.subscribe();
                engine.notify_spectrum_subscribers_changed();
                Some(s)
            } else {
                Some(engine.spectrum.subscribe())
            }
        }
        SpectrumSourceFilter::WeSing => {
            if *stage_rx.borrow() == StageSourceKind::WeSing {
                let s = engine.external_spectrum.subscribe();
                engine.notify_spectrum_subscribers_changed();
                Some(s)
            } else {
                None
            }
        }
    };
    let mut using_external = match filter {
        SpectrumSourceFilter::Internal => false,
        SpectrumSourceFilter::External => true,
        SpectrumSourceFilter::Auto => *stage_rx.borrow() != StageSourceKind::Internal,
        SpectrumSourceFilter::WeSing => *stage_rx.borrow() == StageSourceKind::WeSing,
    };

    let now_ms = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    };
    let init_pkt = sub
        .as_ref()
        .map(|s| s.latest_broadcast())
        .unwrap_or_else(|| firefly_audiocap::SpectrumBroadcast::silence(now_ms()));
    let mut last_active = init_pkt.frame.active;
    let mut last_sent = std::time::Instant::now();
    if tokio::time::timeout(
        send_timeout,
        ws_tx.send(Message::Text(init_pkt.json.as_ref().into())),
    )
    .await
    .map_or(true, |r| r.is_err())
    {
        return;
    }

    let watch_stage = matches!(
        filter,
        SpectrumSourceFilter::Auto | SpectrumSourceFilter::WeSing
    );

    loop {
        tokio::select! {
            pkt_opt = async {
                match sub.as_mut() {
                    Some(s) => s.next_broadcast().await,
                    None => std::future::pending().await,
                }
            } => {
                let Some(pkt) = pkt_opt else { break; };
                if let Some(gap) = min_interval {
                    if pkt.frame.active == last_active && last_sent.elapsed() < gap {
                        continue;
                    }
                }
                last_sent = std::time::Instant::now();
                last_active = pkt.frame.active;
                if tokio::time::timeout(
                    send_timeout,
                    ws_tx.send(Message::Text(pkt.json.as_ref().into())),
                )
                .await
                .map_or(true, |r| r.is_err())
                {
                    break;
                }
            }
            res = stage_rx.changed(), if watch_stage => {
                if res.is_err() {
                    break;
                }
                let next_src = *stage_rx.borrow_and_update();
                let next_ext = match filter {
                    SpectrumSourceFilter::Auto => next_src != StageSourceKind::Internal,
                    SpectrumSourceFilter::WeSing => next_src == StageSourceKind::WeSing,
                    _ => using_external,
                };
                if next_ext != using_external {
                    using_external = next_ext;
                    sub = None;
                    sub = match filter {
                        SpectrumSourceFilter::Auto => {
                            if using_external {
                                Some(engine.external_spectrum.subscribe())
                            } else {
                                Some(engine.spectrum.subscribe())
                            }
                        }
                        SpectrumSourceFilter::WeSing => {
                            if using_external {
                                Some(engine.external_spectrum.subscribe())
                            } else {
                                None
                            }
                        }
                        _ => sub,
                    };
                    engine.notify_spectrum_subscribers_changed();
                    let next_pkt = sub
                        .as_ref()
                        .map(|s| s.latest_broadcast())
                        .unwrap_or_else(|| {
                            firefly_audiocap::SpectrumBroadcast::silence(now_ms())
                        });
                    last_sent = std::time::Instant::now();
                    last_active = next_pkt.frame.active;
                    if tokio::time::timeout(
                        send_timeout,
                        ws_tx.send(Message::Text(next_pkt.json.as_ref().into())),
                    )
                    .await
                    .map_or(true, |r| r.is_err())
                    {
                        break;
                    }
                }
            }
            msg_opt = ws_rx.next() => {
                match msg_opt {
                    Some(Ok(Message::Ping(p))) => {
                        if tokio::time::timeout(send_timeout, ws_tx.send(Message::Pong(p)))
                            .await
                            .map_or(true, |r| r.is_err())
                        {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
    drop(sub);
    drop(_auto_guard);
}

fn dispatch_video_progress_safe(
    engine: &Arc<FireflyEngine>,
    track_id: &str,
    position_secs: f64,
    duration_secs: f64,
    from_obs: bool,
) {
    if track_id.trim().is_empty()
        || !position_secs.is_finite()
        || position_secs < 0.0
        || !duration_secs.is_finite()
        || duration_secs < 0.0
    {
        return;
    }
    engine.report_video_progress_with_origin(track_id, position_secs, duration_secs, from_obs);
}

struct RemoteDeviceWsGuard {
    hub: Arc<RemoteHub>,
    device_id: String,
}

impl Drop for RemoteDeviceWsGuard {
    fn drop(&mut self) {
        self.hub.mark_ws_disconnected(&self.device_id);
    }
}

fn current_wall_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Trim mobile-unused duplicate fields from `StageSnapshot` pushed over `/ws/control`
/// or `GET /api/snapshot?slim=1` to paired phone clients (cuts typical snapshot size ~75%:
/// ~145 KB -> ~35 KB, eliminating Wi-Fi head-of-line RTT spikes during rapid track skips & song requests).
pub(crate) fn slim_snapshot_for_mobile(
    mut snap: firefly_core::model::StageSnapshot,
) -> firefly_core::model::StageSnapshot {
    snap.history.clear();
    snap.idle_playlist.clear();
    snap.wesing_output = None;
    if let Some(ref mut st) = snap.stage_output {
        if st.source == StageSourceKind::Internal {
            st.lyrics = std::sync::Arc::new(Vec::new());
        }
    }
    snap
}

pub(crate) fn prepare_ws_event(ev: EngineEvent, is_mobile_device: bool) -> EngineEvent {
    let safe = redact_event(ev);
    if !is_mobile_device {
        return safe;
    }
    match safe {
        EngineEvent::Snapshot(snap) => EngineEvent::Snapshot(slim_snapshot_for_mobile(snap)),
        EngineEvent::StageOutputChanged {
            mut auto_view,
            capture,
            ..
        } => {
            if let Some(ref mut st) = auto_view {
                if st.source == StageSourceKind::Internal {
                    st.lyrics = std::sync::Arc::new(Vec::new());
                }
            }
            EngineEvent::StageOutputChanged {
                auto_view,
                wesing_view: None,
                capture,
            }
        }
        other => other,
    }
}

/// Coalesce back-to-back redundant pre-serialized `Snapshot` / `ProgressTick` /
/// `StageProgressTick` / `QueueUpdated` packets already sitting in the fan-out channel so rapid
/// bursts never cause Wi-Fi head-of-line lag.
fn drain_coalesced_serialized(
    first: SerializedWsEvent,
    rx: &mut tokio::sync::broadcast::Receiver<SerializedWsEvent>,
) -> Vec<SerializedWsEvent> {
    let mut pending = vec![first];
    for _ in 0..32 {
        match rx.try_recv() {
            Ok(next) => match &next.kind {
                WsCoalesceKind::Snapshot => {
                    pending.retain(|e| {
                        !matches!(e.kind, WsCoalesceKind::Snapshot | WsCoalesceKind::ProgressTick)
                    });
                    pending.push(next);
                }
                WsCoalesceKind::ProgressTick => {
                    pending.retain(|e| !matches!(e.kind, WsCoalesceKind::ProgressTick));
                    pending.push(next);
                }
                WsCoalesceKind::StageProgressTick(sid) => {
                    let target = sid.clone();
                    pending.retain(|e| {
                        !matches!(&e.kind, WsCoalesceKind::StageProgressTick(s) if s == &target)
                    });
                    pending.push(next);
                }
                WsCoalesceKind::QueueUpdated => {
                    pending.retain(|e| !matches!(e.kind, WsCoalesceKind::QueueUpdated));
                    pending.push(next);
                }
                WsCoalesceKind::Other => pending.push(next),
            },
            Err(tokio::sync::broadcast::error::TryRecvError::Empty) | Err(_) => break,
        }
    }
    pending
}

async fn handle_ws_connection(
    socket: WebSocket,
    engine: Arc<FireflyEngine>,
    fanout: Option<Arc<WsEventFanout>>,
    allow_control_commands: bool,
    device_session: Option<(Arc<RemoteHub>, String, Option<String>)>,
) {
    let (mut sender, mut receiver) = socket.split();
    let send_timeout = Duration::from_secs(5);

    let (revoked_rx_opt, device_id_opt, _ws_guard) = match device_session {
        Some((hub, dev_id, peer_ip)) => {
            hub.mark_ws_connected(&dev_id, peer_ip);
            let rx = hub.subscribe_revocations();
            let guard = RemoteDeviceWsGuard {
                hub,
                device_id: dev_id.clone(),
            };
            (Some(rx), Some(dev_id), Some(guard))
        }
        None => (None, None, None),
    };

    let fanout = fanout.unwrap_or_else(|| Arc::new(WsEventFanout::new(Arc::clone(&engine))));
    let is_mobile_device = device_id_opt.is_some();
    // Subscribe BEFORE taking the initial snapshot so events emitted during handshake are never lost.
    let (mut rx, _mobile_guard) = fanout.subscribe(is_mobile_device);

    let init_event = prepare_ws_event(EngineEvent::Snapshot(engine.snapshot()), is_mobile_device);
    if let Ok(txt) = serde_json::to_string(&init_event) {
        if tokio::time::timeout(send_timeout, sender.send(Message::Text(txt.into())))
            .await
            .map_or(true, |r| r.is_err())
        {
            return;
        }
    }

    let (direct_tx, mut direct_rx) = tokio::sync::mpsc::channel::<Message>(32);

    let resync_engine = engine.clone();
    let mut send_task = tokio::spawn(async move {
        let mut revoked_rx = revoked_rx_opt;
        // 20s protocol-level Ping heartbeat catches half-open mobile Wi-Fi sockets cleanly
        let mut ping_ticker = tokio::time::interval(Duration::from_secs(20));
        ping_ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ping_ticker.tick().await;
        loop {
            // `biased;` ensures instant revocation and `sync_pong` replies ALWAYS jump ahead
            // of queued broadcast snapshots — eliminating head-of-line RTT spikes over Wi-Fi!
            tokio::select! {
                biased;
                rev_res = async {
                    match revoked_rx.as_mut() {
                        Some(r) => r.recv().await,
                        None => std::future::pending().await,
                    }
                } => {
                    if let Ok(revoked_id) = rev_res {
                        if device_id_opt.as_deref() == Some(revoked_id.as_str()) {
                            let _ = tokio::time::timeout(
                                Duration::from_secs(1),
                                sender.send(Message::Close(Some(CloseFrame {
                                    code: 4001,
                                    reason: "device_revoked".into(),
                                }))),
                            )
                            .await;
                            break;
                        }
                    }
                }
                direct_opt = direct_rx.recv() => {
                    let Some(msg) = direct_opt else { break; };
                    if tokio::time::timeout(send_timeout, sender.send(msg))
                        .await
                        .map_or(true, |r| r.is_err())
                    {
                        break;
                    }
                }
                _ = ping_ticker.tick() => {
                    if tokio::time::timeout(send_timeout, sender.send(Message::Ping(Vec::new().into())))
                        .await
                        .map_or(true, |r| r.is_err())
                    {
                        break;
                    }
                }
                ev_res = rx.recv() => {
                    match ev_res {
                        Ok(first_pkt) => {
                            let batch = drain_coalesced_serialized(first_pkt, &mut rx);
                            let mut failed = false;
                            for pkt in batch {
                                let json = pkt.json_for(is_mobile_device);
                                if tokio::time::timeout(
                                    send_timeout,
                                    sender.send(Message::Text(json.as_ref().into())),
                                )
                                .await
                                .map_or(true, |r| r.is_err())
                                {
                                    failed = true;
                                    break;
                                }
                            }
                            if failed {
                                break;
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            tracing::warn!(
                                skipped,
                                "WebSocket client lagged; resyncing full snapshot"
                            );
                            let fresh = prepare_ws_event(
                                EngineEvent::Snapshot(resync_engine.snapshot()),
                                is_mobile_device,
                            );
                            if let Ok(txt) = serde_json::to_string(&fresh) {
                                if tokio::time::timeout(
                                    send_timeout,
                                    sender.send(Message::Text(txt.into())),
                                )
                                .await
                                .map_or(true, |r| r.is_err())
                                {
                                    break;
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    loop {
        tokio::select! {
            _ = &mut send_task => {
                break;
            }
            msg_opt = receiver.next() => {
                let Some(Ok(msg)) = msg_opt else { break; };
                if let Message::Text(txt) = msg {
                    if allow_control_commands {
                        if let Ok(cmd) = serde_json::from_str::<WsControlCommand>(&txt) {
                            match cmd {
                                WsControlCommand::SyncPing { client_ms } => {
                                    let (pos_secs, dur_secs, is_playing, rate) =
                                        engine.live_clock_sample();
                                    let pong = serde_json::json!({
                                        "event": "sync_pong",
                                        "data": {
                                            "client_ms": client_ms,
                                            "server_ms": current_wall_ms(),
                                            "position_secs": pos_secs,
                                            "duration_secs": dur_secs,
                                            "playing": is_playing,
                                            "rate": rate,
                                        }
                                    });
                                    if let Ok(s) = serde_json::to_string(&pong) {
                                        let _ = direct_tx.try_send(Message::Text(s.into()));
                                    }
                                }
                                WsControlCommand::PlayNext => {
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.play_next().await;
                                    });
                                }
                                WsControlCommand::TogglePause => engine.toggle_pause(),
                                WsControlCommand::Pause => engine.pause(),
                                WsControlCommand::Resume => engine.resume(),
                                WsControlCommand::Stop => engine.stop(),
                                WsControlCommand::SetVolume { volume } => engine.set_volume(volume),
                                WsControlCommand::SetVideoVolume { volume } => {
                                    engine.set_video_volume(volume)
                                }
                                WsControlCommand::SetMuted { muted } => engine.set_muted(muted),
                                WsControlCommand::SetPitch {
                                    semitones,
                                    preserve_formants,
                                } => {
                                    let _ = engine.set_pitch(semitones, preserve_formants);
                                }
                                WsControlCommand::AdjustPitch { delta } => {
                                    let _ = engine.adjust_pitch(delta);
                                }
                                WsControlCommand::ResetPitch => {
                                    let _ = engine.reset_pitch();
                                }
                                WsControlCommand::ToggleStageLyricPlane { plane } => {
                                    let _ = engine.toggle_stage_lyric_plane(plane);
                                }
                                WsControlCommand::Seek { secs } => engine.seek(secs),
                                WsControlCommand::SetGlobalVideoEnabled { enabled } => {
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.set_global_video_enabled(enabled).await;
                                    });
                                }
                                WsControlCommand::ResyncVideo => {
                                    engine.resync_video_now();
                                }
                                WsControlCommand::SetOrderMode { mode } => {
                                    engine.set_play_order_mode(mode);
                                }
                                WsControlCommand::SetAutoPlayMode { mode } => {
                                    engine.set_auto_play_mode(mode);
                                }
                                WsControlCommand::PromoteQueue { id } => {
                                    engine.promote_queue_item(&id);
                                }
                                WsControlCommand::RemoveQueue { id } => {
                                    engine.remove_queue_item(&id);
                                }
                                WsControlCommand::PlayQueueItem { id } => {
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.play_queue_item(&id).await;
                                    });
                                }
                                WsControlCommand::ClearQueue => {
                                    engine.clear_queue();
                                }
                                WsControlCommand::ClearAlbumQueue => {
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.clear_album_queue().await;
                                    });
                                }
                                WsControlCommand::SwitchEffectMode { mode } => {
                                    let trimmed = mode.trim().to_string();
                                    if !trimmed.is_empty() && trimmed.len() <= 80 {
                                        let mut cfg = engine.config();
                                        cfg.overlay.effect.mode = trimmed;
                                        let _ = engine.update_config(cfg);
                                    }
                                }
                                WsControlCommand::SwitchBoardTheme { theme } => {
                                    let trimmed = theme.trim().to_string();
                                    if !trimmed.is_empty() && trimmed.len() <= 64 {
                                        let mut cfg = engine.config();
                                        cfg.overlay.theme = trimmed;
                                        let _ = engine.update_config(cfg);
                                    }
                                }
                                WsControlCommand::ToggleDesktopLyrics => {
                                    engine.events.publish(EngineEvent::ToggleDesktopLyricsWindow);
                                }
                                WsControlCommand::VideoProgress {
                                    track_id,
                                    position_secs,
                                    duration_secs,
                                    from_obs,
                                } => {
                                    // Control WS clients are desktop/remote controllers (NOT OBS Browser
                                    // Sources) unless explicitly flagged `from_obs: true`.
                                    dispatch_video_progress_safe(
                                        &engine,
                                        &track_id,
                                        position_secs,
                                        duration_secs,
                                        from_obs.unwrap_or(false),
                                    );
                                }
                                WsControlCommand::VideoEnded { track_id } => {
                                    if !track_id.trim().is_empty() {
                                        let eng = Arc::clone(&engine);
                                        tokio::spawn(async move {
                                            let _ = eng.report_video_ended(&track_id).await;
                                        });
                                    }
                                }
                            }
                        }
                    } else if let Ok(cmd) = serde_json::from_str::<WsVideoFeedbackCommand>(&txt) {
                        match cmd {
                            WsVideoFeedbackCommand::VideoProgress {
                                track_id,
                                position_secs,
                                duration_secs,
                                from_obs,
                            } => {
                                dispatch_video_progress_safe(
                                    &engine,
                                    &track_id,
                                    position_secs,
                                    duration_secs,
                                    from_obs.unwrap_or(true),
                                );
                            }
                            WsVideoFeedbackCommand::VideoEnded { track_id } => {
                                if !track_id.trim().is_empty() {
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.report_video_ended(&track_id).await;
                                    });
                                }
                            }
                        }
                    } else {
                        tracing::debug!("Ignored non-renderer command on read-only /ws socket");
                    }
                }
            }
        }
    }

    send_task.abort();
}

// =========================================================================
// Isolated Danmaku Assistant Live Stream (`GET /ws/chat`)
// =========================================================================

pub const MAX_CHAT_WS_CLIENTS: usize = 32;
pub const CHAT_WS_CLIENT_QUEUE_CAP: usize = 64;
const CHAT_WS_WRITE_TIMEOUT: Duration = Duration::from_secs(5);

static ACTIVE_CHAT_WS_CLIENTS: AtomicUsize = AtomicUsize::new(0);

struct ChatWsClientGuard;

impl ChatWsClientGuard {
    fn try_acquire() -> Option<Self> {
        let mut cur = ACTIVE_CHAT_WS_CLIENTS.load(Ordering::Acquire);
        loop {
            if cur >= MAX_CHAT_WS_CLIENTS {
                return None;
            }
            match ACTIVE_CHAT_WS_CLIENTS.compare_exchange_weak(
                cur,
                cur + 1,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => return Some(Self),
                Err(actual) => cur = actual,
            }
        }
    }
}

impl Drop for ChatWsClientGuard {
    fn drop(&mut self) {
        ACTIVE_CHAT_WS_CLIENTS.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Tier 0 read-only live danmaku feed WebSocket (`GET /ws/chat`).
///
/// Enforces:
/// - T13: Explicit `Origin` check on WS handshake (`403 Forbidden` for cross-site public websites).
/// - Max 32 concurrent connections (`503 Service Unavailable` when full).
/// - Subscribe-before-snapshot `(room_generation, seq)` sync contract.
/// - T08: Automatic fresh `Snapshot` resync when `RecvError::Lagged` occurs.
/// - T09: Per-client 64-frame bounded queue + 5s write timeout circuit breaker so a slow client
///   disconnects cleanly and NEVER stalls `LiveChatFeed` or Bilibili WSS ingestion.
pub async fn ws_chat_handler(
    ws: WebSocketUpgrade,
    headers: HeaderMap,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    if let Some(origin) = headers.get(header::ORIGIN) {
        if !is_allowed_ws_origin(origin, headers.get(header::HOST)) {
            return (
                StatusCode::FORBIDDEN,
                "Forbidden WebSocket Origin for /ws/chat",
            )
                .into_response();
        }
    }

    let Some(slot_guard) = ChatWsClientGuard::try_acquire() else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            "Too many concurrent /ws/chat subscribers (limit 32)",
        )
            .into_response();
    };

    ws.on_upgrade(move |socket| handle_chat_ws_socket(socket, engine, slot_guard))
        .into_response()
}

async fn handle_chat_ws_socket(
    socket: WebSocket,
    engine: Arc<FireflyEngine>,
    _slot_guard: ChatWsClientGuard,
) {
    let (mut ws_tx, mut ws_rx) = socket.split();

    // Subscribe BEFORE taking the initial snapshot so zero events are missed across the boundary!
    let mut feed_rx = engine.chat_feed.subscribe();
    let initial_snap = engine.chat_feed.snapshot_event();
    if let Ok(json) = serde_json::to_string(&initial_snap) {
        if tokio::time::timeout(
            CHAT_WS_WRITE_TIMEOUT,
            ws_tx.send(Message::Text(json.into())),
        )
        .await
        .map_or(true, |r| r.is_err())
        {
            engine.chat_feed.record_ws_slow_disconnect();
            return;
        }
    }

    // Per-client bounded 64-frame queue decouples slow sockets from the broadcast pump (T09).
    let (out_tx, mut out_rx) = tokio::sync::mpsc::channel::<Arc<str>>(CHAT_WS_CLIENT_QUEUE_CAP);
    let writer_engine = Arc::clone(&engine);
    let mut writer_task = tokio::spawn(async move {
        let mut ping_iv = tokio::time::interval(Duration::from_secs(25));
        ping_iv.tick().await;
        loop {
            tokio::select! {
                _ = ping_iv.tick() => {
                    if tokio::time::timeout(
                        CHAT_WS_WRITE_TIMEOUT,
                        ws_tx.send(Message::Ping(Vec::new().into())),
                    )
                    .await
                    .map_or(true, |r| r.is_err())
                    {
                        writer_engine.chat_feed.record_ws_slow_disconnect();
                        break;
                    }
                }
                maybe_txt = out_rx.recv() => {
                    let Some(txt) = maybe_txt else { break; };
                    if tokio::time::timeout(
                        CHAT_WS_WRITE_TIMEOUT,
                        ws_tx.send(Message::Text(txt.as_ref().into())),
                    )
                    .await
                    .map_or(true, |r| r.is_err())
                    {
                        writer_engine.chat_feed.record_ws_slow_disconnect();
                        break;
                    }
                }
            }
        }
        let _ = tokio::time::timeout(
            Duration::from_millis(500),
            ws_tx.send(Message::Close(Some(CloseFrame {
                code: 1001,
                reason: "slow client or disconnect".into(),
            }))),
        )
        .await;
    });

    let pump_engine = Arc::clone(&engine);
    let mut pump_task = tokio::spawn(async move {
        // Fast-path `try_send`, falling back to a bounded `send` timeout when the 64-frame queue
        // fills during a burst so `writer_task` always gets a cooperative turn to drain healthy
        // sockets before T09 disconnects genuinely stalled clients.
        async fn enqueue_bounded(
            tx: &tokio::sync::mpsc::Sender<Arc<str>>,
            payload: Arc<str>,
        ) -> Result<(), bool> {
            match tx.try_send(payload) {
                Ok(()) => Ok(()),
                Err(tokio::sync::mpsc::error::TrySendError::Closed(_)) => Err(false),
                Err(tokio::sync::mpsc::error::TrySendError::Full(p)) => {
                    match tokio::time::timeout(Duration::from_millis(750), tx.send(p)).await {
                        Ok(Ok(())) => Ok(()),
                        Ok(Err(_)) => Err(false),
                        Err(_) => Err(true),
                    }
                }
            }
        }

        loop {
            match feed_rx.recv().await {
                Ok(ev) => {
                    let Ok(json) = serde_json::to_string(&ev) else {
                        continue;
                    };
                    if let Err(is_slow) = enqueue_bounded(&out_tx, Arc::from(json)).await {
                        if is_slow {
                            pump_engine.chat_feed.record_ws_slow_disconnect();
                            tracing::debug!(
                                "Disconnecting slow /ws/chat client (64-frame queue backpressure timeout)"
                            );
                        }
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                    // T08: Broadcast lagged -> immediately send fresh authoritative Snapshot!
                    pump_engine.chat_feed.record_ws_lagged_resync();
                    tracing::warn!(skipped, "/ws/chat subscriber lagged; resyncing fresh Snapshot");
                    let fresh = pump_engine.chat_feed.snapshot_event();
                    if let Ok(json) = serde_json::to_string(&fresh) {
                        if let Err(is_slow) = enqueue_bounded(&out_tx, Arc::from(json)).await {
                            if is_slow {
                                pump_engine.chat_feed.record_ws_slow_disconnect();
                            }
                            break;
                        }
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    // Read-only stream: only drain Close/Pong frames and exit cleanly if either task ends.
    loop {
        tokio::select! {
            _ = &mut writer_task => break,
            _ = &mut pump_task => break,
            incoming = ws_rx.next() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                    _ => {}
                }
            }
        }
    }

    pump_task.abort();
    writer_task.abort();
}
