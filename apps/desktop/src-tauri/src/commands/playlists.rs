use super::AppState;
use firefly_core::model::{PlaylistRefreshMode, PlaylistRefreshResult, SavedPlaylist};
use firefly_miaosic::MediaInfo;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn import_idle_playlist(
    state: State<'_, AppState>,
    uri: String,
) -> Result<usize, String> {
    state
        .engine
        .import_playlist_to_idle(&uri)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_idle_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_idle_item(&item_id))
        .await
        .map_err(|e| format!("移除空闲歌单项任务异常: {e}"))
}

#[tauri::command]
pub async fn clear_idle_playlist(state: State<'_, AppState>) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.clear_idle_playlist())
        .await
        .map_err(|e| format!("清空空闲歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn rescan_local_library(state: State<'_, AppState>) -> Result<usize, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.rescan_local_library())
        .await
        .map_err(|e| format!("扫描本地曲库任务异常: {e}"))
}

#[tauri::command]
pub async fn create_playlist(
    state: State<'_, AppState>,
    name: String,
    source_playlist_ids: Option<Vec<String>>,
) -> Result<SavedPlaylist, String> {
    let eng = Arc::clone(&state.engine);
    let sources = source_playlist_ids.unwrap_or_default();
    tokio::task::spawn_blocking(move || eng.create_playlist_with_sources(name, sources))
        .await
        .map_err(|e| format!("创建歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn reorder_playlists(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.reorder_playlists(ordered_ids))
        .await
        .map_err(|e| format!("重排盒匣顺序任务异常: {e}"))
}

#[tauri::command]
pub async fn duplicate_playlist_as_local(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<SavedPlaylist, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.duplicate_playlist_as_local(&playlist_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("另存本地副本任务异常: {e}"))?
}

#[tauri::command]
pub async fn detach_playlist_source(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.detach_playlist_source(&playlist_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("解除外链绑定任务异常: {e}"))?
}

#[tauri::command]
pub async fn rename_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
    name: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.rename_playlist(&playlist_id, name))
        .await
        .map_err(|e| format!("重命名歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn delete_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.delete_playlist(&playlist_id))
        .await
        .map_err(|e| format!("删除歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn set_active_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_active_playlist(&playlist_id))
        .await
        .map_err(|e| format!("切换活动歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn import_playlist_to(
    state: State<'_, AppState>,
    playlist_id: Option<String>,
    uri: String,
) -> Result<usize, String> {
    state
        .engine
        .import_playlist_to(playlist_id.as_deref(), &uri)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_media_to_playlist(
    state: State<'_, AppState>,
    playlist_id: Option<String>,
    media: MediaInfo,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.add_media_to_playlist(playlist_id.as_deref(), media))
        .await
        .map_err(|e| format!("添加歌曲到歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn refresh_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
    overwrite: Option<bool>,
) -> Result<PlaylistRefreshResult, String> {
    let mode = if overwrite.unwrap_or(false) {
        PlaylistRefreshMode::Overwrite
    } else {
        PlaylistRefreshMode::MergeKeepManual
    };
    state
        .engine
        .refresh_playlist_with_mode(&playlist_id, mode)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn play_playlist_item(
    state: State<'_, AppState>,
    playlist_id: String,
    item_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.play_playlist_item_nowait(&playlist_id, &item_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("播放歌单曲目任务异常: {e}"))?
}

#[tauri::command]
pub async fn remove_playlist_item(
    state: State<'_, AppState>,
    playlist_id: String,
    item_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_playlist_item(&playlist_id, &item_id))
        .await
        .map_err(|e| format!("移除歌单曲目任务异常: {e}"))
}

#[tauri::command]
pub async fn sync_netease_daily(state: State<'_, AppState>) -> Result<usize, String> {
    state
        .engine
        .sync_netease_daily_recommend(true)
        .await
        .map_err(|e| e.to_string())
}
