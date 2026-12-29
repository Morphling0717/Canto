//! Live danmaku command router (developer priority, volume, vote-skip, cancel,
//! album requests, song/video requests), reservation guard, and local mock injection.

use super::{reserve_play_slot, save_paused_album_if_playing, ReservedPlaySlot};
use crate::config::AutoPlayMode;
use crate::model::{PlaybackMode, PlayerStatus, QueueItem, RequestPriority};
use crate::plugins::{diange, qiege, shengdiao, yinliang};
use crate::FireflyEngine;
use firefly_liveroom::{DanmakuMessage, FanMedal, LiveUser};
use firefly_miaosic::{MediaInfo, MediaKind, Quality};
use std::sync::Arc;

/// RAII guard releasing in-flight danmaku reservation (and rolling back reserved cooldown on search failure / rejection).
struct DanmakuReservationGuard {
    engine: Arc<FireflyEngine>,
    user_key: String,
    cooldown_reserved: bool,
    prev_cooldown: Option<i64>,
    committed: bool,
}

impl DanmakuReservationGuard {
    fn commit(mut self) {
        self.committed = true;
        self.release_inner();
    }

    fn release_inner(&self) {
        let mut st = self.engine.state.write();
        st.in_flight_total = st.in_flight_total.saturating_sub(1);
        if let Some(cnt) = st.in_flight_by_user.get_mut(&self.user_key) {
            if *cnt <= 1 {
                st.in_flight_by_user.remove(&self.user_key);
            } else {
                *cnt -= 1;
            }
        }
        if self.cooldown_reserved && !self.committed {
            match self.prev_cooldown {
                Some(prev) => {
                    st.cooldowns.insert(self.user_key.clone(), prev);
                }
                None => {
                    st.cooldowns.remove(&self.user_key);
                }
            }
        }
    }
}

impl Drop for DanmakuReservationGuard {
    fn drop(&mut self) {
        if !self.committed {
            self.release_inner();
        }
    }
}


/// Strip ONLY verified inline platform emoticon tokens (`dm.emots`) from command text so
/// `点歌 晴天[doge]` resolves keyword `"晴天"` cleanly while literal user tags like
/// `点视频 [4K60FPS] 晴天` (where `[4K60FPS]` is NOT in `dm.emots`) remain 100% intact.
pub(crate) fn strip_known_inline_emots(
    raw_text: &str,
    emots: &[firefly_liveroom::DanmakuEmot],
) -> String {
    if emots.is_empty() || raw_text.is_empty() {
        return raw_text.to_string();
    }
    let mut tokens: Vec<&str> = emots
        .iter()
        .map(|e| e.token.trim())
        .filter(|t| !t.is_empty())
        .collect();
    if tokens.is_empty() {
        return raw_text.to_string();
    }
    tokens.sort_by_key(|b| std::cmp::Reverse(b.len()));
    tokens.dedup();
    let mut cleaned = raw_text.to_string();
    for tok in tokens {
        if cleaned.contains(tok) {
            cleaned = cleaned.replace(tok, " ");
        }
    }
    let normalized = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        raw_text.to_string()
    } else {
        normalized
    }
}

impl FireflyEngine {
    /// Process a live danmaku message through Developer Priority, Yinliang, Qiege, Cancel, Album & Diange plugins.
    pub async fn handle_danmaku(self: &Arc<Self>, dm: DanmakuMessage) {
        let cmd_text = strip_known_inline_emots(&dm.text, &dm.emots);
        // Privileged developer UIDs are strictly Bilibili-scoped so a colliding numeric UID on Douyin
        // can never elevate privileges.
        let is_privileged = dm.user.platform == firefly_liveroom::LivePlatform::Bilibili
            && self.state.read().config.is_privileged_uid(&dm.user.uid);
        let mut effective_user = dm.user.clone();
        if is_privileged {
            effective_user.is_admin = true;
        }

        // -1. Developer dynamic request priority adjustment (`优先度 舰长` / `优先度 无粉丝` / `优先度 开发者`)
        // Strictly gated on `is_privileged_uid`; completely ignored for all other users!
        if is_privileged {
            if let Some(dev_cmd) = diange::parse_developer_priority_command(&cmd_text) {
                match dev_cmd {
                    diange::DeveloperPriorityCommand::Query => {
                        let (cur, sc_opt) = {
                            let st = self.state.read();
                            (
                                st.developer_priority_override
                                    .unwrap_or(RequestPriority::Developer),
                                st.developer_sc_price_override,
                            )
                        };
                        let extra = sc_opt
                            .filter(|_| cur == RequestPriority::Gift)
                            .map(|p| format!("（SC ¥{p}）"))
                            .unwrap_or_default();
                        self.emit_toast(
                            "info",
                            "当前开发者优先度",
                            format!("当前点歌优先度：{}{extra}", cur.label()),
                        );
                    }
                    diange::DeveloperPriorityCommand::Set {
                        priority,
                        sc_price_cny,
                    } => {
                        let sc_effective = if priority == RequestPriority::Gift {
                            let default_sc = self.state.read().config.diange.sc_min_price_cny.max(30);
                            Some(sc_price_cny.unwrap_or(default_sc))
                        } else {
                            None
                        };
                        {
                            let mut st = self.state.write();
                            st.developer_priority_override =
                                if priority == RequestPriority::Developer {
                                    None
                                } else {
                                    Some(priority)
                                };
                            st.developer_sc_price_override = sc_effective;
                        }
                        tracing::info!(
                            uid = %dm.user.uid,
                            priority = ?priority,
                            sc_price = ?sc_effective,
                            "Privileged UID adjusted own request priority"
                        );
                        self.publish_full_snapshot();
                        let extra = sc_effective
                            .map(|p| format!("（模拟 SC ¥{p}）"))
                            .unwrap_or_default();
                        self.emit_toast(
                            "success",
                            "开发者优先度已调节",
                            format!("你的点歌优先度已切换为：{}{extra}", priority.label()),
                        );
                    }
                }
                return;
            }
        }

        // 0. Check danmaku volume control (`音量调大` / `音量调小` / `音量 60`)
        // Smartly routes to `video_volume` during BV video playback so music volume is never polluted.
        let (is_video_stage, vol_decision) = {
            let st = self.state.read();
            let is_video = st
                .now_playing
                .as_ref()
                .is_some_and(|np| np.effective_mode == PlaybackMode::VideoStage);
            let current_vol = if is_video {
                st.config.video_volume
            } else {
                st.config.volume
            };
            let dec = yinliang::evaluate_volume_command_with_privilege(
                &st.config.yinliang,
                &cmd_text,
                &effective_user,
                current_vol,
                is_privileged,
            );
            (is_video, dec)
        };
        if let yinliang::VolumeDecision::SetVolume { new_volume, reason } = vol_decision {
            if is_privileged {
                tracing::info!(uid = %dm.user.uid, name = %dm.user.name, text = %dm.text, new_volume, is_video_stage, "Privileged UID adjusted volume");
            }
            if is_video_stage {
                self.set_video_volume(new_volume);
                self.emit_toast("info", "弹幕调视频音量", reason);
            } else {
                self.set_volume(new_volume);
                self.emit_toast("info", "弹幕调音量", reason);
            }
            return;
        }

        // 0.5 Check danmaku key shift (`升调` / `降调` / `原调` / `升2调` / `降3调`)
        // Default: host + privileged UID only (`allow_admin = false, allow_guard = false`).
        let pitch_decision = {
            let st = self.state.read();
            shengdiao::evaluate_pitch_command_with_privilege(
                &st.config.shengdiao,
                &cmd_text,
                &effective_user,
                st.pitch_semitones,
                is_privileged,
            )
        };
        if let shengdiao::PitchDecision::SetPitch {
            new_semitones,
            reason,
        } = pitch_decision
        {
            match self.set_pitch(new_semitones, None) {
                Ok(_) => {
                    if is_privileged {
                        tracing::info!(uid = %dm.user.uid, name = %dm.user.name, text = %dm.text, new_semitones, "Privileged UID adjusted pitch");
                    }
                    self.emit_toast("info", "弹幕升降调", reason);
                }
                Err(err) => {
                    self.emit_toast("warning", "当前无法升降调", err.to_string());
                }
            }
            return;
        }

        // 1. Check skip / vote-skip (`切歌`) — only active when a track is actually playing
        let (skip_decision, manual_all_skip) = {
            let mut st = self.state.write();
            if st.now_playing.is_none() {
                (qiege::SkipDecision::Ignored, false)
            } else {
                let current_uid = st
                    .now_playing
                    .as_ref()
                    .map(|np| diange::user_tracking_key(&np.item.requester));
                let cfg = st.config.qiege.clone();
                let is_manual_all =
                    st.config.diange.effective_auto_play_mode() == AutoPlayMode::ManualAll;
                let dec = qiege::evaluate_skip_command_with_privilege(
                    &cfg,
                    &cmd_text,
                    &effective_user,
                    current_uid.as_deref(),
                    &mut st.vote_skip_voters,
                    is_privileged,
                );
                (dec, is_manual_all)
            }
        };

        match skip_decision {
            qiege::SkipDecision::SkipNow { reason } => {
                if is_privileged {
                    tracing::info!(uid = %dm.user.uid, name = %dm.user.name, text = %dm.text, "Privileged UID skipped track");
                }
                self.emit_toast("info", "弹幕切歌", reason);
                let paused_or_ducked = {
                    let st = self.state.read();
                    st.status == PlayerStatus::Paused
                        || self
                            .stage_router
                            .lock()
                            .is_external_ducking_active(&st.config.capture)
                };
                if manual_all_skip || paused_or_ducked {
                    // Never pop & blast the next BGM track from viewer danmaku while paused,
                    // ducked by WeSing/external player, or in ManualAll mode!
                    self.stop_quiet_preserve_ducking();
                } else {
                    let _ = self.play_next_with_reason(false, false).await;
                }
                return;
            }
            qiege::SkipDecision::VoteRecorded { current, threshold } => {
                self.emit_toast(
                    "info",
                    "投票切歌",
                    format!("{} 投了切歌票 ({current}/{threshold})", dm.user.name),
                );
                self.publish_full_snapshot();
                return;
            }
            qiege::SkipDecision::Ignored => {}
        }

        // 1.5 Check viewer cancel / withdraw queued request (`取消点歌` / `撤回点歌`)
        let cancel_parsed = {
            let st = self.state.read();
            diange::parse_cancel_command(&st.config.diange, &cmd_text)
        };
        if let Some(target_arg) = cancel_parsed {
            let removed = {
                let mut st = self.state.write();
                diange::cancel_queued_request(
                    &mut st.queue,
                    &effective_user,
                    is_privileged,
                    target_arg.as_deref(),
                )
            };
            if let Some(item) = removed {
                self.persist_queue();
                self.publish_full_snapshot();
                self.emit_toast(
                    "info",
                    "已撤回点歌",
                    format!("{} 撤回了队列中的《{}》", dm.user.name, item.media.title),
                );
            } else {
                self.emit_toast(
                    "warning",
                    "未找到可撤回曲目",
                    format!("{} 在待播队列中没有匹配的待播曲目", dm.user.name),
                );
            }
            return;
        }

        // 1.75 Check Captain+ / Admin / SC>=¥100 album request (`点专辑 <专辑名/链接>`)
        // Stored in dedicated background `album_queue` (plays when no viewer requests are active,
        // automatically pauses & saves breakpoint when a song request arrives, and resumes when requests finish!).
        let album_parsed = {
            let st = self.state.read();
            diange::parse_album_command(&st.config.diange, &cmd_text)
        };
        if let Some(album_cmd) = album_parsed {
            self.handle_album_danmaku(dm, effective_user, is_privileged, album_cmd)
                .await;
            return;
        }

        // 2. Check song / video request (`点歌`, `点视频`, `点w歌`, `点q歌`, `点b歌`, `点l歌`)
        let parsed = {
            let st = self.state.read();
            diange::parse_request_command_with_privilege(&st.config.diange, &cmd_text, is_privileged)
        };
        let Some(cmd) = parsed else {
            return;
        };

        if is_privileged {
            tracing::info!(uid = %dm.user.uid, name = %dm.user.name, text = %dm.text, "Privileged UID submitted media request");
        }

        let sc_price_cny = dm.sc_price_cny;
        let user_key = diange::user_tracking_key(&effective_user);
        let now_secs = chrono::Utc::now().timestamp();

        // Atomically validate limits & reserve in-flight slot + cooldown BEFORE async search
        // so rapid spam bursts from the same viewer cannot concurrently bypass cooldown or `user_max`.
        let reservation = {
            let mut st = self.state.write();
            // Prune expired cooldown entries periodically so long streams never grow the map unboundedly
            if st.cooldowns.len() > 256 {
                let keep_window = (st.config.diange.cooldown_secs as i64).max(3600);
                st.cooldowns.retain(|_, &mut ts| now_secs - ts < keep_window);
            }
            let qualifying = if diange::is_qualifying_sc(&st.config.diange, sc_price_cny) {
                sc_price_cny
            } else {
                None
            };
            let sc_bypass = qualifying.is_some() && st.config.diange.sc_bypass_limits;

            let pre_check = if is_privileged {
                Ok(())
            } else {
                let perm_ok = if sc_bypass {
                    Ok(())
                } else {
                    diange::check_permission(&st.config.diange, &effective_user)
                };
                let in_flight_user = st.in_flight_by_user.get(&user_key).copied().unwrap_or(0);
                perm_ok.and_then(|_| {
                    diange::check_pre_search_limits_with_in_flight(
                        &st.config.diange,
                        &effective_user,
                        &cmd.keyword,
                        &st.queue,
                        &st.blacklist,
                        &st.cooldowns,
                        now_secs,
                        sc_bypass,
                        st.in_flight_total,
                        in_flight_user,
                    )
                })
            };

            match pre_check {
                Ok(()) => {
                    st.in_flight_total = st.in_flight_total.saturating_add(1);
                    *st.in_flight_by_user.entry(user_key.clone()).or_insert(0) += 1;
                    let reserve_cd = !is_privileged && !sc_bypass;
                    let prev_cd = if reserve_cd {
                        st.cooldowns.insert(user_key.clone(), now_secs)
                    } else {
                        None
                    };
                    Ok((
                        qualifying,
                        DanmakuReservationGuard {
                            engine: Arc::clone(self),
                            user_key: user_key.clone(),
                            cooldown_reserved: reserve_cd,
                            prev_cooldown: prev_cd,
                            committed: false,
                        },
                    ))
                }
                Err(reason) => Err(reason),
            }
        };

        let (qualifying_sc_price, reservation_guard) = match reservation {
            Ok(pair) => pair,
            Err(reason) => {
                self.emit_toast("warning", "点播拦截", reason);
                return;
            }
        };

        let auto_mode = self.state.read().config.diange.effective_auto_play_mode();
        let manual_only = auto_mode == AutoPlayMode::ManualAll;
        let defer_videos = auto_mode == AutoPlayMode::AudioOnlyAuto;

        // Resolve direct ID/URL/BV/b23 first (skip `local` direct filesystem path matching for
        // untrusted live danmaku so viewers can only request indexed local songs by title/artist!)
        let mut found_media: Option<MediaInfo> = None;
        let danmaku_resolve_sources: Vec<String> = cmd
            .sources
            .iter()
            .filter(|s| s.as_str() != "local")
            .cloned()
            .collect();
        if let Some(meta) = self
            .registry
            .resolve_media_across(&danmaku_resolve_sources, &cmd.keyword)
            .await
        {
            match self.registry.get_media_info(&meta).await {
                Ok(info) => found_media = Some(info),
                Err(_) if (manual_only || defer_videos) && meta.provider == "bilibili-video" => {
                    // Preserve BV/av identifier when video is deferred or in manual mode so host can open/play later
                    found_media = Some(MediaInfo {
                        title: meta.identifier.clone(),
                        artist: "Bilibili 视频".into(),
                        artists: vec![],
                        album: "Bilibili".into(),
                        cover: firefly_miaosic::Picture::default(),
                        duration_secs: None,
                        media_kind: MediaKind::Video,
                        meta,
                    });
                }
                Err(_) => {}
            }
        }

        // In manual-only mode, for plain keyword requests (non-BV / non-URL), preserve the viewer's
        // exact requested song name verbatim instead of fuzzy-searching (avoids wrong covers/remixes
        // when the host clicks to copy the title and search on their own platform!).
        if found_media.is_none() && manual_only {
            found_media = Some(MediaInfo {
                title: cmd.keyword.clone(),
                artist: "手动点歌（点击复制歌名）".into(),
                artists: vec![],
                album: "手动点歌单".into(),
                cover: firefly_miaosic::Picture::default(),
                duration_secs: None,
                media_kind: MediaKind::Audio,
                meta: firefly_miaosic::MediaMeta::new("manual", cmd.keyword.clone()),
            });
        }

        if found_media.is_none() {
            let mut fallback_candidate: Option<MediaInfo> = None;
            let multi_source = cmd.sources.len() > 1;
            for source in &cmd.sources {
                if let Ok(list) = self.registry.search(source, &cmd.keyword, 1, 5).await {
                    if let Some(first) = list.into_iter().next() {
                        if !multi_source {
                            found_media = Some(first);
                            break;
                        }
                        // For general `点歌` multi-source fallback, verify the track actually has a playable stream
                        // so VIP/no-copyright tracks on source #1 automatically fall through to source #2/#3!
                        let prefer_video =
                            cmd.explicit_video_command && first.media_kind == MediaKind::Video;
                        let playable = self
                            .registry
                            .get_media_urls(&first.meta, Quality::K320, prefer_video)
                            .await
                            .map(|u| !u.is_empty())
                            .unwrap_or(false);
                        if playable {
                            found_media = Some(first);
                            break;
                        }
                        if fallback_candidate.is_none() {
                            fallback_candidate = Some(first);
                        }
                    }
                }
            }
            if found_media.is_none() {
                found_media = fallback_candidate;
            }
        }

        let Some(media) = found_media else {
            self.emit_toast(
                "warning",
                "未找到曲目",
                format!("{} 点播「{}」无搜索结果", dm.user.name, cmd.keyword),
            );
            return;
        };

        // Determine playback mode:
        // - Explicit audio-source shortcut (`点b歌`, `点w歌`, `点q歌`, etc.) -> ALWAYS AudioOnly
        //   (so `点b歌` pulls high-bitrate Bilibili DASH audio and auto-plays under AudioOnlyAuto!)
        // - Explicit `点视频 ...` -> VideoStage
        // - Plain `点歌 BV...` -> follow `default_bv_video_mode` config (never forced by `defer_videos`!)
        // - Audio providers -> AudioOnly
        let desired_mode = if cmd.explicit_audio_command {
            PlaybackMode::AudioOnly
        } else if cmd.explicit_video_command {
            if media.media_kind == MediaKind::Video {
                PlaybackMode::VideoStage
            } else {
                PlaybackMode::AudioOnly
            }
        } else if media.media_kind == MediaKind::Video {
            if self.state.read().config.diange.default_bv_video_mode {
                PlaybackMode::VideoStage
            } else {
                PlaybackMode::AudioOnly
            }
        } else {
            PlaybackMode::AudioOnly
        };

        // Atomically re-verify post-search rules (closing concurrent duplicate-song races!) and enqueue.
        // When starting immediately, atomically reserve the `Loading` slot inside the write lock so
        // two concurrent requests on `Idle` never overwrite each other and drop the first song!
        type EnqueueOutcome = (
            QueueItem,
            Option<ReservedPlaySlot>,
            usize,
            bool,
            Option<String>,
        );
        let enqueue_result: std::result::Result<EnqueueOutcome, String> = {
            let mut st = self.state.write();
            let post_ok = if !is_privileged {
                let now_id = st
                    .now_playing
                    .as_ref()
                    .map(|np| np.item.media.meta.id());
                diange::check_post_search_rules_with_sc(
                    &st.config.diange,
                    &media,
                    desired_mode,
                    &st.queue,
                    now_id.as_deref(),
                    &st.blacklist,
                    qualifying_sc_price,
                )
            } else {
                Ok(())
            };

            if let Err(reason) = post_ok {
                Err(reason)
            } else {
                let prio = diange::compute_priority_with_dev_override(
                    &st.config.diange,
                    &effective_user,
                    is_privileged,
                    sc_price_cny,
                    st.developer_priority_override,
                );
                let sc_sort_by_price = st.config.diange.sc_sort_by_price;
                let sc_skip_current = qualifying_sc_price.is_some()
                    && st.config.diange.sc_skip_current_playing;
                let effective_mode = st.config.diange.effective_auto_play_mode();
                let defer_this_item = effective_mode == AutoPlayMode::ManualAll
                    || (effective_mode == AutoPlayMode::AudioOnlyAuto
                        && desired_mode == PlaybackMode::VideoStage);

                let target_id = media.meta.id();
                let promoted_existing =
                    if !is_privileged && qualifying_sc_price.is_some() && st.config.diange.dedupe_in_queue {
                        st.queue
                            .iter()
                            .position(|q| {
                                q.media.meta.id() == target_id
                                    && (q.priority < prio
                                        || (q.priority == RequestPriority::Gift
                                            && prio == RequestPriority::Gift
                                            && sc_sort_by_price
                                            && qualifying_sc_price.unwrap_or(0)
                                                > q.sc_price_cny.unwrap_or(0)))
                            })
                            .map(|idx| {
                                let mut existing = st.queue.remove(idx);
                                existing.priority = prio;
                                existing.sc_price_cny = qualifying_sc_price;
                                existing.requester = effective_user.clone();
                                existing.playback_mode = desired_mode;
                                existing
                            })
                    } else {
                        None
                    };
                let was_promoted = promoted_existing.is_some();

                let mut item = promoted_existing.unwrap_or_else(|| {
                    QueueItem::new(
                        media.clone(),
                        effective_user.clone(),
                        desired_mode,
                        prio,
                        false,
                    )
                });
                if qualifying_sc_price.is_some() {
                    item.sc_price_cny = qualifying_sc_price;
                } else if is_privileged && prio == RequestPriority::Gift {
                    item.sc_price_cny = st.developer_sc_price_override;
                }

                // Never blast internal BGM over an active WeSing singer or ducking external player!
                let external_ducking = self
                    .stage_router
                    .lock()
                    .is_external_ducking_active(&st.config.capture);
                let playing_album = matches!(st.status, PlayerStatus::Playing | PlayerStatus::Loading)
                    && st
                        .now_playing
                        .as_ref()
                        .map(|np| np.item.is_album)
                        .unwrap_or(false);
                let is_idle_now = !defer_this_item
                    && !external_ducking
                    && (sc_skip_current
                        || playing_album
                        || st.status == PlayerStatus::Idle
                        || st.status == PlayerStatus::Error
                        || (st.status == PlayerStatus::Playing
                            && st.config.diange.skip_idle_on_request
                            && st
                                .now_playing
                                .as_ref()
                                .map(|np| np.item.is_idle)
                                .unwrap_or(false)));

                if is_idle_now {
                    // If preempting an active album track, save its exact playback breakpoint so it
                    // automatically resumes once all viewer song requests finish!
                    let paused_album_title = if playing_album {
                        save_paused_album_if_playing(&mut st)
                    } else {
                        None
                    };
                    st.consecutive_play_errors = 0;
                    let slot = reserve_play_slot(&mut st, &item);
                    Ok((item, Some(slot), 0usize, was_promoted, paused_album_title))
                } else {
                    let pos = diange::insert_with_priority_and_sc(
                        &mut st.queue,
                        item.clone(),
                        sc_sort_by_price,
                    );
                    Ok((item, None, pos, was_promoted, None))
                }
            }
        };

        let (item, reserved_slot, inserted_pos, was_sc_promoted, paused_album_title) = match enqueue_result {
            Ok(tuple) => {
                reservation_guard.commit();
                tuple
            }
            Err(reason) => {
                drop(reservation_guard);
                self.emit_toast("warning", "点播拦截", reason);
                return;
            }
        };
        let should_play_immediately = reserved_slot.is_some();

        let deferred_video = defer_videos && desired_mode == PlaybackMode::VideoStage;
        let (mode_label, toast_detail) = if let Some(price) = qualifying_sc_price {
            let label = if should_play_immediately && !manual_only && !deferred_video {
                format!("SC ¥{price} 插队开播")
            } else if was_sc_promoted {
                format!("SC ¥{price} 插队置顶")
            } else {
                format!("SC ¥{price} 插队成功")
            };
            let detail = if should_play_immediately {
                format!("{} 使用 ¥{price} SC 插队点播《{}》，立即开播", dm.user.name, media.title)
            } else if was_sc_promoted {
                format!(
                    "《{}》已在队列中，已为 {} (SC ¥{price}) 提升至第 {} 位",
                    media.title,
                    dm.user.name,
                    inserted_pos + 1
                )
            } else if manual_only {
                format!(
                    "{} 使用 ¥{price} SC 插队点播《{}》（当前排第 {} 位）",
                    dm.user.name,
                    media.title,
                    inserted_pos + 1
                )
            } else if deferred_video {
                format!(
                    "{} 使用 ¥{price} SC 插队点播视频《{}》（已置顶暂存待看，第 {} 位）",
                    dm.user.name,
                    media.title,
                    inserted_pos + 1
                )
            } else {
                format!(
                    "{} 使用 ¥{price} SC 插队点播《{}》（当前排第 {} 位）",
                    dm.user.name,
                    media.title,
                    inserted_pos + 1
                )
            };
            (label, detail)
        } else {
            let prio_tag = if item.priority > RequestPriority::Normal {
                Some(item.priority.label())
            } else {
                None
            };
            let label = if manual_only {
                match prio_tag {
                    Some(tag) => format!("{tag}优先加入点歌单"),
                    None => "已加入点歌单".to_string(),
                }
            } else if deferred_video {
                match prio_tag {
                    Some(tag) => format!("{tag}视频暂存待看"),
                    None => "视频已暂存待看".to_string(),
                }
            } else if desired_mode == PlaybackMode::VideoStage {
                match prio_tag {
                    Some(tag) => format!("{tag}优先视频点播"),
                    None => "视频点播".to_string(),
                }
            } else {
                match prio_tag {
                    Some(tag) => format!("{tag}优先点歌"),
                    None => "点歌成功".to_string(),
                }
            };
            let rank_suffix = if should_play_immediately {
                String::new()
            } else if prio_tag.is_some() {
                format!("（排第 {} 位）", inserted_pos + 1)
            } else {
                String::new()
            };
            let detail = if manual_only {
                if media.meta.provider == "bilibili-video" {
                    format!(
                        "{} 点播了《{}》{rank_suffix}（点击可直跳 B 站）",
                        dm.user.name, media.title
                    )
                } else {
                    format!(
                        "{} 点播了《{}》{rank_suffix}（点击可复制歌名）",
                        dm.user.name, media.title
                    )
                }
            } else if deferred_video {
                format!(
                    "{} 点播了视频《{}》{rank_suffix}（已略过自动播放，保留在点歌台待点击）",
                    dm.user.name, media.title
                )
            } else {
                format!("{} 点播了《{}》{rank_suffix}", dm.user.name, media.title)
            };
            (label, detail)
        };
        let toast_detail = if let Some(alb) = paused_album_title {
            format!("暂停专辑《{alb}》断点 · {toast_detail}")
        } else {
            toast_detail
        };
        self.emit_toast("success", mode_label, toast_detail);

        if let Some(slot) = reserved_slot {
            let _ = self.play_item_reserved(item, slot).await;
        } else {
            self.persist_queue();
            self.publish_full_snapshot();
        }
    }

    async fn handle_album_danmaku(
        self: &Arc<Self>,
        dm: DanmakuMessage,
        effective_user: LiveUser,
        is_privileged: bool,
        album_cmd: diange::ParsedAlbumCommand,
    ) {
        let user_key = diange::user_tracking_key(&effective_user);
        let now_secs = chrono::Utc::now().timestamp();

        let pre_res: Result<(Option<u64>, bool, Option<i64>), String> = {
            let mut st = self.state.write();
            if let Err(reason) = diange::check_album_permission(
                &st.config.diange,
                &effective_user,
                is_privileged,
                dm.sc_price_cny,
            ) {
                Err(reason)
            } else {
                let qualifying_album_sc = if diange::is_qualifying_album_sc(&st.config.diange, dm.sc_price_cny) {
                    dm.sc_price_cny
                } else {
                    None
                };
                let sc_bypass = qualifying_album_sc.is_some() && st.config.diange.sc_bypass_limits;
                if !is_privileged && diange::is_user_blacklisted(&st.blacklist, &effective_user.uid) {
                    Err(format!("用户 {} 在点歌黑名单中", effective_user.name))
                } else if !is_privileged {
                    if let Some(reason) =
                        diange::match_keyword_blacklist(&st.blacklist, &album_cmd.keyword)
                    {
                        Err(format!("点专辑关键词命中黑名单: {reason}"))
                    } else if !sc_bypass
                        && st.config.diange.cooldown_secs > 0
                        && !effective_user.is_admin
                        && !effective_user.is_host_or_anchor()
                    {
                        if let Some(&last_ts) = st.cooldowns.get(&user_key) {
                            let elapsed = now_secs - last_ts;
                            if elapsed < st.config.diange.cooldown_secs as i64 {
                                let remain = st.config.diange.cooldown_secs as i64 - elapsed;
                                Err(format!("{} 点播冷却中（剩余 {}s）", effective_user.name, remain))
                            } else {
                                let prev = st.cooldowns.insert(user_key.clone(), now_secs);
                                Ok((qualifying_album_sc, true, prev))
                            }
                        } else {
                            let prev = st.cooldowns.insert(user_key.clone(), now_secs);
                            Ok((qualifying_album_sc, true, prev))
                        }
                    } else {
                        Ok((qualifying_album_sc, false, None))
                    }
                } else {
                    Ok((qualifying_album_sc, false, None))
                }
            }
        };

        let (qualifying_album_sc, cooldown_reserved, prev_cooldown) = match pre_res {
            Ok(tuple) => tuple,
            Err(reason) => {
                self.emit_toast("warning", "点专辑拦截", reason);
                return;
            }
        };

        /// RAII guard refunding album-request cooldown on search miss / empty filtered batch / cancellation.
        struct AlbumCooldownGuard {
            engine: Arc<FireflyEngine>,
            user_key: String,
            cooldown_reserved: bool,
            prev_cooldown: Option<i64>,
            committed: bool,
        }
        impl Drop for AlbumCooldownGuard {
            fn drop(&mut self) {
                if self.cooldown_reserved && !self.committed {
                    let mut st = self.engine.state.write();
                    match self.prev_cooldown {
                        Some(prev) => {
                            st.cooldowns.insert(self.user_key.clone(), prev);
                        }
                        None => {
                            st.cooldowns.remove(&self.user_key);
                        }
                    }
                }
            }
        }
        let mut album_cooldown_guard = AlbumCooldownGuard {
            engine: Arc::clone(self),
            user_key,
            cooldown_reserved,
            prev_cooldown,
            committed: false,
        };

        let Some(album) = self
            .registry
            .resolve_or_search_album(&album_cmd.sources, &album_cmd.keyword)
            .await
        else {
            self.emit_toast(
                "warning",
                "未找到专辑",
                format!("{} 点播专辑「{}」无搜索结果", dm.user.name, album_cmd.keyword),
            );
            return;
        };

        let album_title = album.title.clone();
        let total_raw = album.medias.len();

        let (start_now, added_count, skipped_count) = {
            let mut st = self.state.write();
            // Anti-exploit priority: only a qualifying album SC (>= album_sc_min_price_cny) earns Gift priority
            // for the album batch; a Captain sending a smaller ¥30 SC keeps their Captain tier!
            let prio = if is_privileged {
                diange::compute_priority_with_dev_override(
                    &st.config.diange,
                    &effective_user,
                    true,
                    None,
                    st.developer_priority_override,
                )
            } else if qualifying_album_sc.is_some() {
                RequestPriority::Gift
            } else {
                diange::compute_priority_with_dev_override(
                    &st.config.diange,
                    &effective_user,
                    false,
                    None,
                    None,
                )
            };
            let batch_sc_price = if prio == RequestPriority::Gift {
                if is_privileged {
                    st.developer_sc_price_override.or(qualifying_album_sc)
                } else {
                    qualifying_album_sc
                }
            } else {
                None
            };
            let max_dur = st.config.diange.max_audio_duration_secs;
            let max_tracks = st.config.diange.album_max_tracks;
            let sc_sort = st.config.diange.sc_sort_by_price;

            let mut batch: Vec<QueueItem> = Vec::new();
            let mut skipped = 0usize;
            for media in album.medias {
                if !is_privileged {
                    if diange::match_media_blacklist(&st.blacklist, &media).is_some() {
                        skipped += 1;
                        continue;
                    }
                    if max_dur > 0 && media.duration_secs.is_some_and(|d| d > max_dur) {
                        skipped += 1;
                        continue;
                    }
                }
                let mut item = QueueItem::new(
                    media,
                    effective_user.clone(),
                    PlaybackMode::AudioOnly,
                    prio,
                    false,
                );
                item.is_album = true;
                item.album_request_title = Some(album_title.clone());
                item.sc_price_cny = batch_sc_price;
                batch.push(item);
                if max_tracks > 0 && batch.len() >= max_tracks {
                    break;
                }
            }

            if batch.is_empty() {
                (None, 0usize, skipped)
            } else {
                let added = batch.len();
                let manual_only =
                    st.config.diange.effective_auto_play_mode() == AutoPlayMode::ManualAll;
                let external_ducking = self
                    .stage_router
                    .lock()
                    .is_external_ducking_active(&st.config.capture);
                let playing_idle_bgm = st.status == PlayerStatus::Playing
                    && st
                        .now_playing
                        .as_ref()
                        .map(|np| np.item.is_idle)
                        .unwrap_or(false);
                let can_start_immediately = !manual_only
                    && !external_ducking
                    && (st.status == PlayerStatus::Idle
                        || st.status == PlayerStatus::Error
                        || playing_idle_bgm);

                if can_start_immediately {
                    let first = batch.remove(0);
                    if !batch.is_empty() {
                        diange::insert_album_batch_with_priority(
                            &mut st.album_queue,
                            batch,
                            sc_sort,
                        );
                    }
                    st.consecutive_play_errors = 0;
                    let slot = reserve_play_slot(&mut st, &first);
                    (Some((first, slot)), added, skipped)
                } else {
                    diange::insert_album_batch_with_priority(&mut st.album_queue, batch, sc_sort);
                    (None, added, skipped)
                }
            }
        };

        if added_count == 0 {
            self.emit_toast(
                "warning",
                "专辑无可用曲目",
                format!(
                    "专辑《{album_title}》共 {total_raw} 首，但均命中黑名单或时长限制（跳过 {skipped_count} 首）"
                ),
            );
            return;
        }
        album_cooldown_guard.committed = true;

        let title_tag = if let Some(price) = qualifying_album_sc {
            format!("SC ¥{price} 点专辑成功")
        } else {
            "点专辑成功".to_string()
        };
        let skip_note = if skipped_count > 0 {
            format!("，过滤 {skipped_count} 首")
        } else {
            String::new()
        };
        let state_note = if start_now.is_some() {
            "立即开始播放（有人点歌时将自动暂停让位）"
        } else {
            "已加入背景专辑池（当前点歌播完后自动播放）"
        };
        self.emit_toast(
            "success",
            title_tag,
            format!(
                "{} 点播专辑《{album_title}》（共 {added_count} 首{skip_note}），{state_note}",
                dm.user.name
            ),
        );

        if let Some((first, slot)) = start_now {
            let _ = self.play_item_reserved(first, slot).await;
        } else {
            self.publish_full_snapshot();
        }
    }


    pub fn inject_mock_danmaku(
        &self,
        username: String,
        is_admin: bool,
        guard_level: u8,
        text: String,
    ) {
        self.inject_mock_danmaku_with_sc(username, is_admin, guard_level, text, None);
    }

    pub fn inject_mock_danmaku_with_sc(
        &self,
        username: String,
        is_admin: bool,
        guard_level: u8,
        text: String,
        sc_price_cny: Option<u64>,
    ) {
        self.inject_mock_danmaku_full(
            username,
            None,
            false,
            is_admin,
            guard_level,
            None,
            None,
            None,
            text,
            sc_price_cny,
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub fn inject_mock_danmaku_full(
        &self,
        username: String,
        uid: Option<String>,
        is_anchor: bool,
        is_admin: bool,
        guard_level: u8,
        medal_name: Option<String>,
        medal_level: Option<u32>,
        medal_lighted: Option<bool>,
        text: String,
        sc_price_cny: Option<u64>,
    ) {
        let resolved_uid = uid
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("mock_{username}"));
        let room_id = self.state.read().room_id;
        let medal = medal_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .map(|name| FanMedal {
                name,
                level: medal_level.unwrap_or(10).max(1),
                is_lighted: medal_lighted.unwrap_or(true),
                is_current_room: true,
                room_id,
                anchor_uid: None,
            });
        let user = LiveUser {
            uid: resolved_uid,
            name: username,
            is_anchor,
            is_admin: is_admin || is_anchor,
            guard_level,
            medal,
            ..LiveUser::default()
        };
        if let Some(price) = sc_price_cny {
            self.liveroom.lock().inject_mock_super_chat(user, text, price);
        } else {
            self.liveroom.lock().inject_mock_danmaku(user, text);
        }
    }
}

#[cfg(test)]
mod emot_strip_tests {
    use super::strip_known_inline_emots;
    use firefly_liveroom::DanmakuEmot;

    #[test]
    fn strips_verified_inline_emots_without_touching_literal_bracket_tags() {
        let doge = DanmakuEmot {
            token: "[doge]".into(),
            url: "https://i0.hdslb.com/bfs/emote/doge.png".into(),
            ..DanmakuEmot::default()
        };
        let dacall = DanmakuEmot {
            token: "[打call]".into(),
            url: "https://i0.hdslb.com/bfs/emote/dacall.webp".into(),
            ..DanmakuEmot::default()
        };
        assert_eq!(
            strip_known_inline_emots("点歌 晴天[doge]", std::slice::from_ref(&doge)),
            "点歌 晴天"
        );
        assert_eq!(
            strip_known_inline_emots("点歌 夜曲 [打call][doge]", &[doge, dacall]),
            "点歌 夜曲"
        );
        // Literal bracketed tags NOT in `dm.emots` remain untouched!
        assert_eq!(
            strip_known_inline_emots("点视频 [4K60FPS] 晴天 Live", &[]),
            "点视频 [4K60FPS] 晴天 Live"
        );
    }
}
