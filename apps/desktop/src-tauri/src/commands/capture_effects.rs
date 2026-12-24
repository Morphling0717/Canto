use super::AppState;
use base64::Engine as _;
use firefly_core::effect_mods::EffectModInfo;
use firefly_core::theme_packs::ThemePackInfo;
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

#[tauri::command]
pub async fn list_theme_packs(state: State<'_, AppState>) -> Result<Vec<ThemePackInfo>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_theme_packs())
        .await
        .map_err(|e| format!("读取外部主题包列表任务异常: {e}"))
}

#[tauri::command]
pub async fn inspect_theme_pack_zip(
    state: State<'_, AppState>,
    zip_base64: String,
) -> Result<ThemePackInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(zip_base64.trim())
            .map_err(|_| "无效的 ZIP Base64 数据".to_string())?;
        eng.inspect_theme_pack_zip(&bytes)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("预检外部主题包任务异常: {e}"))?
}

#[tauri::command]
pub async fn import_theme_pack_zip(
    state: State<'_, AppState>,
    zip_base64: String,
) -> Result<ThemePackInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(zip_base64.trim())
            .map_err(|_| "无效的 ZIP Base64 数据".to_string())?;
        eng.import_theme_pack_zip(&bytes).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("导入外部主题包任务异常: {e}"))?
}

#[tauri::command]
pub async fn toggle_theme_pack(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<ThemePackInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.toggle_theme_pack(&id, enabled)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("切换外部主题包任务异常: {e}"))?
}

#[tauri::command]
pub async fn delete_theme_pack(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.delete_theme_pack(&id).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("删除外部主题包任务异常: {e}"))?
}

#[tauri::command]
pub async fn import_theme_pack_dir(
    state: State<'_, AppState>,
    dir_path: String,
) -> Result<ThemePackInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let trimmed = dir_path.trim().trim_matches('"');
        if trimmed.is_empty() {
            return Err("请输入本地主题源码文件夹路径".to_string());
        }
        eng.import_theme_pack_dir(std::path::Path::new(trimmed))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("挂载本地开发主题目录任务异常: {e}"))?
}

#[tauri::command]
pub async fn reload_dev_theme_pack(
    state: State<'_, AppState>,
    id: String,
) -> Result<ThemePackInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.reload_dev_theme_pack(&id).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("热重载开发主题包任务异常: {e}"))?
}

#[tauri::command]
pub async fn export_theme_pack_zip(
    state: State<'_, AppState>,
    id: String,
) -> Result<String, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let out_path = eng
            .export_installed_theme_pack_zip(&id)
            .map_err(|e| e.to_string())?;
        crate::diagnostics::reveal_file_in_os(&out_path);
        Ok(out_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("导出主题包 ZIP 任务异常: {e}"))?
}

#[tauri::command]
pub async fn open_theme_workshop_dir(
    state: State<'_, AppState>,
    target_dir: Option<String>,
) -> Result<String, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let dir = match target_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(custom) => {
                let p = std::path::PathBuf::from(custom);
                if !p.is_dir() {
                    return Err(format!("目录不存在：`{custom}`"));
                }
                p
            }
            None => {
                let root = firefly_core::theme_packs::theme_workshop_root_dir(&eng.data_dir());
                std::fs::create_dir_all(&root).map_err(|e| format!("创建创作工作区失败: {e}"))?;
                root
            }
        };
        let _ = firefly_core::logging::open_directory_in_os(&dir);
        Ok(dir.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("打开创作工作区任务异常: {e}"))?
}

fn copy_dir_recursive(src: &std::path::Path, dst: &std::path::Path) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| format!("创建目录失败 `{}`: {e}", dst.display()))?;
    for entry in
        std::fs::read_dir(src).map_err(|e| format!("读取目录失败 `{}`: {e}", src.display()))?
    {
        let entry = entry.map_err(|e| e.to_string())?;
        let ft = entry.file_type().map_err(|e| e.to_string())?;
        if ft.is_symlink() {
            continue;
        }
        let s_path = entry.path();
        let d_path = dst.join(entry.file_name());
        if ft.is_dir() {
            copy_dir_recursive(&s_path, &d_path)?;
        } else if ft.is_file() {
            std::fs::copy(&s_path, &d_path)
                .map_err(|e| format!("复制文件失败 `{}`: {e}", s_path.display()))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn scaffold_reference_theme_pack(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    template_id: String,
) -> Result<ThemePackInfo, String> {
    use tauri::Manager;
    let eng = Arc::clone(&state.engine);
    let res_dir = app.path().resource_dir().ok();
    tokio::task::spawn_blocking(move || {
        let tid = template_id.trim().to_ascii_lowercase();
        if !firefly_core::theme_packs::is_valid_theme_pack_id(&tid) {
            return Err(format!("无效的参考主题模板 ID：`{tid}`"));
        }
        let mut candidates: Vec<std::path::PathBuf> = Vec::new();
        #[cfg(debug_assertions)]
        {
            candidates.push(
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../../theme-packs/examples")
                    .join(&tid),
            );
        }
        if let Some(ref rdir) = res_dir {
            candidates.push(rdir.join("theme-packs/examples").join(&tid));
            candidates.push(rdir.join("examples").join(&tid));
        }
        #[cfg(not(debug_assertions))]
        {
            // Fallback for local cargo --release smoke runs outside an installed MSI bundle
            if let Ok(exe_path) = std::env::current_exe() {
                if let Some(exe_dir) = exe_path.parent() {
                    candidates.push(exe_dir.join("theme-packs/examples").join(&tid));
                }
            }
            candidates.push(
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../../theme-packs/examples")
                    .join(&tid),
            );
        }
        let src_dir = candidates
            .into_iter()
            .find(|p| p.join("theme.json").is_file())
            .ok_or_else(|| {
                format!("未找到官方参考主题源码模板 `{tid}`（请先运行 theme-packs 构建）")
            })?;

        let workshop_dir =
            firefly_core::theme_packs::theme_workshop_root_dir(&eng.data_dir()).join(&tid);
        if workshop_dir.exists() {
            let _ = std::fs::remove_dir_all(&workshop_dir);
        }
        copy_dir_recursive(&src_dir, &workshop_dir)?;
        eng.import_theme_pack_dir(&workshop_dir)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("生成官方参考主题源码任务异常: {e}"))?
}

#[derive(serde::Serialize)]
pub struct CustomEmotesStatus {
    pub dir: String,
    pub count: usize,
}

#[tauri::command]
pub async fn open_custom_emotes_dir(
    state: State<'_, AppState>,
) -> Result<CustomEmotesStatus, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let dir = eng
            .custom_emotes
            .ensure_dir_with_readme()
            .map_err(|e| format!("创建自定义动态表情目录失败: {e}"))?;
        let count = eng.reload_custom_emotes();
        let _ = firefly_core::logging::open_directory_in_os(&dir);
        Ok(CustomEmotesStatus {
            dir: dir.to_string_lossy().to_string(),
            count,
        })
    })
    .await
    .map_err(|e| format!("打开自定义动态表情目录任务异常: {e}"))?
}

#[tauri::command]
pub async fn reload_custom_emotes(
    state: State<'_, AppState>,
) -> Result<CustomEmotesStatus, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let count = eng.reload_custom_emotes();
        Ok(CustomEmotesStatus {
            dir: eng.custom_emotes.dir().to_string_lossy().to_string(),
            count,
        })
    })
    .await
    .map_err(|e| format!("刷新自定义动态表情任务异常: {e}"))?
}
