use super::AppState;
use firefly_liveroom::{DouyinCollectorDiagnostics, DouyinRoomIdentity, SavedRoomProfile};
use firefly_miaosic::{ProviderAuthStatus, QrLoginPollResult, QrLoginSession};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn connect_room(
    state: State<'_, AppState>,
    room_id: u64,
    cookie: Option<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.connect_room(room_id, cookie))
        .await
        .map_err(|e| format!("连接直播间任务异常: {e}"))
}

#[tauri::command]
pub fn disconnect_room(state: State<'_, AppState>) {
    state.engine.disconnect_room();
}

#[tauri::command]
pub async fn connect_room_profile(
    state: State<'_, AppState>,
    profile: SavedRoomProfile,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.connect_room_profile(profile))
        .await
        .map_err(|e| format!("连接直播间配置任务异常: {e}"))
}

#[tauri::command]
pub fn disconnect_room_slot(state: State<'_, AppState>, slot_id: String) {
    state.engine.disconnect_room_slot(&slot_id);
}

#[tauri::command]
pub async fn remove_room_profile(
    state: State<'_, AppState>,
    slot_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_room_profile(&slot_id))
        .await
        .map_err(|e| format!("移除直播间配置任务异常: {e}"))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn inject_mock_danmaku(
    state: State<'_, AppState>,
    username: String,
    uid: Option<String>,
    is_anchor: Option<bool>,
    is_admin: bool,
    guard_level: u8,
    medal_name: Option<String>,
    medal_level: Option<u32>,
    medal_lighted: Option<bool>,
    text: String,
    sc_price_cny: Option<u64>,
) {
    state.engine.inject_mock_danmaku_full(
        username,
        uid,
        is_anchor.unwrap_or(false),
        is_admin,
        guard_level,
        medal_name,
        medal_level,
        medal_lighted,
        text,
        sc_price_cny,
    );
}

#[tauri::command]
pub async fn get_auth_statuses(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderAuthStatus>, String> {
    Ok(state.engine.auth_statuses().await)
}

#[tauri::command]
pub async fn qr_login_start(
    state: State<'_, AppState>,
    provider: String,
    channel: Option<String>,
) -> Result<QrLoginSession, String> {
    state
        .engine
        .qr_login_start_channel(&provider, channel.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn qr_login_poll(
    state: State<'_, AppState>,
    session: QrLoginSession,
) -> Result<QrLoginPollResult, String> {
    state
        .engine
        .qr_login_poll(&session)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_provider_cookie(
    state: State<'_, AppState>,
    provider: String,
    cookie: String,
) -> Result<ProviderAuthStatus, String> {
    state
        .engine
        .set_provider_cookie(&provider, &cookie)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn logout_provider(state: State<'_, AppState>, provider: String) -> Result<(), String> {
    state
        .engine
        .logout_provider(&provider)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn resolve_douyin_room_input(raw: String) -> Result<DouyinRoomIdentity, String> {
    firefly_liveroom::douyin::url_parser::resolve_douyin_room_input(&raw).await
}

#[tauri::command]
pub fn open_douyin_companion_window(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Result<(), String> {
    state
        .engine
        .show_douyin_companion_window(slot_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn hide_douyin_companion_window(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Result<(), String> {
    state
        .engine
        .hide_douyin_companion_window(slot_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_douyin_diagnostics(
    state: State<'_, AppState>,
    slot_id: Option<String>,
) -> Vec<DouyinCollectorDiagnostics> {
    state.engine.douyin_diagnostics(slot_id.as_deref())
}

#[tauri::command]
pub fn set_douyin_recording_path(
    state: State<'_, AppState>,
    slot_id: Option<String>,
    path: Option<String>,
) -> Result<(), String> {
    let pb = path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    state
        .engine
        .set_douyin_recording_path(slot_id.as_deref(), pb)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn replay_douyin_jsonl(
    state: State<'_, AppState>,
    path: String,
    speed: Option<f64>,
) -> Result<usize, String> {
    state
        .engine
        .replay_douyin_jsonl(PathBuf::from(path), speed.unwrap_or(1.0))
        .await
        .map_err(|e| e.to_string())
}
