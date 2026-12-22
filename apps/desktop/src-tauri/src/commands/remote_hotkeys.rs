use super::AppState;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn get_remote_pairing_info(
    state: State<'_, AppState>,
) -> Result<firefly_server::remote::RemotePairingInfo, String> {
    let hub = Arc::clone(&state.remote_hub);
    let cfg = state.engine.config();
    let allow_lan = cfg.allow_lan_remote;
    let port = cfg.server_port;
    tokio::task::spawn_blocking(move || hub.pairing_info(allow_lan, port))
        .await
        .map_err(|e| format!("获取手机遥控信息失败: {e}"))
}

#[tauri::command]
pub async fn refresh_remote_pairing_code(
    state: State<'_, AppState>,
) -> Result<firefly_server::remote::RemotePairingInfo, String> {
    let hub = Arc::clone(&state.remote_hub);
    let cfg = state.engine.config();
    let allow_lan = cfg.allow_lan_remote;
    let port = cfg.server_port;
    tokio::task::spawn_blocking(move || {
        hub.refresh_pairing_ticket();
        hub.pairing_info(allow_lan, port)
    })
    .await
    .map_err(|e| format!("刷新配对二维码失败: {e}"))
}

#[tauri::command]
pub async fn set_remote_preferred_ip(
    state: State<'_, AppState>,
    ip: String,
) -> Result<firefly_server::remote::RemotePairingInfo, String> {
    let hub = Arc::clone(&state.remote_hub);
    let cfg = state.engine.config();
    let allow_lan = cfg.allow_lan_remote;
    let port = cfg.server_port;
    tokio::task::spawn_blocking(move || {
        hub.set_preferred_ip(ip);
        hub.pairing_info(allow_lan, port)
    })
    .await
    .map_err(|e| format!("切换推荐网卡失败: {e}"))
}

#[tauri::command]
pub async fn revoke_remote_device(
    state: State<'_, AppState>,
    device_id: String,
) -> Result<bool, String> {
    let hub = Arc::clone(&state.remote_hub);
    tokio::task::spawn_blocking(move || hub.revoke_device(&device_id))
        .await
        .map_err(|e| format!("吊销遥控设备任务异常: {e}"))
}

#[tauri::command]
pub async fn rename_remote_device(
    state: State<'_, AppState>,
    device_id: String,
    name: String,
) -> Result<bool, String> {
    let hub = Arc::clone(&state.remote_hub);
    tokio::task::spawn_blocking(move || hub.rename_device(&device_id, &name))
        .await
        .map_err(|e| format!("重命名遥控设备任务异常: {e}"))
}

#[tauri::command]
pub async fn repair_windows_firewall(state: State<'_, AppState>) -> Result<String, String> {
    let port = state.engine.config().server_port;
    tokio::task::spawn_blocking(move || firefly_server::remote::repair_windows_firewall_rule(port))
        .await
        .map_err(|e| format!("防火墙放行任务异常: {e}"))?
}

#[tauri::command]
pub fn get_global_hotkey_status(
    state: State<'_, AppState>,
) -> crate::hotkeys::GlobalHotkeyStatusSnapshot {
    state.hotkeys.status()
}

#[tauri::command]
pub fn set_global_hotkeys_suspended(state: State<'_, AppState>, suspended: bool) {
    state.hotkeys.set_suspended(suspended);
}

#[tauri::command]
pub async fn set_hotkey_lock(
    state: State<'_, AppState>,
    locked: bool,
) -> Result<crate::hotkeys::GlobalHotkeyStatusSnapshot, String> {
    let hk = Arc::clone(&state.hotkeys);
    tokio::task::spawn_blocking(move || hk.set_manual_lock(locked))
        .await
        .map_err(|e| format!("更新快捷键锁状态失败: {e}"))
}

#[tauri::command]
pub async fn toggle_hotkey_lock(
    state: State<'_, AppState>,
) -> Result<crate::hotkeys::GlobalHotkeyStatusSnapshot, String> {
    let hk = Arc::clone(&state.hotkeys);
    tokio::task::spawn_blocking(move || hk.toggle_lock())
        .await
        .map_err(|e| format!("切换快捷键锁状态失败: {e}"))
}

#[tauri::command]
pub async fn list_running_window_apps(
) -> Result<Vec<crate::hotkeys::RunningAppCandidate>, String> {
    tokio::task::spawn_blocking(crate::hotkeys::list_running_window_apps)
        .await
        .map_err(|e| format!("枚举运行中窗口失败: {e}"))
}
