//! Modular `FireflyEngine` implementation split by domain responsibility.
//!
//! Pure structural layout — all public items remain exported at the `firefly_core` crate root.

mod config_system;
mod danmaku;
mod library_playlists;
mod loops;
mod playback;
mod rooms_auth;

#[cfg(test)]
mod tests;

use crate::config::AutoPlayMode;
use crate::model::{
    LyricMatchStatus, NowPlaying, PausedAlbumTrack, PlaybackMode, PlayerStatus, QueueItem,
};
use crate::EngineState;
use firefly_liveroom::{ConnectionState, RoomStatusInfo, SavedRoomProfile};
use firefly_miaosic::{LyricContext, LyricLine, Lyrics, MediaKind, Quality};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;


pub(crate) fn parse_video_quality_pref(pref: &str) -> Quality {
    match pref.trim().to_ascii_lowercase().as_str() {
        "1080p" | "1080" | "80" => Quality::Video1080p,
        "480p" | "480" | "32" => Quality::Video480p,
        "360p" | "360" | "16" => Quality::Video360p,
        _ => Quality::Video720p,
    }
}

pub(crate) fn quality_to_video_label(q: Quality) -> &'static str {
    match q {
        Quality::Video1080p => "1080P",
        Quality::Video720p => "720P",
        Quality::Video480p => "480P",
        Quality::Video360p => "360P",
        _ => "720P",
    }
}

pub(crate) const MAX_CONSECUTIVE_PLAY_ERRORS: u32 = 3;

/// Accepting-style float sanitizer: rejects NaN/Infinity/negative values cleanly before JSON serialization.
#[inline]
pub(crate) fn finite_non_neg(v: f64, max: f64) -> f64 {
    if v >= 0.0 && v <= max {
        v
    } else if v > max && v.is_finite() {
        max
    } else {
        0.0
    }
}

pub(crate) struct ReservedPlaySlot {
    pub(crate) generation: u64,
    pub(crate) effective_mode: PlaybackMode,
    pub(crate) video_quality_pref: String,
    pub(crate) auto_enrich_lyrics: bool,
    pub(crate) upgrade_lrc_to_karaoke: bool,
    pub(crate) initial_seek_secs: f64,
}

pub(crate) fn save_paused_album_if_playing(st: &mut EngineState) -> Option<String> {
    let np = st.now_playing.as_ref()?;
    if !np.item.is_album {
        return None;
    }
    let live_pos = live_position_secs(st, np);
    let dur = np.duration_secs;
    let resume_pos = (live_pos - 0.5).max(0.0);
    let near_end = dur > 3.0 && live_pos >= dur - 2.0;
    let title = np
        .item
        .album_request_title
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| np.item.media.album.clone());
    if !near_end {
        let mut saved_item = np.item.clone();
        saved_item.id = Uuid::new_v4().to_string();
        st.paused_album_track = Some(PausedAlbumTrack {
            item: saved_item,
            position_secs: resume_pos,
        });
    }
    Some(title)
}

pub(crate) fn reserve_play_slot(st: &mut EngineState, item: &QueueItem) -> ReservedPlaySlot {
    reserve_play_slot_with_options(st, item, 0.0, false)
}

pub(crate) fn reserve_play_slot_with_options(
    st: &mut EngineState,
    item: &QueueItem,
    initial_seek_secs: f64,
    preserve_pitch: bool,
) -> ReservedPlaySlot {
    let safe_seek = finite_non_neg(initial_seek_secs, 86_400.0);
    st.play_generation = st.play_generation.wrapping_add(1);
    let generation = st.play_generation;
    st.vote_skip_voters.clear();
    st.duration_skip_triggered = false;
    st.pending_pause_on_start = false;
    st.video_ended_for_track = None;
    st.last_seek = None;
    if !preserve_pitch {
        st.pitch_semitones = 0;
        st.lyric_plane_override = None;
    }
    st.status = PlayerStatus::Loading;
    st.position_sample_instant = None;
    let effective_mode = if item.playback_mode == PlaybackMode::VideoStage
        && item.media.media_kind == MediaKind::Video
        && st.config.global_video_enabled
    {
        PlaybackMode::VideoStage
    } else {
        PlaybackMode::AudioOnly
    };
    st.now_playing = Some(NowPlaying {
        item: item.clone(),
        effective_mode,
        stream_token: None,
        proxy_url: None,
        duration_secs: item.media.duration_secs.unwrap_or(0) as f64,
        position_secs: safe_seek,
        position_at_ms: chrono::Utc::now().timestamp_millis(),
        video_quality_label: None,
        initial_seek_secs: safe_seek,
        measured_lufs: None,
        loudness_gain_db: None,
        lyrics: Arc::new(Vec::new()),
        lyric_now: None,
        lyric_trans: None,
        lyric_roma: None,
        lyric_match_status: LyricMatchStatus::Idle,
        lyric_matched_provider: None,
        lyrics_manually_locked: false,
        track_lyric_offset_ms: 0,
    });
    ReservedPlaySlot {
        generation,
        effective_mode,
        video_quality_pref: st.config.video_quality.clone(),
        auto_enrich_lyrics: st.config.auto_enrich_lyrics,
        upgrade_lrc_to_karaoke: st.config.upgrade_lrc_to_karaoke,
        initial_seek_secs: safe_seek,
    }
}

pub(crate) fn has_next_playable_track(st: &EngineState) -> bool {
    let has_queued = match st.config.diange.effective_auto_play_mode() {
        AutoPlayMode::AutoAll => !st.queue.is_empty(),
        AutoPlayMode::AudioOnlyAuto => st
            .queue
            .iter()
            .any(|q| q.playback_mode != PlaybackMode::VideoStage),
        AutoPlayMode::ManualAll => false,
    };
    if has_queued || st.paused_album_track.is_some() || !st.album_queue.is_empty() {
        return true;
    }
    if st.config.use_idle_playlist {
        let active_id = &st.config.active_playlist_id;
        return st
            .saved_playlists
            .iter()
            .find(|p| &p.id == active_id)
            .or_else(|| st.saved_playlists.first())
            .map(|p| !p.items.is_empty())
            .unwrap_or(false);
    }
    false
}

pub(crate) fn ordered_room_statuses(
    profiles: &[SavedRoomProfile],
    statuses: &HashMap<String, RoomStatusInfo>,
) -> Vec<RoomStatusInfo> {
    let mut out = Vec::with_capacity(statuses.len().max(profiles.len()));
    let mut seen = HashSet::new();
    for prof in profiles {
        seen.insert(prof.id.clone());
        if let Some(st) = statuses.get(&prof.id) {
            out.push(st.clone());
        } else {
            out.push(RoomStatusInfo {
                id: prof.id.clone(),
                label: prof.label.clone(),
                kind: prof.target.kind_name().into(),
                platform: prof.target.platform(),
                room_id: prof.target.initial_room_id(),
                display_room_id: prof.target.display_room_id(),
                state: ConnectionState::Disconnected,
                message: Some("未连接".into()),
            });
        }
    }
    for (id, st) in statuses {
        if !seen.contains(id) {
            out.push(st.clone());
        }
    }
    out
}

pub(crate) fn recompute_aggregate_room(
    statuses: &HashMap<String, RoomStatusInfo>,
) -> (Option<u64>, ConnectionState, Option<String>) {
    let mut all: Vec<&RoomStatusInfo> = statuses.values().collect();
    // Deterministic ordering (Bilibili first, then Douyin, then slot id) so HashMap iteration
    // order never causes aggregate room_id to flip-flop between platforms!
    all.sort_by(|a, b| {
        let pa = match a.platform {
            firefly_liveroom::LivePlatform::Bilibili => 0u8,
            firefly_liveroom::LivePlatform::Douyin => 1u8,
        };
        let pb = match b.platform {
            firefly_liveroom::LivePlatform::Bilibili => 0u8,
            firefly_liveroom::LivePlatform::Douyin => 1u8,
        };
        pa.cmp(&pb).then_with(|| a.id.cmp(&b.id))
    });
    let connected: Vec<&RoomStatusInfo> = all
        .iter()
        .copied()
        .filter(|s| s.state == ConnectionState::Connected)
        .collect();
    if !connected.is_empty() {
        let first = connected[0];
        let msg = if connected.len() > 1 {
            let has_bili = connected
                .iter()
                .any(|s| s.platform == firefly_liveroom::LivePlatform::Bilibili);
            let has_dy = connected
                .iter()
                .any(|s| s.platform == firefly_liveroom::LivePlatform::Douyin);
            if has_bili && has_dy {
                Some(format!("B站 + 抖音双平台同播中（共 {} 间）", connected.len()))
            } else {
                Some(format!("已同时挂载 {} 个直播间", connected.len()))
            }
        } else {
            first.message.clone()
        };
        return (first.room_id, ConnectionState::Connected, msg);
    }
    if let Some(connecting) = all.iter().copied().find(|s| {
        s.state == ConnectionState::Connecting || s.state == ConnectionState::Reconnecting
    }) {
        return (
            connecting.room_id,
            connecting.state,
            connecting.message.clone(),
        );
    }
    if let Some(any) = all.first().copied() {
        return (any.room_id, ConnectionState::Disconnected, any.message.clone());
    }
    (None, ConnectionState::Disconnected, None)
}

pub(crate) fn live_position_secs(st: &EngineState, np: &NowPlaying) -> f64 {
    let base = finite_non_neg(np.position_secs, 86_400.0);
    if st.status != PlayerStatus::Playing {
        return base;
    }
    let Some(sample_at) = st.position_sample_instant else {
        return base;
    };
    let rate = if np.effective_mode == PlaybackMode::VideoStage {
        st.config.video_playback_rate.clamp(0.5, 2.0) as f64
    } else {
        1.0
    };
    let elapsed = sample_at.elapsed().as_secs_f64().clamp(0.0, 2.5);
    let extrapolated = base + elapsed * rate;
    if np.duration_secs > 0.0 && np.duration_secs.is_finite() {
        extrapolated.min(np.duration_secs)
    } else {
        extrapolated
    }
}

/// Combine global persistent lyric offset (`-2000..=2000ms`) with ephemeral per-track offset (`-10000..=10000ms`).
#[inline]
pub(crate) fn effective_lyric_offset_ms(global_ms: i32, track_ms: i32) -> i32 {
    global_ms
        .clamp(-2000, 2000)
        .saturating_add(track_ms.clamp(-10_000, 10_000))
        .clamp(-10_000, 10_000)
}

pub(crate) fn compute_active_lyrics(
    lyrics: &[Lyrics],
    position_secs: f64,
    lyric_offset_ms: i32,
) -> (Option<LyricContext>, Option<LyricLine>, Option<LyricLine>) {
    let adjusted = (finite_non_neg(position_secs, 86_400.0)
        + (lyric_offset_ms.clamp(-10_000, 10_000) as f64) / 1000.0)
        .max(0.0);
    firefly_miaosic::lyric::align_active_lyrics_rich(lyrics, adjusted)
}

pub(crate) fn strip_bracketed_segments(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth = 0usize;
    for ch in s.chars() {
        match ch {
            '(' | '（' | '[' | '【' => depth = depth.saturating_add(1),
            ')' | '）' | ']' | '】' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

pub(crate) fn normalize_title_for_cover_match(s: &str) -> String {
    let cleaned = strip_bracketed_segments(s);
    let norm: String = cleaned
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect();
    if !norm.is_empty() {
        return norm;
    }
    // Fallback for titles made entirely of bracketed tokens (e.g. "(G)I-DLE")
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

pub(crate) fn titles_roughly_match(a: &str, b: &str) -> bool {
    let na = normalize_title_for_cover_match(a);
    let nb = normalize_title_for_cover_match(b);
    if na.is_empty() || nb.is_empty() {
        return false;
    }
    if na == nb || na.contains(&nb) || nb.contains(&na) {
        return true;
    }
    // Character overlap fallback for slight punctuation/variant differences
    let shorter = if na.chars().count() <= nb.chars().count() {
        &na
    } else {
        &nb
    };
    let longer = if std::ptr::eq(shorter, &na) { &nb } else { &na };
    let total = shorter.chars().count();
    if total < 2 {
        return false;
    }
    let matched = shorter.chars().filter(|ch| longer.contains(*ch)).count();
    matched * 100 / total >= 70
}
