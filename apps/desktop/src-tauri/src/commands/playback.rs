use super::{
    current_desktop_danmaku_status, current_desktop_lyrics_status,
    set_desktop_danmaku_click_through_state, set_desktop_lyrics_click_through_state,
    toggle_desktop_danmaku_window, toggle_desktop_lyrics_window, AppState, DesktopDanmakuStatus,
    DesktopLyricsStatus,
};
use firefly_core::config::{AutoPlayMode, PlayOrderMode};
use firefly_core::model::StageSnapshot;
use firefly_core::player::AudioDeviceInfo;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub fn get_snapshot(state: State<'_, AppState>) -> StageSnapshot {
    state.engine.snapshot()
}

#[tauri::command]
pub async fn play_next(state: State<'_, AppState>) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.play_next_nowait())
        .await
        .map_err(|e| format!("切歌任务异常: {e}"))
}

#[tauri::command]
pub fn toggle_pause(state: State<'_, AppState>) {
    state.engine.toggle_pause();
}

#[tauri::command]
pub fn stop_playback(state: State<'_, AppState>) {
    state.engine.stop();
}

#[tauri::command]
pub fn seek_playback(state: State<'_, AppState>, secs: f64) {
    state.engine.seek(secs);
}

#[tauri::command]
pub fn set_video_playback_rate(state: State<'_, AppState>, rate: f32) {
    state.engine.set_video_playback_rate(rate);
}

#[tauri::command]
pub async fn set_video_quality(
    state: State<'_, AppState>,
    quality: String,
) -> Result<(), String> {
    state
        .engine
        .set_video_quality(quality)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_volume(state: State<'_, AppState>, volume: f32) {
    state.engine.set_volume(volume);
}

#[tauri::command]
pub fn set_video_volume(state: State<'_, AppState>, volume: f32) {
    state.engine.set_video_volume(volume);
}

#[tauri::command]
pub async fn set_muted(state: State<'_, AppState>, muted: bool) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_muted(muted))
        .await
        .map_err(|e| format!("切换静音状态任务异常: {e}"))
}

#[tauri::command]
pub async fn set_global_video_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    state
        .engine
        .set_global_video_enabled(enabled)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_lyric_offset_ms(
    state: State<'_, AppState>,
    offset_ms: i32,
) -> Result<i32, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.set_lyric_offset_ms(offset_ms)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("保存歌词偏移任务异常: {e}"))?
}

#[tauri::command]
pub async fn search_lyric_candidates(
    state: State<'_, AppState>,
    query: String,
    target_duration_secs: Option<u64>,
) -> Result<Vec<firefly_miaosic::LyricCandidateSummary>, String> {
    Ok(state
        .engine
        .search_lyric_candidates(query, target_duration_secs)
        .await)
}

#[tauri::command]
pub async fn apply_lyric_candidate(
    state: State<'_, AppState>,
    candidate: firefly_miaosic::LyricCandidateSummary,
    target_source_id: Option<String>,
) -> Result<(), String> {
    state
        .engine
        .apply_manual_lyrics(candidate, target_source_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn reset_auto_lyrics(
    state: State<'_, AppState>,
    target_source_id: Option<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.reset_auto_lyrics(target_source_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("恢复自动歌词任务异常: {e}"))?
}

#[tauri::command]
pub fn set_track_lyric_offset_ms(
    state: State<'_, AppState>,
    offset_ms: i32,
    target_source_id: Option<String>,
) -> i32 {
    state
        .engine
        .set_track_lyric_offset_ms(offset_ms, target_source_id)
}

#[derive(serde::Serialize)]
pub struct PitchStateResponse {
    pub semitones: i8,
    pub preserve_formants: bool,
    pub capability: firefly_core::model::PitchCapability,
}

#[tauri::command]
pub fn set_pitch(
    state: State<'_, AppState>,
    semitones: i8,
    preserve_formants: Option<bool>,
) -> Result<PitchStateResponse, String> {
    state
        .engine
        .set_pitch(semitones, preserve_formants)
        .map(|(semitones, preserve_formants, capability)| PitchStateResponse {
            semitones,
            preserve_formants,
            capability,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn adjust_pitch(
    state: State<'_, AppState>,
    delta: i8,
) -> Result<PitchStateResponse, String> {
    state
        .engine
        .adjust_pitch(delta)
        .map(|(semitones, preserve_formants, capability)| PitchStateResponse {
            semitones,
            preserve_formants,
            capability,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_pitch(state: State<'_, AppState>) -> PitchStateResponse {
    let (semitones, preserve_formants, capability) = state.engine.reset_pitch();
    PitchStateResponse {
        semitones,
        preserve_formants,
        capability,
    }
}

#[tauri::command]
pub fn report_video_progress(
    state: State<'_, AppState>,
    track_id: String,
    position_secs: f64,
    duration_secs: f64,
) {
    state
        .engine
        .report_video_progress_with_origin(&track_id, position_secs, duration_secs, false);
}

#[tauri::command]
pub async fn report_video_ended(
    state: State<'_, AppState>,
    track_id: String,
) -> Result<(), String> {
    state
        .engine
        .report_video_ended(&track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resync_video_now(state: State<'_, AppState>) {
    state.engine.resync_video_now();
}

#[tauri::command]
pub async fn list_audio_devices(
    state: State<'_, AppState>,
) -> Result<Vec<AudioDeviceInfo>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_audio_devices())
        .await
        .map_err(|e| format!("枚举音频设备任务异常: {e}"))
}

#[tauri::command]
pub async fn set_audio_output_device(
    state: State<'_, AppState>,
    device_name: Option<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_audio_output_device(device_name))
        .await
        .map_err(|e| format!("切换音频设备任务异常: {e}"))
}

#[tauri::command]
pub async fn set_play_order_mode(
    state: State<'_, AppState>,
    mode: PlayOrderMode,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_play_order_mode(mode))
        .await
        .map_err(|e| format!("切换播放顺序任务异常: {e}"))
}

#[tauri::command]
pub async fn set_manual_only_mode(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_manual_only_mode(enabled))
        .await
        .map_err(|e| format!("切换点歌模式任务异常: {e}"))
}

#[tauri::command]
pub async fn set_auto_play_mode(
    state: State<'_, AppState>,
    mode: AutoPlayMode,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_auto_play_mode(mode))
        .await
        .map_err(|e| format!("切换连播模式任务异常: {e}"))
}

/// IMPORTANT: Must be `async` + off the main UI thread on Windows!
/// Calling `WebviewWindowBuilder::build()` synchronously in a Tauri command deadlocks
/// WebView2 COM STA initialization (`wry#583`), leaving a blank transparent HWND that blocks clicks.
#[tauri::command]
pub async fn toggle_desktop_lyrics(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<DesktopLyricsStatus, String> {
    let ct = Arc::clone(&state.desktop_lyrics_click_through);
    let lock = Arc::clone(&state.desktop_lyrics_lock);
    tauri::async_runtime::spawn_blocking(move || toggle_desktop_lyrics_window(&app, &ct, &lock))
        .await
        .map_err(|e| format!("切换桌面提词窗任务异常: {e}"))?
}

#[tauri::command]
pub async fn set_desktop_lyrics_click_through(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    ignore: bool,
) -> Result<DesktopLyricsStatus, String> {
    let ct = Arc::clone(&state.desktop_lyrics_click_through);
    let lock = Arc::clone(&state.desktop_lyrics_lock);
    tauri::async_runtime::spawn_blocking(move || {
        set_desktop_lyrics_click_through_state(&app, &ct, &lock, ignore)
    })
    .await
    .map_err(|e| format!("设置提词窗鼠标穿透任务异常: {e}"))?
}

#[tauri::command]
pub fn get_desktop_lyrics_state(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> DesktopLyricsStatus {
    current_desktop_lyrics_status(&app, &state.desktop_lyrics_click_through)
}

#[tauri::command]
pub async fn toggle_desktop_danmaku(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<DesktopDanmakuStatus, String> {
    let ct = Arc::clone(&state.desktop_danmaku_click_through);
    let lock = Arc::clone(&state.desktop_danmaku_lock);
    tauri::async_runtime::spawn_blocking(move || toggle_desktop_danmaku_window(&app, &ct, &lock))
        .await
        .map_err(|e| format!("切换桌面弹幕窗任务异常: {e}"))?
}

#[tauri::command]
pub async fn set_desktop_danmaku_click_through(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    ignore: bool,
) -> Result<DesktopDanmakuStatus, String> {
    let ct = Arc::clone(&state.desktop_danmaku_click_through);
    let lock = Arc::clone(&state.desktop_danmaku_lock);
    tauri::async_runtime::spawn_blocking(move || {
        set_desktop_danmaku_click_through_state(&app, &ct, &lock, ignore)
    })
    .await
    .map_err(|e| format!("设置弹幕窗鼠标穿透任务异常: {e}"))?
}

#[tauri::command]
pub fn get_desktop_danmaku_state(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> DesktopDanmakuStatus {
    current_desktop_danmaku_status(&app, &state.desktop_danmaku_click_through)
}

#[tauri::command]
pub fn clear_chat_feed(state: State<'_, AppState>) {
    state.engine.chat_feed.clear_display();
}

#[tauri::command]
pub fn reset_chat_stats(state: State<'_, AppState>) {
    state.engine.chat_feed.reset_session_stats();
}

#[tauri::command]
pub fn inject_mock_chat_event(state: State<'_, AppState>, kind: String) {
    state.engine.chat_feed.inject_mock_kind(&kind);
}
