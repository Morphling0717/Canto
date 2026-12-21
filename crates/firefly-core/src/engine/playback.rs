//! Core playback state machine: track execution, cross-source VIP fallback,
//! album pool pause/resume, transport controls, video quality/rate/sync, and EOF arbitration.

use super::{
    compute_active_lyrics, effective_lyric_offset_ms, finite_non_neg, has_next_playable_track,
    live_position_secs, normalize_title_for_cover_match, parse_video_quality_pref,
    quality_to_video_label, reserve_play_slot, reserve_play_slot_with_options,
    save_paused_album_if_playing, titles_roughly_match, ReservedPlaySlot,
    MAX_CONSECUTIVE_PLAY_ERRORS,
};
use crate::config::{self, AudioBackendKind, AutoPlayMode, PlayOrderMode};
use crate::event::EngineEvent;
use crate::model::{
    LyricMatchStatus, PitchCapability, PlaybackMode, PlayerStatus, QueueItem, StageSourceKind,
};
use crate::stage_router::INTERNAL_SOURCE_ID;
use crate::FireflyEngine;
use anyhow::{anyhow, Result};
use firefly_miaosic::{
    LyricCandidateSummary, Lyrics, MediaInfo, MediaKind, MediaMeta, MediaUrl, Quality,
};
use rand::Rng;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

impl FireflyEngine {
    /// Play a specific QueueItem right now, automatically coordinating AudioOnly vs VideoStage!
    /// Uses a monotonic `play_generation` token so rapid manual skips or concurrent track starts
    /// never let a slow stale network fetch overwrite or abort a newer track.
    pub async fn play_item(self: &Arc<Self>, item: QueueItem) -> Result<()> {
        self.stage_router.lock().notify_manual_internal_action();
        let slot = {
            let mut st = self.state.write();
            if !item.is_album && !item.is_idle {
                let _ = save_paused_album_if_playing(&mut st);
            }
            st.consecutive_play_errors = 0;
            reserve_play_slot(&mut st, &item)
        };
        self.play_item_reserved(item, slot).await
    }

    /// Reserve the playback slot synchronously, announce `Loading` immediately, and spawn
    /// stream/lyric/audio preparation off the caller's request path.
    pub fn play_item_nowait(self: &Arc<Self>, item: QueueItem) {
        self.stage_router.lock().notify_manual_internal_action();
        let slot = {
            let mut st = self.state.write();
            if !item.is_album && !item.is_idle {
                let _ = save_paused_album_if_playing(&mut st);
            }
            st.consecutive_play_errors = 0;
            reserve_play_slot(&mut st, &item)
        };
        self.begin_reserved_slot_nowait(item, slot);
    }

    /// Announce an already-reserved `Loading` slot synchronously and spawn background preparation.
    pub(crate) fn begin_reserved_slot_nowait(
        self: &Arc<Self>,
        item: QueueItem,
        slot: ReservedPlaySlot,
    ) {
        self.audio.stop();
        self.spectrum.reset_silence();
        self.persist_queue();
        self.publish_full_snapshot();
        let eng = Arc::clone(self);
        self.rt_handle.spawn(async move {
            let _ = eng.play_item_reserved_inner(item, slot, true).await;
        });
    }

    /// Automatic cross-source playable audio fallback when a track's primary provider
    /// (commonly QQ/NetEase VIP tracks inside an album or imported playlist) returns no
    /// direct stream URL. Respects the host's enabled `diange.sources` priority order
    /// while preserving the original track's authentic album/cover/lyric metadata.
    async fn resolve_cross_source_audio_fallback(
        self: &Arc<Self>,
        item: &QueueItem,
        quality: Quality,
        my_gen: u64,
    ) -> Option<(Vec<MediaUrl>, MediaMeta)> {
        let primary = item.media.meta.provider.as_str();
        if !matches!(
            primary,
            "qq" | "netease" | "kugou" | "kuwo" | "migu" | "gdstudio" | "bilibili"
        ) {
            return None;
        }
        let title = item.media.title.trim();
        if title.is_empty() {
            return None;
        }
        let primary_artist = item
            .media
            .artists
            .first()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty());
        let query = match primary_artist {
            Some(a) => format!("{title} {a}"),
            None => title.to_string(),
        };

        let mut providers: Vec<(u32, String)> = {
            let st = self.state.read();
            st.config
                .diange
                .sources
                .iter()
                .filter(|(name, rule)| {
                    rule.enable
                        && name.as_str() != primary
                        && name.as_str() != "local"
                        && name.as_str() != "accompany"
                })
                .map(|(name, rule)| (rule.priority, name.clone()))
                .collect()
        };
        providers.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));

        let norm_target_title = normalize_title_for_cover_match(title);
        let norm_target_artist = primary_artist.map(normalize_title_for_cover_match);

        for (_, provider) in providers {
            if !self.is_current_generation(my_gen) {
                return None;
            }
            let Ok(Ok(mut list)) = tokio::time::timeout(
                Duration::from_secs(5),
                self.registry.search(&provider, &query, 1, 6),
            )
            .await
            else {
                continue;
            };
            if list.is_empty() {
                continue;
            }

            // Filter & rank candidates so we never pick mismatched songs or 1-hour mixes
            list.retain(|cand| {
                let title_ok = titles_roughly_match(title, &cand.title)
                    || (!norm_target_title.is_empty()
                        && normalize_title_for_cover_match(&cand.title)
                            .contains(&norm_target_title));
                if !title_ok {
                    return false;
                }
                if provider == "bilibili-video" {
                    if let Some(d) = cand.duration_secs {
                        if !(30..=900).contains(&d) {
                            return false;
                        }
                    }
                }
                true
            });

            if let Some(ref na) = norm_target_artist {
                if !na.is_empty() {
                    list.sort_by_key(|cand| {
                        let artist_hit = cand
                            .artists
                            .iter()
                            .any(|a| normalize_title_for_cover_match(a).contains(na))
                            || normalize_title_for_cover_match(&cand.title).contains(na);
                        let dur_penalty = match (item.media.duration_secs, cand.duration_secs) {
                            (Some(t), Some(c)) => t.abs_diff(c),
                            _ => 60,
                        };
                        (if artist_hit { 0u8 } else { 1u8 }, dur_penalty)
                    });
                }
            }

            for cand in list.into_iter().take(2) {
                if !self.is_current_generation(my_gen) {
                    return None;
                }
                if let Ok(Ok(urls)) = tokio::time::timeout(
                    Duration::from_secs(5),
                    self.registry.get_media_urls(&cand.meta, quality, false),
                )
                .await
                {
                    if !urls.is_empty() {
                        return Some((urls, cand.meta));
                    }
                }
            }
        }
        None
    }

    pub(crate) async fn play_item_reserved(
        self: &Arc<Self>,
        item: QueueItem,
        slot: ReservedPlaySlot,
    ) -> Result<()> {
        self.play_item_reserved_inner(item, slot, false).await
    }

    async fn play_item_reserved_inner(
        self: &Arc<Self>,
        mut item: QueueItem,
        slot: ReservedPlaySlot,
        already_announced: bool,
    ) -> Result<()> {
        self.cancel_active_lyric_task();
        if !already_announced {
            self.audio.stop();
            self.spectrum.reset_silence();
        }

        let my_gen = slot.generation;
        let effective_mode = slot.effective_mode;
        let server_port = self.runtime_port();
        let video_quality_pref = slot.video_quality_pref;
        let auto_enrich_lyrics = slot.auto_enrich_lyrics;
        let upgrade_lrc_to_karaoke = slot.upgrade_lrc_to_karaoke;

        if !already_announced {
            self.persist_queue();
            self.publish_full_snapshot();
        }

        if !self.is_current_generation(my_gen) {
            return Ok(());
        }

        let prefer_video = effective_mode == PlaybackMode::VideoStage;
        let quality = if prefer_video {
            parse_video_quality_pref(&video_quality_pref)
        } else {
            Quality::K320
        };

        // Bilibili BV videos (both VideoStage and AudioOnly) skip lyric/subtitle lookup & enrichment
        // so non-music videos never receive mismatched cross-platform song lyrics.
        let skip_lyrics_for_bv_video =
            item.media.meta.provider == "bilibili-video" || effective_mode == PlaybackMode::VideoStage;

        // Overlap primary lyric lookup concurrently behind metadata + URL + audio file download!
        let mut primary_lyrics_task = if skip_lyrics_for_bv_video {
            None
        } else {
            let reg = Arc::clone(&self.registry);
            let meta_for_lyrics = item.media.meta.clone();
            Some(tokio::spawn(async move {
                tokio::time::timeout(
                    Duration::from_secs(6),
                    reg.get_media_lyrics(&meta_for_lyrics),
                )
                .await
                .ok()
                .and_then(|r| r.ok())
                .unwrap_or_default()
            }))
        };

        // Run missing metadata enrichment (cover/duration) and stream URL resolution concurrently!
        let needs_info = item.media.duration_secs.is_none() || !item.media.cover.exists();
        let meta_for_info = item.media.meta.clone();
        let meta_for_urls = item.media.meta.clone();
        let info_fut = async {
            if needs_info {
                tokio::time::timeout(
                    Duration::from_secs(3),
                    self.registry.get_media_info(&meta_for_info),
                )
                .await
                .ok()
                .and_then(|r| r.ok())
            } else {
                None
            }
        };
        let urls_fut = self
            .registry
            .get_media_urls(&meta_for_urls, quality, prefer_video);

        let (info_opt, primary_url_res) = tokio::join!(info_fut, urls_fut);

        if !self.is_current_generation(my_gen) {
            if let Some(h) = primary_lyrics_task.take() {
                h.abort();
            }
            return Ok(());
        }

        if let Some(full) = info_opt {
            let cover_gained = !item.media.cover.exists() && full.cover.exists();
            item.media = full;
            let updated_np = {
                let mut st = self.state.write();
                if st.play_generation == my_gen {
                    if let Some(np) = st.now_playing.as_mut() {
                        np.item.media = item.media.clone();
                        if let Some(d) = item.media.duration_secs {
                            np.duration_secs = d as f64;
                        }
                        Some(np.clone())
                    } else {
                        None
                    }
                } else {
                    None
                }
            };
            // Push early NowPlayingChanged when cover art just arrived so mobile/desktop can
            // render the artwork & extract OKLab colors while the audio file is still downloading!
            if cover_gained {
                if let Some(np) = updated_np {
                    self.events.publish(EngineEvent::NowPlayingChanged(Some(np)));
                }
            }
        }

        let (urls, fallback_meta) = match primary_url_res {
            Ok(u) if !u.is_empty() => (u, None),
            primary_res => {
                let err_msg = match primary_res {
                    Ok(_) => "未获取到可播放的媒体链接".to_string(),
                    Err(e) => e.to_string(),
                };
                if !prefer_video {
                    if let Some((fb_urls, fb_meta)) = self
                        .resolve_cross_source_audio_fallback(&item, quality, my_gen)
                        .await
                    {
                        tracing::info!(
                            "audio playback fallback succeeded for '{}' ({} -> {}): primary err={}",
                            item.media.title,
                            item.media.meta.provider,
                            fb_meta.provider,
                            err_msg
                        );
                        (fb_urls, Some(fb_meta))
                    } else {
                        if let Some(h) = primary_lyrics_task.take() {
                            h.abort();
                        }
                        if !self.is_current_generation(my_gen) {
                            return Ok(());
                        }
                        return self.handle_play_failure(&item, my_gen, err_msg).await;
                    }
                } else {
                    if let Some(h) = primary_lyrics_task.take() {
                        h.abort();
                    }
                    return self.handle_play_failure(&item, my_gen, err_msg).await;
                }
            }
        };

        if !self.is_current_generation(my_gen) {
            if let Some(h) = primary_lyrics_task.take() {
                h.abort();
            }
            return Ok(());
        }

        let chosen = urls[0].clone();

        // Record play history
        {
            let mut st = self.state.write();
            if st.play_generation != my_gen {
                if let Some(h) = primary_lyrics_task.take() {
                    h.abort();
                }
                return Ok(());
            }
            st.history.insert(0, item.clone());
            if st.history.len() > 50 {
                st.history.truncate(50);
            }
        }
        self.storage.enqueue_append_history(item.clone());

        if effective_mode == PlaybackMode::VideoStage && chosen.stream_kind == MediaKind::Video {
            if let Some(h) = primary_lyrics_task.take() {
                h.abort();
            }
            let (lyrics, was_pure_music) = (Vec::new(), false);
            // Video Stage mode: register ALL video CDN mirrors so OBS / Desktop proxy can fail over seamlessly!
            let video_candidates: Vec<MediaUrl> = urls
                .into_iter()
                .filter(|u| u.stream_kind == MediaKind::Video)
                .collect();
            let resolved_label = quality_to_video_label(chosen.quality).to_string();
            let token = self.proxy_store.register_candidates(if video_candidates.is_empty() {
                vec![chosen]
            } else {
                video_candidates
            });
            let proxy_url = format!("http://127.0.0.1:{server_port}/proxy/media/{token}");
            {
                let mut st = self.state.write();
                if st.play_generation != my_gen {
                    return Ok(());
                }
                let start_paused = st.pending_pause_on_start || st.status == PlayerStatus::Paused;
                st.pending_pause_on_start = false;
                st.status = if start_paused {
                    PlayerStatus::Paused
                } else {
                    PlayerStatus::Playing
                };
                // Hold extrapolation until the `<video>` element reports its first decoded frame
                // so initial MP4 buffering (1-3s) never causes false forward drift!
                st.position_sample_instant = None;
                st.last_seek = None;
                st.last_obs_video_progress_at = None;
                st.last_desktop_video_progress_at = None;
                st.consecutive_play_errors = 0;
                let lyric_offset_ms = st.config.lyric_offset_ms;
                if let Some(np) = st.now_playing.as_mut() {
                    np.stream_token = Some(token);
                    np.proxy_url = Some(proxy_url);
                    np.video_quality_label = Some(resolved_label);
                    np.initial_seek_secs = slot.initial_seek_secs;
                    np.position_secs = slot.initial_seek_secs;
                    np.position_at_ms = chrono::Utc::now().timestamp_millis();
                    np.lyrics = Arc::new(lyrics.clone());
                    let eff_offset =
                        effective_lyric_offset_ms(lyric_offset_ms, np.track_lyric_offset_ms);
                    let (ln, lt, lr) =
                        compute_active_lyrics(&np.lyrics, np.position_secs, eff_offset);
                    np.lyric_now = ln;
                    np.lyric_trans = lt;
                    np.lyric_roma = lr;
                }
            }
            self.publish_full_snapshot();
            if auto_enrich_lyrics && !was_pure_music && !skip_lyrics_for_bv_video {
                self.spawn_async_lyric_enrichment(
                    my_gen,
                    item.media.clone(),
                    lyrics,
                    upgrade_lrc_to_karaoke,
                    true,
                    None,
                );
            }
            Ok(())
        } else {
            // AudioOnly mode: download audio immediately while `primary_lyrics_task` finishes in parallel!
            crate::logging::record_breadcrumb(format!(
                "play: audio_start title='{}' provider='{}' candidates={}",
                item.media.title,
                item.media.meta.provider,
                urls.len()
            ));
            tracing::info!(
                title = %item.media.title,
                provider = %item.media.meta.provider,
                candidates = urls.len(),
                "Starting audio download & playback"
            );
            let mut prepared: Option<(PathBuf, MediaUrl)> = None;
            let mut last_err = None;
            for candidate in &urls {
                if !self.is_current_generation(my_gen) {
                    if let Some(h) = primary_lyrics_task.take() {
                        h.abort();
                    }
                    return Ok(());
                }
                match self.audio.prepare_audio_file(&item.id, candidate).await {
                    Ok(p) => {
                        prepared = Some((p, candidate.clone()));
                        break;
                    }
                    Err(e) => {
                        tracing::debug!(url = %candidate.url, %e, "Audio candidate download failed, trying next mirror");
                        last_err = Some(e);
                    }
                }
            }

            if !self.is_current_generation(my_gen) {
                if let Some(h) = primary_lyrics_task.take() {
                    h.abort();
                }
                return Ok(());
            }

            let (path, winning_url) = match prepared {
                Some(pair) => pair,
                None => {
                    if let Some(h) = primary_lyrics_task.take() {
                        h.abort();
                    }
                    let msg = last_err
                        .map(|e| e.to_string())
                        .unwrap_or_else(|| "音频下载失败".into());
                    return self.handle_play_failure(&item, my_gen, msg).await;
                }
            };

            // Collect concurrent lyrics (typically already completed during audio download; cap any
            // straggler wait to 1.2s so slow lyric servers never stall audible playback, while keeping
            // the in-flight primary task alive for background completion instead of dropping it!).
            let mut pending_primary_task: Option<tokio::task::JoinHandle<Vec<Lyrics>>> = None;
            let (lyrics, was_pure_music, lyric_source_provider) = if skip_lyrics_for_bv_video {
                (Vec::new(), false, None)
            } else {
                let mut raw_lyrics = Vec::new();
                let mut provider_used = item.media.meta.provider.clone();
                if let Some(mut handle) = primary_lyrics_task.take() {
                    tokio::select! {
                        res = &mut handle => {
                            raw_lyrics = res.unwrap_or_default();
                        }
                        _ = tokio::time::sleep(Duration::from_millis(1200)) => {
                            pending_primary_task = Some(handle);
                        }
                    }
                }
                if firefly_miaosic::is_missing_lyrics_placeholder(&raw_lyrics) {
                    raw_lyrics.clear();
                }
                if raw_lyrics.is_empty() && pending_primary_task.is_none() {
                    if let Some(ref fb_meta) = fallback_meta {
                        if fb_meta.provider != "bilibili-video" {
                            raw_lyrics = tokio::time::timeout(
                                Duration::from_millis(1200),
                                self.registry.get_media_lyrics(fb_meta),
                            )
                            .await
                            .ok()
                            .and_then(|r| r.ok())
                            .unwrap_or_default();
                            if firefly_miaosic::is_missing_lyrics_placeholder(&raw_lyrics) {
                                raw_lyrics.clear();
                            }
                            if !raw_lyrics.is_empty() {
                                provider_used = fb_meta.provider.clone();
                            }
                        }
                    }
                }
                let pure = !raw_lyrics.is_empty()
                    && firefly_miaosic::is_pure_music_lyrics(&raw_lyrics);
                let out_lyrics = if pure { Vec::new() } else { raw_lyrics };
                let src = if pure || !out_lyrics.is_empty() {
                    Some(provider_used)
                } else {
                    None
                };
                (out_lyrics, pure, src)
            };

            if !self.is_current_generation(my_gen) {
                if let Some(h) = pending_primary_task.take() {
                    h.abort();
                }
                return Ok(());
            }

            let init_lyric_status = if skip_lyrics_for_bv_video {
                LyricMatchStatus::Idle
            } else if was_pure_music {
                LyricMatchStatus::PureMusic
            } else if !lyrics.is_empty() {
                LyricMatchStatus::Native
            } else if pending_primary_task.is_some() || auto_enrich_lyrics {
                LyricMatchStatus::Searching
            } else {
                LyricMatchStatus::Empty
            };

            let token = self.proxy_store.register(winning_url);
            let proxy_url = format!("http://127.0.0.1:{server_port}/proxy/media/{token}");

            let (actual_vol, loudness_cfg, start_paused) = {
                let mut st = self.state.write();
                if st.play_generation != my_gen {
                    if let Some(h) = pending_primary_task.take() {
                        h.abort();
                    }
                    return Ok(());
                }
                let lyric_offset_ms = st.config.lyric_offset_ms;
                let start_paused = st.pending_pause_on_start || st.status == PlayerStatus::Paused;
                if let Some(np) = st.now_playing.as_mut() {
                    np.effective_mode = PlaybackMode::AudioOnly;
                    np.stream_token = Some(token);
                    np.proxy_url = Some(proxy_url);
                    np.position_at_ms = chrono::Utc::now().timestamp_millis();
                    if !np.lyrics_manually_locked {
                        np.lyrics = Arc::new(lyrics.clone());
                        np.lyric_match_status = init_lyric_status;
                        np.lyric_matched_provider = lyric_source_provider.clone();
                    }
                    let eff_offset =
                        effective_lyric_offset_ms(lyric_offset_ms, np.track_lyric_offset_ms);
                    let (ln, lt, lr) =
                        compute_active_lyrics(&np.lyrics, np.position_secs, eff_offset);
                    np.lyric_now = ln;
                    np.lyric_trans = lt;
                    np.lyric_roma = lr;
                }
                // Re-read fresh volume/muted/loudness right before starting audio so changes made
                // while downloading are immediately honored!
                let fresh_vol = if st.config.muted { 0.0 } else { st.config.volume };
                let fresh_loudness = st.config.loudness.sanitized();
                let pitch_semi = st.pitch_semitones.clamp(-6, 6);
                let pitch_formants = st.pitch_preserve_formants;
                let resume_seek = (slot.initial_seek_secs > 0.1)
                    .then(|| Duration::from_secs_f64(slot.initial_seek_secs));
                let file_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                crate::logging::record_breadcrumb(format!(
                    "play: dispatch play_file_at id={} bytes={} vol={:.2} loud={} pitch={} paused={}",
                    item.id, file_bytes, fresh_vol, fresh_loudness.enabled, pitch_semi, start_paused
                ));
                tracing::info!(
                    track_id = %item.id,
                    title = %item.media.title,
                    file_bytes,
                    vol = fresh_vol,
                    loudness_enabled = fresh_loudness.enabled,
                    pitch_semitones = pitch_semi,
                    start_paused,
                    "Dispatching audio file to playback backend"
                );
                self.audio.play_file_at(
                    item.id.clone(),
                    path,
                    fresh_vol,
                    fresh_loudness,
                    pitch_semi,
                    pitch_formants,
                    start_paused,
                    resume_seek,
                );
                (fresh_vol, fresh_loudness, start_paused)
            };
            let _ = (actual_vol, loudness_cfg, start_paused);
            self.publish_full_snapshot();
            if !was_pure_music
                && !skip_lyrics_for_bv_video
                && (auto_enrich_lyrics || pending_primary_task.is_some())
            {
                self.spawn_async_lyric_enrichment(
                    my_gen,
                    item.media.clone(),
                    lyrics,
                    upgrade_lrc_to_karaoke,
                    auto_enrich_lyrics,
                    pending_primary_task,
                );
            }
            Ok(())
        }
    }

    /// Spawn a zero-latency background task to finish a slow primary lyric fetch, enrich missing
    /// lyrics across 4 providers + LRCLIB, optionally upgrade plain LRC to word-level karaoke,
    /// and borrow Kugou LCS romanization for Japanese/Korean songs.
    /// Guarded by `active_lyric_task` cancellation, `play_generation`, and `!lyrics_manually_locked`.
    fn spawn_async_lyric_enrichment(
        self: &Arc<Self>,
        my_gen: u64,
        media: MediaInfo,
        initial_lyrics: Vec<Lyrics>,
        allow_upgrade_lrc: bool,
        allow_cross_enrich: bool,
        pending_primary_task: Option<tokio::task::JoinHandle<Vec<Lyrics>>>,
    ) {
        let needs_enrichment = move |cur: &[Lyrics]| -> bool {
            let primary = cur
                .iter()
                .find(|l| l.lang != "trans" && l.lang != "roma" && !l.lines.is_empty());
            let has_primary = primary
                .map(|p| {
                    p.lines
                        .iter()
                        .filter(|l| {
                            !l.text.trim().is_empty()
                                && !firefly_miaosic::lyric::is_metadata_credit_line(&l.text)
                        })
                        .count()
                        >= 2
                })
                .unwrap_or(false);
            let has_words = primary.map(|p| p.has_word_timings()).unwrap_or(false);
            let needs_roma = primary
                .map(|p| matches!(p.lang.as_str(), "ja" | "ko"))
                .unwrap_or(false)
                && !cur
                    .iter()
                    .any(|t| (t.lang == "roma" && !t.lines.is_empty()) || t.has_roma_words());
            !has_primary || (!has_words && allow_upgrade_lrc) || needs_roma
        };

        if pending_primary_task.is_none() && (!allow_cross_enrich || !needs_enrichment(&initial_lyrics))
        {
            return;
        }

        struct AbortOnDrop<T>(Option<tokio::task::JoinHandle<T>>);
        impl<T> Drop for AbortOnDrop<T> {
            fn drop(&mut self) {
                if let Some(h) = self.0.take() {
                    h.abort();
                }
            }
        }

        let eng = Arc::clone(self);
        let handle = self.rt_handle.spawn(async move {
            let mut base_lyrics = initial_lyrics;

            if let Some(primary_h) = pending_primary_task {
                let mut guard = AbortOnDrop(Some(primary_h));
                let mut late_primary = if let Some(h) = guard.0.as_mut() {
                    h.await.unwrap_or_default()
                } else {
                    Vec::new()
                };
                guard.0 = None;
                if firefly_miaosic::is_missing_lyrics_placeholder(&late_primary) {
                    late_primary.clear();
                }
                if !late_primary.is_empty() {
                    if firefly_miaosic::is_pure_music_lyrics(&late_primary) {
                        let updated_np = {
                            let mut st = eng.state.write();
                            if st.play_generation != my_gen {
                                return;
                            }
                            let Some(np) = st.now_playing.as_mut() else {
                                return;
                            };
                            if np.lyrics_manually_locked {
                                return;
                            }
                            np.lyric_match_status = LyricMatchStatus::PureMusic;
                            np.lyric_matched_provider = Some(media.meta.provider.clone());
                            np.clone()
                        };
                        eng.events
                            .publish(EngineEvent::NowPlayingChanged(Some(updated_np)));
                        eng.reconcile_stage_router(true);
                        return;
                    }
                    base_lyrics = late_primary;
                    let updated_np = {
                        let mut st = eng.state.write();
                        if st.play_generation != my_gen {
                            return;
                        }
                        let global_offset = st.config.lyric_offset_ms;
                        let live_pos = st
                            .now_playing
                            .as_ref()
                            .map(|np| live_position_secs(&st, np))
                            .unwrap_or(0.0);
                        let Some(np) = st.now_playing.as_mut() else {
                            return;
                        };
                        if np.lyrics_manually_locked {
                            return;
                        }
                        np.lyrics = Arc::new(base_lyrics.clone());
                        np.lyric_match_status = LyricMatchStatus::Native;
                        np.lyric_matched_provider = Some(media.meta.provider.clone());
                        let eff_offset =
                            effective_lyric_offset_ms(global_offset, np.track_lyric_offset_ms);
                        let (ln, lt, lr) =
                            compute_active_lyrics(&np.lyrics, live_pos, eff_offset);
                        np.lyric_now = ln;
                        np.lyric_trans = lt;
                        np.lyric_roma = lr;
                        np.clone()
                    };
                    eng.events
                        .publish(EngineEvent::NowPlayingChanged(Some(updated_np)));
                    eng.reconcile_stage_router(true);
                }
            }

            if !allow_cross_enrich || !needs_enrichment(&base_lyrics) {
                if base_lyrics.is_empty() {
                    let updated_np = {
                        let mut st = eng.state.write();
                        if st.play_generation != my_gen {
                            return;
                        }
                        let Some(np) = st.now_playing.as_mut() else {
                            return;
                        };
                        if np.lyrics_manually_locked || !np.lyrics.is_empty() {
                            return;
                        }
                        np.lyric_match_status = LyricMatchStatus::Empty;
                        np.clone()
                    };
                    eng.events
                        .publish(EngineEvent::NowPlayingChanged(Some(updated_np)));
                    eng.reconcile_stage_router(true);
                }
                return;
            }

            let outcome = eng
                .registry
                .enrich_media_lyrics_detailed(&media, base_lyrics.clone(), allow_upgrade_lrc)
                .await;

            let updated_np = {
                let mut st = eng.state.write();
                if st.play_generation != my_gen {
                    return;
                }
                let global_offset = st.config.lyric_offset_ms;
                let live_pos = st
                    .now_playing
                    .as_ref()
                    .map(|np| live_position_secs(&st, np))
                    .unwrap_or(0.0);
                let Some(np) = st.now_playing.as_mut() else {
                    return;
                };
                if np.lyrics_manually_locked {
                    return;
                }
                if !outcome.lyrics.is_empty() && outcome.lyrics != base_lyrics {
                    np.lyrics = Arc::new(outcome.lyrics);
                    if let Some(prov) = outcome.matched_provider {
                        np.lyric_matched_provider = Some(prov);
                        np.lyric_match_status = if outcome.cross_version_fallback {
                            LyricMatchStatus::CrossVersionFallback
                        } else {
                            LyricMatchStatus::AutoMatched
                        };
                    } else if np.lyric_match_status == LyricMatchStatus::Searching {
                        np.lyric_match_status = LyricMatchStatus::Native;
                    }
                    let eff_offset =
                        effective_lyric_offset_ms(global_offset, np.track_lyric_offset_ms);
                    let (ln, lt, lr) = compute_active_lyrics(&np.lyrics, live_pos, eff_offset);
                    np.lyric_now = ln;
                    np.lyric_trans = lt;
                    np.lyric_roma = lr;
                    Some(np.clone())
                } else if np.lyrics.is_empty()
                    && np.lyric_match_status == LyricMatchStatus::Searching
                {
                    np.lyric_match_status = LyricMatchStatus::Empty;
                    Some(np.clone())
                } else {
                    None
                }
            };

            if let Some(updated_np) = updated_np {
                tracing::info!(
                    title = %media.title,
                    provider = %media.meta.provider,
                    status = ?updated_np.lyric_match_status,
                    matched_provider = ?updated_np.lyric_matched_provider,
                    has_words = updated_np.lyrics.iter().any(|l| l.has_word_timings()),
                    has_furigana = updated_np.lyrics.iter().any(|l| l.has_furigana()),
                    has_roma = updated_np.lyrics.iter().any(|l| l.lang == "roma" || l.has_roma_words()),
                    "Async cross-source lyric enrichment finished"
                );
                eng.events
                    .publish(EngineEvent::NowPlayingChanged(Some(updated_np)));
                eng.reconcile_stage_router(true);
            }
        });
        self.replace_active_lyric_task(handle);
    }

    fn resolve_lyric_target_source(&self, target_source_id: Option<String>) -> String {
        if let Some(id) = target_source_id {
            let trimmed = id.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        let capture_cfg = self.state.read().config.capture.clone();
        let now_ms = chrono::Utc::now().timestamp_millis();
        self.stage_router
            .lock()
            .active_source_id(now_ms, &capture_cfg)
    }

    /// Search lyrics candidates across QQ / NetEase / Kugou / Kuwo / LRCLIB for manual selection.
    pub async fn search_lyric_candidates(
        &self,
        query: String,
        target_duration_secs: Option<u64>,
    ) -> Vec<LyricCandidateSummary> {
        self.registry
            .search_lyric_candidates(&query, target_duration_secs)
            .await
    }

    /// Fetch and apply a manually chosen lyric candidate to the active internal or external track.
    /// Sets `lyrics_manually_locked = true` and aborts any in-flight automatic enrichment task so
    /// background results never overwrite the user's explicit selection.
    pub async fn apply_manual_lyrics(
        self: &Arc<Self>,
        candidate: LyricCandidateSummary,
        target_source_id: Option<String>,
    ) -> Result<()> {
        let fetched = self.registry.fetch_lyric_candidate(&candidate).await?;
        if fetched.is_empty() || firefly_miaosic::is_missing_lyrics_placeholder(&fetched) {
            return Err(anyhow!("该候选条目未包含可用歌词内容，请换一条试试"));
        }

        let source_id = self.resolve_lyric_target_source(target_source_id);
        if source_id == INTERNAL_SOURCE_ID {
            self.cancel_active_lyric_task();
            let updated_np = {
                let mut st = self.state.write();
                let global_offset = st.config.lyric_offset_ms;
                let live_pos = st
                    .now_playing
                    .as_ref()
                    .map(|np| live_position_secs(&st, np))
                    .unwrap_or(0.0);
                let Some(np) = st.now_playing.as_mut() else {
                    return Err(anyhow!("当前没有正在播放的曲目"));
                };
                np.lyrics = Arc::new(fetched);
                np.lyrics_manually_locked = true;
                np.lyric_match_status = LyricMatchStatus::ManualLocked;
                np.lyric_matched_provider = Some(candidate.provider.clone());
                let eff_offset =
                    effective_lyric_offset_ms(global_offset, np.track_lyric_offset_ms);
                let (ln, lt, lr) = compute_active_lyrics(&np.lyrics, live_pos, eff_offset);
                np.lyric_now = ln;
                np.lyric_trans = lt;
                np.lyric_roma = lr;
                np.clone()
            };
            self.events
                .publish(EngineEvent::NowPlayingChanged(Some(updated_np)));
            self.reconcile_stage_router(true);
        } else {
            self.cancel_external_lyric_task(&source_id);
            let ok = self.stage_router.lock().apply_manual_external_lyrics(
                &source_id,
                fetched,
                candidate.provider.clone(),
            );
            if !ok {
                return Err(anyhow!("当前外部播放源已切换或停止，无法替换歌词"));
            }
            self.reconcile_stage_router(true);
        }

        self.emit_toast(
            "success",
            "已切换当前曲目歌词",
            format!("{} · {}（本首锁定，切歌自动解锁）", candidate.title, candidate.provider),
        );
        Ok(())
    }

    /// Unlock manual lyrics on the active internal or external track and re-run automatic matching.
    pub fn reset_auto_lyrics(self: &Arc<Self>, target_source_id: Option<String>) -> Result<()> {
        let source_id = self.resolve_lyric_target_source(target_source_id);
        if source_id == INTERNAL_SOURCE_ID {
            self.cancel_active_lyric_task();
            let task_args = {
                let mut st = self.state.write();
                let upgrade = st.config.upgrade_lrc_to_karaoke;
                let my_gen = st.play_generation;
                let Some(np) = st.now_playing.as_mut() else {
                    return Err(anyhow!("当前没有正在播放的曲目"));
                };
                np.lyrics = Arc::new(Vec::new());
                np.lyric_now = None;
                np.lyric_trans = None;
                np.lyric_roma = None;
                np.lyrics_manually_locked = false;
                np.lyric_match_status = LyricMatchStatus::Searching;
                np.lyric_matched_provider = None;
                (my_gen, np.item.media.clone(), upgrade, np.clone())
            };
            self.events
                .publish(EngineEvent::NowPlayingChanged(Some(task_args.3)));
            self.reconcile_stage_router(true);

            let reg = Arc::clone(&self.registry);
            let meta = task_args.1.meta.clone();
            let primary_task = self.rt_handle.spawn(async move {
                tokio::time::timeout(Duration::from_secs(6), reg.get_media_lyrics(&meta))
                    .await
                    .ok()
                    .and_then(|r| r.ok())
                    .unwrap_or_default()
            });
            self.spawn_async_lyric_enrichment(
                task_args.0,
                task_args.1,
                Vec::new(),
                task_args.2,
                true,
                Some(primary_task),
            );
        } else {
            self.cancel_external_lyric_task(&source_id);
            let Some((tkey, title, artist, dur_opt, source_kind)) =
                self.stage_router.lock().reset_external_lyrics_to_auto(&source_id)
            else {
                return Err(anyhow!("当前外部播放源已切换或停止"));
            };
            self.reconcile_stage_router(true);
            let eng = Arc::clone(self);
            let sid_for_task = source_id.clone();
            let handle = self.rt_handle.spawn(async move {
                eng.enrich_external_track_lyrics(
                    sid_for_task,
                    tkey,
                    title,
                    artist,
                    dur_opt,
                    true,
                    false,
                    source_kind == StageSourceKind::WeSing,
                )
                .await;
            });
            self.replace_external_lyric_task(source_id, handle);
        }
        Ok(())
    }

    /// Set ephemeral per-track lyric lead/lag offset (`-10_000..=10_000 ms`).
    /// Strictly non-persistent (resets to `0` automatically on track change; never written to config).
    pub fn set_track_lyric_offset_ms(
        &self,
        offset_ms: i32,
        target_source_id: Option<String>,
    ) -> i32 {
        let clamped = offset_ms.clamp(-10_000, 10_000);
        let source_id = self.resolve_lyric_target_source(target_source_id);
        if source_id == INTERNAL_SOURCE_ID {
            let updated_np = {
                let mut st = self.state.write();
                let global_offset = st.config.lyric_offset_ms;
                let live_pos = st
                    .now_playing
                    .as_ref()
                    .map(|np| live_position_secs(&st, np))
                    .unwrap_or(0.0);
                if let Some(np) = st.now_playing.as_mut() {
                    np.track_lyric_offset_ms = clamped;
                    let eff_offset = effective_lyric_offset_ms(global_offset, clamped);
                    let (ln, lt, lr) = compute_active_lyrics(&np.lyrics, live_pos, eff_offset);
                    np.lyric_now = ln;
                    np.lyric_trans = lt;
                    np.lyric_roma = lr;
                    Some(np.clone())
                } else {
                    None
                }
            };
            if let Some(np) = updated_np {
                self.events.publish(EngineEvent::NowPlayingChanged(Some(np)));
                self.reconcile_stage_router(true);
            }
            clamped
        } else {
            let applied = self
                .stage_router
                .lock()
                .set_external_track_lyric_offset(&source_id, clamped)
                .unwrap_or(0);
            self.reconcile_stage_router(true);
            applied
        }
    }

    async fn handle_play_failure(
        self: &Arc<Self>,
        item: &QueueItem,
        my_gen: u64,
        reason: String,
    ) -> Result<()> {
        if !self.is_current_generation(my_gen) {
            // A newer track has already replaced this one; suppress stale failure toast & auto-skip!
            return Ok(());
        }
        self.emit_toast(
            "error",
            format!("《{}》播放失败", item.media.title),
            reason.clone(),
        );
        let (auto_next, tripped_breaker) = {
            let mut st = self.state.write();
            if st.play_generation != my_gen {
                return Ok(());
            }
            st.status = PlayerStatus::Error;
            st.position_sample_instant = None;
            st.consecutive_play_errors = st.consecutive_play_errors.saturating_add(1);
            let tripped = st.consecutive_play_errors >= MAX_CONSECUTIVE_PLAY_ERRORS;
            let has_next = st.config.diange.effective_auto_play_mode() != AutoPlayMode::ManualAll
                && has_next_playable_track(&st);
            (st.config.play_next_on_error && has_next && !tripped, tripped)
        };
        self.events.publish(EngineEvent::StatusChanged(PlayerStatus::Error));
        if tripped_breaker {
            self.emit_toast(
                "warning",
                "连续播放失败已暂停自动切歌",
                format!(
                    "连续 {} 首曲目解析/下载失败，已暂停自动连跳，请检查网络或音乐平台账号后手动继续",
                    MAX_CONSECUTIVE_PLAY_ERRORS
                ),
            );
        }
        self.publish_full_snapshot();
        self.reconcile_stage_router(false);
        if auto_next && !self.is_external_ducking_active() {
            tokio::time::sleep(Duration::from_millis(600)).await;
            if self.is_current_generation(my_gen) && !self.is_external_ducking_active() {
                let _ = Box::pin(self.play_next_with_reason(true, true)).await;
            }
        }
        Err(anyhow!(reason))
    }

    /// Manually advance to the next track (host Next button / danmaku `切歌`).
    /// Explicitly skips past the current song even when `PlayOrderMode::RepeatOne` is active.
    pub async fn play_next(self: &Arc<Self>) -> Result<()> {
        self.stage_router.lock().notify_manual_internal_action();
        self.play_next_with_reason(false, false).await
    }

    /// Non-blocking manual skip for interactive HTTP/Tauri callers.
    pub fn play_next_nowait(self: &Arc<Self>) {
        let eng = Arc::clone(self);
        self.rt_handle.spawn(async move {
            let _ = eng.play_next().await;
        });
    }

    pub(crate) async fn play_next_with_reason(
        self: &Arc<Self>,
        auto_recovery: bool,
        natural_eof: bool,
    ) -> Result<()> {
        let (next_reserved, resumed_album_toast) = {
            let mut st = self.state.write();
            if !auto_recovery {
                st.consecutive_play_errors = 0;
            }
            let auto_mode = st.config.diange.effective_auto_play_mode();
            let next_queue_idx = match auto_mode {
                AutoPlayMode::AudioOnlyAuto => st
                    .queue
                    .iter()
                    .position(|q| q.playback_mode != PlaybackMode::VideoStage),
                AutoPlayMode::AutoAll | AutoPlayMode::ManualAll => {
                    if st.queue.is_empty() {
                        None
                    } else {
                        Some(0)
                    }
                }
            };

            let mut resumed_notice: Option<(String, String, f64)> = None;
            let repeat_replay = if natural_eof
                && st.config.play_order_mode == PlayOrderMode::RepeatOne
                && !st.duration_skip_triggered
                && !auto_recovery
            {
                st.now_playing.as_ref().map(|cur_np| {
                    let mut replay = cur_np.item.clone();
                    replay.id = Uuid::new_v4().to_string();
                    (replay, 0.0)
                })
            } else {
                None
            };
            let is_repeat_one_replay = repeat_replay.is_some();
            let picked: Option<(QueueItem, f64)> = if let Some(pair) = repeat_replay {
                Some(pair)
            } else if let Some(q_idx) = next_queue_idx {
                Some((st.queue.remove(q_idx), 0.0))
            } else if let Some(paused) = st.paused_album_track.take() {
                let alb = paused
                    .item
                    .album_request_title
                    .clone()
                    .unwrap_or_else(|| paused.item.media.album.clone());
                resumed_notice = Some((alb, paused.item.media.title.clone(), paused.position_secs));
                Some((paused.item, paused.position_secs))
            } else if !st.album_queue.is_empty() {
                Some((st.album_queue.remove(0), 0.0))
            } else if st.config.use_idle_playlist {
                let active_id = st.config.active_playlist_id.clone();
                let mode = st.config.play_order_mode;
                let pl_idx = st
                    .saved_playlists
                    .iter()
                    .position(|p| p.id == active_id)
                    .unwrap_or(0);
                let len = st
                    .saved_playlists
                    .get(pl_idx)
                    .map(|p| p.items.len())
                    .unwrap_or(0);

                if len > 0 {
                    let chosen_idx = match mode {
                        PlayOrderMode::Shuffle => {
                            let mut rng = rand::thread_rng();
                            if len == 1 {
                                0
                            } else {
                                let mut candidate = rng.gen_range(0..len);
                                if Some(candidate) == st.last_idle_index {
                                    candidate = (candidate + 1) % len;
                                }
                                candidate
                            }
                        }
                        PlayOrderMode::Sequential | PlayOrderMode::RepeatOne => {
                            let idx = st.idle_cursor % len;
                            st.idle_cursor = (idx + 1) % len;
                            idx
                        }
                    };
                    st.last_idle_index = Some(chosen_idx);
                    let source_pl_id = st.saved_playlists[pl_idx].id.clone();
                    let source_item_id = st.saved_playlists[pl_idx].items[chosen_idx].id.clone();
                    let mut item = st.saved_playlists[pl_idx].items[chosen_idx].clone();
                    item.id = Uuid::new_v4().to_string();
                    item.is_idle = true;
                    item.source_playlist_id = Some(source_pl_id);
                    item.source_playlist_item_id = Some(source_item_id);
                    Some((item, 0.0))
                } else {
                    None
                }
            } else {
                None
            };

            if let Some((item, resume_secs)) = picked {
                let slot = reserve_play_slot_with_options(
                    &mut st,
                    &item,
                    resume_secs,
                    is_repeat_one_replay,
                );
                (Some((item, slot)), resumed_notice)
            } else {
                st.play_generation = st.play_generation.wrapping_add(1);
                st.status = PlayerStatus::Idle;
                st.pending_pause_on_start = false;
                st.video_ended_for_track = None;
                st.now_playing = None;
                st.position_sample_instant = None;
                st.vote_skip_voters.clear();
                st.pitch_semitones = 0;
                st.lyric_plane_override = None;
                (None, None)
            }
        };

        if let Some((alb, song, secs)) = resumed_album_toast {
            let mm = (secs as u64) / 60;
            let ss = (secs as u64) % 60;
            self.emit_toast(
                "info",
                "继续播放专辑",
                format!("点歌队列已播完 · 从 {mm:02}:{ss:02} 续播《{alb}》- 《{song}》"),
            );
        }

        self.persist_queue();

        if let Some((item, slot)) = next_reserved {
            self.play_item_reserved(item, slot).await
        } else {
            self.cancel_active_lyric_task();
            self.audio.stop();
            self.spectrum.reset_silence();
            self.publish_full_snapshot();
            Ok(())
        }
    }

    /// Clear all pending tracks & paused breakpoint in the background album pool.
    /// If an album track is currently playing, advances to the next queued song or idle playlist.
    pub async fn clear_album_queue(self: &Arc<Self>) -> Result<()> {
        let playing_album = {
            let mut st = self.state.write();
            st.album_queue.clear();
            st.paused_album_track = None;
            st.now_playing
                .as_ref()
                .map(|np| np.item.is_album)
                .unwrap_or(false)
        };
        self.emit_toast("info", "已清空背景专辑池", "待播专辑队列与断点已清除");
        if playing_album {
            self.stage_router.lock().notify_manual_internal_action();
            self.play_next_with_reason(false, false).await?;
        } else {
            self.publish_full_snapshot();
        }
        Ok(())
    }

    /// Reset runtime developer song-request priority override back to default (`Developer`).
    pub fn reset_developer_priority(&self) {
        {
            let mut st = self.state.write();
            st.developer_priority_override = None;
            st.developer_sc_price_override = None;
        }
        self.publish_full_snapshot();
        self.emit_toast("info", "开发者优先度已重置", "已恢复默认「开发者」最高优先度");
    }

    /// Force an immediate A/V resync on both OBS & Desktop `<video>` elements at the current live position.
    pub fn resync_video_now(self: &Arc<Self>) {
        let target_opt = {
            let st = self.state.read();
            st.now_playing.as_ref().and_then(|np| {
                if np.effective_mode == PlaybackMode::VideoStage {
                    Some(live_position_secs(&st, np))
                } else {
                    None
                }
            })
        };
        if let Some(pos) = target_opt {
            self.seek(pos);
            self.emit_toast("info", "已触发音画校准", "已同步刷新 OBS 与桌面审片窗的视频解码时钟");
        }
    }

    pub fn pause(&self) {
        self.stage_router.lock().notify_manual_internal_action();
        self.pause_internal_impl();
        self.reconcile_stage_router(false);
    }

    pub(crate) fn pause_for_prior_ducking(&self) {
        self.pause_internal_impl();
    }

    fn pause_internal_impl(&self) {
        let mut changed = false;
        {
            let mut st = self.state.write();
            let fade_ms = st.config.effective_pause_fade_ms();
            let is_audio = st
                .now_playing
                .as_ref()
                .map(|np| np.effective_mode == PlaybackMode::AudioOnly)
                .unwrap_or(true);
            match st.status {
                PlayerStatus::Playing => {
                    let frozen_pos = st
                        .now_playing
                        .as_ref()
                        .map(|np| live_position_secs(&st, np));
                    let offset_ms = st.config.lyric_offset_ms;
                    st.status = PlayerStatus::Paused;
                    st.pending_pause_on_start = false;
                    st.position_sample_instant = None;
                    if let (Some(np), Some(pos)) = (st.now_playing.as_mut(), frozen_pos) {
                        np.position_secs = pos;
                        np.position_at_ms = chrono::Utc::now().timestamp_millis();
                        let eff_offset =
                            effective_lyric_offset_ms(offset_ms, np.track_lyric_offset_ms);
                        let (ln, lt, lr) = compute_active_lyrics(&np.lyrics, pos, eff_offset);
                        np.lyric_now = ln;
                        np.lyric_trans = lt;
                        np.lyric_roma = lr;
                    }
                    if is_audio {
                        self.audio.pause_with_fade(fade_ms);
                        if fade_ms == 0 {
                            self.spectrum.reset_silence();
                        }
                    } else {
                        self.spectrum.reset_silence();
                    }
                    changed = true;
                }
                PlayerStatus::Loading => {
                    st.pending_pause_on_start = true;
                    st.status = PlayerStatus::Paused;
                    st.position_sample_instant = None;
                    self.audio.pause_with_fade(0);
                    self.spectrum.reset_silence();
                    changed = true;
                }
                _ => {}
            }
        }
        if changed {
            self.publish_full_snapshot();
        }
    }

    pub fn resume(&self) {
        self.stage_router.lock().notify_manual_internal_action();
        self.resume_internal_only();
        self.reconcile_stage_router(false);
    }

    pub(crate) fn resume_internal_only(&self) {
        let mut changed = false;
        {
            let mut st = self.state.write();
            let fade_ms = st.config.effective_resume_fade_ms();
            let is_audio = st
                .now_playing
                .as_ref()
                .map(|np| np.effective_mode == PlaybackMode::AudioOnly)
                .unwrap_or(true);
            if st.status == PlayerStatus::Paused {
                let was_pending_load = st.pending_pause_on_start;
                st.pending_pause_on_start = false;
                if was_pending_load {
                    // Track is still loading/preparing; restore Loading so Started transitions to Playing.
                    st.status = PlayerStatus::Loading;
                    st.position_sample_instant = None;
                } else {
                    st.status = PlayerStatus::Playing;
                    st.position_sample_instant = Some(std::time::Instant::now());
                    if let Some(np) = st.now_playing.as_mut() {
                        np.position_at_ms = chrono::Utc::now().timestamp_millis();
                    }
                }
                if is_audio {
                    self.audio.resume_with_fade(fade_ms);
                }
                changed = true;
            }
        }
        if changed {
            self.publish_full_snapshot();
        }
    }

    pub fn toggle_pause(&self) {
        let status = self.state.read().status;
        match status {
            PlayerStatus::Playing | PlayerStatus::Loading => self.pause(),
            PlayerStatus::Paused => self.resume(),
            _ => {}
        }
    }


    pub fn stop(&self) {
        self.stage_router.lock().notify_manual_internal_action();
        self.stop_quiet_preserve_ducking();
    }

    /// Stop internal playback without setting host manual-override flags (used when EOF arrives
    /// during pause/duck fade-out or when viewer danmaku skips while ducked/paused).
    pub(crate) fn stop_quiet_preserve_ducking(&self) {
        self.cancel_active_lyric_task();
        {
            let mut st = self.state.write();
            st.play_generation = st.play_generation.wrapping_add(1);
            st.consecutive_play_errors = 0;
            st.pending_pause_on_start = false;
            st.video_ended_for_track = None;
            st.status = PlayerStatus::Idle;
            st.now_playing = None;
            st.position_sample_instant = None;
            st.last_seek = None;
            st.vote_skip_voters.clear();
            st.pitch_semitones = 0;
            st.lyric_plane_override = None;
            self.audio.set_pitch(0, st.pitch_preserve_formants);
            self.audio.stop();
            self.spectrum.reset_silence();
        }
        self.persist_queue();
        self.publish_full_snapshot();
        self.reconcile_stage_router(false);
    }

    /// Compute authoritative real-time key-shift capability from active playback mode,
    /// audio backend, and external stage router ownership.
    pub(crate) fn compute_pitch_capability_for(
        &self,
        now_playing_mode: Option<PlaybackMode>,
        active_source: StageSourceKind,
        backend: AudioBackendKind,
    ) -> PitchCapability {
        if active_source != StageSourceKind::Internal {
            return PitchCapability::Unsupported {
                reason: "当前由外部播放器发声，仅歌匣内置播放支持升降调".into(),
            };
        }
        if now_playing_mode == Some(PlaybackMode::VideoStage) {
            return PitchCapability::Unsupported {
                reason: "B 站视频画面模式暂不支持升降调（切至纯音频模式可用）".into(),
            };
        }
        if backend == AudioBackendKind::MpvIpc && !self.audio.mpv_supports_rubberband() {
            return PitchCapability::Unsupported {
                reason: "当前 mpv 缺少 rubberband 滤镜，切回内置音频引擎可用".into(),
            };
        }
        PitchCapability::Supported
    }

    pub fn pitch_capability(&self) -> PitchCapability {
        let (np_mode, capture_cfg) = {
            let st = self.state.read();
            (
                st.now_playing.as_ref().map(|np| np.effective_mode),
                st.config.capture.clone(),
            )
        };
        let now_ms = chrono::Utc::now().timestamp_millis();
        let active_source = self.stage_router.lock().active_source_kind(now_ms, &capture_cfg);
        self.compute_pitch_capability_for(np_mode, active_source, self.audio.active_backend())
    }

    /// Set ephemeral per-track key shift (`-6..=+6` semitones) and optional formant protection.
    /// Strictly non-persistent (never written to `config.json`; resets to `0` on next song/stop).
    pub fn set_pitch(
        &self,
        semitones: i8,
        preserve_formants: Option<bool>,
    ) -> Result<(i8, bool, PitchCapability)> {
        let capability = self.pitch_capability();
        let clamped = semitones.clamp(-6, 6);
        if clamped != 0 {
            if let PitchCapability::Unsupported { ref reason } = capability {
                return Err(anyhow!("{reason}"));
            }
        }
        let (applied_semi, applied_formants) = {
            let mut st = self.state.write();
            st.pitch_semitones = clamped;
            if let Some(pf) = preserve_formants {
                st.pitch_preserve_formants = pf;
            }
            (st.pitch_semitones, st.pitch_preserve_formants)
        };
        self.audio.set_pitch(applied_semi, applied_formants);
        self.events.publish(EngineEvent::PitchChanged {
            semitones: applied_semi,
            preserve_formants: applied_formants,
            capability: capability.clone(),
        });
        Ok((applied_semi, applied_formants, capability))
    }

    /// Relative key shift adjustment (`delta` semitones, clamped to `-6..=+6`).
    pub fn adjust_pitch(&self, delta: i8) -> Result<(i8, bool, PitchCapability)> {
        let current = self.state.read().pitch_semitones;
        let target = current.saturating_add(delta).clamp(-6, 6);
        self.set_pitch(target, None)
    }

    /// Reset current song key shift back to `0 Key` (原调).
    pub fn reset_pitch(&self) -> (i8, bool, PitchCapability) {
        let capability = self.pitch_capability();
        let formants = {
            let mut st = self.state.write();
            st.pitch_semitones = 0;
            st.pitch_preserve_formants
        };
        self.audio.set_pitch(0, formants);
        self.events.publish(EngineEvent::PitchChanged {
            semitones: 0,
            preserve_formants: formants,
            capability: capability.clone(),
        });
        (0, formants, capability)
    }

    /// Resolve the live stage lyric depth plane (`Back` behind avatar vs `Front` in front of avatar)
    /// combining configured `plane_assignments`, optional `lyric_auto_plane_rule`, active playback/source,
    /// and any ephemeral per-track manual override.
    pub(crate) fn compute_effective_lyric_plane_for(
        &self,
        comp: &config::SpoutCompositeConfig,
        override_plane: Option<config::CompositePlane>,
        now_playing: Option<&crate::model::NowPlaying>,
        active_source: StageSourceKind,
    ) -> (config::CompositePlane, bool) {
        let configured = if comp.effective_include_effect_lyrics() {
            comp.plane_assignments.effect_lyrics
        } else {
            comp.plane_assignments.lyrics
        };
        match comp.lyric_auto_plane_rule {
            config::CompositeLyricAutoPlaneRule::Manual => (configured, false),
            config::CompositeLyricAutoPlaneRule::SingingSourceFront => {
                if let Some(ov) = override_plane {
                    (ov, true)
                } else {
                    let is_singing = active_source == StageSourceKind::WeSing
                        || now_playing.is_some_and(|np| {
                            np.item
                                .media
                                .meta
                                .provider
                                .eq_ignore_ascii_case("kugou-instr")
                        });
                    let plane = if is_singing {
                        config::CompositePlane::Front
                    } else {
                        config::CompositePlane::Back
                    };
                    (plane, false)
                }
            }
            config::CompositeLyricAutoPlaneRule::QueueFrontIdleBack => {
                if let Some(ov) = override_plane {
                    (ov, true)
                } else {
                    let is_active_request = active_source == StageSourceKind::WeSing
                        || now_playing.is_some_and(|np| !np.item.is_idle);
                    let plane = if is_active_request {
                        config::CompositePlane::Front
                    } else {
                        config::CompositePlane::Back
                    };
                    (plane, false)
                }
            }
        }
    }

    /// Flip or explicitly set the live stage lyric plane (`Front` in front of VTuber vs `Back` behind VTuber).
    /// - Under `Manual` rule: persists to `plane_assignments` so all views stay synchronized.
    /// - Under automatic rules: stores an ephemeral per-track override cleared on next track/stop.
    pub fn toggle_stage_lyric_plane(
        &self,
        target: Option<config::CompositePlane>,
    ) -> Result<(config::CompositePlane, bool)> {
        let snap = self.snapshot();
        let next_plane = target.unwrap_or(match snap.effective_lyric_plane {
            config::CompositePlane::Front => config::CompositePlane::Back,
            config::CompositePlane::Back => config::CompositePlane::Front,
        });
        let rule = snap.config.spout.composite_options.lyric_auto_plane_rule;
        if rule == config::CompositeLyricAutoPlaneRule::Manual {
            let mut cfg = snap.config;
            if cfg
                .spout
                .composite_options
                .effective_include_effect_lyrics()
            {
                cfg.spout.composite_options.plane_assignments.effect_lyrics = next_plane;
            } else {
                cfg.spout.composite_options.plane_assignments.lyrics = next_plane;
            }
            self.update_config(cfg)?;
            self.events.publish(EngineEvent::StageLyricPlaneChanged {
                effective_plane: next_plane,
                overridden: false,
            });
            return Ok((next_plane, false));
        }

        let (natural_plane, _) = self.compute_effective_lyric_plane_for(
            &snap.config.spout.composite_options,
            None,
            snap.now_playing.as_ref(),
            snap.capture.active_source,
        );
        let overridden = next_plane != natural_plane;
        {
            let mut st = self.state.write();
            st.lyric_plane_override = if overridden { Some(next_plane) } else { None };
        }
        self.events.publish(EngineEvent::StageLyricPlaneChanged {
            effective_plane: next_plane,
            overridden,
        });
        Ok((next_plane, overridden))
    }

    pub fn seek(self: &Arc<Self>, secs: f64) {
        let clamped_raw = finite_non_neg(secs, 86_400.0);
        let (mode_and_id, clamped) = {
            let mut st = self.state.write();
            let offset_ms = st.config.lyric_offset_ms;
            let is_playing = st.status == PlayerStatus::Playing;
            if let Some(np) = st.now_playing.as_mut() {
                let max_d = if np.duration_secs > 0.0 && np.duration_secs.is_finite() {
                    np.duration_secs
                } else {
                    clamped_raw
                };
                let target = clamped_raw.min(max_d);
                np.position_secs = target;
                np.position_at_ms = chrono::Utc::now().timestamp_millis();
                if np.effective_mode == PlaybackMode::VideoStage {
                    np.initial_seek_secs = target;
                }
                let eff_offset = effective_lyric_offset_ms(offset_ms, np.track_lyric_offset_ms);
                let (ln, lt, lr) = compute_active_lyrics(&np.lyrics, target, eff_offset);
                np.lyric_now = ln;
                np.lyric_trans = lt;
                np.lyric_roma = lr;
                let res = (Some((np.effective_mode, np.item.id.clone())), target);
                st.position_sample_instant = if is_playing {
                    Some(std::time::Instant::now())
                } else {
                    None
                };
                st.last_seek = Some((std::time::Instant::now(), target));
                res
            } else {
                (None, clamped_raw)
            }
        };

        if let Some((mode, tid)) = mode_and_id {
            match mode {
                PlaybackMode::AudioOnly => {
                    self.audio.seek(Duration::from_secs_f64(clamped));
                }
                PlaybackMode::VideoStage => {
                    self.events.publish(EngineEvent::VideoSeek {
                        track_id: tid.clone(),
                        position_secs: clamped,
                    });
                }
            }
            self.update_playback_position(&tid, clamped, None, true);
            self.reconcile_stage_router(true);
        }
    }

    pub fn set_video_playback_rate(&self, rate: f32) {
        if !rate.is_finite() {
            return;
        }
        let clamped = (rate.clamp(0.5, 2.0) * 100.0).round() / 100.0;
        let updated_cfg = {
            let mut st = self.state.write();
            // Rebase the live position anchor using the OLD rate before mutating `video_playback_rate`
            // so changing speed never causes a sudden jump in lyric extrapolation!
            let current_pos = st
                .now_playing
                .as_ref()
                .map(|np| live_position_secs(&st, np));
            let is_playing = st.status == PlayerStatus::Playing;
            if let (Some(np), Some(pos)) = (st.now_playing.as_mut(), current_pos) {
                if np.effective_mode == PlaybackMode::VideoStage {
                    np.position_secs = pos;
                    np.position_at_ms = chrono::Utc::now().timestamp_millis();
                }
            }
            if is_playing {
                st.position_sample_instant = Some(std::time::Instant::now());
            }
            st.config.video_playback_rate = clamped;
            st.config.clone()
        };
        self.storage.enqueue_save_config(updated_cfg.clone());
        self.events
            .publish(EngineEvent::VideoPlaybackRateChanged(clamped));
        self.events.publish(EngineEvent::ConfigUpdated(updated_cfg));
    }

    pub async fn set_video_quality(self: &Arc<Self>, quality: String) -> Result<()> {
        let normalized = match quality.trim().to_ascii_lowercase().as_str() {
            "1080p" | "1080" | "80" => "1080p",
            "480p" | "480" | "32" => "480p",
            "360p" | "360" | "16" => "360p",
            _ => "720p",
        }
        .to_string();

        let (active_video, server_port, quality_gen, updated_cfg) = {
            let mut st = self.state.write();
            st.config.video_quality = normalized.clone();
            st.video_quality_gen = st.video_quality_gen.wrapping_add(1);
            let qgen = st.video_quality_gen;
            let active = st.now_playing.as_ref().and_then(|np| {
                if np.effective_mode == PlaybackMode::VideoStage {
                    Some((
                        np.item.id.clone(),
                        np.item.media.meta.clone(),
                        live_position_secs(&st, np),
                    ))
                } else {
                    None
                }
            });
            (active, self.runtime_port(), qgen, st.config.clone())
        };
        self.storage.enqueue_save_config(updated_cfg);

        if let Some((track_id, meta, fallback_pos)) = active_video {
            let q = parse_video_quality_pref(&normalized);
            let urls = self
                .registry
                .get_media_urls(&meta, q, true)
                .await
                .map_err(|e| anyhow!(e))?;
            let video_candidates: Vec<MediaUrl> = urls
                .into_iter()
                .filter(|u| u.stream_kind == MediaKind::Video)
                .collect();
            let Some(first) = video_candidates.first() else {
                return Err(anyhow!("未获取到可用的 {} 视频流地址", normalized.to_uppercase()));
            };
            let resolved_label = quality_to_video_label(first.quality).to_string();
            let token = self.proxy_store.register_candidates(video_candidates);
            let proxy_url = format!("http://127.0.0.1:{server_port}/proxy/media/{token}");
            let mut applied = false;
            {
                let mut st = self.state.write();
                // Ignore stale concurrent quality switch if user already selected another quality
                if st.video_quality_gen != quality_gen {
                    return Ok(());
                }
                let resume_pos = st
                    .now_playing
                    .as_ref()
                    .map(|np| live_position_secs(&st, np))
                    .unwrap_or(fallback_pos);
                if let Some(np) = st.now_playing.as_mut() {
                    if np.item.id == track_id && np.effective_mode == PlaybackMode::VideoStage {
                        np.stream_token = Some(token);
                        np.proxy_url = Some(proxy_url);
                        np.video_quality_label = Some(resolved_label.clone());
                        np.position_secs = resume_pos;
                        np.initial_seek_secs = resume_pos;
                        np.position_at_ms = chrono::Utc::now().timestamp_millis();
                        applied = true;
                    }
                }
            }
            if applied {
                self.emit_toast(
                    "success",
                    "视频画质已切换",
                    format!(
                        "目标 {} · 实际播放 {}（已自动续播当前进度）",
                        normalized.to_uppercase(),
                        resolved_label
                    ),
                );
            }
        } else {
            self.emit_toast(
                "info",
                "默认视频画质已更新",
                format!("后续 B 站视频将优先以 {} 播放", normalized.to_uppercase()),
            );
        }

        self.publish_full_snapshot();
        Ok(())
    }


    pub fn set_volume(&self, volume: f32) {
        if !volume.is_finite() {
            return;
        }
        let v = volume.clamp(0.0, 1.0);
        let (cfg, my_seq) = {
            let mut st = self.state.write();
            st.config.volume = v;
            // Dragging volume above 0% while muted automatically unmutes instead of snapping back to 0!
            if v > 0.0 && st.config.muted {
                st.config.muted = false;
            }
            let actual = if st.config.muted { 0.0 } else { v };
            self.audio.set_volume(actual);
            let seq = self.storage.bump_config_save_seq();
            (st.config.clone(), seq)
        };
        // Broadcast lightweight `ConfigUpdated` instead of a full ~145KB snapshot on every slider step,
        // and debounce SQLite persistence off the write-lock hot path while re-reading fresh state
        // after the debounce window + verifying `config_save_seq` atomically under SQLite conn lock.
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        let state = Arc::clone(&self.state);
        let storage = Arc::clone(&self.storage);
        self.rt_handle.spawn(async move {
            tokio::time::sleep(Duration::from_millis(220)).await;
            if storage.current_config_save_seq() != my_seq {
                return;
            }
            let fresh_cfg = state.read().config.clone();
            storage.enqueue_save_config_if_seq(my_seq, fresh_cfg);
        });
    }

    /// Independent Bilibili video playback volume (`0.0..=1.0`).
    /// Never alters music `volume` or native Rust audio playback so songs never blast ears afterward.
    pub fn set_video_volume(&self, volume: f32) {
        if !volume.is_finite() {
            return;
        }
        let v = volume.clamp(0.0, 1.0);
        let (cfg, my_seq) = {
            let mut st = self.state.write();
            st.config.video_volume = v;
            let on_video = st
                .now_playing
                .as_ref()
                .is_some_and(|np| np.effective_mode == PlaybackMode::VideoStage);
            if v > 0.0 && st.config.muted && on_video {
                st.config.muted = false;
                self.audio.set_volume(st.config.volume);
            }
            let seq = self.storage.bump_config_save_seq();
            (st.config.clone(), seq)
        };
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        let state = Arc::clone(&self.state);
        let storage = Arc::clone(&self.storage);
        self.rt_handle.spawn(async move {
            tokio::time::sleep(Duration::from_millis(220)).await;
            if storage.current_config_save_seq() != my_seq {
                return;
            }
            let fresh_cfg = state.read().config.clone();
            storage.enqueue_save_config_if_seq(my_seq, fresh_cfg);
        });
    }

    pub fn set_muted(&self, muted: bool) {
        let updated_cfg = {
            let mut st = self.state.write();
            st.config.muted = muted;
            let actual = if muted { 0.0 } else { st.config.volume };
            self.audio.set_volume(actual);
            st.config.clone()
        };
        self.storage.enqueue_save_config(updated_cfg.clone());
        self.events.publish(EngineEvent::ConfigUpdated(updated_cfg));
    }

    /// Host master switch: toggle BV video stage display ON/OFF even mid-playback!
    pub async fn set_global_video_enabled(self: &Arc<Self>, enabled: bool) -> Result<()> {
        let (replay_item, updated_cfg) = {
            let mut st = self.state.write();
            st.config.global_video_enabled = enabled;
            let replay = st.now_playing.as_ref().and_then(|np| {
                if np.item.media.media_kind == MediaKind::Video
                    && np.item.playback_mode == PlaybackMode::VideoStage
                {
                    Some(np.item.clone())
                } else {
                    None
                }
            });
            (replay, st.config.clone())
        };
        self.storage.enqueue_save_config(updated_cfg);

        self.emit_toast(
            "info",
            if enabled {
                "已开启 BV 视频画面"
            } else {
                "已切换为纯音频模式"
            },
            if enabled {
                "OBS 点歌板将在点视频时自动展示视频画面"
            } else {
                "所有 BV 点播均仅播放音频，不展示视频画面"
            },
        );

        if let Some(item) = replay_item {
            self.play_item(item).await?;
        } else {
            self.publish_full_snapshot();
        }
        Ok(())
    }

    /// Flip a single track in the queue (or currently playing BV track) between AudioOnly and VideoStage.
    pub async fn toggle_item_playback_mode(self: &Arc<Self>, item_id: &str) -> Result<()> {
        let replay_now = {
            let mut st = self.state.write();
            let mut replay = None;
            if let Some(np) = st.now_playing.as_mut() {
                if np.item.id == item_id && np.item.media.media_kind == MediaKind::Video {
                    np.item.playback_mode = match np.item.playback_mode {
                        PlaybackMode::AudioOnly => PlaybackMode::VideoStage,
                        PlaybackMode::VideoStage => PlaybackMode::AudioOnly,
                    };
                    replay = Some(np.item.clone());
                }
            }
            if replay.is_none() {
                if let Some(q) = st.queue.iter_mut().find(|q| q.id == item_id) {
                    if q.media.media_kind == MediaKind::Video {
                        q.playback_mode = match q.playback_mode {
                            PlaybackMode::AudioOnly => PlaybackMode::VideoStage,
                            PlaybackMode::VideoStage => PlaybackMode::AudioOnly,
                        };
                    }
                }
            }
            replay
        };

        self.persist_queue();
        if let Some(item) = replay_now {
            self.play_item(item).await?;
        } else {
            self.publish_full_snapshot();
        }
        Ok(())
    }

    /// Host master switch: select 3-way auto-play mode (`AutoAll` | `AudioOnlyAuto` | `ManualAll`).
    pub fn set_auto_play_mode(&self, mode: AutoPlayMode) {
        let updated_cfg = {
            let mut st = self.state.write();
            st.config.diange.auto_play_mode = mode;
            st.config.diange.manual_only_mode = mode == AutoPlayMode::ManualAll;
            st.config.clone()
        };
        self.storage.enqueue_save_config(updated_cfg.clone());
        let (title, detail) = match mode {
            AutoPlayMode::AutoAll => (
                "已切换为全部自动播放",
                "观众点的歌曲与视频均按队列顺序自动播放",
            ),
            AutoPlayMode::AudioOnlyAuto => (
                "已切换为仅歌曲自动播（视频暂存待看）",
                "歌曲自动连续播放；视频会被略过并保留在点歌台，等主播自己点击播放或打开",
            ),
            AutoPlayMode::ManualAll => (
                "已开启全部不自动播放模式",
                "观众点歌仅入队不自动播；点击歌名直接复制，点击 BV 号直接打开浏览器",
            ),
        };
        self.emit_toast("info", title, detail);
        self.events.publish(EngineEvent::ConfigUpdated(updated_cfg));
    }

    /// Backwards-compatible toggle between `ManualAll` and `AutoAll`.
    pub fn set_manual_only_mode(&self, enabled: bool) {
        self.set_auto_play_mode(if enabled {
            AutoPlayMode::ManualAll
        } else {
            AutoPlayMode::AutoAll
        });
    }


    // ---- Video stage feedback from OBS Overlay / Desktop player ----

    pub fn report_video_progress(
        self: &Arc<Self>,
        track_id: &str,
        position_secs: f64,
        duration_secs: f64,
    ) {
        self.report_video_progress_with_origin(track_id, position_secs, duration_secs, true);
    }

    /// Report BV video playback progress from either the OBS Overlay (`from_obs = true`) or the
    /// Desktop Backstage Preview (`from_obs = false`).
    /// Strictly elects the active audio-outputting endpoint (`video_audio_output`) as Master Clock
    /// so dual `<video>` processes NEVER ping-pong lyrics or progress bars under PC load!
    pub fn report_video_progress_with_origin(
        self: &Arc<Self>,
        track_id: &str,
        position_secs: f64,
        duration_secs: f64,
        from_obs: bool,
    ) {
        {
            let mut st = self.state.write();
            let now = std::time::Instant::now();
            let master_is_obs =
                st.config.video_audio_output == config::VideoAudioOutput::ObsOverlay;
            if from_obs {
                st.last_obs_video_progress_at = Some(now);
                if !master_is_obs
                    && st
                        .last_desktop_video_progress_at
                        .is_some_and(|t| t.elapsed() < std::time::Duration::from_millis(2200))
                {
                    return;
                }
            } else {
                st.last_desktop_video_progress_at = Some(now);
                if master_is_obs
                    && st
                        .last_obs_video_progress_at
                        .is_some_and(|t| t.elapsed() < std::time::Duration::from_millis(2200))
                {
                    return;
                }
            }
        }
        self.update_playback_position(track_id, position_secs, Some(duration_secs), false);
    }

    pub async fn report_video_ended(self: &Arc<Self>, track_id: &str) -> Result<()> {
        // Atomically claim the end-of-video event inside the write lock so simultaneous `ended`
        // signals from OBS Overlay and Desktop Preview NEVER pop two tracks from the queue!
        let (claimed, mode, should_stay_stopped) = {
            let mut st = self.state.write();
            let matches = st
                .now_playing
                .as_ref()
                .map(|np| np.item.id == track_id && np.effective_mode == PlaybackMode::VideoStage)
                .unwrap_or(false);
            let already_handled = st.video_ended_for_track.as_deref() == Some(track_id);
            let paused_or_ducked = st.status == PlayerStatus::Paused
                || self
                    .stage_router
                    .lock()
                    .is_external_ducking_active(&st.config.capture);
            if matches && !already_handled {
                st.video_ended_for_track = Some(track_id.to_string());
                (true, st.config.diange.effective_auto_play_mode(), paused_or_ducked)
            } else {
                (false, st.config.diange.effective_auto_play_mode(), paused_or_ducked)
            }
        };
        if claimed {
            if mode == AutoPlayMode::ManualAll || should_stay_stopped {
                self.stop_quiet_preserve_ducking();
            } else {
                // Natural video EOF -> honor RepeatOne, skip deferred videos in AudioOnlyAuto, or play idle!
                self.play_next_with_reason(false, true).await?;
            }
        }
        Ok(())
    }

}
