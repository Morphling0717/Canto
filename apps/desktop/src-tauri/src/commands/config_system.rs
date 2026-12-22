use super::{shutdown_desktop_subsystems, AppState};
use firefly_core::config::AppConfig;
use firefly_core::model::FireflyBackupBundle;
use firefly_core::mpv::MpvProbeResult;
use firefly_core::updater::UpdateCheckResult;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn update_config(state: State<'_, AppState>, config: AppConfig) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.update_config(config).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("保存配置任务异常: {e}"))?
}

#[tauri::command]
pub async fn list_system_fonts(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_system_fonts())
        .await
        .map_err(|e| format!("读取系统字体列表任务异常: {e}"))
}

#[tauri::command]
pub async fn probe_mpv(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<MpvProbeResult, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.probe_mpv(path.as_deref()))
        .await
        .map_err(|e| format!("检测 mpv 任务异常: {e}"))
}

#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    Ok(state.engine.check_for_updates().await)
}

#[tauri::command]
pub async fn download_update(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    state.engine.download_update().await
}

#[tauri::command]
pub fn cancel_update_download(state: State<'_, AppState>) -> bool {
    state.engine.cancel_update_download()
}

/// Live-safe installer launcher: re-verifies SHA-256 on disk (TOCTOU guard), launches the verified
/// NSIS installer with CWD set to the updates folder (never inheriting the install directory handle),
/// cleanly tears down audio/OBS/danmaku & single-instance mutex, and exits FireflyStage.
#[tauri::command]
pub async fn install_downloaded_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        let eng = Arc::clone(&state.engine);
        let installer_path =
            tokio::task::spawn_blocking(move || eng.prepare_verified_installer_path())
                .await
                .map_err(|e| format!("校验安装包任务异常: {e}"))??;

        let installer_dir = installer_path
            .parent()
            .ok_or_else(|| "无法解析安装包所在目录".to_string())?
            .to_path_buf();

        // Release single-instance mutex before spawning the installer so the upgraded app can launch cleanly.
        let prev_guard = state.single_instance.lock().take();
        drop(prev_guard);

        let ret = tokio::task::spawn_blocking(move || {
            let verb: Vec<u16> = OsStr::new("runas")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let file: Vec<u16> = installer_path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let dir: Vec<u16> = installer_dir
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    verb.as_ptr(),
                    file.as_ptr(),
                    std::ptr::null(),
                    dir.as_ptr(),
                    1, // SW_SHOWNORMAL
                )
            }
        })
        .await
        .map_err(|e| format!("启动安装程序任务异常: {e}"))?;

        if ret <= 32 {
            *state.single_instance.lock() = crate::single_instance::reacquire_mutex_only();
            return Err("启动安装程序失败或已取消管理员授权弹窗".into());
        }

        let app_for_shutdown = app.clone();
        let _ = tokio::task::spawn_blocking(move || {
            use tauri::Manager;
            if let Some(st) = app_for_shutdown.try_state::<AppState>() {
                shutdown_desktop_subsystems(&app_for_shutdown, &st);
            }
        })
        .await;
        app.exit(0);
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, state);
        Err("应用内自动安装目前仅支持 Windows 平台".into())
    }
}

#[tauri::command]
pub async fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("仅支持打开 http/https 外部链接".into());
    }
    tokio::task::spawn_blocking(move || {
        use tauri_plugin_shell::ShellExt;
        #[allow(deprecated)]
        app.shell()
            .open(&trimmed, None)
            .map_err(|e| format!("打开系统浏览器失败: {e}"))
    })
    .await
    .map_err(|e| format!("打开外部链接任务异常: {e}"))?
}

#[tauri::command]
pub async fn export_backup(state: State<'_, AppState>) -> Result<FireflyBackupBundle, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.export_backup())
        .await
        .map_err(|e| format!("导出备份任务异常: {e}"))
}

#[tauri::command]
pub async fn import_backup(
    state: State<'_, AppState>,
    bundle: FireflyBackupBundle,
) -> Result<String, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.import_backup(bundle).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("导入备份任务异常: {e}"))?
}

#[tauri::command]
pub async fn open_logs_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.engine.logs_dir();
    tokio::task::spawn_blocking(move || {
        firefly_core::logging::open_directory_in_os(&dir)
            .map_err(|e| format!("打开日志目录失败: {e}"))
    })
    .await
    .map_err(|e| format!("打开日志目录任务异常: {e}"))?
}

#[tauri::command]
pub async fn open_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.engine.data_dir();
    tokio::task::spawn_blocking(move || {
        firefly_core::logging::open_directory_in_os(&dir)
            .map_err(|e| format!("打开数据目录失败: {e}"))
    })
    .await
    .map_err(|e| format!("打开数据目录任务异常: {e}"))?
}

#[tauri::command]
pub async fn export_diagnostics_bundle(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<crate::diagnostics::DiagnosticsExportResult, String> {
    let eng = Arc::clone(&state.engine);
    let spout = Arc::clone(&state.spout);
    let hotkeys = Arc::clone(&state.hotkeys);
    let version = app.package_info().version.to_string();

    tokio::task::spawn_blocking(move || {
        let snap = eng.snapshot();
        let audio_devices: Vec<String> = eng
            .list_audio_devices()
            .into_iter()
            .map(|d| {
                if d.is_default {
                    format!("{} [default]", d.name)
                } else {
                    d.name
                }
            })
            .collect();
        let spout_status = spout.status();
        let hotkey_status = hotkeys.status();
        let liveroom_diagnostics = eng.liveroom_diagnostics();
        let chat_feed_diagnostics = eng.chat_feed.diagnostics_snapshot();
        let data_dir = eng.data_dir();
        let logs_dir = eng.logs_dir();
        let res = crate::diagnostics::build_diagnostics_zip(
            crate::diagnostics::DiagnosticsBuildInput {
                data_dir: &data_dir,
                logs_dir: &logs_dir,
                app_version: &version,
                config: &snap.config,
                audio_devices,
                spout_status,
                hotkey_status,
                queue_len: snap.queue.len(),
                saved_playlists_count: snap.saved_playlists.len(),
                liveroom_diagnostics,
                chat_feed_diagnostics,
            },
        )
        .map_err(|e| format!("导出脱敏诊断包失败: {e}"))?;
        crate::diagnostics::reveal_file_in_os(std::path::Path::new(&res.path));
        Ok(res)
    })
    .await
    .map_err(|e| format!("导出诊断包任务异常: {e}"))?
}

/// Defense-in-depth fallback command: relaunch FireflyStage elevated via Windows `ShellExecuteW("runas")`.
#[tauri::command]
pub async fn restart_as_admin(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        let exe = std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {e}"))?;
        let pid = std::process::id();

        // Release our single-instance mutex BEFORE launching the elevated child; if the user
        // cancels the UAC prompt, re-acquire cleanly without exiting.
        let prev_guard = state.single_instance.lock().take();
        drop(prev_guard);

        let ret = tokio::task::spawn_blocking(move || {
            let verb: Vec<u16> = OsStr::new("runas")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let file: Vec<u16> = exe
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let params_str = format!("--wait-pid {pid}");
            let params: Vec<u16> = OsStr::new(&params_str)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    verb.as_ptr(),
                    file.as_ptr(),
                    params.as_ptr(),
                    std::ptr::null(),
                    1, // SW_SHOWNORMAL
                )
            }
        })
        .await
        .map_err(|e| format!("管理员重启任务异常: {e}"))?;

        if ret <= 32 {
            *state.single_instance.lock() = crate::single_instance::reacquire_mutex_only();
            return Err("未获得管理员权限或用户取消了 UAC 提权弹窗".into());
        }
        let app_for_shutdown = app.clone();
        let _ = tokio::task::spawn_blocking(move || {
            use tauri::Manager;
            if let Some(st) = app_for_shutdown.try_state::<AppState>() {
                shutdown_desktop_subsystems(&app_for_shutdown, &st);
            }
        })
        .await;
        app.exit(0);
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, state);
        Err("管理员权限重启仅支持 Windows 平台".into())
    }
}

#[tauri::command]
pub fn reset_developer_priority(state: State<'_, AppState>) {
    state.engine.reset_developer_priority();
}
