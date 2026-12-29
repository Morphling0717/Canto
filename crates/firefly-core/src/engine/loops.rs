//! Background event loops (audio backend, live rooms, external player capture),
//! stage router reconciliation, state snapshots, and persistence helpers.

use super::{
    compute_active_lyrics, effective_lyric_offset_ms, finite_non_neg, has_next_playable_track,
    live_position_secs, ordered_room_statuses, recompute_aggregate_room, titles_roughly_match,
    MAX_CONSECUTIVE_PLAY_ERRORS,
};
use crate::config::AutoPlayMode;
use crate::event::EngineEvent;
use crate::model::{
    CaptureOverview, LyricMatchStatus, PitchCapability, PlaybackMode, PlayerStatus, StageSnapshot,
    StageSourceKind, ToastNotice,
};
use crate::player::PlayerBackendEvent;
use crate::plugins::textinfo;
use crate::stage_router::{self, DuckAction};
use crate::{AutoSpectrumWatcherGuard, FireflyEngine};
use firefly_capture::{CaptureEvent, CaptureSourceKind, CapturedMediaFrame};
use firefly_liveroom::{DanmakuMessage, LiveRoomEvent, RoomStatusInfo};
use firefly_miaosic::{MediaInfo, MediaKind, MediaMeta, Picture};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc as tokio_mpsc, watch};

impl FireflyEngine {
    pub(crate) fn spawn_audio_event_loop(
        self: &Arc<Self>,
        mut rx: tokio_mpsc::UnboundedReceiver<PlayerBackendEvent>,
    ) {
        let engine = Arc::clone(self);
        self.rt_handle.spawn(async move {
            while let Some(ev) = rx.recv().await {
                match ev {
                    PlayerBackendEvent::Started {
                        track_id,
                        duration_secs,
                        loudness,
                    } => {
                        let mut changed = None;
                        let mut exceeded_reason = None;
                        let mut became_playing = false;
                        let mut should_pause_backend = false;
                        {
                            let mut st = engine.state.write();
                            let skip_on_play = st.config.diange.skip_on_play_exceed;
                            let max_audio = st.config.diange.max_audio_duration_secs;
                            let max_video = st.config.diange.max_video_duration_secs;
                            let requester_is_priv = st
                                .now_playing
                                .as_ref()
                                .map(|np| st.config.is_privileged_uid(&np.item.requester.uid))
                                .unwrap_or(false);
                            if let Some(np) = st.now_playing.as_mut() {
                                if np.item.id == track_id {
                                    if let Some(d) = duration_secs {
                                        if d > 0.0 && d.is_finite() {
                                            np.duration_secs = d;
                                        }
                                    }
                                    if let Some(l) = loudness {
                                        np.measured_lufs = Some(l.integrated_lufs);
                                        np.loudness_gain_db = Some(l.applied_gain_db);
                                    }
                                    let limit = match np.effective_mode {
                                        PlaybackMode::VideoStage => max_video,
                                        PlaybackMode::AudioOnly => max_audio,
                                    };
                                    let is_viewer = !np.item.is_idle
                                        && !np.item.requester.is_host_or_anchor()
                                        && !requester_is_priv;
                                    if skip_on_play
                                        && is_viewer
                                        && limit > 0
                                        && np.duration_secs > limit as f64
                                    {
                                        exceeded_reason = Some(format!(
                                            "《{}》实际时长 {:.0}s 超过上限 {}s，已自动跳过",
                                            np.item.media.title, np.duration_secs, limit
                                        ));
                                    }
                                    changed = Some(np.clone());
                                }
                            }
                            if exceeded_reason.is_some() {
                                st.duration_skip_triggered = true;
                                st.consecutive_play_errors = 0;
                            } else if changed.is_some() {
                                st.consecutive_play_errors = 0;
                                // Honor user pause pressed during Loading, and never let a secondary
                                // `Started` event (e.g. mpv duration change) unpause an already paused track!
                                if st.pending_pause_on_start || st.status == PlayerStatus::Paused {
                                    st.pending_pause_on_start = false;
                                    st.status = PlayerStatus::Paused;
                                    st.position_sample_instant = None;
                                    should_pause_backend = true;
                                } else {
                                    // If already playing (e.g. secondary mpv `duration` property event),
                                    // rebase elapsed position before resetting the sample instant so we
                                    // never drop ~240ms of elapsed playback!
                                    if st.status == PlayerStatus::Playing {
                                        let elapsed_pos = st
                                            .now_playing
                                            .as_ref()
                                            .map(|np| live_position_secs(&st, np));
                                        if let (Some(np_mut), Some(pos)) =
                                            (st.now_playing.as_mut(), elapsed_pos)
                                        {
                                            np_mut.position_secs = pos;
                                        }
                                    }
                                    st.status = PlayerStatus::Playing;
                                    st.position_sample_instant = Some(std::time::Instant::now());
                                    if let Some(np_mut) = st.now_playing.as_mut() {
                                        np_mut.position_at_ms = chrono::Utc::now().timestamp_millis();
                                    }
                                    became_playing = true;
                                }
                            }
                        }
                        if should_pause_backend {
                            engine.audio.pause_with_fade(0);
                            engine.spectrum.reset_silence();
                        }
                        if let Some(reason) = exceeded_reason {
                            engine.emit_toast("warning", "超长自动切歌", reason);
                            let eng = Arc::clone(&engine);
                            engine.rt_handle.spawn(async move {
                                let _ = eng.play_next_with_reason(false, false).await;
                            });
                        } else if let Some(np) = changed {
                            let status_now = if became_playing {
                                PlayerStatus::Playing
                            } else {
                                PlayerStatus::Paused
                            };
                            engine.events.publish(EngineEvent::StatusChanged(status_now));
                            engine.events.publish(EngineEvent::NowPlayingChanged(Some(np)));
                            engine.reconcile_stage_router(false);
                        }
                    }
                    PlayerBackendEvent::Position {
                        track_id,
                        position_secs,
                    } => {
                        engine.update_playback_position(&track_id, position_secs, None, false);
                    }
                    PlayerBackendEvent::Finished { track_id } => {
                        let (matches, mode, should_stay_stopped) = {
                            let st = engine.state.read();
                            let m = st
                                .now_playing
                                .as_ref()
                                .map(|np| {
                                    np.item.id == track_id
                                        && np.effective_mode == PlaybackMode::AudioOnly
                                })
                                .unwrap_or(false);
                            let paused_or_ducked = st.status == PlayerStatus::Paused
                                || engine
                                    .stage_router
                                    .lock()
                                    .is_external_ducking_active(&st.config.capture);
                            (m, st.config.diange.effective_auto_play_mode(), paused_or_ducked)
                        };
                        if matches {
                            // Never auto-start the next BGM track if EOF arrived during a pause/duck
                            // fade-out tail or while an external player owns ducking!
                            if mode == AutoPlayMode::ManualAll || should_stay_stopped {
                                engine.stop_quiet_preserve_ducking();
                            } else {
                                // Spawn off the event-drain loop so slow network/search never blocks ticks/pause!
                                let eng = Arc::clone(&engine);
                                engine.rt_handle.spawn(async move {
                                    let _ = eng.play_next_with_reason(false, true).await;
                                });
                            }
                        }
                    }
                    PlayerBackendEvent::Error { track_id, message } => {
                        let (should_skip, tripped_breaker, err_gen, matched) = {
                            let mut st = engine.state.write();
                            let matches = st
                                .now_playing
                                .as_ref()
                                .map(|np| np.item.id == track_id)
                                .unwrap_or(false);
                            if !matches {
                                (false, false, st.play_generation, false)
                            } else {
                                st.status = PlayerStatus::Error;
                                st.position_sample_instant = None;
                                st.consecutive_play_errors = st.consecutive_play_errors.saturating_add(1);
                                let tripped = st.consecutive_play_errors >= MAX_CONSECUTIVE_PLAY_ERRORS;
                                let auto_mode = st.config.diange.effective_auto_play_mode();
                                let can_auto_skip = auto_mode != AutoPlayMode::ManualAll
                                    && has_next_playable_track(&st);
                                (
                                    st.config.play_next_on_error && can_auto_skip && !tripped,
                                    tripped,
                                    st.play_generation,
                                    true,
                                )
                            }
                        };
                        engine.emit_toast("error", "播放出错", message);
                        if matched {
                            engine.events.publish(EngineEvent::StatusChanged(PlayerStatus::Error));
                            engine.reconcile_stage_router(false);
                        }
                        if tripped_breaker {
                            engine.emit_toast(
                                "warning",
                                "连续播放失败已暂停自动切歌",
                                format!(
                                    "连续 {} 首曲目播放出错，已熔断自动切歌以避免刷屏，请检查网络或平台登录态后手动继续",
                                    MAX_CONSECUTIVE_PLAY_ERRORS
                                ),
                            );
                            engine.publish_full_snapshot();
                        } else if should_skip && !engine.is_external_ducking_active() {
                            let eng = Arc::clone(&engine);
                            engine.rt_handle.spawn(async move {
                                tokio::time::sleep(Duration::from_millis(600)).await;
                                if eng.is_current_generation(err_gen)
                                    && !eng.is_external_ducking_active()
                                {
                                    let _ = eng.play_next_with_reason(true, true).await;
                                }
                            });
                        } else if matched {
                            engine.publish_full_snapshot();
                        }
                    }
                    PlayerBackendEvent::OutputDeviceAutoSwitched { device_name } => {
                        engine.emit_toast(
                            "info",
                            "输出设备已自动切换",
                            format!("已跟随系统默认切换至：{device_name}"),
                        );
                    }
                    PlayerBackendEvent::LoudnessMeasured { track_id, loudness } => {
                        let updated_np = {
                            let mut st = engine.state.write();
                            if let Some(np) = st.now_playing.as_mut() {
                                if np.item.id == track_id {
                                    np.measured_lufs = Some(loudness.integrated_lufs);
                                    np.loudness_gain_db = Some(loudness.applied_gain_db);
                                    Some(np.clone())
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        };
                        if let Some(np) = updated_np {
                            engine.events.publish(EngineEvent::NowPlayingChanged(Some(np)));
                        }
                    }
                }
            }
        });
    }

    pub(crate) fn spawn_liveroom_event_loop(
        self: &Arc<Self>,
        mut rx: tokio::sync::broadcast::Receiver<LiveRoomEvent>,
    ) {
        let engine = Arc::clone(self);
        self.rt_handle.spawn(async move {
            let mut settle_tick = tokio::time::interval(Duration::from_millis(700));
            settle_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                tokio::select! {
                    _ = settle_tick.tick() => {
                        engine
                            .chat_feed
                            .flush_settled_douyin_combos(chrono::Utc::now().timestamp_millis());
                    }
                    recv_res = rx.recv() => match recv_res {
                    Ok(ev) => match ev {
                        LiveRoomEvent::Danmaku(dm) => {
                            let is_song_cmd = {
                                let st = engine.state.read();
                                let cmd_text =
                                    super::danmaku::strip_known_inline_emots(&dm.text, &dm.emots);
                                let head = cmd_text
                                    .split(|c: char| c.is_whitespace() || c == ':' || c == '：')
                                    .next()
                                    .unwrap_or_default();
                                crate::plugins::diange::parse_request_command(
                                    &st.config.diange,
                                    &cmd_text,
                                )
                                .is_some()
                                    || crate::plugins::diange::parse_album_command(
                                        &st.config.diange,
                                        &cmd_text,
                                    )
                                    .is_some()
                                    || crate::plugins::diange::parse_cancel_command(
                                        &st.config.diange,
                                        &cmd_text,
                                    )
                                    .is_some()
                                    || (!head.is_empty()
                                        && st
                                            .config
                                            .qiege
                                            .commands
                                            .split('|')
                                            .any(|c| c.trim().eq_ignore_ascii_case(head)))
                                    || !matches!(
                                        crate::plugins::yinliang::evaluate_volume_command_with_privilege(
                                            &st.config.yinliang,
                                            &cmd_text,
                                            &dm.user,
                                            0.5,
                                            true,
                                        ),
                                        crate::plugins::yinliang::VolumeDecision::Ignored
                                    )
                                    || !matches!(
                                        crate::plugins::shengdiao::evaluate_pitch_command_with_privilege(
                                            &st.config.shengdiao,
                                            &cmd_text,
                                            &dm.user,
                                            0,
                                            true,
                                        ),
                                        crate::plugins::shengdiao::PitchDecision::Ignored
                                    )
                            };
                            engine
                                .chat_feed
                                .ingest_event(&LiveRoomEvent::Danmaku(dm.clone()), is_song_cmd);
                            {
                                let mut st = engine.state.write();
                                if st.recent_danmaku.len() >= 100 {
                                    st.recent_danmaku.pop_front();
                                }
                                st.recent_danmaku.push_back(dm.clone());
                            }
                            engine.events.publish(EngineEvent::DanmakuReceived(dm.clone()));
                            let eng = Arc::clone(&engine);
                            engine.rt_handle.spawn(async move {
                                eng.handle_danmaku(dm).await;
                            });
                        }
                        LiveRoomEvent::StatusChanged {
                            slot_id,
                            room_id,
                            state,
                            message,
                        } => {
                            let (agg_room_id, agg_state, agg_msg, rooms_list) = {
                                let mut st = engine.state.write();
                                let key = if slot_id.is_empty() {
                                    "primary".to_string()
                                } else {
                                    slot_id
                                };
                                let entry = st.room_statuses.entry(key.clone()).or_insert_with(|| {
                                    RoomStatusInfo {
                                        id: key.clone(),
                                        label: if room_id > 0 {
                                            format!("直播间 {room_id}")
                                        } else {
                                            "直播间".into()
                                        },
                                        kind: "bilibili_direct".into(),
                                        platform: firefly_liveroom::LivePlatform::Bilibili,
                                        room_id: if room_id > 0 { Some(room_id) } else { None },
                                        display_room_id: if room_id > 0 {
                                            Some(room_id.to_string())
                                        } else {
                                            None
                                        },
                                        state,
                                        message: message.clone(),
                                    }
                                });
                                if room_id > 0 {
                                    entry.room_id = Some(room_id);
                                }
                                entry.state = state;
                                entry.message = message.clone();

                                let (rid, st_agg, msg_agg) = recompute_aggregate_room(&st.room_statuses);
                                st.room_id = rid;
                                st.room_state = st_agg;
                                st.room_message = msg_agg.clone();
                                let list = ordered_room_statuses(&st.config.saved_rooms, &st.room_statuses);
                                (rid, st_agg, msg_agg, list)
                            };
                            engine.chat_feed.sync_active_slots(&rooms_list);
                            engine.events.publish(EngineEvent::RoomsUpdated(rooms_list));
                            engine.events.publish(EngineEvent::RoomStatusChanged {
                                room_id: agg_room_id,
                                state: agg_state,
                                message: agg_msg,
                            });
                        }
                        LiveRoomEvent::Gift(g) => {
                            engine.chat_feed.ingest_event(&LiveRoomEvent::Gift(g.clone()), false);
                            let is_douyin_mid_combo = g.platform
                                == firefly_liveroom::LivePlatform::Douyin
                                && g.is_combo_gift
                                && !g.is_combo_end;
                            if g.is_paid && !is_douyin_mid_combo {
                                engine.emit_toast(
                                    "info",
                                    format!("感谢 {} 投喂", g.user.name),
                                    format!("{} × {}", g.gift_name, g.num),
                                );
                            }
                        }
                        LiveRoomEvent::GuardBuy(g) => {
                            engine
                                .chat_feed
                                .ingest_event(&LiveRoomEvent::GuardBuy(g.clone()), false);
                            engine.emit_toast(
                                "success",
                                format!("欢迎新大航海 {}", g.user.name),
                                format!("开通了 {}", g.gift_name),
                            );
                        }
                        LiveRoomEvent::SuperChat(sc) => {
                            engine
                                .chat_feed
                                .ingest_event(&LiveRoomEvent::SuperChat(sc.clone()), false);
                            engine.emit_toast(
                                "info",
                                format!("SC ¥{} · {}", sc.price_cny, sc.user.name),
                                sc.message.clone(),
                            );
                            // Route SC into unified danmaku pipeline preserving `sc_price_cny` for priority jump & UI badges!
                            let dm = DanmakuMessage {
                                room_id: sc.room_id,
                                text: sc.message,
                                user: sc.user,
                                timestamp_ms: sc.timestamp_ms,
                                sc_price_cny: Some(sc.price_cny),
                                msg_id: sc.msg_id,
                                ..DanmakuMessage::default()
                            };
                            {
                                let mut st = engine.state.write();
                                if st.recent_danmaku.len() >= 100 {
                                    st.recent_danmaku.pop_front();
                                }
                                st.recent_danmaku.push_back(dm.clone());
                            }
                            engine.events.publish(EngineEvent::DanmakuReceived(dm.clone()));
                            let eng = Arc::clone(&engine);
                            engine.rt_handle.spawn(async move {
                                eng.handle_danmaku(dm).await;
                            });
                        }
                        LiveRoomEvent::LoginNotice {
                            room_id,
                            message,
                            slot_id,
                        } => {
                            let is_douyin = message.contains("抖音")
                                || engine
                                    .state
                                    .read()
                                    .room_statuses
                                    .get(&slot_id)
                                    .is_some_and(|s| {
                                        s.platform == firefly_liveroom::LivePlatform::Douyin
                                    });
                            engine.chat_feed.ingest_event(
                                &LiveRoomEvent::LoginNotice {
                                    slot_id,
                                    room_id,
                                    message: message.clone(),
                                },
                                false,
                            );
                            if is_douyin {
                                engine.emit_toast("warning", "抖音直播间提醒", message);
                            } else {
                                engine.emit_toast(
                                    "warning",
                                    "B站弹幕未登录脱敏提醒",
                                    format!(
                                        "直播间 {room_id}：{message}。请前往「直播间与账号」扫码登录 B站账号，即可获取完整昵称、UID 与粉丝牌"
                                    ),
                                );
                            }
                        }
                        other @ (LiveRoomEvent::GiftCombo(_)
                        | LiveRoomEvent::RedPocket(_)
                        | LiveRoomEvent::SuperChatDelete { .. }
                        | LiveRoomEvent::Interact(_)
                        | LiveRoomEvent::EntryEffect(_)
                        | LiveRoomEvent::LikeClick(_)
                        | LiveRoomEvent::RoomStats(_)
                        | LiveRoomEvent::RoomLiveState(_)
                        | LiveRoomEvent::RoomWarning(_)) => {
                            engine.chat_feed.ingest_event(&other, false);
                        }
                    },
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                        tracing::warn!(skipped, "LiveRoom event broadcast lagged");
                        continue;
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        });
    }


    pub fn watch_active_stage_source(&self) -> watch::Receiver<StageSourceKind> {
        self.active_stage_source_tx.subscribe()
    }

    pub fn notify_spectrum_subscribers_changed(&self) {
        self.loopback_wake.notify_one();
    }

    /// RAII guard for `/ws/spectrum?source=auto` clients so the WASAPI external helper wakes
    /// immediately when an auto-routed spectrum connects and sleeps when the last one disconnects.
    pub fn register_auto_spectrum_watcher(&self) -> AutoSpectrumWatcherGuard {
        self.auto_spectrum_watchers.fetch_add(1, Ordering::AcqRel);
        self.loopback_wake.notify_one();
        AutoSpectrumWatcherGuard {
            counter: Arc::clone(&self.auto_spectrum_watchers),
            wake: Arc::clone(&self.loopback_wake),
        }
    }

    /// RAII guard for `/ws/spectrum?source=wesing` clients so the WASAPI external helper wakes
    /// ONLY when WeSing is actively singing (never leaking GSMTC player audio into `?source=wesing`).
    pub fn register_wesing_spectrum_watcher(&self) -> AutoSpectrumWatcherGuard {
        self.wesing_spectrum_watchers.fetch_add(1, Ordering::AcqRel);
        self.loopback_wake.notify_one();
        AutoSpectrumWatcherGuard {
            counter: Arc::clone(&self.wesing_spectrum_watchers),
            wake: Arc::clone(&self.loopback_wake),
        }
    }

    /// Lightweight read-only getter for Windows SMTC background task (avoids full snapshot cloning).
    /// Returns `(smtc_enabled, internal_status, external_stage_active_or_ducked)`.
    pub fn smtc_playback_state(&self) -> (bool, PlayerStatus, bool) {
        let (smtc_enabled, status, capture_cfg) = {
            let st = self.state.read();
            (st.config.smtc_enabled, st.status, st.config.capture.clone())
        };
        let external_active = self
            .stage_router
            .lock()
            .is_external_stage_active_or_ducked(&capture_cfg);
        (smtc_enabled, status, external_active)
    }

    /// True whenever WeSing (Prior) or an external GSMTC player currently holds audio ducking,
    /// so danmaku song requests & error recovery queue cleanly without colliding over external audio.
    pub fn is_external_ducking_active(&self) -> bool {
        let capture_cfg = self.state.read().config.capture.clone();
        self.stage_router
            .lock()
            .is_external_ducking_active(&capture_cfg)
    }


    fn has_external_spectrum_demand(&self, active_source: StageSourceKind) -> bool {
        if active_source == StageSourceKind::Internal {
            return false;
        }
        if active_source == StageSourceKind::WeSing
            && self.wesing_spectrum_watchers.load(Ordering::Acquire) > 0
        {
            return true;
        }
        self.external_spectrum.has_subscribers()
            || self.auto_spectrum_watchers.load(Ordering::Acquire) > 0
    }

    pub(crate) fn spawn_capture_event_loop(
        self: &Arc<Self>,
        mut rx: tokio_mpsc::UnboundedReceiver<CaptureEvent>,
    ) {
        let engine = Arc::clone(self);
        self.rt_handle.spawn(async move {
            let mut hold_ticker = tokio::time::interval(Duration::from_millis(500));
            hold_ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut ext_sub_rx = engine.external_spectrum.watch_subscriber_count();
            let mut last_stage_tick_at: Option<Instant> = None;

            loop {
                tokio::select! {
                    ev_opt = rx.recv() => {
                        let Some(ev) = ev_opt else { break; };
                        match ev {
                            CaptureEvent::Status(status) => {
                                engine.stage_router.lock().update_collector_status(status);
                                engine.reconcile_stage_router(false);
                            }
                            CaptureEvent::Frame(frame) => {
                                engine.handle_captured_frame(frame, &mut last_stage_tick_at);
                            }
                        }
                    }
                    _ = hold_ticker.tick() => {
                        engine.reconcile_stage_router(false);
                    }
                    _ = engine.loopback_wake.notified() => {
                        engine.reconcile_stage_router(false);
                    }
                    res = ext_sub_rx.changed() => {
                        if res.is_err() {
                            break;
                        }
                        engine.reconcile_stage_router(false);
                    }
                }
            }
        });
    }

    fn handle_captured_frame(
        self: &Arc<Self>,
        frame: CapturedMediaFrame,
        last_stage_tick_at: &mut Option<Instant>,
    ) {
        let server_port = self.runtime_port();
        let (auto_enrich_gsmtc, auto_enrich_lyrics) = {
            let st = self.state.read();
            (
                st.config.capture.gsmtc_auto_enrich_lyrics,
                st.config.auto_enrich_lyrics,
            )
        };

        // Store embedded GSMTC thumbnail bytes in raster-validated LRU cache if provided
        let mut resolved_cover = frame.cover_url.clone();
        if resolved_cover.is_none() {
            if let Some((mime, bytes)) = &frame.thumbnail_bytes {
                if let Some(token) = self.capture_covers.store(mime.clone(), bytes.clone()) {
                    resolved_cover = Some(format!(
                        "http://127.0.0.1:{server_port}/api/capture/cover/{token}"
                    ));
                }
            }
        }
        // Check cached WeSing cover synchronously by `track_key` if available
        let now_ms = chrono::Utc::now().timestamp_millis();
        let transition = self
            .stage_router
            .lock()
            .update_external(&frame, resolved_cover.clone(), now_ms);

        // Trigger async background enrichment ONLY when a brand-new external track arrives
        if let Some((source_id, track_key, prev_dur)) = transition.new_track {
            self.cancel_external_lyric_task(&source_id);
            match frame.source_kind {
                CaptureSourceKind::WeSing => {
                    if let Some(cached) = self.song_mid_cover_cache.get(&track_key) {
                        let url = cached.value().clone();
                        let _ = self.stage_router.lock().apply_external_enrichment(
                            &source_id,
                            &track_key,
                            None,
                            Some(url),
                        );
                    } else {
                        let eng = Arc::clone(self);
                        let sid = source_id.clone();
                        let tkey = track_key.clone();
                        let mid = frame.song_mid.clone();
                        let title = frame.title.clone();
                        let artist = frame.artist.clone();
                        self.rt_handle.spawn(async move {
                            eng.resolve_wesing_song_mid_cover(sid, tkey, mid, title, artist)
                                .await;
                        });
                    }

                    // WeSing 1.5s fallback: if native QRC hasn't arrived after 1.5s, fall back to
                    // 4-provider cross-platform enrichment (native QRC arriving later still wins!).
                    if auto_enrich_lyrics
                        && !frame.has_native_lyrics
                        && frame.lyrics.is_empty()
                        && !frame.title.trim().is_empty()
                    {
                        let eng = Arc::clone(self);
                        let sid = source_id.clone();
                        let tkey = track_key.clone();
                        let title = frame.title.clone();
                        let initial_artist = frame.artist.clone();
                        let initial_dur = frame.duration_secs;
                        let handle = self.rt_handle.spawn(async move {
                            tokio::time::sleep(Duration::from_millis(1500)).await;
                            let Some((
                                cur_tkey,
                                cur_artist,
                                stable_dur,
                                _cover_empty,
                                has_lyrics,
                                manually_locked,
                            )) = eng
                                .stage_router
                                .lock()
                                .current_external_track_meta(&sid, &tkey, &title)
                            else {
                                return;
                            };
                            if has_lyrics || manually_locked {
                                return;
                            }
                            if eng.stage_router.lock().set_external_lyric_status(
                                &sid,
                                &cur_tkey,
                                &title,
                                LyricMatchStatus::Searching,
                            ) {
                                eng.reconcile_stage_router(true);
                            }
                            let eff_artist = if !cur_artist.trim().is_empty() {
                                cur_artist
                            } else {
                                initial_artist
                            };
                            let eff_dur = if stable_dur > 1.0 {
                                Some(stable_dur.round() as u64)
                            } else if initial_dur > 1.0 {
                                Some(initial_dur.round() as u64)
                            } else {
                                None
                            };
                            eng.enrich_external_track_lyrics(
                                sid,
                                cur_tkey,
                                title,
                                eff_artist,
                                eff_dur,
                                true,
                                false,
                                true,
                            )
                            .await;
                        });
                        self.replace_external_lyric_task(source_id, handle);
                    }
                }
                CaptureSourceKind::Gsmtc => {
                    let needs_lyrics = auto_enrich_gsmtc && !frame.has_native_lyrics;
                    let needs_cover = resolved_cover.is_none();
                    if needs_lyrics && !frame.title.trim().is_empty() {
                        let _ = self.stage_router.lock().set_external_lyric_status(
                            &source_id,
                            &track_key,
                            &frame.title,
                            LyricMatchStatus::Searching,
                        );
                    }
                    if (needs_lyrics || needs_cover) && !frame.title.trim().is_empty() {
                        let eng = Arc::clone(self);
                        let sid = source_id.clone();
                        let tkey = track_key.clone();
                        let title = frame.title.clone();
                        let initial_artist = frame.artist.clone();
                        let initial_dur = frame.duration_secs;
                        let handle = self.rt_handle.spawn(async move {
                            // Debounce ~420ms so fast track skipping doesn't spam search APIs and
                            // async timeline / NetEase audio streams finish mounting the new track's
                            // true duration, artist & cover before lyric matching runs!
                            tokio::time::sleep(Duration::from_millis(420)).await;
                            let Some((
                                mut cur_tkey,
                                mut cur_artist,
                                mut stable_dur,
                                mut cover_still_empty,
                                mut has_lyrics,
                                mut manually_locked,
                            )) = eng
                                .stage_router
                                .lock()
                                .current_external_track_meta(&sid, &tkey, &title)
                            else {
                                return;
                            };

                            // Stale previous-track GSMTC duration guard: if the reported duration is
                            // identical to the previous track within 0.5s, wait an extra 900ms for
                            // slow players to update TimelineProperties; if still identical, drop it!
                            let mut dur_is_stale = prev_dur > 1.0
                                && stable_dur > 1.0
                                && (stable_dur - prev_dur).abs() < 0.5;
                            if dur_is_stale {
                                tokio::time::sleep(Duration::from_millis(900)).await;
                                let Some((t2, a2, d2, c2, hl2, ml2)) = eng
                                    .stage_router
                                    .lock()
                                    .current_external_track_meta(&sid, &cur_tkey, &title)
                                else {
                                    return;
                                };
                                cur_tkey = t2;
                                cur_artist = a2;
                                stable_dur = d2;
                                cover_still_empty = c2;
                                has_lyrics = hl2;
                                manually_locked = ml2;
                                dur_is_stale = prev_dur > 1.0
                                    && stable_dur > 1.0
                                    && (stable_dur - prev_dur).abs() < 0.5;
                            }

                            let eff_dur = if dur_is_stale {
                                None
                            } else if stable_dur > 1.0 {
                                Some(stable_dur.round() as u64)
                            } else if initial_dur > 1.0
                                && (prev_dur <= 1.0 || (initial_dur - prev_dur).abs() >= 0.5)
                            {
                                Some(initial_dur.round() as u64)
                            } else {
                                None
                            };
                            let eff_artist = if !cur_artist.trim().is_empty() {
                                cur_artist
                            } else {
                                initial_artist
                            };
                            let eff_needs_lyrics = needs_lyrics && !has_lyrics && !manually_locked;
                            let eff_needs_cover = needs_cover && cover_still_empty;
                            if eff_needs_lyrics || eff_needs_cover {
                                eng.enrich_external_track_lyrics(
                                    sid,
                                    cur_tkey,
                                    title,
                                    eff_artist,
                                    eff_dur,
                                    eff_needs_lyrics,
                                    eff_needs_cover,
                                    false,
                                )
                                .await;
                            }
                        });
                        self.replace_external_lyric_task(source_id, handle);
                    }
                }
            }
        } else if let Some((sid, tkey, title, artist, dur_opt)) = transition.late_retry {
            if auto_enrich_gsmtc {
                let eng = Arc::clone(self);
                let sid_clone = sid.clone();
                let handle = self.rt_handle.spawn(async move {
                    eng.enrich_external_track_lyrics(
                        sid_clone, tkey, title, artist, dur_opt, true, false, false,
                    )
                    .await;
                });
                self.replace_external_lyric_task(sid, handle);
            }
        }

        let need_stage_tick =
            last_stage_tick_at.is_none_or(|t| t.elapsed() >= Duration::from_millis(220));
        let decision = self.reconcile_stage_router_with_hint(false, need_stage_tick);

        // Publish 4Hz StageProgressTick for smooth 60fps OBS / desktop teleprompter rAF interpolation
        if need_stage_tick {
            let tick_view = decision
                .auto_view
                .as_ref()
                .filter(|v| v.source != StageSourceKind::Internal)
                .or_else(|| {
                    decision
                        .wesing_view
                        .as_ref()
                        .filter(|v| v.status == PlayerStatus::Playing)
                });
            if let Some(v) = tick_view {
                *last_stage_tick_at = Some(Instant::now());
                self.events.publish(EngineEvent::StageProgressTick {
                    source: v.source,
                    source_id: v.source_id.clone(),
                    position_secs: finite_non_neg(v.position_secs, 86_400.0),
                    duration_secs: finite_non_neg(v.duration_secs, 86_400.0),
                    lyric_now: v.lyric_now.clone(),
                    lyric_trans: v.lyric_trans.clone(),
                    lyric_roma: v.lyric_roma.clone(),
                    server_ts_ms: v.position_at_ms,
                    is_paused: v.status != PlayerStatus::Playing,
                    playback_rate: v.playback_rate,
                });
            }
        }
    }

    async fn resolve_wesing_song_mid_cover(
        self: &Arc<Self>,
        source_id: String,
        track_key: String,
        song_mid: Option<String>,
        title: String,
        artist: String,
    ) {
        let mut cover_url: Option<String> = None;

        // 1. Try direct QQ songMID lookup ONLY when the returned title matches the WeSing song
        //    (WeSing's accompaniment KSongMID namespace can occasionally collide with unrelated QQ MIDs!)
        if let Some(ref mid) = song_mid {
            let meta = MediaMeta::new("qq", mid.clone());
            if let Ok(Ok(info)) = tokio::time::timeout(
                Duration::from_secs(4),
                self.registry.get_media_info(&meta),
            )
            .await
            {
                if info.cover.exists() && titles_roughly_match(&info.title, &title) {
                    cover_url = Some(info.cover.url);
                }
            }
        }

        // 2. Fallback: cross-platform title + artist search (strictly matching title)
        if cover_url.is_none() && !title.trim().is_empty() {
            let query = if artist.trim().is_empty() {
                title.trim().to_string()
            } else {
                format!("{} {}", title.trim(), artist.trim())
            };
            for provider in ["qq", "netease", "kugou"] {
                if let Ok(Ok(list)) = tokio::time::timeout(
                    Duration::from_secs(3),
                    self.registry.search(provider, &query, 1, 5),
                )
                .await
                {
                    if let Some(hit) = list
                        .into_iter()
                        .find(|m| m.cover.exists() && titles_roughly_match(&m.title, &title))
                    {
                        cover_url = Some(hit.cover.url);
                        break;
                    }
                }
            }
        }

        if let Some(url) = cover_url {
            if self.song_mid_cover_cache.len() >= 256 {
                self.song_mid_cover_cache.clear();
            }
            self.song_mid_cover_cache.insert(track_key.clone(), url.clone());
            let changed = self.stage_router.lock().apply_external_enrichment(
                &source_id,
                &track_key,
                None,
                Some(url),
            );
            if changed {
                self.reconcile_stage_router(true);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn enrich_external_track_lyrics(
        self: &Arc<Self>,
        source_id: String,
        track_key: String,
        title: String,
        artist: String,
        duration_secs: Option<u64>,
        needs_lyrics: bool,
        needs_cover: bool,
        only_if_empty: bool,
    ) {
        let synthetic = MediaInfo {
            title: title.clone(),
            artist: artist.clone(),
            artists: if artist.is_empty() {
                Vec::new()
            } else {
                vec![artist.clone()]
            },
            album: String::new(),
            cover: Picture::default(),
            duration_secs,
            media_kind: MediaKind::Audio,
            meta: MediaMeta::new("gsmtc", format!("{title}-{artist}")),
        };

        let outcome = if needs_lyrics {
            Some(
                self.registry
                    .enrich_media_lyrics_detailed(&synthetic, Vec::new(), true)
                    .await,
            )
        } else {
            None
        };

        let mut hd_cover: Option<String> = None;
        if needs_cover {
            let (_, _, query) = firefly_miaosic::lyric_matcher::build_lyric_search_query(&synthetic);
            if !query.trim().is_empty() {
                for provider in ["qq", "netease", "kugou"] {
                    if let Ok(Ok(list)) = tokio::time::timeout(
                        Duration::from_secs(3),
                        self.registry.search(provider, &query, 1, 5),
                    )
                    .await
                    {
                        if let Some(hit) = list
                            .iter()
                            .find(|m| m.cover.exists() && titles_roughly_match(&m.title, &title))
                        {
                            hd_cover = Some(hit.cover.url.clone());
                            break;
                        }
                    }
                }
            }
        }

        let (lyrics_opt, match_status, matched_provider) = match outcome {
            Some(out) if !out.lyrics.is_empty() => (
                Some(out.lyrics),
                Some(if out.cross_version_fallback {
                    LyricMatchStatus::CrossVersionFallback
                } else {
                    LyricMatchStatus::AutoMatched
                }),
                out.matched_provider,
            ),
            Some(_) => (None, Some(LyricMatchStatus::Empty), None),
            None => (None, None, None),
        };

        if lyrics_opt.is_some() || match_status.is_some() || hd_cover.is_some() {
            let changed = self.stage_router.lock().apply_external_enrichment_detailed(
                &source_id,
                &track_key,
                &title,
                lyrics_opt,
                match_status,
                matched_provider,
                hd_cover,
                only_if_empty,
            );
            if changed {
                self.reconcile_stage_router(true);
            }
        }
    }

    pub(crate) fn reconcile_stage_router(&self, force_emit: bool) -> stage_router::RouterDecision {
        self.reconcile_stage_router_with_hint(force_emit, force_emit)
    }

    pub(crate) fn reconcile_stage_router_with_hint(
        &self,
        force_emit: bool,
        need_views_if_unchanged: bool,
    ) -> stage_router::RouterDecision {
        // Step 1: Snapshot internal state & drop `self.state` guard BEFORE touching `stage_router`
        let (status, now_playing, live_pos, rate, capture_cfg, lyric_offset_ms) = {
            let st = self.state.read();
            let live_pos = st
                .now_playing
                .as_ref()
                .map(|np| live_position_secs(&st, np))
                .unwrap_or(0.0);
            let rate = st
                .now_playing
                .as_ref()
                .map(|np| {
                    if np.effective_mode == PlaybackMode::VideoStage {
                        st.config.video_playback_rate.clamp(0.5, 2.0)
                    } else {
                        1.0
                    }
                })
                .unwrap_or(1.0);
            (
                st.status,
                st.now_playing.clone(),
                live_pos,
                rate,
                st.config.capture.clone(),
                st.config.lyric_offset_ms,
            )
        };

        // Step 2: Evaluate StageRouter with zero-clone fingerprint short-circuit
        let now_ms = chrono::Utc::now().timestamp_millis();
        let wasapi_status = self.loopback.status();
        let mut decision = {
            let mut router = self.stage_router.lock();
            router.update_internal(status, now_playing.as_ref(), live_pos, rate, now_ms);
            router.evaluate_with_hint(
                now_ms,
                &capture_cfg,
                lyric_offset_ms,
                wasapi_status,
                force_emit || need_views_if_unchanged,
            )
        };

        // Step 3: Execute unified external ducking side effects safely with no locks held
        let duck_executed = match decision.duck_action.clone() {
            DuckAction::PauseInternal { by_label, is_prior } => {
                self.pause_for_prior_ducking();
                if is_prior {
                    self.emit_toast(
                        "info",
                        "唱见自动避让已触发",
                        format!("检测到 {by_label} 开唱，已平滑淡出暂停萤幕点歌 BGM"),
                    );
                } else {
                    self.emit_toast(
                        "info",
                        "外部播放自动避让已触发",
                        format!("检测到 {by_label} 开始播放，已平滑淡出暂停萤幕 BGM"),
                    );
                }
                true
            }
            DuckAction::ResumeInternal { by_label, is_prior } => {
                self.resume_internal_only();
                if is_prior {
                    self.emit_toast(
                        "info",
                        "唱见演唱结束 · 自动续播",
                        format!("{by_label} 已结束并度过宽限期，已淡入恢复点歌 BGM"),
                    );
                } else {
                    self.emit_toast(
                        "info",
                        "外部播放结束 · 自动续播",
                        format!("{by_label} 已暂停/结束，已平滑淡入恢复萤幕 BGM"),
                    );
                }
                true
            }
            DuckAction::None => false,
        };

        // Refresh internal router slot right after ducking pause/resume so we NEVER publish a
        // stale pre-resume `Paused` StageOutputChanged over the just-resumed `Playing` state!
        if duck_executed {
            let (st_now, np_now, pos_now, rate_now) = {
                let st = self.state.read();
                let pos = st
                    .now_playing
                    .as_ref()
                    .map(|np| live_position_secs(&st, np))
                    .unwrap_or(0.0);
                let r = st
                    .now_playing
                    .as_ref()
                    .map(|np| {
                        if np.effective_mode == PlaybackMode::VideoStage {
                            st.config.video_playback_rate.clamp(0.5, 2.0)
                        } else {
                            1.0
                        }
                    })
                    .unwrap_or(1.0);
                (st.status, st.now_playing.clone(), pos, r)
            };
            let post_ms = chrono::Utc::now().timestamp_millis();
            let mut router = self.stage_router.lock();
            router.update_internal(st_now, np_now.as_ref(), pos_now, rate_now, post_ms);
            let (av, wv, cap) =
                router.snapshot_views(post_ms, &capture_cfg, lyric_offset_ms, wasapi_status);
            decision.auto_view = av;
            decision.wesing_view = wv;
            decision.capture = cap;
            decision.view_changed = true;
        }

        // Step 4: Sync active spectrum channel & on-demand WASAPI Process Loopback helper
        let _ = self
            .active_stage_source_tx
            .send_if_modified(|cur| {
                if *cur != decision.active_source {
                    *cur = decision.active_source;
                    true
                } else {
                    false
                }
            });

        let should_capture = capture_cfg.enabled
            && capture_cfg.process_loopback_spectrum
            && decision.desired_external_audio_pid.is_some()
            && self.has_external_spectrum_demand(decision.active_source);
        self.loopback
            .sync(decision.desired_external_audio_pid, should_capture);

        let updated_wasapi = self.loopback.status();
        if updated_wasapi != wasapi_status {
            let post_ms = chrono::Utc::now().timestamp_millis();
            let (av, wv, cap) = self.stage_router.lock().snapshot_views(
                post_ms,
                &capture_cfg,
                lyric_offset_ms,
                updated_wasapi,
            );
            decision.auto_view = av;
            decision.wesing_view = wv;
            decision.capture = cap;
            decision.view_changed = true;
        }

        if duck_executed || updated_wasapi != wasapi_status {
            self.stage_router.lock().sync_emitted_fingerprint(
                &decision.auto_view,
                &decision.wesing_view,
                &decision.capture,
            );
        }

        if force_emit || decision.view_changed {
            self.events.publish(EngineEvent::StageOutputChanged {
                auto_view: decision.auto_view.clone(),
                wesing_view: decision.wesing_view.clone(),
                capture: decision.capture.clone(),
            });
            let (semi, pf, np_mode) = {
                let st = self.state.read();
                (
                    st.pitch_semitones,
                    st.pitch_preserve_formants,
                    st.now_playing.as_ref().map(|np| np.effective_mode),
                )
            };
            let cap = self.compute_pitch_capability_for(
                np_mode,
                decision.capture.active_source,
                self.audio.active_backend(),
            );
            self.events.publish(EngineEvent::PitchChanged {
                semitones: semi,
                preserve_formants: pf,
                capability: cap,
            });
        }

        decision
    }

    pub(crate) fn is_current_generation(&self, gen: u64) -> bool {
        self.state.read().play_generation == gen
    }

    pub fn emit_toast(&self, level: &str, title: impl Into<String>, detail: impl Into<String>) {
        self.events
            .publish(EngineEvent::Toast(ToastNotice::new(level, title, detail)));
    }

    /// Lightweight read of played history (avoids cloning the entire `StageSnapshot` for mobile on-demand fetches).
    pub fn history(&self) -> Vec<crate::model::QueueItem> {
        self.state.read().history.clone()
    }

    /// True zero-clone, lock-minimal live clock sample for sub-millisecond `/ws/control`
    /// `sync_ping` replies. Returns `(position_secs, duration_secs, is_playing, playback_rate)`.
    pub fn live_clock_sample(&self) -> (f64, f64, bool, f32) {
        let now_ms = chrono::Utc::now().timestamp_millis();
        // Fast zero-clone check if an external stage source (WeSing / GSMTC) currently owns output
        {
            let capture_cfg = self.state.read().config.capture.clone();
            if capture_cfg.enabled {
                let router = self.stage_router.lock();
                if let Some(sample) = router.external_live_clock_sample(now_ms, &capture_cfg) {
                    return sample;
                }
            }
        }
        let st = self.state.read();
        if let Some(ref np) = st.now_playing {
            let live_pos = live_position_secs(&st, np);
            let rate = if np.effective_mode == PlaybackMode::VideoStage {
                st.config.video_playback_rate.clamp(0.5, 2.0)
            } else {
                1.0
            };
            (
                live_pos,
                np.duration_secs,
                st.status == PlayerStatus::Playing,
                rate,
            )
        } else {
            (0.0, 0.0, false, 1.0)
        }
    }

    /// Lightweight stage output view for PlayerCap HTTP/WS/SSE loops (12–30Hz): avoids cloning
    /// `saved_playlists`, `queue`, `history`, `blacklist`, `recent_danmaku`, or full `AppConfig`.
    pub fn playercap_view(&self) -> crate::model::PlayerCapEngineView {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let (status, now_playing, live_pos, rate, capture_cfg, lyric_offset_ms) = {
            let st = self.state.read();
            let live_pos = st
                .now_playing
                .as_ref()
                .map(|np| live_position_secs(&st, np))
                .unwrap_or(0.0);
            let rate = st
                .now_playing
                .as_ref()
                .map(|np| {
                    if np.effective_mode == PlaybackMode::VideoStage {
                        st.config.video_playback_rate.clamp(0.5, 2.0)
                    } else {
                        1.0
                    }
                })
                .unwrap_or(1.0);
            (
                st.status,
                st.now_playing.clone(),
                live_pos,
                rate,
                st.config.capture.clone(),
                st.config.lyric_offset_ms,
            )
        };
        let (stage_output, wesing_output) = {
            let mut router = self.stage_router.lock();
            router.update_internal(status, now_playing.as_ref(), live_pos, rate, now_ms);
            router.playercap_views(now_ms, &capture_cfg, lyric_offset_ms)
        };
        crate::model::PlayerCapEngineView {
            stage_output,
            wesing_output,
            lyric_offset_ms,
        }
    }

    pub fn snapshot(&self) -> StageSnapshot {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let (mut snap, live_pos, rate, capture_cfg, lyric_offset_ms) = {
            let st = self.state.read();
            let active_items = st
                .saved_playlists
                .iter()
                .find(|p| p.id == st.config.active_playlist_id)
                .or_else(|| st.saved_playlists.first())
                .map(|p| p.items.clone())
                .unwrap_or_default();

            let mut live_pos_out = 0.0f64;
            let mut rate_out = 1.0f32;
            let now_playing = st.now_playing.as_ref().map(|np| {
                let mut cloned = np.clone();
                let live_pos = live_position_secs(&st, np);
                live_pos_out = live_pos;
                rate_out = if np.effective_mode == PlaybackMode::VideoStage {
                    st.config.video_playback_rate.clamp(0.5, 2.0)
                } else {
                    1.0
                };
                cloned.position_secs = live_pos;
                cloned.position_at_ms = now_ms;
                let eff_offset = effective_lyric_offset_ms(
                    st.config.lyric_offset_ms,
                    cloned.track_lyric_offset_ms,
                );
                let (ln, lt, lr) = compute_active_lyrics(&cloned.lyrics, live_pos, eff_offset);
                cloned.lyric_now = ln;
                cloned.lyric_trans = lt;
                cloned.lyric_roma = lr;
                cloned
            });

            let snap = StageSnapshot {
                status: st.status,
                now_playing,
                queue: st.queue.clone(),
                album_queue: st.album_queue.clone(),
                paused_album_track: st.paused_album_track.clone(),
                developer_priority_override: st.developer_priority_override,
                idle_playlist: active_items,
                saved_playlists: st.saved_playlists.clone(),
                active_playlist_id: st.config.active_playlist_id.clone(),
                history: st.history.clone(),
                blacklist: st.blacklist.clone(),
                recent_danmaku: st.recent_danmaku.iter().cloned().collect(),
                room_id: st.room_id,
                room_state: st.room_state,
                room_message: st.room_message.clone(),
                rooms: ordered_room_statuses(&st.config.saved_rooms, &st.room_statuses),
                active_audio_backend: self.audio.active_backend(),
                pitch_semitones: st.pitch_semitones,
                pitch_preserve_formants: st.pitch_preserve_formants,
                pitch_capability: PitchCapability::Supported,
                effective_lyric_plane: crate::config::CompositePlane::Front,
                lyric_plane_overridden: false,
                last_update_check: st.last_update_check.clone(),
                vote_skip_count: st.vote_skip_voters.len(),
                stage_output: None,
                wesing_output: None,
                capture: CaptureOverview::default(),
                config: st.config.clone(),
            };
            (
                snap,
                live_pos_out,
                rate_out,
                st.config.capture.clone(),
                st.config.lyric_offset_ms,
            )
        };

        let wasapi_status = self.loopback.status();
        let (auto_view, wesing_view, capture) = {
            let mut router = self.stage_router.lock();
            router.update_internal(snap.status, snap.now_playing.as_ref(), live_pos, rate, now_ms);
            router.snapshot_views(now_ms, &capture_cfg, lyric_offset_ms, wasapi_status)
        };
        snap.stage_output = auto_view;
        snap.wesing_output = wesing_view;
        snap.capture = capture;
        let lyric_plane_override = self.state.read().lyric_plane_override;
        let (effective_lyric_plane, lyric_plane_overridden) = self
            .compute_effective_lyric_plane_for(
                &snap.config.spout.composite_options,
                lyric_plane_override,
                snap.now_playing.as_ref(),
                snap.capture.active_source,
            );
        snap.effective_lyric_plane = effective_lyric_plane;
        snap.lyric_plane_overridden = lyric_plane_overridden;
        snap.pitch_capability = self.compute_pitch_capability_for(
            snap.now_playing.as_ref().map(|np| np.effective_mode),
            snap.capture.active_source,
            snap.active_audio_backend,
        );
        snap
    }

    pub(crate) fn publish_full_snapshot(&self) {
        let snap = self.snapshot();
        let active_src = snap.capture.active_source;
        let _ = self.active_stage_source_tx.send_if_modified(|cur| {
            if *cur != active_src {
                *cur = active_src;
                true
            } else {
                false
            }
        });
        textinfo::write_text_info(
            &snap.config.textinfo,
            snap.now_playing.as_ref(),
            &snap.queue,
        );
        self.events.publish(EngineEvent::Snapshot(snap));
        self.loopback_wake.notify_one();
    }

    pub(crate) fn persist_queue(&self) {
        let (preserve, queue, active_non_idle) = {
            let st = self.state.read();
            let np_item = st
                .now_playing
                .as_ref()
                .filter(|np| !np.item.is_idle)
                .map(|np| np.item.clone());
            (st.config.preserve_queue_on_exit, st.queue.clone(), np_item)
        };
        if preserve {
            self.storage.enqueue_save_queue(queue);
            self.storage.enqueue_save_last_now_playing(active_non_idle);
        } else {
            self.storage.enqueue_save_queue(Vec::new());
            self.storage.enqueue_save_last_now_playing(None);
        }
    }

    /// Flush queue/playback state cleanly and terminate external audio processes right before exiting.
    /// Guarded by an atomic flag so duplicate exit paths (`restart_as_admin` + `RunEvent::Exit`) never run twice.
    pub fn prepare_shutdown(&self) {
        if self.shutdown_done.swap(true, Ordering::AcqRel) {
            return;
        }
        self.cancel_all_lyric_tasks();
        {
            let cfg = self.state.read().config.clone();
            self.storage.enqueue_save_config(cfg);
        }
        self.persist_queue();
        self.persist_playlists();
        if let Err(err) = self.storage.flush_and_checkpoint_truncate() {
            tracing::warn!(%err, "SQLite WAL checkpoint(TRUNCATE) on shutdown returned error");
        }
        if let Some(mgr) = self.capture_manager.lock().as_ref() {
            mgr.shutdown();
        }
        self.loopback.shutdown();
        self.audio.shutdown();
        self.liveroom.lock().disconnect_all();
    }

    pub(crate) fn persist_playlists(&self) {
        let playlists = self.state.read().saved_playlists.clone();
        self.storage.enqueue_save_saved_playlists(playlists);
    }

    pub(crate) fn persist_sessions(&self) {
        let sessions = self.registry.save_all_sessions();
        self.storage.enqueue_save_sessions(sessions);
    }

    pub(crate) fn update_playback_position(
        self: &Arc<Self>,
        track_id: &str,
        position_secs: f64,
        duration_override: Option<f64>,
        from_explicit_seek: bool,
    ) {
        let (tick, skip_reason) = {
            let mut st = self.state.write();
            let skip_on_play = st.config.diange.skip_on_play_exceed;
            let skip_on_reach = st.config.diange.skip_on_reach_exceed;
            let max_audio = st.config.diange.max_audio_duration_secs;
            let max_video = st.config.diange.max_video_duration_secs;
            let already_skipped = st.duration_skip_triggered;
            let requester_is_priv = st
                .now_playing
                .as_ref()
                .map(|np| st.config.is_privileged_uid(&np.item.requester.uid))
                .unwrap_or(false);

            let position_secs = finite_non_neg(position_secs, 86_400.0);
            let lyric_offset_ms = st.config.lyric_offset_ms;
            let is_paused = st.status != PlayerStatus::Playing;
            let video_rate = st.config.video_playback_rate.clamp(0.5, 2.0);
            let now_ms = chrono::Utc::now().timestamp_millis();
            let last_seek = st.last_seek;

            let Some(np) = st.now_playing.as_mut() else {
                return;
            };
            if np.item.id != track_id {
                return;
            }
            let effective_mode = np.effective_mode;
            let playback_rate = if effective_mode == PlaybackMode::VideoStage {
                video_rate
            } else {
                1.0
            };
            // Drop stale in-flight backend/video ticks arriving right after an explicit seek so
            // neither short nudges nor long jumps ever bounce back to the pre-seek position.
            let mut clear_last_seek = false;
            if !from_explicit_seek {
                if let Some((seek_at, seek_target)) = last_seek {
                    let elapsed = seek_at.elapsed();
                    let guard_window = if effective_mode == PlaybackMode::VideoStage {
                        std::time::Duration::from_millis(1800)
                    } else {
                        std::time::Duration::from_millis(650)
                    };
                    if elapsed < guard_window {
                        let expected = seek_target
                            + if is_paused {
                                0.0
                            } else {
                                elapsed.as_secs_f64() * playback_rate as f64
                            };
                        let behind_tol = if effective_mode == PlaybackMode::VideoStage {
                            0.30
                        } else {
                            0.12
                        };
                        let tight_window = if effective_mode == PlaybackMode::VideoStage {
                            std::time::Duration::from_millis(260)
                        } else {
                            std::time::Duration::from_millis(140)
                        };
                        let delta_tol = if elapsed < tight_window { 0.35 } else { 0.90 };
                        if position_secs + behind_tol < seek_target
                            || (position_secs - expected).abs() > delta_tol
                        {
                            return;
                        }
                        clear_last_seek = true;
                    } else {
                        clear_last_seek = true;
                    }
                }
            }
            // While paused, only accept explicit seeks or bounded pause-fade resting positions
            // (prevents stale pre-pause ticks from overwriting a paused seek target!)
            if is_paused && !from_explicit_seek {
                let delta = position_secs - np.position_secs;
                if !(-0.15..=2.2).contains(&delta) {
                    return;
                }
            }
            np.position_secs = position_secs;
            np.position_at_ms = now_ms;
            if let Some(d) = duration_override {
                if d > 0.0 && d.is_finite() {
                    np.duration_secs = finite_non_neg(d, 86_400.0);
                }
            }
            let eff_offset =
                effective_lyric_offset_ms(lyric_offset_ms, np.track_lyric_offset_ms);
            let (lyric_now, lyric_trans, lyric_roma) =
                compute_active_lyrics(&np.lyrics, position_secs, eff_offset);
            np.lyric_now = lyric_now.clone();
            np.lyric_trans = lyric_trans.clone();
            np.lyric_roma = lyric_roma.clone();

            let mut reason = None;
            let is_viewer = !np.item.is_idle
                && !np.item.requester.is_host_or_anchor()
                && !requester_is_priv;
            let limit = match effective_mode {
                PlaybackMode::VideoStage => max_video,
                PlaybackMode::AudioOnly => max_audio,
            };
            if !already_skipped && is_viewer && limit > 0 {
                if skip_on_play && duration_override.is_some() && np.duration_secs > limit as f64 {
                    reason = Some(format!(
                        "《{}》实际时长 {:.0}s 超过上限 {}s，已自动跳过",
                        np.item.media.title, np.duration_secs, limit
                    ));
                } else if skip_on_reach && position_secs >= limit as f64 {
                    reason = Some(format!(
                        "《{}》已播放满上限 {}s，自动切下一首",
                        np.item.media.title, limit
                    ));
                }
            }
            let tick_data = (
                position_secs,
                finite_non_neg(np.duration_secs, 86_400.0),
                lyric_now,
                lyric_trans,
                lyric_roma,
                now_ms,
                is_paused,
                playback_rate,
            );
            if clear_last_seek {
                st.last_seek = None;
            }
            if !is_paused {
                st.position_sample_instant = Some(std::time::Instant::now());
            } else {
                st.position_sample_instant = None;
            }
            if reason.is_some() {
                st.duration_skip_triggered = true;
            }
            (tick_data, reason)
        };

        self.events.publish(EngineEvent::ProgressTick {
            position_secs: tick.0,
            duration_secs: tick.1,
            lyric_now: tick.2,
            lyric_trans: tick.3,
            lyric_roma: tick.4,
            server_ts_ms: tick.5,
            is_paused: tick.6,
            playback_rate: tick.7,
        });

        if let Some(reason) = skip_reason {
            self.emit_toast("warning", "播中超时强切", reason);
            let eng = Arc::clone(self);
            self.rt_handle.spawn(async move {
                let _ = eng.play_next_with_reason(false, false).await;
            });
        }
    }

}
