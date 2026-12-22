use super::AppState;
use firefly_core::obs::{ObsInjectResult, ObsProbeStatus};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::State;

/// Convert persisted `firefly-core` `SpoutConfig` into `firefly-spout` runtime config.
pub fn to_spout_runtime_config(
    cfg: &firefly_core::config::SpoutConfig,
) -> firefly_spout::SpoutRuntimeConfig {
    let map_alpha = |a: firefly_core::config::SpoutAlphaMode| match a {
        firefly_core::config::SpoutAlphaMode::Straight => firefly_spout::SpoutAlphaMode::Straight,
        firefly_core::config::SpoutAlphaMode::Premultiplied => {
            firefly_spout::SpoutAlphaMode::Premultiplied
        }
        firefly_core::config::SpoutAlphaMode::UnityBlendCompat => {
            firefly_spout::SpoutAlphaMode::UnityBlendCompat
        }
    };
    let map_fx = |fx: &firefly_core::config::SpoutFxConfig| firefly_spout::PostFxParams {
        alpha_mode: map_alpha(fx.alpha_mode),
        flip_y: fx.flip_y,
        gamma: fx.gamma,
        saturation: fx.saturation,
        brightness: fx.brightness,
        opacity: fx.opacity,
        edge_feather: fx.edge_feather,
        bloom_intensity: fx.bloom_intensity,
        bloom_threshold: fx.bloom_threshold,
        bass_chromatic: fx.bass_chromatic,
    };
    let map_ch =
        |ch: &firefly_core::config::SpoutChannelConfig| firefly_spout::SpoutChannelRuntimeConfig {
            enabled: ch.enabled,
            sender_name: ch.sender_name.clone(),
            width: ch.width,
            height: ch.height,
            target_fps: ch.target_fps,
            source_route: ch.source_route.clone(),
            test_pattern: ch.test_pattern,
            demo_when_idle: ch.demo_when_idle,
            fx: map_fx(&ch.fx),
        };

    let map_placement = |p: &firefly_core::config::CompositeWidgetPlacement| {
        firefly_spout::CompositeWidgetPlacement {
            x: p.x,
            y: p.y,
            scale: p.scale,
            opacity: p.opacity,
            z_index: p.z_index,
        }
    };
    let map_layout = |l: &firefly_core::config::CompositeLayoutSet| {
        firefly_spout::CompositeLayoutSet {
            board: map_placement(&l.board),
            lyrics: map_placement(&l.lyrics),
            spectrum: map_placement(&l.spectrum),
            video: map_placement(&l.video),
            danmaku: map_placement(&l.danmaku),
            video_fullscreen: l.video_fullscreen,
        }
    };

    let map_plane = |p: firefly_core::config::CompositePlane| match p {
        firefly_core::config::CompositePlane::Back => firefly_spout::CompositePlane::Back,
        firefly_core::config::CompositePlane::Front => firefly_spout::CompositePlane::Front,
    };
    let map_rule = |r: firefly_core::config::CompositeLyricAutoPlaneRule| match r {
        firefly_core::config::CompositeLyricAutoPlaneRule::Manual => {
            firefly_spout::CompositeLyricAutoPlaneRule::Manual
        }
        firefly_core::config::CompositeLyricAutoPlaneRule::SingingSourceFront => {
            firefly_spout::CompositeLyricAutoPlaneRule::SingingSourceFront
        }
        firefly_core::config::CompositeLyricAutoPlaneRule::QueueFrontIdleBack => {
            firefly_spout::CompositeLyricAutoPlaneRule::QueueFrontIdleBack
        }
    };
    let pa = &cfg.composite_options.plane_assignments;

    firefly_spout::SpoutRuntimeConfig {
        master_enabled: cfg.master_enabled,
        gpu_adapter_luid: cfg.gpu_adapter_luid,
        gpu_adapter_name: cfg.gpu_adapter_name.clone(),
        effect_layer_mode: match cfg.effect_layer_mode {
            firefly_core::config::SpoutEffectLayerMode::Full => {
                firefly_spout::SpoutEffectLayerMode::Full
            }
            firefly_core::config::SpoutEffectLayerMode::SplitBgFg => {
                firefly_spout::SpoutEffectLayerMode::SplitBgFg
            }
        },
        stage_light_style: match cfg.stage_light_style {
            firefly_core::config::SpoutStageLightStyle::Aurora => {
                firefly_spout::SpoutStageLightStyle::Aurora
            }
            firefly_core::config::SpoutStageLightStyle::StageRim => {
                firefly_spout::SpoutStageLightStyle::StageRim
            }
            firefly_core::config::SpoutStageLightStyle::PulseWash => {
                firefly_spout::SpoutStageLightStyle::PulseWash
            }
        },
        composite_options: firefly_spout::SpoutCompositeConfig {
            include_effect: cfg.composite_options.include_effect,
            include_effect_bg: cfg.composite_options.include_effect_bg,
            include_effect_lyrics: cfg.composite_options.include_effect_lyrics,
            effect_layer_mode: match cfg.composite_options.effect_layer_mode {
                firefly_core::config::CompositeEffectLayerMode::Full => {
                    firefly_spout::CompositeEffectLayerMode::Full
                }
                firefly_core::config::CompositeEffectLayerMode::FgOnly => {
                    firefly_spout::CompositeEffectLayerMode::FgOnly
                }
            },
            plane_assignments: firefly_spout::CompositePlaneAssignments {
                effect_bg: map_plane(pa.effect_bg),
                effect_lyrics: map_plane(pa.effect_lyrics),
                stage_light: map_plane(pa.stage_light),
                board: map_plane(pa.board),
                lyrics: map_plane(pa.lyrics),
                spectrum: map_plane(pa.spectrum),
                video: map_plane(pa.video),
                danmaku: map_plane(pa.danmaku),
            },
            lyric_auto_plane_rule: map_rule(cfg.composite_options.lyric_auto_plane_rule),
            include_stage_light: cfg.composite_options.include_stage_light,
            include_lyrics: cfg.composite_options.include_lyrics,
            allow_lyrics_with_effect: cfg.composite_options.allow_lyrics_with_effect,
            include_board: cfg.composite_options.include_board,
            include_spectrum: cfg.composite_options.include_spectrum,
            include_video: cfg.composite_options.include_video,
            include_danmaku: cfg.composite_options.include_danmaku,
            clamp_to_safe_bounds: cfg.composite_options.clamp_to_safe_bounds,
            board_corner: cfg.composite_options.board_corner.clone(),
            board_scale: cfg.composite_options.board_scale,
            landscape_layout: Some(map_layout(&cfg.composite_options.effective_landscape_layout())),
            portrait_layout: Some(map_layout(&cfg.composite_options.effective_portrait_layout())),
        },
        stage_composite: map_ch(&cfg.stage_composite),
        board: map_ch(&cfg.board),
        video: map_ch(&cfg.video),
        lyrics: map_ch(&cfg.lyrics),
        spectrum: map_ch(&cfg.spectrum),
        effect: map_ch(&cfg.effect),
        stage_light: map_ch(&cfg.stage_light),
        danmaku: map_ch(&cfg.danmaku),
    }
}

#[tauri::command]
pub async fn probe_obs(
    state: State<'_, AppState>,
    host: Option<String>,
    port: Option<u16>,
    password: Option<String>,
) -> Result<ObsProbeStatus, String> {
    Ok(state.engine.probe_obs(host, port, password).await)
}

#[tauri::command]
pub async fn inject_obs_sources(
    state: State<'_, AppState>,
    scene_name: Option<String>,
    widgets: Vec<String>,
    host: Option<String>,
    port: Option<u16>,
    password: Option<String>,
    source: Option<String>,
) -> Result<ObsInjectResult, String> {
    state
        .engine
        .inject_obs_sources(scene_name, widgets, host, port, password, source)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn refresh_obs_sources(
    state: State<'_, AppState>,
    host: Option<String>,
    port: Option<u16>,
    password: Option<String>,
) -> Result<Vec<String>, String> {
    state
        .engine
        .refresh_obs_sources(host, port, password)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_spout_status(
    state: State<'_, AppState>,
) -> Result<firefly_spout::SpoutStatusSnapshot, String> {
    // Nanosecond `Arc::clone` from `SpoutCoordinator`'s lock-free snapshot cache (never blocks).
    Ok(state.spout.status())
}

#[tauri::command]
pub async fn apply_spout_config(
    state: State<'_, AppState>,
    mut spout: firefly_core::config::SpoutConfig,
) -> Result<firefly_spout::SpoutStatusSnapshot, String> {
    spout.sanitize();
    let engine = Arc::clone(&state.engine);
    let mgr = Arc::clone(&state.spout);
    let commit_lock = Arc::clone(&state.spout_config_commit_lock);
    let seq = Arc::clone(&state.spout_config_seq);
    let last_cfg = Arc::clone(&state.last_spout_cfg);

    tokio::task::spawn_blocking(move || {
        let (ver, runtime_cfg) = {
            let _commit_guard = commit_lock.lock();
            let mut cfg = engine.snapshot().config;
            cfg.spout = spout.clone();
            engine
                .update_config(cfg)
                .map_err(|e| format!("保存 Spout2 配置失败: {e}"))?;
            let ver = seq.fetch_add(1, Ordering::SeqCst) + 1;
            *last_cfg.lock() = spout.clone();
            (ver, to_spout_runtime_config(&spout))
        };
        mgr.apply_config_versioned(ver, runtime_cfg)
            .map_err(|e| format!("启动或更新 Spout2 输出失败: {e}"))
    })
    .await
    .map_err(|e| format!("应用 Spout2 配置任务异常: {e}"))?
}

#[tauri::command]
pub async fn list_spout_gpu_adapters(
    state: State<'_, AppState>,
) -> Result<Vec<firefly_spout::GpuAdapterInfo>, String> {
    let spout = Arc::clone(&state.spout);
    tokio::task::spawn_blocking(move || spout.list_gpu_adapters())
        .await
        .map_err(|e| format!("枚举 DXGI 显卡失败: {e}"))
}

#[tauri::command]
pub async fn list_active_spout_senders(
    state: State<'_, AppState>,
) -> Result<Vec<firefly_spout::ExternalSpoutSenderInfo>, String> {
    let spout = Arc::clone(&state.spout);
    tokio::task::spawn_blocking(move || spout.list_active_senders())
        .await
        .map_err(|e| format!("探测系统 Spout2 活跃源失败: {e}"))
}

#[tauri::command]
pub async fn apply_spout_preset(
    state: State<'_, AppState>,
    preset: String,
) -> Result<firefly_spout::SpoutStatusSnapshot, String> {
    let engine = Arc::clone(&state.engine);
    let mgr = Arc::clone(&state.spout);
    let commit_lock = Arc::clone(&state.spout_config_commit_lock);
    let seq = Arc::clone(&state.spout_config_seq);
    let last_cfg = Arc::clone(&state.last_spout_cfg);

    tokio::task::spawn_blocking(move || {
        let (ver, runtime_cfg) = {
            let _commit_guard = commit_lock.lock();
            let mut cfg = engine.snapshot().config;
            if !cfg.spout.apply_preset(&preset) {
                return Err(format!("未知的 Spout2 场景预设: {preset}"));
            }
            let updated_spout = cfg.spout.clone();
            engine
                .update_config(cfg)
                .map_err(|e| format!("保存 Spout2 预设失败: {e}"))?;
            let ver = seq.fetch_add(1, Ordering::SeqCst) + 1;
            *last_cfg.lock() = updated_spout.clone();
            (ver, to_spout_runtime_config(&updated_spout))
        };
        mgr.apply_config_versioned(ver, runtime_cfg)
            .map_err(|e| format!("应用 Spout2 预设失败: {e}"))
    })
    .await
    .map_err(|e| format!("应用 Spout2 预设任务异常: {e}"))?
}

#[derive(serde::Serialize)]
pub struct StageLyricPlaneResponse {
    pub effective_plane: firefly_core::config::CompositePlane,
    pub overridden: bool,
}

#[tauri::command]
pub async fn toggle_stage_lyric_plane(
    state: State<'_, AppState>,
    plane: Option<firefly_core::config::CompositePlane>,
) -> Result<StageLyricPlaneResponse, String> {
    let (effective_plane, overridden) = state
        .engine
        .toggle_stage_lyric_plane(plane)
        .map_err(|e| format!("切换舞台歌词前后景失败: {e}"))?;
    let spout_plane = match effective_plane {
        firefly_core::config::CompositePlane::Back => firefly_spout::CompositePlane::Back,
        firefly_core::config::CompositePlane::Front => firefly_spout::CompositePlane::Front,
    };
    state.spout.set_effective_lyric_plane(spout_plane);
    Ok(StageLyricPlaneResponse {
        effective_plane,
        overridden,
    })
}

#[tauri::command]
pub fn notify_spout_layout_editing(state: State<'_, AppState>) {
    // Non-blocking mailbox update; `SpoutCoordinator` natively schedules the 3s expiry deadline.
    state.spout.notify_layout_editing_pulse();
}

#[tauri::command]
pub async fn open_windows_graphics_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        tokio::task::spawn_blocking(move || {
            std::process::Command::new("cmd")
                .args(["/C", "start", "", "ms-settings:display-advancedgraphics"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("无法打开 Windows 图形性能设置页: {e}"))?;
            Ok(())
        })
        .await
        .map_err(|e| format!("打开 Windows 图形设置任务异常: {e}"))?
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("图形性能设置仅在 Windows 10/11 上可用".into())
    }
}
