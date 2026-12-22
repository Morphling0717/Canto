use super::AppState;
use base64::Engine as _;
use firefly_core::effect_mods::EffectModInfo;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub fn get_playercap_status(
    state: State<'_, AppState>,
) -> firefly_server::playercap::PlayerCapRuntimeStatus {
    state.playercap_rt.status()
}

#[tauri::command]
pub async fn list_effect_mods(state: State<'_, AppState>) -> Result<Vec<EffectModInfo>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_effect_mods())
        .await
        .map_err(|e| format!("读取特效模组列表任务异常: {e}"))
}

#[tauri::command]
pub async fn import_effect_mod_zip(
    state: State<'_, AppState>,
    zip_base64: String,
) -> Result<EffectModInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(zip_base64.trim())
            .map_err(|_| "无效的 ZIP Base64 数据".to_string())?;
        eng.import_effect_mod_zip(&bytes).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("导入特效模组任务异常: {e}"))?
}

#[tauri::command]
pub async fn toggle_effect_mod(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
    expected_sha256: Option<String>,
) -> Result<EffectModInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.toggle_effect_mod_verified(&id, enabled, expected_sha256.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("切换特效模组任务异常: {e}"))?
}

#[tauri::command]
pub async fn delete_effect_mod(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.delete_effect_mod(&id).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("删除特效模组任务异常: {e}"))?
}
