//! Tier 1 — Session-Token Authenticated Remote Control Surface.
//!
//! Mounted behind `auth::require_control_token` middleware so unauthenticated LAN peers and
//! same-origin `/effect.html` third-party mods receive `401 Unauthorized` before any handler runs.
//!
//! High-privilege host operations (`mock_danmaku`, `probe_mpv`, provider Cookie/QR auth,
//! room management, OBS WebSocket injection, updater downloads, OS directory openers, and
//! effect mod import/toggle/delete) are intentionally NOT exposed over HTTP at all and live
//! exclusively behind native Tauri IPC.

use crate::auth::{redact_config_for_http, sanitize_http_config, ControlCaller};
use crate::remote::RemoteHub;
use crate::ws;
use axum::extract::{Query, State};
use axum::http::{Extensions, StatusCode};
use axum::response::{IntoResponse, Json};
use axum::routing::{get, post};
use axum::Router;
use firefly_core::config::{AppConfig, AutoPlayMode, CompositePlane, PlayOrderMode};
use firefly_core::event::EngineEvent;
use firefly_core::model::{BlacklistKind, FireflyBackupBundle, PlaybackMode};
use firefly_core::FireflyEngine;
use firefly_miaosic::{LyricCandidateSummary, MediaInfo};
use serde::Deserialize;
use std::sync::Arc;

pub fn router() -> Router<Arc<FireflyEngine>> {
    Router::new()
        .route("/ws/control", get(ws::ws_control_handler))
        .route("/api/search", get(api_search))
        .route("/api/queue/enqueue", post(api_enqueue))
        .route("/api/queue/remove", post(api_remove_queue))
        .route("/api/queue/promote", post(api_promote_queue))
        .route("/api/queue/reorder", post(api_reorder_queue))
        .route("/api/queue/clear", post(api_clear_queue))
        .route("/api/history", get(api_history))
        .route("/api/album/clear", post(api_clear_album_queue))
        .route(
            "/api/developer/reset_priority",
            post(api_reset_developer_priority),
        )
        .route("/api/player/video_resync", post(api_resync_video_now))
        .route("/api/queue/toggle_mode", post(api_toggle_item_mode))
        .route("/api/queue/play_item", post(api_play_queue_item))
        .route("/api/idle/import", post(api_import_idle))
        .route("/api/idle/remove", post(api_remove_idle))
        .route("/api/idle/clear", post(api_clear_idle))
        .route("/api/playlists/create", post(api_create_playlist))
        .route("/api/playlists/reorder", post(api_reorder_playlists))
        .route(
            "/api/playlists/duplicate_local",
            post(api_duplicate_playlist_as_local),
        )
        .route(
            "/api/playlists/detach_source",
            post(api_detach_playlist_source),
        )
        .route("/api/playlists/rename", post(api_rename_playlist))
        .route("/api/playlists/delete", post(api_delete_playlist))
        .route("/api/playlists/activate", post(api_activate_playlist))
        .route("/api/playlists/import", post(api_import_playlist_to))
        .route("/api/playlists/add_media", post(api_add_media_to_playlist))
        .route("/api/playlists/refresh", post(api_refresh_playlist))
        .route("/api/playlists/play_item", post(api_play_playlist_item))
        .route("/api/playlists/remove_item", post(api_remove_playlist_item))
        .route(
            "/api/playlists/sync_netease_daily",
            post(api_sync_netease_daily),
        )
        .route("/api/audio/devices", get(api_audio_devices))
        .route("/api/audio/device", post(api_set_audio_device))
        .route("/api/system/check_update", get(api_check_update))
        .route("/api/system/backup", get(api_export_backup))
        .route("/api/system/restore", post(api_import_backup))
        .route("/api/local/rescan", post(api_rescan_local))
        .route("/api/player/next", post(api_play_next))
        .route("/api/player/toggle_pause", post(api_toggle_pause))
        .route("/api/player/stop", post(api_stop))
        .route("/api/player/seek", post(api_seek))
        .route("/api/player/volume", post(api_set_volume))
        .route("/api/player/video_volume", post(api_set_video_volume))
        .route("/api/player/pitch", post(api_set_pitch))
        .route("/api/stage/lyric_plane", post(api_toggle_stage_lyric_plane))
        .route("/api/player/order_mode", post(api_set_order_mode))
        .route("/api/player/video_toggle", post(api_set_video_enabled))
        .route("/api/player/video_rate", post(api_set_video_rate))
        .route("/api/player/video_quality", post(api_set_video_quality))
        .route("/api/player/video_progress", post(api_report_video_progress))
        .route("/api/player/video_ended", post(api_report_video_ended))
        .route("/api/player/manual_mode", post(api_set_manual_only_mode))
        .route("/api/player/auto_play_mode", post(api_set_auto_play_mode))
        .route("/api/config", post(api_update_config))
        .route("/api/config/lyric_offset", post(api_set_lyric_offset))
        .route("/api/lyrics/search", post(api_search_lyric_candidates))
        .route("/api/lyrics/apply", post(api_apply_manual_lyrics))
        .route("/api/lyrics/reset", post(api_reset_auto_lyrics))
        .route("/api/lyrics/offset", post(api_set_track_lyric_offset))
        .route("/api/blacklist/add", post(api_add_blacklist))
        .route("/api/blacklist/remove", post(api_remove_blacklist))
        .route("/api/auth/statuses", get(api_auth_statuses))
        .route("/api/remote/self_disconnect", post(api_remote_self_disconnect))
        .route("/api/remote/diag", post(api_remote_diag))
        .route("/api/desktop_lyrics/toggle", post(api_toggle_desktop_lyrics))
        .route("/api/chat/clear", post(api_chat_clear))
        .route("/api/chat/reset_stats", post(api_chat_reset_stats))
        .route("/api/chat/mock", post(api_chat_mock))
}

#[derive(Debug, Deserialize)]
struct SearchQuery {
    provider: Option<String>,
    q: String,
    page: Option<usize>,
    size: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct EnqueueBody {
    media: MediaInfo,
    mode: Option<PlaybackMode>,
    play_now: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct BlacklistBody {
    kind: BlacklistKind,
    value: String,
    exact: bool,
    reason: String,
}

#[derive(Debug, Deserialize)]
struct PlaylistImportBody {
    uri: String,
}

#[derive(Debug, Deserialize)]
struct IdBody {
    id: String,
}

#[derive(Debug, Deserialize)]
struct ReorderBody {
    from: usize,
    to: usize,
}

#[derive(Deserialize)]
struct NameBody {
    name: String,
    #[serde(default)]
    source_playlist_ids: Vec<String>,
}

#[derive(Deserialize)]
struct ReorderPlaylistsBody {
    ordered_ids: Vec<String>,
}

#[derive(Deserialize)]
struct RefreshPlaylistBody {
    id: String,
    #[serde(default)]
    overwrite: bool,
}

#[derive(Deserialize)]
struct RenameBody {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct ImportToBody {
    playlist_id: Option<String>,
    uri: String,
}

#[derive(Deserialize)]
struct AddMediaToPlaylistBody {
    playlist_id: Option<String>,
    media: MediaInfo,
}

#[derive(Deserialize)]
struct PlaylistItemBody {
    playlist_id: String,
    item_id: String,
}

#[derive(Deserialize)]
struct AudioDeviceBody {
    device_name: Option<String>,
}

#[derive(Deserialize)]
struct OrderModeBody {
    mode: PlayOrderMode,
}

#[derive(Deserialize)]
struct SeekBody {
    secs: f64,
}

#[derive(Deserialize)]
struct VideoProgressBody {
    track_id: String,
    position_secs: f64,
    duration_secs: f64,
}

#[derive(Deserialize)]
struct VideoEndedBody {
    track_id: String,
}

#[derive(Deserialize)]
struct VolumeBody {
    volume: Option<f32>,
    video_volume: Option<f32>,
    muted: Option<bool>,
}

#[derive(Deserialize)]
struct PitchBody {
    semitones: Option<i8>,
    delta: Option<i8>,
    preserve_formants: Option<bool>,
    reset: Option<bool>,
}

#[derive(Deserialize)]
struct VideoToggleBody {
    enabled: bool,
}

#[derive(Deserialize)]
struct VideoRateBody {
    rate: f32,
}

#[derive(Deserialize)]
struct VideoQualityBody {
    quality: String,
}

#[derive(Deserialize)]
struct AutoPlayModeBody {
    mode: AutoPlayMode,
}

#[derive(Deserialize)]
struct LyricOffsetBody {
    offset_ms: i32,
}

#[derive(Deserialize)]
struct LyricSearchBody {
    query: String,
    target_duration_secs: Option<u64>,
}

#[derive(Deserialize)]
struct LyricApplyBody {
    candidate: LyricCandidateSummary,
    target_source_id: Option<String>,
}

#[derive(Deserialize)]
struct LyricResetBody {
    target_source_id: Option<String>,
}

#[derive(Deserialize)]
struct TrackLyricOffsetBody {
    offset_ms: i32,
    target_source_id: Option<String>,
}

async fn api_search(
    State(engine): State<Arc<FireflyEngine>>,
    Query(q): Query<SearchQuery>,
) -> impl IntoResponse {
    let provider = q.provider.as_deref().unwrap_or("all");
    match engine
        .search(provider, &q.q, q.page.unwrap_or(1), q.size.unwrap_or(15))
        .await
    {
        Ok(list) => (StatusCode::OK, Json(serde_json::json!({ "items": list }))).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_enqueue(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<EnqueueBody>,
) -> impl IntoResponse {
    let item = engine.enqueue_manual_nowait(
        body.media,
        body.mode.unwrap_or(PlaybackMode::AudioOnly),
        body.play_now.unwrap_or(false),
    );
    (StatusCode::OK, Json(item)).into_response()
}

async fn api_remove_queue(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    engine.remove_queue_item(&body.id);
    StatusCode::NO_CONTENT
}

async fn api_promote_queue(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    engine.promote_queue_item(&body.id);
    StatusCode::NO_CONTENT
}

async fn api_reorder_queue(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<ReorderBody>,
) -> impl IntoResponse {
    engine.reorder_queue(body.from, body.to);
    StatusCode::NO_CONTENT
}

async fn api_clear_queue(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.clear_queue();
    StatusCode::NO_CONTENT
}

async fn api_history(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    Json(engine.history())
}

async fn api_clear_album_queue(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    tokio::spawn(async move {
        let _ = eng.clear_album_queue().await;
    });
    StatusCode::NO_CONTENT
}

async fn api_reset_developer_priority(
    State(engine): State<Arc<FireflyEngine>>,
) -> impl IntoResponse {
    engine.reset_developer_priority();
    StatusCode::NO_CONTENT
}

async fn api_resync_video_now(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.resync_video_now();
    StatusCode::NO_CONTENT
}

async fn api_toggle_item_mode(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let id = body.id;
    tokio::spawn(async move {
        if let Err(e) = eng.toggle_item_playback_mode(&id).await {
            eng.emit_toast("error", "切换音视频模式失败", e.to_string());
        }
    });
    StatusCode::NO_CONTENT
}

async fn api_play_queue_item(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    match engine.play_queue_item_nowait(&body.id) {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_import_idle(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<PlaylistImportBody>,
) -> impl IntoResponse {
    match engine.import_playlist_to_idle(&body.uri).await {
        Ok(count) => (StatusCode::OK, Json(serde_json::json!({ "count": count }))).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_remove_idle(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    engine.remove_idle_item(&body.id);
    StatusCode::NO_CONTENT
}

async fn api_clear_idle(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.clear_idle_playlist();
    StatusCode::NO_CONTENT
}

async fn api_create_playlist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<NameBody>,
) -> impl IntoResponse {
    Json(engine.create_playlist_with_sources(body.name, body.source_playlist_ids))
}

async fn api_reorder_playlists(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<ReorderPlaylistsBody>,
) -> impl IntoResponse {
    engine.reorder_playlists(body.ordered_ids);
    StatusCode::NO_CONTENT
}

async fn api_duplicate_playlist_as_local(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    match engine.duplicate_playlist_as_local(&body.id) {
        Ok(pl) => (StatusCode::OK, Json(pl)).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_detach_playlist_source(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    match engine.detach_playlist_source(&body.id) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_rename_playlist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<RenameBody>,
) -> impl IntoResponse {
    engine.rename_playlist(&body.id, body.name);
    StatusCode::NO_CONTENT
}

async fn api_delete_playlist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    engine.delete_playlist(&body.id);
    StatusCode::NO_CONTENT
}

async fn api_activate_playlist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    engine.set_active_playlist(&body.id);
    StatusCode::NO_CONTENT
}

async fn api_import_playlist_to(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<ImportToBody>,
) -> impl IntoResponse {
    match engine
        .import_playlist_to(body.playlist_id.as_deref(), &body.uri)
        .await
    {
        Ok(count) => (StatusCode::OK, Json(serde_json::json!({ "count": count }))).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_add_media_to_playlist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<AddMediaToPlaylistBody>,
) -> impl IntoResponse {
    engine.add_media_to_playlist(body.playlist_id.as_deref(), body.media);
    StatusCode::NO_CONTENT
}

async fn api_refresh_playlist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<RefreshPlaylistBody>,
) -> impl IntoResponse {
    let mode = if body.overwrite {
        firefly_core::model::PlaylistRefreshMode::Overwrite
    } else {
        firefly_core::model::PlaylistRefreshMode::MergeKeepManual
    };
    match engine.refresh_playlist_with_mode(&body.id, mode).await {
        Ok(rep) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "count": rep.total,
                "total": rep.total,
                "synced_count": rep.synced_count,
                "added_from_remote": rep.added_from_remote,
                "preserved_manual_count": rep.preserved_manual_count,
            })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_play_playlist_item(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<PlaylistItemBody>,
) -> impl IntoResponse {
    match engine.play_playlist_item_nowait(&body.playlist_id, &body.item_id) {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_remove_playlist_item(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<PlaylistItemBody>,
) -> impl IntoResponse {
    engine.remove_playlist_item(&body.playlist_id, &body.item_id);
    StatusCode::NO_CONTENT
}

async fn api_sync_netease_daily(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    match engine.sync_netease_daily_recommend(true).await {
        Ok(count) => (StatusCode::OK, Json(serde_json::json!({ "count": count }))).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_audio_devices(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let devices = tokio::task::spawn_blocking(move || eng.list_audio_devices())
        .await
        .unwrap_or_default();
    Json(devices)
}

async fn api_set_audio_device(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<AudioDeviceBody>,
) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let dev = body.device_name;
    let _ = tokio::task::spawn_blocking(move || {
        eng.set_audio_output_device(dev);
    })
    .await;
    StatusCode::NO_CONTENT
}

async fn api_check_update(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    Json(engine.check_for_updates().await)
}

async fn api_rescan_local(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let count = tokio::task::spawn_blocking(move || eng.rescan_local_library())
        .await
        .unwrap_or(0);
    Json(serde_json::json!({ "dirs": count }))
}

async fn api_set_order_mode(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<OrderModeBody>,
) -> impl IntoResponse {
    engine.set_play_order_mode(body.mode);
    StatusCode::NO_CONTENT
}

async fn api_play_next(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.play_next_nowait();
    StatusCode::NO_CONTENT
}

async fn api_toggle_pause(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.toggle_pause();
    StatusCode::NO_CONTENT
}

async fn api_stop(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.stop();
    StatusCode::NO_CONTENT
}

async fn api_seek(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<SeekBody>,
) -> impl IntoResponse {
    engine.seek(body.secs);
    StatusCode::NO_CONTENT
}

async fn api_report_video_progress(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VideoProgressBody>,
) -> impl IntoResponse {
    if !body.track_id.trim().is_empty()
        && body.position_secs.is_finite()
        && body.position_secs >= 0.0
        && body.duration_secs.is_finite()
        && body.duration_secs >= 0.0
    {
        engine.report_video_progress(&body.track_id, body.position_secs, body.duration_secs);
    }
    StatusCode::NO_CONTENT
}

async fn api_report_video_ended(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VideoEndedBody>,
) -> impl IntoResponse {
    match engine.report_video_ended(&body.track_id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_set_volume(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VolumeBody>,
) -> impl IntoResponse {
    if let Some(v) = body.volume {
        engine.set_volume(v);
    }
    if let Some(vv) = body.video_volume {
        engine.set_video_volume(vv);
    }
    if let Some(m) = body.muted {
        engine.set_muted(m);
    }
    StatusCode::NO_CONTENT
}

async fn api_set_video_volume(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VolumeBody>,
) -> impl IntoResponse {
    if let Some(v) = body.video_volume.or(body.volume) {
        engine.set_video_volume(v);
    }
    StatusCode::NO_CONTENT
}

#[derive(Debug, Deserialize)]
struct StageLyricPlaneBody {
    #[serde(default)]
    plane: Option<CompositePlane>,
}

async fn api_toggle_stage_lyric_plane(
    State(engine): State<Arc<FireflyEngine>>,
    body: Option<Json<StageLyricPlaneBody>>,
) -> impl IntoResponse {
    let target = body.and_then(|Json(b)| b.plane);
    match engine.toggle_stage_lyric_plane(target) {
        Ok((effective_plane, overridden)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "effective_plane": effective_plane,
                "overridden": overridden,
            })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_set_pitch(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<PitchBody>,
) -> impl IntoResponse {
    if body.reset == Some(true) {
        let (semitones, preserve_formants, capability) = engine.reset_pitch();
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "semitones": semitones,
                "preserve_formants": preserve_formants,
                "capability": capability,
            })),
        )
            .into_response();
    }
    let res = if let Some(d) = body.delta {
        engine.adjust_pitch(d)
    } else if let Some(s) = body.semitones {
        engine.set_pitch(s, body.preserve_formants)
    } else if let Some(pf) = body.preserve_formants {
        let cur = engine.snapshot().pitch_semitones;
        engine.set_pitch(cur, Some(pf))
    } else {
        let snap = engine.snapshot();
        Ok((
            snap.pitch_semitones,
            snap.pitch_preserve_formants,
            snap.pitch_capability,
        ))
    };
    match res {
        Ok((semitones, preserve_formants, capability)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "semitones": semitones,
                "preserve_formants": preserve_formants,
                "capability": capability,
            })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_set_video_enabled(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VideoToggleBody>,
) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let enabled = body.enabled;
    tokio::spawn(async move {
        if let Err(e) = eng.set_global_video_enabled(enabled).await {
            eng.emit_toast("error", "切换视频开关失败", e.to_string());
        }
    });
    StatusCode::NO_CONTENT
}

async fn api_set_video_rate(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VideoRateBody>,
) -> impl IntoResponse {
    engine.set_video_playback_rate(body.rate);
    StatusCode::NO_CONTENT
}

async fn api_set_video_quality(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VideoQualityBody>,
) -> impl IntoResponse {
    let eng = Arc::clone(&engine);
    let quality = body.quality;
    tokio::spawn(async move {
        if let Err(e) = eng.set_video_quality(quality).await {
            eng.emit_toast("error", "切换视频画质失败", e.to_string());
        }
    });
    StatusCode::NO_CONTENT
}

async fn api_set_manual_only_mode(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<VideoToggleBody>,
) -> impl IntoResponse {
    engine.set_manual_only_mode(body.enabled);
    StatusCode::NO_CONTENT
}

async fn api_set_auto_play_mode(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<AutoPlayModeBody>,
) -> impl IntoResponse {
    engine.set_auto_play_mode(body.mode);
    StatusCode::NO_CONTENT
}

async fn api_set_lyric_offset(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<LyricOffsetBody>,
) -> impl IntoResponse {
    match engine.set_lyric_offset_ms(body.offset_ms) {
        Ok(clamped) => (
            StatusCode::OK,
            Json(serde_json::json!({ "offset_ms": clamped })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_search_lyric_candidates(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<LyricSearchBody>,
) -> impl IntoResponse {
    let items = engine
        .search_lyric_candidates(body.query, body.target_duration_secs)
        .await;
    (StatusCode::OK, Json(serde_json::json!({ "items": items }))).into_response()
}

async fn api_apply_manual_lyrics(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<LyricApplyBody>,
) -> impl IntoResponse {
    match engine
        .apply_manual_lyrics(body.candidate, body.target_source_id)
        .await
    {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_reset_auto_lyrics(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<LyricResetBody>,
) -> impl IntoResponse {
    match engine.reset_auto_lyrics(body.target_source_id) {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_set_track_lyric_offset(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<TrackLyricOffsetBody>,
) -> impl IntoResponse {
    let clamped = engine.set_track_lyric_offset_ms(body.offset_ms, body.target_source_id);
    (
        StatusCode::OK,
        Json(serde_json::json!({ "offset_ms": clamped })),
    )
        .into_response()
}

async fn api_update_config(
    State(engine): State<Arc<FireflyEngine>>,
    Json(mut cfg): Json<AppConfig>,
) -> impl IntoResponse {
    let current = engine.snapshot().config;
    sanitize_http_config(&mut cfg, &current);
    match engine.update_config(cfg) {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_add_blacklist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<BlacklistBody>,
) -> impl IntoResponse {
    match engine.add_blacklist(body.kind, body.value, body.exact, body.reason) {
        Ok(entry) => (StatusCode::OK, Json(entry)).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

async fn api_remove_blacklist(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<IdBody>,
) -> impl IntoResponse {
    engine.remove_blacklist(&body.id);
    StatusCode::NO_CONTENT
}

async fn api_auth_statuses(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    Json(engine.auth_statuses().await)
}

async fn api_export_backup(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    let mut bundle = engine.export_backup();
    redact_config_for_http(&mut bundle.config);
    Json(bundle)
}

async fn api_import_backup(
    State(engine): State<Arc<FireflyEngine>>,
    Json(mut bundle): Json<FireflyBackupBundle>,
) -> impl IntoResponse {
    let current = engine.config();
    sanitize_http_config(&mut bundle.config, &current);
    let eng = Arc::clone(&engine);
    let res = tokio::task::spawn_blocking(move || {
        eng.import_backup(bundle).map_err(|e| e.to_string())
    })
    .await
    .unwrap_or_else(|e| Err(format!("备份导入任务异常: {e}")));
    match res {
        Ok(msg) => (StatusCode::OK, Json(serde_json::json!({ "message": msg }))).into_response(),
        Err(err_msg) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": err_msg })),
        )
            .into_response(),
    }
}

async fn api_remote_self_disconnect(ext: Extensions) -> impl IntoResponse {
    if let (Some(ControlCaller::Device(dev_id)), Some(hub)) =
        (ext.get::<ControlCaller>(), ext.get::<Arc<RemoteHub>>())
    {
        hub.revoke_device(dev_id);
    }
    StatusCode::NO_CONTENT
}

async fn api_remote_diag(
    ext: Extensions,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    let caller = match ext.get::<ControlCaller>() {
        Some(ControlCaller::Device(id)) => id.as_str(),
        Some(ControlCaller::Session) => "session",
        None => "unknown",
    };
    let serialized = serde_json::to_string(&payload).unwrap_or_default();
    if serialized.len() > 16_384 {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({ "error": "Diagnostic payload too large" })),
        )
            .into_response();
    }
    tracing::info!(target: "canto_remote_diag", caller = %caller, payload = %serialized, "Mobile PWA diagnostic report received");
    StatusCode::NO_CONTENT.into_response()
}

async fn api_toggle_desktop_lyrics(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.events.publish(EngineEvent::ToggleDesktopLyricsWindow);
    StatusCode::NO_CONTENT
}

#[derive(Debug, Deserialize)]
struct ChatMockBody {
    #[serde(default = "default_chat_mock_kind")]
    kind: String,
}

fn default_chat_mock_kind() -> String {
    "danmaku".to_string()
}

async fn api_chat_clear(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.chat_feed.clear_display();
    StatusCode::NO_CONTENT
}

async fn api_chat_reset_stats(State(engine): State<Arc<FireflyEngine>>) -> impl IntoResponse {
    engine.chat_feed.reset_session_stats();
    StatusCode::NO_CONTENT
}

async fn api_chat_mock(
    State(engine): State<Arc<FireflyEngine>>,
    Json(body): Json<ChatMockBody>,
) -> impl IntoResponse {
    engine.chat_feed.inject_mock_kind(&body.kind);
    StatusCode::NO_CONTENT
}
