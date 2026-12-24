//! Runtime configuration updates, backup/restore, OBS WebSocket automation,
//! system fonts, audio output devices, mpv probing, updater & effect mod delegation.

use super::recompute_aggregate_room;
use crate::config::{self, AppConfig, AutoPlayMode};
use crate::effect_mods;
use crate::event::EngineEvent;
use crate::fonts;
use crate::model::{FireflyBackupBundle, PlaybackMode, PlayerStatus};
use crate::mpv::{self, MpvProbeResult};
use crate::obs;
use crate::player::{self, AudioDeviceInfo};
use crate::theme_packs;
use crate::updater::UpdateCheckResult;
use crate::FireflyEngine;
use anyhow::Result;
use firefly_capture::CaptureRuntimeSettings;
use firefly_liveroom::{ConnectionState, RoomStatusInfo};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

impl FireflyEngine {
    pub fn list_effect_mods(&self) -> Vec<effect_mods::EffectModInfo> {
        effect_mods::list_effect_mods(&self.data_dir)
    }

    pub fn list_enabled_effect_mod_modes(&self) -> Vec<String> {
        effect_mods::discover_enabled_mod_visualizer_modes(&self.data_dir)
    }

    pub fn import_effect_mod_zip(&self, zip_bytes: &[u8]) -> Result<effect_mods::EffectModInfo> {
        let info = effect_mods::import_effect_mod_zip_bytes(&self.data_dir, zip_bytes)?;
        let cfg = self.state.read().config.clone();
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(info)
    }

    pub fn toggle_effect_mod(&self, id: &str, enabled: bool) -> Result<effect_mods::EffectModInfo> {
        self.toggle_effect_mod_verified(id, enabled, None)
    }

    pub fn toggle_effect_mod_verified(
        &self,
        id: &str,
        enabled: bool,
        expected_sha256: Option<&str>,
    ) -> Result<effect_mods::EffectModInfo> {
        let info = effect_mods::toggle_effect_mod_verified(
            &self.data_dir,
            id,
            enabled,
            expected_sha256,
        )?;
        if !enabled {
            let prefix = format!("mod:{id}:");
            let mut cfg = self.state.read().config.clone();
            if cfg.overlay.effect.mode.starts_with(&prefix) {
                cfg.overlay.effect.mode = "classic".to_string();
                let _ = self.update_config(cfg);
                return Ok(info);
            }
        }
        let cfg = self.state.read().config.clone();
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(info)
    }

    pub fn delete_effect_mod(&self, id: &str) -> Result<()> {
        effect_mods::delete_effect_mod(&self.data_dir, id)?;
        let prefix = format!("mod:{id}:");
        let mut cfg = self.state.read().config.clone();
        if cfg.overlay.effect.mode.starts_with(&prefix) {
            cfg.overlay.effect.mode = "classic".to_string();
            let _ = self.update_config(cfg);
            return Ok(());
        }
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(())
    }

    pub fn resolve_effect_mod_file(
        &self,
        mod_id: &str,
        rel_path: &str,
    ) -> Result<(PathBuf, &'static str)> {
        effect_mods::resolve_effect_mod_file(&self.data_dir, mod_id, rel_path)
    }

    pub fn list_theme_packs(&self) -> Vec<theme_packs::ThemePackInfo> {
        theme_packs::list_theme_packs(&self.data_dir)
    }

    pub fn list_theme_packs_public(&self) -> Vec<theme_packs::ThemePackInfo> {
        theme_packs::list_theme_packs_public_redacted(&self.data_dir)
    }

    pub fn inspect_theme_pack_zip(&self, zip_bytes: &[u8]) -> Result<theme_packs::ThemePackInfo> {
        theme_packs::inspect_theme_pack_zip_bytes(zip_bytes)
    }

    pub fn import_theme_pack_zip(&self, zip_bytes: &[u8]) -> Result<theme_packs::ThemePackInfo> {
        let info = theme_packs::import_theme_pack_zip_bytes(&self.data_dir, zip_bytes)?;
        let cfg = self.state.read().config.clone();
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(info)
    }

    pub fn import_theme_pack_dir(
        &self,
        source_dir: &std::path::Path,
    ) -> Result<theme_packs::ThemePackInfo> {
        let info = theme_packs::import_or_reload_theme_pack_dir(&self.data_dir, source_dir)?;
        let cfg = self.state.read().config.clone();
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(info)
    }

    pub fn reload_dev_theme_pack(&self, id: &str) -> Result<theme_packs::ThemePackInfo> {
        let info = theme_packs::reload_dev_theme_pack(&self.data_dir, id)?;
        let cfg = self.state.read().config.clone();
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(info)
    }

    pub fn export_installed_theme_pack_zip(&self, id: &str) -> Result<PathBuf> {
        theme_packs::export_installed_theme_pack_zip(&self.data_dir, id)
    }

    pub fn toggle_theme_pack(&self, id: &str, enabled: bool) -> Result<theme_packs::ThemePackInfo> {
        let info = theme_packs::set_theme_pack_enabled(&self.data_dir, id, enabled)?;
        if !enabled {
            let safe_base =
                theme_packs::safe_fallback_builtin_suite(&info.base_suite, &info.polarity);
            self.fallback_disabled_theme_pack(id, &safe_base);
            return Ok(info);
        }
        let cfg = self.state.read().config.clone();
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        Ok(info)
    }

    pub fn delete_theme_pack(&self, id: &str) -> Result<()> {
        let fallback_base = theme_packs::delete_theme_pack(&self.data_dir, id)?
            .unwrap_or_else(|| "nocturne".to_string());
        self.fallback_disabled_theme_pack(id, &fallback_base);
        Ok(())
    }

    fn fallback_disabled_theme_pack(&self, id: &str, fallback_suite: &str) {
        let ext_id = format!("ext:{id}");
        let mut cfg = self.state.read().config.clone();
        let mut changed = false;
        if cfg.overlay.theme.eq_ignore_ascii_case(&ext_id) {
            cfg.overlay.theme = fallback_suite.to_string();
            changed = true;
        }
        if cfg.overlay.lyrics.theme.eq_ignore_ascii_case(&ext_id) {
            cfg.overlay.lyrics.theme = fallback_suite.to_string();
            changed = true;
        }
        if cfg.danmaku.theme.eq_ignore_ascii_case(&ext_id) {
            cfg.danmaku.theme = fallback_suite.to_string();
            changed = true;
        }
        if changed {
            let _ = self.update_config(cfg);
        } else {
            self.events.publish(EngineEvent::ConfigUpdated(cfg));
        }
    }

    pub fn resolve_theme_pack_file(
        &self,
        pack_id: &str,
        rel_path: &str,
    ) -> Result<(PathBuf, &'static str)> {
        theme_packs::resolve_theme_pack_file(&self.data_dir, pack_id, rel_path)
    }

    pub fn request_focus_main_window(&self) {
        self.events.publish(EngineEvent::FocusMainWindow);
    }


    /// Lightweight setter for global lyric lead/lag offset (used by desktop teleprompter so it
    /// never submits a full redacted `AppConfig` blob back through IPC).
    pub fn set_lyric_offset_ms(&self, offset_ms: i32) -> Result<i32> {
        let clamped = offset_ms.clamp(-2000, 2000);
        // Write-before-memory OUTSIDE `self.state.write()` so disk I/O never stalls EngineState.
        let mut candidate = self.state.read().config.clone();
        candidate.lyric_offset_ms = clamped;
        self.storage.save_config(&candidate)?;
        let updated_cfg = {
            let mut st = self.state.write();
            st.config.lyric_offset_ms = clamped;
            st.config.clone()
        };
        self.events.publish(EngineEvent::ConfigUpdated(updated_cfg));
        self.reconcile_stage_router(true);
        Ok(clamped)
    }


    pub fn list_system_fonts(&self) -> Vec<String> {
        fonts::list_system_fonts()
    }

    fn resolve_and_save_obs_ws(
        &self,
        host: Option<String>,
        port: Option<u16>,
        password: Option<String>,
    ) -> (String, u16, String, AppConfig) {
        let (host_out, port_out, pw_out, cfg_out, changed) = {
            let mut st = self.state.write();
            let mut changed = false;
            if let Some(h) = host {
                let trimmed = h.trim().to_string();
                let final_h = if trimmed.is_empty() {
                    "127.0.0.1".to_string()
                } else {
                    trimmed
                };
                if st.config.obs_ws.host != final_h {
                    st.config.obs_ws.host = final_h;
                    changed = true;
                }
            }
            if let Some(p) = port {
                if p > 0 && st.config.obs_ws.port != p {
                    st.config.obs_ws.port = p;
                    changed = true;
                }
            }
            if let Some(pw) = password {
                if pw != config::REDACTED_OBS_PASSWORD && st.config.obs_ws.password != pw {
                    st.config.obs_ws.password = pw;
                    changed = true;
                }
            }
            (
                st.config.obs_ws.host.clone(),
                st.config.obs_ws.port,
                st.config.obs_ws.password.clone(),
                st.config.clone(),
                changed,
            )
        };
        if changed {
            self.storage.enqueue_save_config(cfg_out.clone());
        }
        (host_out, port_out, pw_out, cfg_out)
    }

    pub async fn probe_obs(
        &self,
        host: Option<String>,
        port: Option<u16>,
        password: Option<String>,
    ) -> obs::ObsProbeStatus {
        let (h, p, pw, cfg) = self.resolve_and_save_obs_ws(host, port, password);
        let status = obs::probe_obs_status(&h, p, &pw).await;
        self.events.publish(EngineEvent::ConfigUpdated(cfg));
        status
    }

    pub async fn inject_obs_sources(
        &self,
        scene_name: Option<String>,
        widgets: Vec<String>,
        host: Option<String>,
        port: Option<u16>,
        password: Option<String>,
        source: Option<String>,
    ) -> Result<obs::ObsInjectResult> {
        let (h, p, pw, mut cfg) = self.resolve_and_save_obs_ws(host, port, password);
        cfg.server_port = self.runtime_port();
        let res = obs::inject_firefly_sources(
            &cfg,
            &h,
            p,
            &pw,
            scene_name.as_deref(),
            &widgets,
            source.as_deref(),
        )
        .await?;
        self.emit_toast("success", "OBS 源已一键加入", res.message.clone());
        self.publish_full_snapshot();
        Ok(res)
    }

    pub async fn refresh_obs_sources(
        &self,
        host: Option<String>,
        port: Option<u16>,
        password: Option<String>,
    ) -> Result<Vec<String>> {
        let (h, p, pw, _cfg) = self.resolve_and_save_obs_ws(host, port, password);
        let list = obs::refresh_firefly_sources(self.runtime_port(), &h, p, &pw).await?;
        if list.is_empty() {
            self.emit_toast(
                "info",
                "未在 OBS 中找到萤幕浏览器源",
                "可点击「一键自动添加到 OBS」直接创建",
            );
        } else {
            self.emit_toast(
                "success",
                "已刷新 OBS 源缓存",
                format!("共刷新 {} 个源：{}", list.len(), list.join("、")),
            );
        }
        Ok(list)
    }

    pub fn list_audio_devices(&self) -> Vec<AudioDeviceInfo> {
        player::list_audio_output_devices()
    }

    pub fn set_audio_output_device(&self, device_name: Option<String>) {
        let normalized = device_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let updated_cfg = {
            let mut st = self.state.write();
            st.config.audio_output_device = normalized.clone();
            st.config.clone()
        };
        self.storage.enqueue_save_config(updated_cfg.clone());
        self.audio.set_output_device(normalized.clone());
        self.emit_toast(
            "info",
            "音频输出设备已切换",
            normalized.unwrap_or_else(|| "跟随系统默认输出设备".into()),
        );
        self.events.publish(EngineEvent::ConfigUpdated(updated_cfg));
    }


    /// Lightweight clone of current `AppConfig` without building a full `StageSnapshot`.
    pub fn config(&self) -> AppConfig {
        self.state.read().config.clone()
    }

    /// Atomically mutate the authoritative in-memory `AppConfig` under the state write lock
    /// (preventing stale-snapshot RMW overwrites from async hotkeys/tasks) and persist via the
    /// sequence-checked SQLite single-writer queue.
    pub fn mutate_config<F>(&self, mutate: F) -> Result<AppConfig>
    where
        F: FnOnce(&mut AppConfig),
    {
        let (seq, updated_cfg) = {
            let mut st = self.state.write();
            mutate(&mut st.config);
            st.config.sanitize();
            let seq = self.storage.bump_config_save_seq();
            (seq, st.config.clone())
        };
        let _ = self.storage.save_config_if_seq(seq, &updated_cfg)?;
        self.events
            .publish(EngineEvent::ConfigUpdated(updated_cfg.clone()));
        Ok(updated_cfg)
    }

    pub fn update_config(&self, mut new_cfg: AppConfig) -> Result<()> {
        new_cfg.sanitize();
        let (
            local_dirs_changed,
            device_changed,
            loudness_changed,
            backend_changed,
            prev_auto_mode,
            prev_manual_only,
        ) = {
            let st = self.state.read();
            // Restore redacted secrets and synchronize auto_play_mode BEFORE persisting
            new_cfg.restore_redacted_secrets(&st.config);
            new_cfg.sanitize();
            (
                st.config.local_music_dirs != new_cfg.local_music_dirs,
                st.config.audio_output_device != new_cfg.audio_output_device,
                st.config.loudness != new_cfg.loudness,
                st.config.audio_backend != new_cfg.audio_backend
                    || st.config.mpv_path != new_cfg.mpv_path
                    || st.config.mpv_extra_args != new_cfg.mpv_extra_args,
                st.config.diange.auto_play_mode,
                st.config.diange.manual_only_mode,
            )
        };

        // Keep `auto_play_mode` and legacy `manual_only_mode` cleanly synchronized
        if new_cfg.diange.auto_play_mode != prev_auto_mode {
            new_cfg.diange.manual_only_mode =
                new_cfg.diange.auto_play_mode == AutoPlayMode::ManualAll;
        } else if new_cfg.diange.manual_only_mode != prev_manual_only {
            new_cfg.diange.auto_play_mode = if new_cfg.diange.manual_only_mode {
                AutoPlayMode::ManualAll
            } else {
                AutoPlayMode::AutoAll
            };
        } else {
            new_cfg.diange.manual_only_mode =
                new_cfg.diange.auto_play_mode == AutoPlayMode::ManualAll;
        }

        // Persist to SQLite BEFORE committing in-memory config & audio side effects so a disk
        // failure never leaves memory diverged from storage.
        self.storage.save_config(&new_cfg)?;

        if local_dirs_changed {
            let local_dirs: Vec<PathBuf> = new_cfg
                .local_music_dirs
                .iter()
                .map(PathBuf::from)
                .collect();
            let reg = Arc::clone(&self.registry);
            std::thread::spawn(move || {
                reg.register(Arc::new(
                    firefly_miaosic::providers::local::LocalProvider::new(local_dirs),
                ));
            });
        }

        let vol = if new_cfg.muted { 0.0 } else { new_cfg.volume };
        self.audio.set_volume(vol);

        if backend_changed {
            match self.audio.configure_backend(
                new_cfg.audio_backend,
                new_cfg.mpv_path.clone(),
                new_cfg.mpv_extra_args.clone(),
                new_cfg.audio_output_device.clone(),
                new_cfg.loudness,
            ) {
                Ok(active) => {
                    if new_cfg.audio_backend != active {
                        new_cfg.audio_backend = active;
                        self.storage.enqueue_save_config(new_cfg.clone());
                    }
                    self.emit_toast(
                        "success",
                        "音频后端已切换",
                        match active {
                            config::AudioBackendKind::NativeRodio => "已切换至 Rust 原生音频引擎 (rodio + EBU R128)",
                            config::AudioBackendKind::MpvIpc => "已切换至外部 mpv IPC 音频引擎 (含 loudnorm)",
                        },
                    );
                }
                Err(err) => {
                    new_cfg.audio_backend = config::AudioBackendKind::NativeRodio;
                    self.storage.enqueue_save_config(new_cfg.clone());
                    self.emit_toast(
                        "warning",
                        "mpv 后端启动失败，已回退原生内核",
                        err.to_string(),
                    );
                }
            }
        }

        if device_changed {
            self.audio
                .set_output_device(new_cfg.audio_output_device.clone());
        }
        if loudness_changed {
            self.audio.update_loudness(new_cfg.loudness);
        }

        let lyric_plane_changed = {
            let mut st = self.state.write();
            // Re-restore in case secrets changed concurrently while saving
            new_cfg.restore_redacted_secrets(&st.config);
            new_cfg.sanitize();

            // If audio backend was hot-switched while an AudioOnly track was active, reset to Idle
            // cleanly instead of leaving a ghost `Playing` state with silent audio.
            if backend_changed
                && st
                    .now_playing
                    .as_ref()
                    .is_some_and(|np| np.effective_mode == PlaybackMode::AudioOnly)
            {
                st.play_generation = st.play_generation.wrapping_add(1);
                st.status = PlayerStatus::Idle;
                st.pending_pause_on_start = false;
                st.now_playing = None;
                st.position_sample_instant = None;
                self.spectrum.reset_silence();
            }

            let plane_changed = st.config.spout.composite_options.lyric_auto_plane_rule
                != new_cfg.spout.composite_options.lyric_auto_plane_rule
                || st.config.spout.composite_options.plane_assignments.effect_lyrics
                    != new_cfg.spout.composite_options.plane_assignments.effect_lyrics
                || st.config.spout.composite_options.plane_assignments.lyrics
                    != new_cfg.spout.composite_options.plane_assignments.lyrics;
            if plane_changed {
                st.lyric_plane_override = None;
            }

            st.config = new_cfg.clone();
            plane_changed
        };
        self.chat_feed.update_config(new_cfg.danmaku.clone());
        if let Some(mgr) = self.capture_manager.lock().as_ref() {
            mgr.update_settings(CaptureRuntimeSettings {
                enabled: new_cfg.capture.enabled,
                wesing_enabled: new_cfg.capture.wesing_enabled,
                gsmtc_enabled: new_cfg.capture.gsmtc_enabled,
                gsmtc_ignore_browsers: new_cfg.capture.gsmtc_ignore_browsers,
                gsmtc_ignored_apps: new_cfg.capture.gsmtc_ignored_apps.clone(),
            });
        }
        self.persist_queue();
        self.reconcile_stage_router(false);
        if backend_changed {
            // Backend hot-switch resets pitch capability and active audio track -> full snapshot needed.
            self.publish_full_snapshot();
        } else {
            self.events.publish(EngineEvent::ConfigUpdated(new_cfg.clone()));
            if lyric_plane_changed {
                let (effective_plane, overridden) = {
                    let st = self.state.read();
                    let active_src = self
                        .stage_router
                        .lock()
                        .active_source_kind(chrono::Utc::now().timestamp_millis(), &st.config.capture);
                    self.compute_effective_lyric_plane_for(
                        &st.config.spout.composite_options,
                        st.lyric_plane_override,
                        st.now_playing.as_ref(),
                        active_src,
                    )
                };
                self.events.publish(EngineEvent::StageLyricPlaneChanged {
                    effective_plane,
                    overridden,
                });
            }
            if new_cfg.textinfo.enabled {
                let (np, q) = {
                    let st = self.state.read();
                    (st.now_playing.clone(), st.queue.clone())
                };
                crate::plugins::textinfo::write_text_info(&new_cfg.textinfo, np.as_ref(), &q);
            }
        }
        self.loopback_wake.notify_one();
        Ok(())
    }

    pub fn probe_mpv(&self, path: Option<&str>) -> MpvProbeResult {
        let target = path
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| self.state.read().config.mpv_path.clone());
        mpv::probe_mpv(&target)
    }

    /// Export portable JSON backup containing config, saved playlists, and blacklist (secrets redacted).
    pub fn export_backup(&self) -> FireflyBackupBundle {
        let st = self.state.read();
        FireflyBackupBundle {
            format_version: 1,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            exported_at_ms: chrono::Utc::now().timestamp_millis(),
            config: st.config.redacted(),
            saved_playlists: st.saved_playlists.clone(),
            blacklist: st.blacklist.clone(),
        }
    }

    /// Restore config, saved playlists, and blacklist from a previously exported JSON backup.
    pub fn import_backup(&self, mut bundle: FireflyBackupBundle) -> Result<String> {
        let defaults = AppConfig::default();
        for (k, v) in defaults.diange.sources {
            bundle.config.diange.sources.entry(k).or_insert(v);
        }
        {
            let st = self.state.read();
            bundle.config.restore_redacted_secrets(&st.config);
        }
        bundle.config.sanitize();
        bundle.blacklist.retain(|b| !b.value.trim().is_empty());

        let (final_playlists, playlist_count) = {
            let st = self.state.read();
            let pls = if bundle.saved_playlists.is_empty() {
                st.saved_playlists.clone()
            } else {
                bundle.saved_playlists.clone()
            };
            if !pls.iter().any(|p| p.id == bundle.config.active_playlist_id) {
                if let Some(first) = pls.first() {
                    bundle.config.active_playlist_id = first.id.clone();
                }
            }
            let cnt = pls.len();
            (pls, cnt)
        };
        let blacklist_count = bundle.blacklist.len();

        // Persist playlists & blacklist to SQLite BEFORE committing in-memory state so a storage
        // error never leaves memory diverged from disk.
        self.storage.save_saved_playlists(&final_playlists)?;
        let active_items = final_playlists
            .iter()
            .find(|p| p.id == bundle.config.active_playlist_id)
            .or_else(|| final_playlists.first())
            .map(|p| p.items.clone())
            .unwrap_or_default();
        self.storage.save_idle_playlist(&active_items)?;
        self.storage.save_blacklist(&bundle.blacklist)?;

        let removed_room_ids: Vec<String> = {
            let mut st = self.state.write();
            st.saved_playlists = final_playlists;
            st.blacklist = bundle.blacklist;
            st.idle_cursor = 0;
            st.last_idle_index = None;

            // Collect removed or changed room slots so we disconnect their background WebSockets
            let mut to_disconnect = Vec::new();
            for old_prof in &st.config.saved_rooms {
                let kept_same = bundle
                    .config
                    .saved_rooms
                    .iter()
                    .any(|p| p.id == old_prof.id && p.target == old_prof.target);
                if !kept_same {
                    to_disconnect.push(old_prof.id.clone());
                }
            }
            for old_id in st.room_statuses.keys() {
                if !bundle.config.saved_rooms.iter().any(|p| p.id == *old_id)
                    && !to_disconnect.contains(old_id)
                {
                    to_disconnect.push(old_id.clone());
                }
            }

            // Sync room_statuses with restored saved_rooms so deleted rooms disappear and restored rooms appear.
            let mut next_statuses = HashMap::new();
            for prof in &bundle.config.saved_rooms {
                if !to_disconnect.contains(&prof.id) {
                    if let Some(existing) = st.room_statuses.get(&prof.id) {
                        next_statuses.insert(prof.id.clone(), existing.clone());
                        continue;
                    }
                }
                next_statuses.insert(
                    prof.id.clone(),
                    RoomStatusInfo {
                        id: prof.id.clone(),
                        label: prof.label.clone(),
                        kind: prof.target.kind_name().into(),
                        platform: prof.target.platform(),
                        room_id: prof.target.initial_room_id(),
                        display_room_id: prof.target.display_room_id(),
                        state: ConnectionState::Disconnected,
                        message: Some("未连接".into()),
                    },
                );
            }
            st.room_statuses = next_statuses;
            let (rid, st_agg, msg_agg) = recompute_aggregate_room(&st.room_statuses);
            st.room_id = rid;
            st.room_state = st_agg;
            st.room_message = msg_agg;
            to_disconnect
        };
        if !removed_room_ids.is_empty() {
            let mut lr = self.liveroom.lock();
            for id in &removed_room_ids {
                lr.disconnect_slot(id);
            }
        }

        self.update_config(bundle.config)?;

        let summary = format!(
            "已恢复配置、{} 个歌单与 {} 条黑名单（已保留当前账号登录态）",
            playlist_count, blacklist_count
        );
        self.emit_toast("success", "备份恢复成功", summary.clone());
        Ok(summary)
    }

    fn publish_update_state(&self, res: UpdateCheckResult, full_snapshot: bool) {
        {
            self.state.write().last_update_check = Some(res.clone());
        }
        self.events.publish(EngineEvent::UpdateChecked(res));
        if full_snapshot {
            self.publish_full_snapshot();
        }
    }

    pub async fn check_for_updates(&self) -> UpdateCheckResult {
        let res = self
            .updater
            .check(|state| self.publish_update_state(state, false))
            .await;
        self.publish_update_state(res.clone(), true);
        res
    }

    pub async fn download_update(&self) -> Result<UpdateCheckResult, String> {
        let res = self
            .updater
            .download(|state| self.publish_update_state(state, false))
            .await;
        match res {
            Ok(state) => {
                self.publish_update_state(state.clone(), true);
                if state.stage == "ready" {
                    self.emit_toast(
                        "success",
                        "新版本安装包已就绪",
                        "已完成 SHA-256 完整性校验，点击更新弹窗即可一键安装",
                    );
                }
                Ok(state)
            }
            Err(err) => {
                let latest = self.updater.current_result();
                self.publish_update_state(latest, true);
                Err(err)
            }
        }
    }

    pub fn cancel_update_download(&self) -> bool {
        self.updater.cancel_download()
    }

    pub fn prepare_verified_installer_path(&self) -> Result<PathBuf, String> {
        self.updater
            .prepare_verified_installer_path(|state| self.publish_update_state(state, true))
    }

}
