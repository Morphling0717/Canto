//! Native Windows WebView2 silent companion collector for Douyin Live (`DouyinWebviewDriver`).
//!
//! Hard architectural invariants (V2.1):
//! 1. **Zero startup overhead for Bilibili-only users**: NO WebView2 environment or window is ever
//!    created until a `DouyinWebview` slot actually connects, and disconnecting destroys the window.
//! 2. **Fail-closed pre-navigation hardware mute**: Before navigating to any `live.douyin.com` URL,
//!    creates the window on `about:blank`, acquires `ICoreWebView2_8`, calls `SetIsMuted(true)`,
//!    reads back `IsMuted() == true`, and registers `add_IsMutedChanged` to re-enforce mute.
//!    If mute setup fails, navigation is aborted and the slot reports an explicit error.
//! 3. **Exact CDP opcode routing**: Only `response.opcode == 2` (binary frames) are Base64-decoded
//!    into `firefly_liveroom::douyin::pb_webcast`; text frames (`opcode == 1`) are never mis-decoded.
//! 4. **Zero credential leakage**: Douyin cookies stay exclusively inside Chromium's isolated native
//!    profile `{data_dir}/webview2-douyin` — never copied into Canto config, logs, or JSONL files.

use base64::Engine as _;
use firefly_liveroom::douyin::pb_webcast::{decode_cdp_ws_frame, DouyinDecodeError};
use firefly_liveroom::douyin::relay_and_recorder::DouyinJsonlRecorder;
use firefly_liveroom::{
    ConnectionState, DouyinCollectorDiagnostics, DouyinRoomIdentity, DouyinWebviewContext,
    DouyinWebviewDriver, DouyinWebviewTarget, LiveRoomEvent, DOUYIN_COLLECTOR_VERSION,
    DOUYIN_DECODER_VERSION,
};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicI64, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

const DOUYIN_WIN_PREFIX: &str = "douyin-collector-";
const CDP_CHANNEL_CAP: usize = 512;
const VIDEO_PAUSE_DELAY_MS: i64 = 3_000;
const WS_CLOSE_GRACE_MS: i64 = 8_000;
const INITIAL_CONNECT_TIMEOUT_MS: i64 = 20_000;
const STALL_WATCHDOG_MS: i64 = 25_000;

/// Sanitize slot_id into a valid Tauri WebviewWindow label (`[a-zA-Z0-9_-]`).
fn window_label_for_slot(slot_id: &str) -> String {
    let clean: String = slot_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if clean.is_empty() {
        format!("{DOUYIN_WIN_PREFIX}primary")
    } else {
        format!("{DOUYIN_WIN_PREFIX}{clean}")
    }
}

#[derive(Debug)]
enum CdpBridgeMessage {
    WsCreated {
        request_id: String,
        url_host_path: String,
    },
    WsHandshake {
        request_id: String,
        status: u64,
    },
    WsFrame {
        request_id: String,
        opcode: u8,
        payload_data: String,
    },
    WsFrameError {
        request_id: String,
        error_message: String,
    },
    WsClosed {
        request_id: String,
    },
    LoadingFailed {
        request_id: String,
        error_text: String,
        canceled: bool,
    },
    GiftListBody {
        body: String,
        base64_encoded: bool,
    },
    RoomEnterBody {
        body: String,
        base64_encoded: bool,
    },
    AuthRequiredNotice {
        prompt: String,
    },
    NavigationCompleted {
        success: bool,
    },
    ProcessFailed {
        reason: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PageProbeStatus {
    Live,
    Ended,
    VerificationRequired,
    Unknown,
}

struct SlotRuntimeState {
    slot_id: String,
    window_label: String,
    profile_mode: String,
    identity: Mutex<DouyinRoomIdentity>,
    state: Mutex<ConnectionState>,
    webview2_version: Mutex<Option<String>>,
    auth_required_hint: Mutex<Option<String>>,
    last_reconnect_reason: Mutex<Option<String>>,
    recorder: Mutex<Option<Arc<DouyinJsonlRecorder>>>,
    browser_pid: AtomicU32,
    room_live_status: AtomicI32, // -1 unknown, 2 live, 4 ended
    ws_opened_at_ms: AtomicI64,
    last_frame_at_ms: AtomicI64,
    rx_ws_frames: AtomicU64,
    rx_binary_frames: AtomicU64,
    rx_text_frames: AtomicU64,
    decoded_messages: AtomicU64,
    push_frame_decode_errors: AtomicU64,
    gzip_decompress_errors: AtomicU64,
    response_decode_errors: AtomicU64,
    unknown_method_count: AtomicU64,
    reconnect_count: AtomicU64,
    is_muted: AtomicBool,
    mute_guard_triggered: AtomicU64,
    is_document_playing_audio: AtomicBool,
    video_paused: AtomicBool,
    is_visible: AtomicBool,
    gift_catalog_size: AtomicU64,
}

impl SlotRuntimeState {
    fn new(slot_id: String, window_label: String, target: &DouyinWebviewTarget) -> Self {
        let profile_mode = if target.background_timer_keepalive {
            "background_timer_keepalive".into()
        } else {
            "minimal_default".into()
        };
        Self {
            slot_id,
            window_label,
            profile_mode,
            identity: Mutex::new(target.identity.clone()),
            state: Mutex::new(ConnectionState::Connecting),
            webview2_version: Mutex::new(None),
            auth_required_hint: Mutex::new(None),
            last_reconnect_reason: Mutex::new(None),
            recorder: Mutex::new(None),
            browser_pid: AtomicU32::new(0),
            room_live_status: AtomicI32::new(-1),
            ws_opened_at_ms: AtomicI64::new(0),
            last_frame_at_ms: AtomicI64::new(0),
            rx_ws_frames: AtomicU64::new(0),
            rx_binary_frames: AtomicU64::new(0),
            rx_text_frames: AtomicU64::new(0),
            decoded_messages: AtomicU64::new(0),
            push_frame_decode_errors: AtomicU64::new(0),
            gzip_decompress_errors: AtomicU64::new(0),
            response_decode_errors: AtomicU64::new(0),
            unknown_method_count: AtomicU64::new(0),
            reconnect_count: AtomicU64::new(0),
            is_muted: AtomicBool::new(false),
            mute_guard_triggered: AtomicU64::new(0),
            is_document_playing_audio: AtomicBool::new(false),
            video_paused: AtomicBool::new(false),
            is_visible: AtomicBool::new(false),
            gift_catalog_size: AtomicU64::new(0),
        }
    }

    fn snapshot(&self) -> DouyinCollectorDiagnostics {
        let ws_open = self.ws_opened_at_ms.load(Ordering::Relaxed);
        let last_fr = self.last_frame_at_ms.load(Ordering::Relaxed);
        let live_st = self.room_live_status.load(Ordering::Relaxed);
        let pid = self.browser_pid.load(Ordering::Relaxed);
        DouyinCollectorDiagnostics {
            slot_id: self.slot_id.clone(),
            collector_kind: "douyin_webview".into(),
            collector_version: DOUYIN_COLLECTOR_VERSION.into(),
            decoder_version: DOUYIN_DECODER_VERSION.into(),
            webview2_runtime_version: self.webview2_version.lock().clone(),
            room_identity: self.identity.lock().clone(),
            state: *self.state.lock(),
            room_live_status: (live_st >= 0).then_some(live_st),
            auth_required_hint: self.auth_required_hint.lock().clone(),
            ws_opened_at_ms: (ws_open > 0).then_some(ws_open),
            last_frame_at_ms: (last_fr > 0).then_some(last_fr),
            rx_ws_frames: self.rx_ws_frames.load(Ordering::Relaxed),
            rx_binary_frames: self.rx_binary_frames.load(Ordering::Relaxed),
            rx_text_frames: self.rx_text_frames.load(Ordering::Relaxed),
            decoded_messages: self.decoded_messages.load(Ordering::Relaxed),
            push_frame_decode_errors: self.push_frame_decode_errors.load(Ordering::Relaxed),
            gzip_decompress_errors: self.gzip_decompress_errors.load(Ordering::Relaxed),
            response_decode_errors: self.response_decode_errors.load(Ordering::Relaxed),
            unknown_method_count: self.unknown_method_count.load(Ordering::Relaxed),
            reconnect_count: self.reconnect_count.load(Ordering::Relaxed),
            last_reconnect_reason: self.last_reconnect_reason.lock().clone(),
            is_muted: self.is_muted.load(Ordering::Relaxed),
            mute_guard_triggered: self.mute_guard_triggered.load(Ordering::Relaxed),
            is_document_playing_audio: self.is_document_playing_audio.load(Ordering::Relaxed),
            video_paused: self.video_paused.load(Ordering::Relaxed),
            gift_catalog_size: self.gift_catalog_size.load(Ordering::Relaxed) as usize,
            working_set_mb: sample_process_working_set_mb(pid),
            process_cpu_ms: sample_process_cpu_ms(pid),
            browser_profile_mode: Some(self.profile_mode.clone()),
        }
    }
}

pub struct TauriDouyinWebviewDriver {
    app: AppHandle,
    data_dir: PathBuf,
    slots: Arc<Mutex<HashMap<String, Arc<SlotRuntimeState>>>>,
}

impl TauriDouyinWebviewDriver {
    pub fn new(app: AppHandle, data_dir: PathBuf) -> Self {
        Self {
            app,
            data_dir,
            slots: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Destroy all companion windows cleanly during app exit.
    pub fn shutdown(&self) {
        let labels: Vec<String> = self
            .slots
            .lock()
            .drain()
            .map(|(_, st)| st.window_label.clone())
            .collect();
        for label in labels {
            if let Some(w) = self.app.get_webview_window(&label) {
                let _ = w.destroy();
            }
        }
    }

    fn resolve_target_slot(&self, slot_id: Option<&str>) -> Option<Arc<SlotRuntimeState>> {
        let map = self.slots.lock();
        if let Some(sid) = slot_id.filter(|s| !s.trim().is_empty()) {
            map.get(sid).cloned()
        } else {
            map.values().next().cloned()
        }
    }
}

impl DouyinWebviewDriver for TauriDouyinWebviewDriver {
    fn spawn_webview_collector(
        &self,
        rt: &tokio::runtime::Handle,
        target: DouyinWebviewTarget,
        mut ctx: DouyinWebviewContext,
    ) -> JoinHandle<()> {
        let app = self.app.clone();
        let profile_dir = self.data_dir.join("webview2-douyin");
        let slots_map = Arc::clone(&self.slots);
        let slot_id = target.slot_id.clone();
        let label = window_label_for_slot(&slot_id);
        let runtime_state = Arc::new(SlotRuntimeState::new(
            slot_id.clone(),
            label.clone(),
            &target,
        ));
        if let Some(rec) = ctx.recorder.take() {
            *runtime_state.recorder.lock() = Some(rec);
        }
        slots_map
            .lock()
            .insert(slot_id.clone(), Arc::clone(&runtime_state));

        rt.spawn(async move {
            let room_code = target.identity.slot_room_code;
            ctx.shared_room_id.store(room_code, Ordering::Release);

            let is_current = |rx: &tokio::sync::watch::Receiver<bool>| {
                ctx.slot_gen.load(Ordering::Acquire) == ctx.my_gen && !*rx.borrow()
            };

            let emit_status = |st: ConnectionState, msg: String| {
                *runtime_state.state.lock() = st;
                let _ = ctx.tx.send(LiveRoomEvent::StatusChanged {
                    slot_id: slot_id.clone(),
                    room_id: room_code,
                    state: st,
                    message: Some(msg),
                });
            };

            emit_status(
                ConnectionState::Connecting,
                format!("正在启动静音抖音采集窗 ({})...", target.identity.web_rid),
            );

            // Destroy any stale window with the same label first
            if let Some(old_win) = app.get_webview_window(&label) {
                let _ = old_win.destroy();
                tokio::time::sleep(Duration::from_millis(120)).await;
            }

            let mut backoff_secs = 2u64;
            let live_url = format!("https://live.douyin.com/{}", target.identity.web_rid);

            'reconnect: loop {
                if !is_current(&ctx.stop_rx) {
                    break;
                }

                let (cdp_tx, mut cdp_rx) = mpsc::channel::<CdpBridgeMessage>(CDP_CHANNEL_CAP);

                // Build Tauri WebviewWindow on `about:blank` first — NEVER navigate to Douyin until
                // hardware mute (`ICoreWebView2_8::SetIsMuted(true)` + readback `IsMuted() == true`) is verified!
                let win_res = build_silent_douyin_window(
                    &app,
                    &label,
                    &target.identity.web_rid,
                    &profile_dir,
                    target.background_timer_keepalive,
                    Arc::clone(&runtime_state),
                );
                let window = match win_res {
                    Ok(w) => w,
                    Err(err) => {
                        tracing::error!(slot_id = %slot_id, %err, "Failed to create Douyin companion window");
                        emit_status(
                            ConnectionState::Disconnected,
                            format!("创建抖音采集窗口失败：{err}"),
                        );
                        break;
                    }
                };

                // Attach Windows ICoreWebView2_8 mute guard + CDP listeners and ONLY THEN navigate!
                let setup_res = attach_windows_mute_and_cdp(
                    &window,
                    &label,
                    &live_url,
                    Arc::clone(&runtime_state),
                    cdp_tx,
                )
                .await;

                if let Err(err) = setup_res {
                    tracing::error!(slot_id = %slot_id, %err, "Fail-closed: Douyin mute/CDP init failed; aborting navigation");
                    let _ = window.destroy();
                    emit_status(
                        ConnectionState::Disconnected,
                        format!("静音校验或采集初始化失败（已安全中止）：{err}"),
                    );
                    break;
                }

                // Active session tracking for this WebView2 instance
                let mut push_socket_ids: HashSet<String> = HashSet::new();
                let mut first_push_ms: Option<i64> = None;
                let mut ws_closed_at_ms: Option<i64> = None;
                let mut awaiting_user_verify = false;
                let nav_started_ms = chrono::Utc::now().timestamp_millis();
                let mut offline_probes_run: u32 = 0;
                let mut tick = tokio::time::interval(Duration::from_secs(2));
                tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

                let mut need_rebuild_reason: Option<String> = None;

                loop {
                    tokio::select! {
                        _ = ctx.stop_rx.changed() => {
                            break;
                        }
                        _ = tick.tick() => {
                            if !is_current(&ctx.stop_rx) {
                                break;
                            }
                            // Periodic mute + audio-attempt verification (V2.1 §2.1)
                            verify_window_mute_and_audio_state(&window, &runtime_state);

                            let now_ms = chrono::Utc::now().timestamp_millis();
                            // If all push sockets closed and did not self-recover (e.g. via page reload) within grace window, rebuild!
                            if !awaiting_user_verify {
                                if let Some(closed_ms) = ws_closed_at_ms {
                                    if now_ms.saturating_sub(closed_ms) >= WS_CLOSE_GRACE_MS {
                                        match probe_page_status(&window, &runtime_state, &target.identity.web_rid).await {
                                            PageProbeStatus::Ended => {
                                                emit_status(
                                                    ConnectionState::Disconnected,
                                                    format!("抖音直播间 {} 已下播", target.identity.web_rid),
                                                );
                                                release_cdp_receivers_for_window(&window, &label);
                                                let _ = window.destroy();
                                                break 'reconnect;
                                            }
                                            PageProbeStatus::VerificationRequired => {
                                                awaiting_user_verify = true;
                                                ws_closed_at_ms = None;
                                                let msg = "抖音页面触发人机安全验证：请点击「打开抖音窗口」手动完成验证或扫码登录，完成后自动恢复采集".to_string();
                                                *runtime_state.auth_required_hint.lock() = Some("需要人工完成安全验证或登录".into());
                                                let _ = ctx.tx.send(LiveRoomEvent::LoginNotice {
                                                    slot_id: slot_id.clone(),
                                                    room_id: room_code,
                                                    message: msg.clone(),
                                                });
                                                emit_status(ConnectionState::Connecting, msg);
                                            }
                                            _ => {
                                                need_rebuild_reason = Some("抖音弹幕 WebSocket 连接已关闭".into());
                                                break;
                                            }
                                        }
                                    }
                                }
                            }

                            // If no live push frame has arrived yet after 4.5s, probe DOM/URL for offline room or human verification gate
                            if first_push_ms.is_none()
                                && !awaiting_user_verify
                                && now_ms.saturating_sub(nav_started_ms) >= 4_500
                                && offline_probes_run < 3
                            {
                                offline_probes_run += 1;
                                match probe_page_status(&window, &runtime_state, &target.identity.web_rid).await {
                                    PageProbeStatus::Ended => {
                                        emit_status(
                                            ConnectionState::Disconnected,
                                            format!("抖音直播间 {} 当前未开播、已下播或不存在", target.identity.web_rid),
                                        );
                                        release_cdp_receivers_for_window(&window, &label);
                                        let _ = window.destroy();
                                        break 'reconnect;
                                    }
                                    PageProbeStatus::VerificationRequired => {
                                        awaiting_user_verify = true;
                                        let msg = "抖音页面触发人机安全验证：请点击「打开抖音窗口」手动完成验证或扫码登录，完成后自动恢复采集".to_string();
                                        *runtime_state.auth_required_hint.lock() = Some("需要人工完成安全验证或登录".into());
                                        let _ = ctx.tx.send(LiveRoomEvent::LoginNotice {
                                            slot_id: slot_id.clone(),
                                            room_id: room_code,
                                            message: msg.clone(),
                                        });
                                        emit_status(ConnectionState::Connecting, msg);
                                    }
                                    _ => {}
                                }
                            }

                            // Initial connect watchdog: if this window never received a push frame within 20s (and isn't waiting for human verification), rebuild cleanly
                            if first_push_ms.is_none()
                                && !awaiting_user_verify
                                && now_ms.saturating_sub(nav_started_ms) >= INITIAL_CONNECT_TIMEOUT_MS
                            {
                                match probe_page_status(&window, &runtime_state, &target.identity.web_rid).await {
                                    PageProbeStatus::Ended => {
                                        emit_status(
                                            ConnectionState::Disconnected,
                                            format!("抖音直播间 {} 当前未开播、已下播或不存在", target.identity.web_rid),
                                        );
                                        release_cdp_receivers_for_window(&window, &label);
                                        let _ = window.destroy();
                                        break 'reconnect;
                                    }
                                    PageProbeStatus::VerificationRequired => {
                                        awaiting_user_verify = true;
                                        let msg = "抖音页面触发人机安全验证：请点击「打开抖音窗口」手动完成验证或扫码登录，完成后自动恢复采集".to_string();
                                        *runtime_state.auth_required_hint.lock() = Some("需要人工完成安全验证或登录".into());
                                        let _ = ctx.tx.send(LiveRoomEvent::LoginNotice {
                                            slot_id: slot_id.clone(),
                                            room_id: room_code,
                                            message: msg.clone(),
                                        });
                                        emit_status(ConnectionState::Connecting, msg);
                                    }
                                    _ => {
                                        need_rebuild_reason = Some("等待抖音弹幕建连超时 (20s)".into());
                                        break;
                                    }
                                }
                            }

                            // Post-WSS smart video pause saver (only after >=3s of steady frames AND window hidden)
                            if let Some(first_ms) = first_push_ms {
                                if !runtime_state.video_paused.load(Ordering::Relaxed)
                                    && !runtime_state.is_visible.load(Ordering::Relaxed)
                                    && now_ms.saturating_sub(first_ms) >= VIDEO_PAUSE_DELAY_MS
                                {
                                    pause_page_video_decoding(&window, &runtime_state);
                                }

                                // 25s stall watchdog: if frames stop arriving after we went Live, recover cleanly
                                let last_fr = runtime_state.last_frame_at_ms.load(Ordering::Relaxed);
                                if last_fr > 0 && now_ms.saturating_sub(last_fr) > STALL_WATCHDOG_MS {
                                    if probe_page_status(&window, &runtime_state, &target.identity.web_rid).await == PageProbeStatus::Ended {
                                        emit_status(
                                            ConnectionState::Disconnected,
                                            format!("抖音直播间 {} 当前未开播或已下播", target.identity.web_rid),
                                        );
                                        release_cdp_receivers_for_window(&window, &label);
                                        let _ = window.destroy();
                                        break 'reconnect;
                                    }
                                    need_rebuild_reason = Some("超过 25 秒未收到新弹幕帧，正在自动恢复".into());
                                    break;
                                }
                            }
                        }
                        Some(msg) = cdp_rx.recv() => {
                            if !is_current(&ctx.stop_rx) {
                                break;
                            }
                            match msg {
                                CdpBridgeMessage::WsCreated { request_id, url_host_path } => {
                                    tracing::info!(slot_id = %slot_id, %request_id, %url_host_path, "Douyin companion observed WebSocket creation");
                                    // If a fresh Douyin push socket opens during a page reload, give it a full grace window to finish handshaking
                                    if url_host_path.contains("/webcast/im/push") && ws_closed_at_ms.is_some() {
                                        ws_closed_at_ms = Some(chrono::Utc::now().timestamp_millis());
                                    }
                                }
                                CdpBridgeMessage::WsHandshake { request_id, status } => {
                                    tracing::info!(slot_id = %slot_id, %request_id, status, "Douyin companion WebSocket handshake response");
                                }
                                CdpBridgeMessage::WsFrameError { request_id, error_message } => {
                                    tracing::warn!(slot_id = %slot_id, %request_id, %error_message, "Douyin companion WebSocket frame error");
                                }
                                CdpBridgeMessage::LoadingFailed { request_id, error_text, canceled } => {
                                    tracing::info!(slot_id = %slot_id, %request_id, %error_text, canceled, "Douyin companion tracked request failed");
                                }
                                CdpBridgeMessage::WsFrame { request_id, opcode, payload_data } => {
                                    runtime_state.rx_ws_frames.fetch_add(1, Ordering::Relaxed);
                                    if opcode == 1 {
                                        runtime_state.rx_text_frames.fetch_add(1, Ordering::Relaxed);
                                    } else if opcode == 2 {
                                        runtime_state.rx_binary_frames.fetch_add(1, Ordering::Relaxed);
                                    }

                                    let cur_identity = runtime_state.identity.lock().clone();
                                    match decode_cdp_ws_frame(
                                        opcode,
                                        &payload_data,
                                        &cur_identity,
                                        &slot_id,
                                        &ctx.douyin_gifts,
                                        &ctx.telemetry,
                                    ) {
                                        Ok(decoded) => {
                                            if let Some(internal_id) = decoded.discovered_internal_room_id {
                                                let mut id_guard = runtime_state.identity.lock();
                                                if id_guard.internal_room_id.is_none() {
                                                    id_guard.internal_room_id = Some(internal_id);
                                                }
                                            }
                                            if !decoded.unknown_methods.is_empty() {
                                                runtime_state.unknown_method_count.fetch_add(
                                                    decoded.unknown_methods.len() as u64,
                                                    Ordering::Relaxed,
                                                );
                                            }
                                            let is_push = decoded.payload_type == "msg" || decoded.payload_type == "push";
                                            if is_push {
                                                let now_ms = chrono::Utc::now().timestamp_millis();
                                                push_socket_ids.insert(request_id);
                                                ws_closed_at_ms = None;
                                                awaiting_user_verify = false;
                                                runtime_state.last_frame_at_ms.store(now_ms, Ordering::Relaxed);
                                                if first_push_ms.is_none() {
                                                    first_push_ms = Some(now_ms);
                                                    runtime_state.ws_opened_at_ms.store(now_ms, Ordering::Relaxed);
                                                    runtime_state.room_live_status.store(2, Ordering::Relaxed);
                                                    backoff_secs = 2;
                                                    tracing::info!(slot_id = %slot_id, web_rid = %target.identity.web_rid, "Douyin live WSS stream active");
                                                    let hint = runtime_state.auth_required_hint.lock().clone();
                                                    let status_msg = match hint {
                                                        Some(_) => format!(
                                                            "已连接抖音 {}（游客态：部分礼物可能受限，可打开窗口扫码登录）",
                                                            target.identity.web_rid
                                                        ),
                                                        None => format!(
                                                            "已连接抖音直播间 {}（后台静音监听中）",
                                                            target.identity.web_rid
                                                        ),
                                                    };
                                                    emit_status(ConnectionState::Connected, status_msg);
                                                }
                                            }
                                            let rec_opt = runtime_state.recorder.lock().clone();
                                            for item in decoded.items {
                                                runtime_state.decoded_messages.fetch_add(1, Ordering::Relaxed);
                                                for ev in item.events {
                                                    if let Some(ref rec) = rec_opt {
                                                        rec.append(
                                                            &target.identity.web_rid,
                                                            &slot_id,
                                                            &item.raw_method,
                                                            (!item.source_msg_id.is_empty()).then_some(item.source_msg_id.clone()),
                                                            &ev,
                                                        );
                                                    }
                                                    let _ = ctx.tx.send(ev);
                                                }
                                            }
                                            runtime_state.gift_catalog_size.store(
                                                ctx.douyin_gifts.len() as u64,
                                                Ordering::Relaxed,
                                            );
                                        }
                                        Err(DouyinDecodeError::GzipDecompressFailed(_))
                                        | Err(DouyinDecodeError::DecompressedTooLarge) => {
                                            runtime_state.gzip_decompress_errors.fetch_add(1, Ordering::Relaxed);
                                        }
                                        Err(DouyinDecodeError::MalformedResponse) => {
                                            runtime_state.response_decode_errors.fetch_add(1, Ordering::Relaxed);
                                        }
                                        Err(DouyinDecodeError::InvalidBase64(_))
                                        | Err(DouyinDecodeError::MalformedPushFrame)
                                        | Err(DouyinDecodeError::FrameTooLarge(_)) => {
                                            // Non-Douyin auxiliary sockets on the page may send non-PushFrame binary packets;
                                            // count for telemetry without dropping the live session.
                                            runtime_state.push_frame_decode_errors.fetch_add(1, Ordering::Relaxed);
                                        }
                                    }
                                }
                                CdpBridgeMessage::WsClosed { request_id } => {
                                    if push_socket_ids.remove(&request_id) {
                                        if push_socket_ids.is_empty() {
                                            tracing::info!(slot_id = %slot_id, %request_id, "Douyin push WebSocket closed; waiting grace window before rebuild");
                                            ws_closed_at_ms = Some(chrono::Utc::now().timestamp_millis());
                                        }
                                    } else {
                                        tracing::info!(slot_id = %slot_id, %request_id, "Douyin auxiliary/pre-push WebSocket closed");
                                    }
                                }
                                CdpBridgeMessage::GiftListBody { body, base64_encoded } => {
                                    let raw_bytes = if base64_encoded {
                                        base64::engine::general_purpose::STANDARD
                                            .decode(body.as_bytes())
                                            .unwrap_or_default()
                                    } else {
                                        body.into_bytes()
                                    };
                                    if !raw_bytes.is_empty() {
                                        let added = ctx.douyin_gifts.ingest_webcast_gift_list_json(&raw_bytes);
                                        if added > 0 {
                                            let total = ctx.douyin_gifts.len();
                                            runtime_state.gift_catalog_size.store(total as u64, Ordering::Relaxed);
                                            tracing::info!(slot_id = %slot_id, added, total, bytes = raw_bytes.len(), "Populated Douyin gift catalog from /webcast/gift/list/");
                                        } else {
                                            let keys = serde_json::from_slice::<serde_json::Value>(&raw_bytes)
                                                .ok()
                                                .and_then(|v| v["data"].as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()))
                                                .unwrap_or_default();
                                            tracing::info!(slot_id = %slot_id, bytes = raw_bytes.len(), ?keys, "Received /webcast/gift/list/ body with 0 parsed gifts");
                                        }
                                    }
                                }
                                CdpBridgeMessage::RoomEnterBody { body, base64_encoded } => {
                                    let raw_bytes = if base64_encoded {
                                        base64::engine::general_purpose::STANDARD
                                            .decode(body.as_bytes())
                                            .unwrap_or_default()
                                    } else {
                                        body.into_bytes()
                                    };
                                    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&raw_bytes) {
                                        let api_code = v["status_code"].as_i64().unwrap_or(0);
                                        let room_status = v["data"]["room_status"].as_i64();
                                        let room_arr_len = v["data"]["data"].as_array().map(|a| a.len()).unwrap_or(0);
                                        let first_room = v["data"]["data"].as_array().and_then(|a| a.first());
                                        let first_status = first_room.and_then(|r| r["status"].as_i64());
                                        let id_str = first_room
                                            .and_then(|r| r["id_str"].as_str())
                                            .filter(|s| !s.is_empty())
                                            .map(|s| s.to_string());
                                        let prompts = v["data"]["prompts"]
                                            .as_str()
                                            .or_else(|| v["data"]["message"].as_str())
                                            .unwrap_or_default()
                                            .trim()
                                            .to_string();
                                        tracing::info!(
                                            slot_id = %slot_id,
                                            api_code,
                                            ?room_status,
                                            room_arr_len,
                                            ?first_status,
                                            has_id = id_str.is_some(),
                                            %prompts,
                                            "Observed /webcast/room/web/enter/ response"
                                        );
                                        if let Some(iid) = id_str {
                                            let mut id_guard = runtime_state.identity.lock();
                                            if id_guard.internal_room_id.is_none() {
                                                id_guard.internal_room_id = Some(iid);
                                            }
                                        }
                                        // Douyin /webcast/room/web/enter/:
                                        // - room_status == 2 or first_room.status == 4 => ended / offline
                                        // - api_code == 0 with empty data[] => room does not exist / not live
                                        // - api_code != 0 and != 20003 => unavailable / invalid room
                                        let is_offline = first_status == Some(4)
                                            || room_status == Some(2)
                                            || (api_code == 0 && room_arr_len == 0 && room_status != Some(0))
                                            || (api_code != 0 && api_code != 20003);
                                        if is_offline {
                                            runtime_state.room_live_status.store(4, Ordering::Relaxed);
                                            let detail = if !prompts.is_empty() {
                                                format!("抖音直播间 {} 未开播或不可访问（{prompts}）", target.identity.web_rid)
                                            } else {
                                                format!("抖音直播间 {} 当前未开播、已下播或不存在", target.identity.web_rid)
                                            };
                                            emit_status(ConnectionState::Disconnected, detail);
                                            release_cdp_receivers_for_window(&window, &label);
                                            let _ = window.destroy();
                                            break 'reconnect;
                                        } else if first_status == Some(2) || room_status == Some(0) {
                                            runtime_state.room_live_status.store(2, Ordering::Relaxed);
                                        }
                                    }
                                }
                                CdpBridgeMessage::AuthRequiredNotice { prompt } => {
                                    let mut guard = runtime_state.auth_required_hint.lock();
                                    if guard.is_none() {
                                        *guard = Some(prompt.clone());
                                        drop(guard);
                                        let _ = ctx.tx.send(LiveRoomEvent::LoginNotice {
                                            slot_id: slot_id.clone(),
                                            room_id: room_code,
                                            message: format!("抖音提示：{prompt}（可在「05 连接」打开静音抖音窗口扫码登录）"),
                                        });
                                    }
                                }
                                CdpBridgeMessage::NavigationCompleted { success } => {
                                    verify_window_mute_and_audio_state(&window, &runtime_state);
                                    // After in-page reload, allow video pause to re-engage once WSS stabilizes again
                                    runtime_state.video_paused.store(false, Ordering::Relaxed);
                                    if success {
                                        match probe_page_status(&window, &runtime_state, &target.identity.web_rid).await {
                                            PageProbeStatus::Ended => {
                                                emit_status(
                                                    ConnectionState::Disconnected,
                                                    format!("抖音直播间 {} 当前未开播", target.identity.web_rid),
                                                );
                                                release_cdp_receivers_for_window(&window, &label);
                                                let _ = window.destroy();
                                                break 'reconnect;
                                            }
                                            PageProbeStatus::VerificationRequired => {
                                                awaiting_user_verify = true;
                                                let msg = "抖音页面触发人机安全验证：请点击「打开抖音窗口」手动完成验证或扫码登录，完成后自动恢复采集".to_string();
                                                *runtime_state.auth_required_hint.lock() = Some("需要人工完成安全验证或登录".into());
                                                let _ = ctx.tx.send(LiveRoomEvent::LoginNotice {
                                                    slot_id: slot_id.clone(),
                                                    room_id: room_code,
                                                    message: msg.clone(),
                                                });
                                                emit_status(ConnectionState::Connecting, msg);
                                            }
                                            _ => {}
                                        }
                                    }
                                }
                                CdpBridgeMessage::ProcessFailed { reason } => {
                                    need_rebuild_reason = Some(format!("伴生浏览器渲染进程异常：{reason}"));
                                    break;
                                }
                            }
                        }
                    }
                }

                // Tear down current WebView2 window cleanly & release retained CDP receiver COM refs
                release_cdp_receivers_for_window(&window, &label);
                let _ = window.destroy();
                runtime_state.video_paused.store(false, Ordering::Relaxed);

                if !is_current(&ctx.stop_rx) {
                    break;
                }

                let reason = need_rebuild_reason.unwrap_or_else(|| "采集会话中断".into());
                runtime_state.reconnect_count.fetch_add(1, Ordering::Relaxed);
                *runtime_state.last_reconnect_reason.lock() = Some(reason.clone());
                emit_status(
                    ConnectionState::Reconnecting,
                    format!("{reason}，{backoff_secs} 秒后自动重连..."),
                );

                tokio::select! {
                    _ = ctx.stop_rx.changed() => break,
                    _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                }
                backoff_secs = (backoff_secs * 2).min(30);
            }

            // Clean up slot diagnostics on full exit unless a newer generation already replaced this slot
            if let Some(w) = app.get_webview_window(&label) {
                if ctx.slot_gen.load(Ordering::Acquire) == ctx.my_gen {
                    let _ = w.destroy();
                }
            }
            {
                let mut map = slots_map.lock();
                if map
                    .get(&slot_id)
                    .is_some_and(|cur| Arc::ptr_eq(cur, &runtime_state))
                {
                    map.remove(&slot_id);
                }
            }
        })
    }

    fn show_companion_window(&self, slot_id: Option<&str>) -> Result<(), String> {
        let Some(st) = self.resolve_target_slot(slot_id) else {
            return Err("当前没有正在运行的抖音采集房间，请先连接一个抖音直播间".into());
        };
        let Some(win) = self.app.get_webview_window(&st.window_label) else {
            return Err("抖音采集窗口正在初始化中，请稍候重试".into());
        };
        // Re-verify hardware mute BEFORE bringing companion window to foreground!
        verify_window_mute_and_audio_state(&win, &st);
        if !st.is_muted.load(Ordering::Relaxed) {
            return Err("静音校验未通过，为防止直播回声已阻止前台显示".into());
        }
        st.is_visible.store(true, Ordering::Relaxed);
        win.show().map_err(|e| format!("打开抖音窗口失败: {e}"))?;
        let _ = win.set_focus();
        Ok(())
    }

    fn hide_companion_window(&self, slot_id: Option<&str>) -> Result<(), String> {
        let Some(st) = self.resolve_target_slot(slot_id) else {
            return Ok(());
        };
        st.is_visible.store(false, Ordering::Relaxed);
        if let Some(win) = self.app.get_webview_window(&st.window_label) {
            verify_window_mute_and_audio_state(&win, &st);
            let _ = win.hide();
        }
        Ok(())
    }

    fn set_recording_path(
        &self,
        slot_id: Option<&str>,
        path: Option<PathBuf>,
    ) -> Result<(), String> {
        let Some(st) = self.resolve_target_slot(slot_id) else {
            return Err("当前没有正在运行的抖音采集房间".into());
        };
        if let Some(p) = path {
            let rec = Arc::new(DouyinJsonlRecorder::open(p)?);
            *st.recorder.lock() = Some(rec);
        } else {
            *st.recorder.lock() = None;
        }
        Ok(())
    }

    fn diagnostics(&self, slot_id: Option<&str>) -> Vec<DouyinCollectorDiagnostics> {
        let map = self.slots.lock();
        if let Some(sid) = slot_id.filter(|s| !s.trim().is_empty()) {
            map.get(sid).map(|s| vec![s.snapshot()]).unwrap_or_default()
        } else {
            map.values().map(|s| s.snapshot()).collect()
        }
    }
}

fn build_silent_douyin_window(
    app: &AppHandle,
    label: &str,
    web_rid: &str,
    profile_dir: &PathBuf,
    background_timer_keepalive: bool,
    runtime_state: Arc<SlotRuntimeState>,
) -> Result<WebviewWindow, String> {
    let _ = std::fs::create_dir_all(profile_dir);
    let mut browser_args =
        String::from("--disk-cache-size=67108864 --media-cache-size=33554432");
    if background_timer_keepalive {
        browser_args.push_str(
            " --disable-background-timer-throttling --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling",
        );
    }

    let blank_url: tauri::Url = "about:blank".parse().expect("valid about:blank url");
    let win = WebviewWindowBuilder::new(app, label, WebviewUrl::External(blank_url))
        .title(format!("歌匣 · 抖音伴生采集窗 ({web_rid} · 已硬件静音)"))
        .inner_size(1120.0, 760.0)
        .center()
        .visible(false)
        .skip_taskbar(false)
        .data_directory(profile_dir.clone())
        .additional_browser_args(&browser_args)
        .build()
        .map_err(|e| format!("{e}"))?;

    // Clicking 'X' hides back to silent background instead of destroying the live WSS session!
    let win_for_close = win.clone();
    let st_for_close = Arc::clone(&runtime_state);
    win.on_window_event(move |ev| {
        if let WindowEvent::CloseRequested { api, .. } = ev {
            api.prevent_close();
            st_for_close.is_visible.store(false, Ordering::Relaxed);
            verify_window_mute_and_audio_state(&win_for_close, &st_for_close);
            let _ = win_for_close.hide();
        }
    });

    Ok(win)
}

#[cfg(target_os = "windows")]
thread_local! {
    // Keep WebView2 CDP event receiver COM objects alive on the STA UI thread for the full
    // lifetime of each companion window so COM refcount release can never drop event delivery.
    static CDP_RECEIVER_KEEPALIVE: std::cell::RefCell<
        HashMap<
            String,
            Vec<webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2DevToolsProtocolEventReceiver>,
        >,
    > = std::cell::RefCell::new(HashMap::new());
}

#[cfg(target_os = "windows")]
fn release_cdp_receivers_for_window(window: &WebviewWindow, label: &str) {
    let key = label.to_string();
    let _ = window.with_webview(move |_| {
        CDP_RECEIVER_KEEPALIVE.with(|cell| {
            cell.borrow_mut().remove(&key);
        });
    });
}

#[cfg(not(target_os = "windows"))]
fn release_cdp_receivers_for_window(_window: &WebviewWindow, _label: &str) {}

#[cfg(target_os = "windows")]
async fn attach_windows_mute_and_cdp(
    window: &WebviewWindow,
    label: &str,
    live_url: &str,
    runtime_state: Arc<SlotRuntimeState>,
    cdp_tx: mpsc::Sender<CdpBridgeMessage>,
) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        GetAvailableCoreWebView2BrowserVersionString, ICoreWebView2_8,
    };
    use webview2_com::{
        CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler,
        IsMutedChangedEventHandler, NavigationCompletedEventHandler, ProcessFailedEventHandler,
    };
    use windows::core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::System::Com::CoTaskMemFree;

    let (done_tx, done_rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let done_tx = Arc::new(Mutex::new(Some(done_tx)));
    let target_url = live_url.to_string();
    let receiver_key = label.to_string();

    window
        .with_webview(move |platform_wv| {
            let result: Result<(), String> = (|| unsafe {
                let controller = platform_wv.controller();
                let core = controller
                    .CoreWebView2()
                    .map_err(|e| format!("获取 CoreWebView2 失败: {e}"))?;

                // Sample WebView2 runtime version + browser PID for diagnostics
                let mut ver_ptr = PWSTR::null();
                if GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut ver_ptr)
                    .is_ok()
                    && !ver_ptr.is_null()
                {
                    if let Ok(ver) = ver_ptr.to_string() {
                        *runtime_state.webview2_version.lock() = Some(ver);
                    }
                    CoTaskMemFree(Some(ver_ptr.0 as _));
                }
                let mut pid = 0u32;
                if core.BrowserProcessId(&mut pid).is_ok() {
                    runtime_state.browser_pid.store(pid, Ordering::Relaxed);
                }

                // 1) HARD FAIL-CLOSED MUTE INIT BEFORE ANY DOUYIN NAVIGATION (V2.1 §2.1)
                let wv8: ICoreWebView2_8 = core
                    .cast()
                    .map_err(|e| format!("当前系统 WebView2 不支持 ICoreWebView2_8 硬件静音接口: {e}"))?;
                wv8.SetIsMuted(true)
                    .map_err(|e| format!("设置 WebView2 硬件静音失败: {e}"))?;
                let mut muted_check = BOOL(0);
                wv8.IsMuted(&mut muted_check)
                    .map_err(|e| format!("回读 WebView2 静音状态失败: {e}"))?;
                if !muted_check.as_bool() {
                    return Err("回读 WebView2 IsMuted 返回 false，已熔断阻止导航".into());
                }
                runtime_state.is_muted.store(true, Ordering::Relaxed);

                // 2) Permanent IsMutedChanged guard — re-enforces mute if anything ever flips it
                let st_mute = Arc::clone(&runtime_state);
                let mut mute_token = 0i64;
                let mute_handler = IsMutedChangedEventHandler::create(Box::new(move |sender, _| {
                    if let Some(wv) = sender {
                        if let Ok(wv8_inner) = wv.cast::<ICoreWebView2_8>() {
                            let mut cur = BOOL(0);
                            if wv8_inner.IsMuted(&mut cur).is_ok() && !cur.as_bool() {
                                let _ = wv8_inner.SetIsMuted(true);
                                let mut recheck = BOOL(0);
                                let ok = wv8_inner.IsMuted(&mut recheck).is_ok()
                                    && recheck.as_bool();
                                st_mute.is_muted.store(ok, Ordering::Relaxed);
                                st_mute.mute_guard_triggered.fetch_add(1, Ordering::Relaxed);
                                tracing::warn!(
                                    slot_id = %st_mute.slot_id,
                                    re_muted = ok,
                                    "Detected unexpected Douyin WebView2 unmute; re-enforced hardware mute"
                                );
                            }
                        }
                    }
                    Ok(())
                }));
                let _ = wv8.add_IsMutedChanged(&mute_handler, &mut mute_token);

                // 3) NavigationCompleted & ProcessFailed lifecycle hooks
                let tx_nav = cdp_tx.clone();
                let mut nav_token = 0i64;
                let nav_handler = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                    let success = args
                        .and_then(|a| {
                            let mut ok = BOOL(0);
                            a.IsSuccess(&mut ok).ok().map(|_| ok.as_bool())
                        })
                        .unwrap_or(false);
                    let _ = tx_nav.try_send(CdpBridgeMessage::NavigationCompleted { success });
                    Ok(())
                }));
                let _ = core.add_NavigationCompleted(&nav_handler, &mut nav_token);

                let tx_fail = cdp_tx.clone();
                let mut fail_token = 0i64;
                let fail_handler = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                    let kind_str = args
                        .map(|a| {
                            let mut k = Default::default();
                            if a.ProcessFailedKind(&mut k).is_ok() {
                                format!("{k:?}")
                            } else {
                                "unknown".into()
                            }
                        })
                        .unwrap_or_else(|| "unknown".into());
                    let _ = tx_fail.try_send(CdpBridgeMessage::ProcessFailed { reason: kind_str });
                    Ok(())
                }));
                let _ = core.add_ProcessFailed(&fail_handler, &mut fail_token);

                // 4) Enable CDP Network domain with sufficient buffer so live FLV/HLS chunks
                //    never evict /webcast/gift/list/ (3.6MB) or /webcast/room/web/enter/ bodies.
                //    IMPORTANT: Register all event receivers FIRST, then call `Network.enable`,
                //    and ONLY call `core.Navigate(live_url)` INSIDE `Network.enable`'s completion
                //    callback so navigation can NEVER race ahead of CDP attachment!

                // 4a) Network.webSocketCreated
                let ws_created_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from("Network.webSocketCreated"))
                    .map_err(|e| format!("注册 Network.webSocketCreated 失败: {e}"))?;
                let tx_wsc = cdp_tx.clone();
                let mut wsc_token = 0i64;
                let wsc_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        if let Some(json_str) = extract_cdp_event_json(args) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) {
                                let request_id =
                                    v["requestId"].as_str().unwrap_or_default().to_string();
                                let raw_url = v["url"].as_str().unwrap_or_default();
                                let clean = raw_url.split('?').next().unwrap_or(raw_url).to_string();
                                if !request_id.is_empty() {
                                    let _ = tx_wsc.try_send(CdpBridgeMessage::WsCreated {
                                        request_id,
                                        url_host_path: clean,
                                    });
                                }
                            }
                        }
                        Ok(())
                    },
                ));
                let _ = ws_created_rx.add_DevToolsProtocolEventReceived(&wsc_handler, &mut wsc_token);

                // 4b) Network.webSocketHandshakeResponseReceived & webSocketFrameError
                let ws_hs_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from(
                        "Network.webSocketHandshakeResponseReceived",
                    ))
                    .map_err(|e| format!("注册 Network.webSocketHandshakeResponseReceived 失败: {e}"))?;
                let tx_wshs = cdp_tx.clone();
                let mut wshs_token = 0i64;
                let wshs_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        if let Some(json_str) = extract_cdp_event_json(args) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) {
                                let request_id =
                                    v["requestId"].as_str().unwrap_or_default().to_string();
                                let status = v["response"]["status"].as_u64().unwrap_or(0);
                                if !request_id.is_empty() {
                                    let _ = tx_wshs.try_send(CdpBridgeMessage::WsHandshake {
                                        request_id,
                                        status,
                                    });
                                }
                            }
                        }
                        Ok(())
                    },
                ));
                let _ = ws_hs_rx.add_DevToolsProtocolEventReceived(&wshs_handler, &mut wshs_token);

                let ws_err_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from(
                        "Network.webSocketFrameError",
                    ))
                    .map_err(|e| format!("注册 Network.webSocketFrameError 失败: {e}"))?;
                let tx_wserr = cdp_tx.clone();
                let mut wserr_token = 0i64;
                let wserr_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        if let Some(json_str) = extract_cdp_event_json(args) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) {
                                let request_id =
                                    v["requestId"].as_str().unwrap_or_default().to_string();
                                let error_message =
                                    v["errorMessage"].as_str().unwrap_or_default().to_string();
                                if !request_id.is_empty() {
                                    let _ = tx_wserr.try_send(CdpBridgeMessage::WsFrameError {
                                        request_id,
                                        error_message,
                                    });
                                }
                            }
                        }
                        Ok(())
                    },
                ));
                let _ = ws_err_rx.add_DevToolsProtocolEventReceived(&wserr_handler, &mut wserr_token);

                // 4c) Network.webSocketFrameReceived — strictly forwards opcode + payloadData
                let ws_frame_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from(
                        "Network.webSocketFrameReceived",
                    ))
                    .map_err(|e| format!("注册 Network.webSocketFrameReceived 失败: {e}"))?;
                let tx_wsf = cdp_tx.clone();
                let mut wsf_token = 0i64;
                let wsf_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        if let Some(json_str) = extract_cdp_event_json(args) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) {
                                let request_id =
                                    v["requestId"].as_str().unwrap_or_default().to_string();
                                let resp = &v["response"];
                                let opcode = resp["opcode"].as_u64().unwrap_or(0) as u8;
                                if let Some(payload_data) = resp["payloadData"].as_str() {
                                    if !payload_data.is_empty() {
                                        let _ = tx_wsf.try_send(CdpBridgeMessage::WsFrame {
                                            request_id,
                                            opcode,
                                            payload_data: payload_data.to_string(),
                                        });
                                    }
                                }
                            }
                        }
                        Ok(())
                    },
                ));
                let _ = ws_frame_rx.add_DevToolsProtocolEventReceived(&wsf_handler, &mut wsf_token);

                // 4c) Network.webSocketClosed
                let ws_closed_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from("Network.webSocketClosed"))
                    .map_err(|e| format!("注册 Network.webSocketClosed 失败: {e}"))?;
                let tx_wscl = cdp_tx.clone();
                let mut wscl_token = 0i64;
                let wscl_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        if let Some(json_str) = extract_cdp_event_json(args) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) {
                                let request_id =
                                    v["requestId"].as_str().unwrap_or_default().to_string();
                                if !request_id.is_empty() {
                                    let _ = tx_wscl
                                        .try_send(CdpBridgeMessage::WsClosed { request_id });
                                }
                            }
                        }
                        Ok(())
                    },
                ));
                let _ =
                    ws_closed_rx.add_DevToolsProtocolEventReceived(&wscl_handler, &mut wscl_token);

                // 4d) Track /webcast/gift/list/, /webcast/room/web/enter/ & auth-probe requestIds on responseReceived,
                //     then fetch full body on Network.loadingFinished (critical for 3.6MB gift catalog JSON!)
                #[derive(Clone, Copy)]
                enum PendingRespKind {
                    GiftList,
                    RoomEnter,
                    AuthProbe,
                }
                let pending_body_reqs: Arc<Mutex<HashMap<String, PendingRespKind>>> =
                    Arc::new(Mutex::new(HashMap::new()));

                let resp_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from("Network.responseReceived"))
                    .map_err(|e| format!("注册 Network.responseReceived 失败: {e}"))?;
                let pending_for_resp = Arc::clone(&pending_body_reqs);
                let mut resp_token = 0i64;
                let resp_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        let Some(json_str) = extract_cdp_event_json(args) else {
                            return Ok(());
                        };
                        let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) else {
                            return Ok(());
                        };
                        let url = v["response"]["url"].as_str().unwrap_or_default();
                        let status = v["response"]["status"].as_u64().unwrap_or(0);
                        let req_id = v["requestId"].as_str().unwrap_or_default();
                        if status != 200 || req_id.is_empty() {
                            return Ok(());
                        }
                        let kind = if url.contains("/webcast/gift/list") {
                            Some(PendingRespKind::GiftList)
                        } else if url.contains("/webcast/room/web/enter") {
                            Some(PendingRespKind::RoomEnter)
                        } else if url.contains("/webcast/privilege/subscribe/info")
                            || url.contains("/webcast/gift/exhibition/rare")
                        {
                            Some(PendingRespKind::AuthProbe)
                        } else {
                            None
                        };
                        if let Some(k) = kind {
                            let mut map = pending_for_resp.lock();
                            if map.len() > 64 {
                                map.clear();
                            }
                            map.insert(req_id.to_string(), k);
                        }
                        Ok(())
                    },
                ));
                let _ = resp_rx.add_DevToolsProtocolEventReceived(&resp_handler, &mut resp_token);

                let finish_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from("Network.loadingFinished"))
                    .map_err(|e| format!("注册 Network.loadingFinished 失败: {e}"))?;
                let pending_for_fin = Arc::clone(&pending_body_reqs);
                let tx_fin = cdp_tx.clone();
                let mut fin_token = 0i64;
                let fin_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |sender_wv, args| {
                        let Some(wv) = sender_wv else {
                            return Ok(());
                        };
                        let Some(json_str) = extract_cdp_event_json(args) else {
                            return Ok(());
                        };
                        let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) else {
                            return Ok(());
                        };
                        let req_id = v["requestId"].as_str().unwrap_or_default();
                        let Some(kind) = pending_for_fin.lock().remove(req_id) else {
                            return Ok(());
                        };
                        let tx_inner = tx_fin.clone();
                        let params = serde_json::json!({ "requestId": req_id }).to_string();
                        let cb = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                            move |hr, body_json_str| {
                                if hr.is_ok() && !body_json_str.is_empty() {
                                    if let Ok(bv) =
                                        serde_json::from_str::<serde_json::Value>(&body_json_str)
                                    {
                                        let body =
                                            bv["body"].as_str().unwrap_or_default().to_string();
                                        let base64_encoded =
                                            bv["base64Encoded"].as_bool().unwrap_or(false);
                                        if !body.is_empty() {
                                            match kind {
                                                PendingRespKind::GiftList => {
                                                    let _ = tx_inner.try_send(
                                                        CdpBridgeMessage::GiftListBody {
                                                            body,
                                                            base64_encoded,
                                                        },
                                                    );
                                                }
                                                PendingRespKind::RoomEnter => {
                                                    let _ = tx_inner.try_send(
                                                        CdpBridgeMessage::RoomEnterBody {
                                                            body,
                                                            base64_encoded,
                                                        },
                                                    );
                                                }
                                                PendingRespKind::AuthProbe => {
                                                    if let Ok(av) =
                                                        serde_json::from_str::<serde_json::Value>(&body)
                                                    {
                                                        if av["status_code"].as_i64() == Some(20003) {
                                                            let prompt = av["data"]["prompts"]
                                                                .as_str()
                                                                .unwrap_or("请登录后进入直播间")
                                                                .to_string();
                                                            let _ = tx_inner.try_send(
                                                                CdpBridgeMessage::AuthRequiredNotice {
                                                                    prompt,
                                                                },
                                                            );
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                Ok(())
                            },
                        ));
                        let _ = wv.CallDevToolsProtocolMethod(
                            &HSTRING::from("Network.getResponseBody"),
                            &HSTRING::from(params),
                            &cb,
                        );
                        Ok(())
                    },
                ));
                let _ = finish_rx.add_DevToolsProtocolEventReceived(&fin_handler, &mut fin_token);

                let fail_net_rx = core
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from("Network.loadingFailed"))
                    .map_err(|e| format!("注册 Network.loadingFailed 失败: {e}"))?;
                let tx_lf = cdp_tx.clone();
                let mut lf_token = 0i64;
                let lf_handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        if let Some(json_str) = extract_cdp_event_json(args) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json_str) {
                                let req_id = v["requestId"].as_str().unwrap_or_default();
                                let rtype = v["type"].as_str().unwrap_or_default();
                                if rtype == "WebSocket" && !req_id.is_empty() {
                                    let _ = tx_lf.try_send(CdpBridgeMessage::LoadingFailed {
                                        request_id: req_id.to_string(),
                                        error_text: v["errorText"]
                                            .as_str()
                                            .unwrap_or_default()
                                            .to_string(),
                                        canceled: v["canceled"].as_bool().unwrap_or(false),
                                    });
                                }
                            }
                        }
                        Ok(())
                    },
                ));
                let _ = fail_net_rx.add_DevToolsProtocolEventReceived(&lf_handler, &mut lf_token);

                // Retain all CDP receiver COM objects on the STA UI thread for this window's lifetime!
                CDP_RECEIVER_KEEPALIVE.with(|cell| {
                    cell.borrow_mut().insert(
                        receiver_key.clone(),
                        vec![
                            ws_created_rx,
                            ws_hs_rx,
                            ws_err_rx,
                            ws_frame_rx,
                            ws_closed_rx,
                            resp_rx,
                            finish_rx,
                            fail_net_rx,
                        ],
                    );
                });

                // 5) Enable CDP Network domain and ONLY AFTER it succeeds -> navigate to Douyin live room!
                let enable_params = HSTRING::from(
                    r#"{"maxTotalBufferSize":67108864,"maxResourceBufferSize":16777216}"#,
                );
                let enable_method = HSTRING::from("Network.enable");
                let core_for_nav = core.clone();
                let done_tx_nav = Arc::clone(&done_tx);
                let url_for_nav = target_url.clone();
                let enable_cb = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                    move |hr, _| {
                        let nav_res = if hr.is_err() {
                            Err(format!("CDP Network.enable 返回错误: {hr:?}"))
                        } else {
                            core_for_nav
                                .Navigate(&HSTRING::from(url_for_nav.as_str()))
                                .map_err(|e| format!("导航至抖音直播间失败: {e}"))
                        };
                        if let Some(tx) = done_tx_nav.lock().take() {
                            let _ = tx.send(nav_res);
                        }
                        Ok(())
                    },
                ));
                core.CallDevToolsProtocolMethod(&enable_method, &enable_params, &enable_cb)
                    .map_err(|e| format!("启用 CDP Network.enable 失败: {e}"))?;

                Ok(())
            })();

            // Only send immediately on setup error; on Ok, `enable_cb` sends after Navigate completes!
            if let Err(err) = result {
                if let Some(tx) = done_tx.lock().take() {
                    let _ = tx.send(Err(err));
                }
            }
        })
        .map_err(|e| format!("访问 WebView2 失败: {e}"))?;

    tokio::time::timeout(Duration::from_secs(12), done_rx)
        .await
        .map_err(|_| "初始化静音 WebView2 超时 (12s)".to_string())?
        .map_err(|_| "静音 WebView2 初始化通道异常关闭".to_string())?
}

#[cfg(not(target_os = "windows"))]
async fn attach_windows_mute_and_cdp(
    _window: &WebviewWindow,
    _label: &str,
    _live_url: &str,
    _runtime_state: Arc<SlotRuntimeState>,
    _cdp_tx: mpsc::Sender<CdpBridgeMessage>,
) -> Result<(), String> {
    Err("原生静音伴生 WebView2 采集仅支持 Windows 平台，非 Windows 请使用本地转发桥接模式".into())
}

#[cfg(target_os = "windows")]
unsafe fn extract_cdp_event_json(
    args: Option<
        webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2DevToolsProtocolEventReceivedEventArgs,
    >,
) -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::System::Com::CoTaskMemFree;

    let a = args?;
    let mut ptr = PWSTR::null();
    if a.ParameterObjectAsJson(&mut ptr).is_err() || ptr.is_null() {
        return None;
    }
    let out = ptr.to_string().ok();
    CoTaskMemFree(Some(ptr.0 as _));
    out
}

#[cfg(target_os = "windows")]
fn verify_window_mute_and_audio_state(window: &WebviewWindow, state: &Arc<SlotRuntimeState>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
    use windows::core::{Interface, BOOL};

    let st = Arc::clone(state);
    let _ = window.with_webview(move |wv| unsafe {
        if let Ok(core) = wv.controller().CoreWebView2() {
            if let Ok(wv8) = core.cast::<ICoreWebView2_8>() {
                let mut muted = BOOL(0);
                if wv8.IsMuted(&mut muted).is_ok() {
                    if !muted.as_bool() {
                        let _ = wv8.SetIsMuted(true);
                        let _ = wv8.IsMuted(&mut muted);
                        st.mute_guard_triggered.fetch_add(1, Ordering::Relaxed);
                    }
                    st.is_muted.store(muted.as_bool(), Ordering::Relaxed);
                }
                let mut playing = BOOL(0);
                if wv8.IsDocumentPlayingAudio(&mut playing).is_ok() {
                    st.is_document_playing_audio
                        .store(playing.as_bool(), Ordering::Relaxed);
                }
            }
        }
    });
}

#[cfg(not(target_os = "windows"))]
fn verify_window_mute_and_audio_state(_window: &WebviewWindow, _state: &Arc<SlotRuntimeState>) {}

fn pause_page_video_decoding(window: &WebviewWindow, state: &Arc<SlotRuntimeState>) {
    let script = r#"
        try {
            const vids = document.querySelectorAll('video');
            vids.forEach((v) => {
                v.muted = true;
                v.volume = 0;
                if (!v.paused) { v.pause(); }
            });
        } catch (_) {}
    "#;
    if window.eval(script).is_ok() {
        state.video_paused.store(true, Ordering::Relaxed);
        tracing::info!(slot_id = %state.slot_id, "Paused background Douyin <video> decoding after WSS stabilized");
    }
}

#[cfg(target_os = "windows")]
async fn probe_page_status(
    window: &WebviewWindow,
    state: &Arc<SlotRuntimeState>,
    expected_web_rid: &str,
) -> PageProbeStatus {
    use webview2_com::ExecuteScriptCompletedHandler;
    use windows::core::HSTRING;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    let expected_escaped = expected_web_rid.replace('\\', "\\\\").replace('\'', "\\'");
    let script = format!(
        r#"
        (function() {{
            try {{
                const href = (window.location && window.location.href) ? window.location.href : '';
                if (!href || href === 'about:blank' || href.startsWith('about:')) {{
                    return JSON.stringify({{ code: -1, path: 'about:blank', title: '' }});
                }}
                const loc = (window.location && window.location.pathname) ? window.location.pathname : '';
                const title = document.title || '';
                const txt = (document.body && document.body.innerText) ? document.body.innerText.slice(0, 600) : '';
                const hasVerify = title.includes('验证') || title.toLowerCase().includes('captcha')
                    || txt.includes('安全验证') || txt.includes('请完成下列验证') || txt.includes('向右滑动')
                    || !!document.querySelector('[id*="captcha"], [class*="captcha"], iframe[src*="verify"]');
                if (hasVerify) {{
                    return JSON.stringify({{ code: -2, path: loc, title: title.slice(0, 48) }});
                }}
                if (loc === '/' || (loc.length > 0 && !loc.includes('{expected_escaped}') && !loc.includes('login'))) {{
                    return JSON.stringify({{ code: 4, path: loc, title: title.slice(0, 48) }});
                }}
                if (txt.includes('直播已结束') || txt.includes('主播暂未开播') || txt.includes('房间不存在') || txt.includes('该直播间不存在') || txt.includes('直播间已关闭')) {{
                    return JSON.stringify({{ code: 4, path: loc, title: title.slice(0, 48) }});
                }}
                const html = document.documentElement ? document.documentElement.innerHTML : '';
                const m = html.match(/\\"status\\":([0-9])/) || html.match(/"status":([0-9])/);
                if (m) return JSON.stringify({{ code: parseInt(m[1], 10), path: loc, title: title.slice(0, 48) }});
                return JSON.stringify({{ code: -1, path: loc, title: title.slice(0, 48) }});
            }} catch (_) {{}}
            return JSON.stringify({{ code: -1, path: '', title: '' }});
        }})()
        "#
    );
    let tx_cb = Arc::clone(&tx);
    let _ = window.with_webview(move |wv| unsafe {
        if let Ok(core) = wv.controller().CoreWebView2() {
            let handler = ExecuteScriptCompletedHandler::create(Box::new(move |hr, res_str| {
                let parsed = if hr.is_ok() && !res_str.is_empty() {
                    Some(res_str)
                } else {
                    None
                };
                if let Some(t) = tx_cb.lock().take() {
                    let _ = t.send(parsed);
                }
                Ok(())
            }));
            let _ = core.ExecuteScript(&HSTRING::from(script.as_str()), &handler);
        } else if let Some(t) = tx_cb.lock().take() {
            let _ = t.send(None);
        }
    });
    match tokio::time::timeout(Duration::from_secs(2), rx).await {
        Ok(Ok(Some(raw))) => {
            // ExecuteScript returns a JSON-encoded string literal for JS strings
            let inner = serde_json::from_str::<String>(&raw).unwrap_or(raw);
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&inner) {
                let code = v["code"].as_i64().unwrap_or(-1) as i32;
                let path = v["path"].as_str().unwrap_or_default();
                let title = v["title"].as_str().unwrap_or_default();
                tracing::info!(slot_id = %state.slot_id, code, %path, %title, "Douyin companion page probe");
                if code == -2 {
                    return PageProbeStatus::VerificationRequired;
                }
                if code >= 0 {
                    state.room_live_status.store(code, Ordering::Relaxed);
                    if code == 4 {
                        return PageProbeStatus::Ended;
                    }
                    if code == 2 {
                        return PageProbeStatus::Live;
                    }
                }
            }
            PageProbeStatus::Unknown
        }
        _ => PageProbeStatus::Unknown,
    }
}

#[cfg(not(target_os = "windows"))]
async fn probe_page_status(
    _window: &WebviewWindow,
    _state: &Arc<SlotRuntimeState>,
    _expected_web_rid: &str,
) -> PageProbeStatus {
    PageProbeStatus::Unknown
}

#[cfg(target_os = "windows")]
fn sample_process_working_set_mb(pid: u32) -> Option<f64> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut pmc = PROCESS_MEMORY_COUNTERS::default();
        let ok = GetProcessMemoryInfo(
            handle,
            &mut pmc,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if ok {
            Some(((pmc.WorkingSetSize as f64) / (1024.0 * 1024.0) * 10.0).round() / 10.0)
        } else {
            None
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn sample_process_working_set_mb(_pid: u32) -> Option<f64> {
    None
}

#[cfg(target_os = "windows")]
fn sample_process_cpu_ms(pid: u32) -> Option<u64> {
    use windows::Win32::Foundation::{CloseHandle, FILETIME};
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut creation = FILETIME::default();
        let mut exit = FILETIME::default();
        let mut kernel = FILETIME::default();
        let mut user = FILETIME::default();
        let ok = GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user).is_ok();
        let _ = CloseHandle(handle);
        if ok {
            let k100ns = ((kernel.dwHighDateTime as u64) << 32) | (kernel.dwLowDateTime as u64);
            let u100ns = ((user.dwHighDateTime as u64) << 32) | (user.dwLowDateTime as u64);
            // 1 ms = 10,000 * 100ns ticks
            Some((k100ns.saturating_add(u100ns)) / 10_000)
        } else {
            None
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn sample_process_cpu_ms(_pid: u32) -> Option<u64> {
    None
}
