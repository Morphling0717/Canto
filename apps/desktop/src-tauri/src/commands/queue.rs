use super::AppState;
use firefly_core::model::{BlacklistEntry, BlacklistKind, PlaybackMode, QueueItem};
use firefly_miaosic::MediaInfo;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn search_media(
    state: State<'_, AppState>,
    provider: String,
    keyword: String,
    page: Option<usize>,
    size: Option<usize>,
) -> Result<Vec<MediaInfo>, String> {
    state
        .engine
        .search(&provider, &keyword, page.unwrap_or(1), size.unwrap_or(15))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn enqueue_media(
    state: State<'_, AppState>,
    media: MediaInfo,
    mode: PlaybackMode,
    play_now: bool,
) -> Result<QueueItem, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.enqueue_manual_nowait(media, mode, play_now))
        .await
        .map_err(|e| format!("加入待播列表任务异常: {e}"))
}

#[tauri::command]
pub async fn toggle_item_mode(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    state
        .engine
        .toggle_item_playback_mode(&item_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_queue_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_queue_item(&item_id))
        .await
        .map_err(|e| format!("移除待播项任务异常: {e}"))
}

#[tauri::command]
pub async fn promote_queue_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.promote_queue_item(&item_id))
        .await
        .map_err(|e| format!("置顶待播项任务异常: {e}"))
}

#[tauri::command]
pub async fn reorder_queue(
    state: State<'_, AppState>,
    from: usize,
    to: usize,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.reorder_queue(from, to))
        .await
        .map_err(|e| format!("调整队列顺序任务异常: {e}"))
}

#[tauri::command]
pub async fn clear_queue(state: State<'_, AppState>) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.clear_queue())
        .await
        .map_err(|e| format!("清空待播列表任务异常: {e}"))
}

#[tauri::command]
pub async fn play_queue_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.play_queue_item_nowait(&item_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("插播待播项任务异常: {e}"))?
}

#[tauri::command]
pub async fn clear_album_queue(state: State<'_, AppState>) -> Result<(), String> {
    state
        .engine
        .clear_album_queue()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_blacklist(
    state: State<'_, AppState>,
    kind: BlacklistKind,
    value: String,
    exact: bool,
    reason: String,
) -> Result<BlacklistEntry, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.add_blacklist(kind, value, exact, reason)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("添加黑名单任务异常: {e}"))?
}

#[tauri::command]
pub async fn remove_blacklist(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_blacklist(&id))
        .await
        .map_err(|e| format!("移除黑名单任务异常: {e}"))
}
