//! WebSocket endpoints split cleanly by privilege tier:
//! - `GET /ws` (Tier 0 — OBS Renderer): read-only state push + strictly scoped BV video playback
//!   progress/EOF feedback (`video_progress`, `video_ended`). General playback control commands
//!   are structurally absent and cannot be executed on `/ws`.
//! - `GET /ws/control` (Tier 1 — Remote Controller, behind `require_control_token` middleware):
//!   redacted state push + authenticated playback control commands.
//! - `GET /ws/spectrum` (Tier 0 — OBS Renderer): read-only real-time 5-band/FFT audio frames.

use crate::auth::{redact_event, redact_snapshot};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::response::IntoResponse;
use firefly_core::event::EngineEvent;
use firefly_core::model::StageSourceKind;
use firefly_core::FireflyEngine;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;

/// Narrow feedback-only command subset accepted from OBS `/overlay.html?widget=video` on `/ws`.
#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum WsVideoFeedbackCommand {
    VideoProgress {
        track_id: String,
        position_secs: f64,
        duration_secs: f64,
    },
    VideoEnded {
        track_id: String,
    },
}

/// Full remote playback control command set accepted ONLY on authenticated `/ws/control`.
#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
enum WsControlCommand {
    PlayNext,
    TogglePause,
    Pause,
    Resume,
    Stop,
    SetVolume {
        volume: f32,
    },
    SetMuted {
        muted: bool,
    },
    Seek {
        secs: f64,
    },
    SetGlobalVideoEnabled {
        enabled: bool,
    },
    VideoProgress {
        track_id: String,
        position_secs: f64,
        duration_secs: f64,
    },
    VideoEnded {
        track_id: String,
    },
}

#[derive(Debug, Deserialize)]
pub struct SpectrumQuery {
    #[serde(default)]
    pub source: Option<String>,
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
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws_connection(socket, engine, false))
}

/// Tier 1 Authenticated Control WebSocket (`/ws/control`): mounted behind `require_control_token`.
pub async fn ws_control_handler(
    ws: WebSocketUpgrade,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws_connection(socket, engine, true))
}

/// Tier 0 Spectrum WebSocket (`/ws/spectrum`): read-only FFT spectrum frames.
pub async fn ws_spectrum_handler(
    ws: WebSocketUpgrade,
    Query(q): Query<SpectrumQuery>,
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    let filter = parse_spectrum_source(q.source.as_deref());
    ws.on_upgrade(move |socket| handle_ws_spectrum(socket, engine, filter))
}

async fn handle_ws_spectrum(
    socket: WebSocket,
    engine: Arc<FireflyEngine>,
    filter: SpectrumSourceFilter,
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
    let init_frame = sub
        .as_ref()
        .map(|s| s.latest())
        .unwrap_or_else(|| firefly_audiocap::SpectrumFrame::silence(now_ms()));
    if let Ok(json) = serde_json::to_string(&init_frame) {
        if tokio::time::timeout(send_timeout, ws_tx.send(Message::Text(json.into())))
            .await
            .map_or(true, |r| r.is_err())
        {
            return;
        }
    }

    let watch_stage = matches!(
        filter,
        SpectrumSourceFilter::Auto | SpectrumSourceFilter::WeSing
    );

    loop {
        tokio::select! {
            frame_opt = async {
                match sub.as_mut() {
                    Some(s) => s.next_frame().await,
                    None => std::future::pending().await,
                }
            } => {
                let Some(frame) = frame_opt else { break; };
                if let Ok(json) = serde_json::to_string(&frame) {
                    if tokio::time::timeout(send_timeout, ws_tx.send(Message::Text(json.into())))
                        .await
                        .map_or(true, |r| r.is_err())
                    {
                        break;
                    }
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
                    let next_frame = sub
                        .as_ref()
                        .map(|s| s.latest())
                        .unwrap_or_else(|| {
                            firefly_audiocap::SpectrumFrame::silence(now_ms())
                        });
                    if let Ok(json) = serde_json::to_string(&next_frame) {
                        if tokio::time::timeout(send_timeout, ws_tx.send(Message::Text(json.into())))
                            .await
                            .map_or(true, |r| r.is_err())
                        {
                            break;
                        }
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
) {
    if track_id.trim().is_empty()
        || !position_secs.is_finite()
        || position_secs < 0.0
        || !duration_secs.is_finite()
        || duration_secs < 0.0
    {
        return;
    }
    engine.report_video_progress(track_id, position_secs, duration_secs);
}

async fn handle_ws_connection(
    socket: WebSocket,
    engine: Arc<FireflyEngine>,
    allow_control_commands: bool,
) {
    let (mut sender, mut receiver) = socket.split();
    let send_timeout = Duration::from_secs(5);

    // Subscribe BEFORE taking the initial snapshot so events emitted during handshake are never lost.
    let mut rx = engine.events.subscribe();

    let init_event = EngineEvent::Snapshot(redact_snapshot(engine.snapshot()));
    if let Ok(txt) = serde_json::to_string(&init_event) {
        if tokio::time::timeout(send_timeout, sender.send(Message::Text(txt.into())))
            .await
            .map_or(true, |r| r.is_err())
        {
            return;
        }
    }

    let resync_engine = engine.clone();
    let mut send_task = tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    let safe_ev = redact_event(ev);
                    if let Ok(txt) = serde_json::to_string(&safe_ev) {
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
                Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                    tracing::warn!(
                        skipped,
                        "OBS WebSocket client lagged; resyncing full snapshot"
                    );
                    let fresh = EngineEvent::Snapshot(redact_snapshot(resync_engine.snapshot()));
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
                                WsControlCommand::SetMuted { muted } => engine.set_muted(muted),
                                WsControlCommand::Seek { secs } => engine.seek(secs),
                                WsControlCommand::SetGlobalVideoEnabled { enabled } => {
                                    let eng = Arc::clone(&engine);
                                    tokio::spawn(async move {
                                        let _ = eng.set_global_video_enabled(enabled).await;
                                    });
                                }
                                WsControlCommand::VideoProgress {
                                    track_id,
                                    position_secs,
                                    duration_secs,
                                } => {
                                    dispatch_video_progress_safe(
                                        &engine,
                                        &track_id,
                                        position_secs,
                                        duration_secs,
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
                            } => {
                                dispatch_video_progress_safe(
                                    &engine,
                                    &track_id,
                                    position_secs,
                                    duration_secs,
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
