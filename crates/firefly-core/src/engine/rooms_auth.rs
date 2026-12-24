//! Multi-room live connection management and music provider authentication
//! (QR login, Cookie management, session persistence).

use super::{ordered_room_statuses, recompute_aggregate_room};
use crate::FireflyEngine;
use anyhow::{anyhow, Result};
use firefly_liveroom::{
    ConnectionState, DouyinCollectorDiagnostics, DouyinWebviewDriver, LivePlatform,
    RoomConnectionKind, RoomStatusInfo, SavedRoomProfile,
};
use firefly_miaosic::{ProviderAuthStatus, QrLoginPollResult, QrLoginSession, QrLoginStatus};
use std::collections::HashSet;
use std::sync::Arc;
use uuid::Uuid;

impl FireflyEngine {
    /// Connect & persist a room profile (Direct WSS or OpenBLive), supporting concurrent multi-room mounting!
    pub fn connect_room_profile(&self, mut profile: SavedRoomProfile) {
        if profile.id.trim().is_empty() {
            profile.id = Uuid::new_v4().simple().to_string();
        }
        if profile.label.trim().is_empty() {
            profile.label = match &profile.target {
                RoomConnectionKind::BilibiliDirect { room_id, .. } => format!("房间 {room_id}"),
                RoomConnectionKind::BilibiliOpenLive { .. } => "OpenBLive 官方身份码".into(),
                RoomConnectionKind::DouyinWebview { web_rid, .. } => format!("抖音 {web_rid}"),
                RoomConnectionKind::DouyinRelay { web_rid, .. } => web_rid
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .map(|r| format!("抖音转发 {r}"))
                    .unwrap_or_else(|| "抖音本地转发".into()),
            };
        }
        let default_cookie = self
            .registry
            .get("bilibili-video")
            .and_then(|p| p.save_session());

        let (updated_cfg, next_room_id, rooms_list) = {
            let mut st = self.state.write();
            // P0 security/integrity guard: if a browser/LAN client echoes redacted credentials
            // (e.g. clicking "重连" on an OpenBLive or custom-cookie room), restore the real stored
            // credentials instead of overwriting SQLite with `REDACTED_OBS_PASSWORD`!
            let mut tmp_cfg = st.config.clone();
            tmp_cfg.saved_rooms = vec![profile.clone()];
            tmp_cfg.restore_redacted_secrets(&st.config);
            if let Some(restored) = tmp_cfg.saved_rooms.pop() {
                profile = restored;
            }

            if let Some(existing) = st.config.saved_rooms.iter_mut().find(|r| r.id == profile.id) {
                *existing = profile.clone();
            } else {
                st.config.saved_rooms.push(profile.clone());
            }
            if let RoomConnectionKind::BilibiliDirect { room_id, .. } = &profile.target {
                st.config.room_id = Some(*room_id);
            }

            st.room_statuses.insert(
                profile.id.clone(),
                RoomStatusInfo {
                    id: profile.id.clone(),
                    label: profile.label.clone(),
                    kind: profile.target.kind_name().into(),
                    platform: profile.target.platform(),
                    room_id: profile.target.initial_room_id(),
                    display_room_id: profile.target.display_room_id(),
                    state: ConnectionState::Connecting,
                    message: Some("正在建立连接...".into()),
                },
            );
            let (rid, st_agg, msg_agg) = recompute_aggregate_room(&st.room_statuses);
            st.room_id = rid;
            st.room_state = st_agg;
            st.room_message = msg_agg;
            let list = ordered_room_statuses(&st.config.saved_rooms, &st.room_statuses);
            (st.config.clone(), rid, list)
        };
        // Slot-aware coexistence sync (NEVER wipes other active platform when adding/reconnecting a room!)
        self.chat_feed.sync_active_slots(&rooms_list);
        if profile.target.platform() == LivePlatform::Bilibili {
            if let Some(rid) = next_room_id {
                self.official_fx
                    .catalog()
                    .spawn_background_refresh(&self.rt_handle, rid, false);
                self.official_fx.spawn_prewarm_guards(&self.rt_handle);
            }
        }
        self.storage.enqueue_save_config(updated_cfg);

        self.liveroom
            .lock()
            .connect_slot(profile.id, profile.target, default_cookie);
        self.publish_full_snapshot();
    }

    pub fn disconnect_room_slot(&self, slot_id: &str) {
        self.liveroom.lock().disconnect_slot(slot_id);
        let rooms_list = {
            let mut st = self.state.write();
            if let Some(entry) = st.room_statuses.get_mut(slot_id) {
                entry.state = ConnectionState::Disconnected;
                entry.message = Some("已断开连接".into());
            }
            let (rid, st_agg, msg_agg) = recompute_aggregate_room(&st.room_statuses);
            st.room_id = rid;
            st.room_state = st_agg;
            st.room_message = msg_agg;
            ordered_room_statuses(&st.config.saved_rooms, &st.room_statuses)
        };
        self.chat_feed.sync_active_slots(&rooms_list);
        self.publish_full_snapshot();
    }

    pub fn remove_room_profile(&self, slot_id: &str) {
        self.liveroom.lock().disconnect_slot(slot_id);
        let (updated_cfg, next_room_id, rooms_list) = {
            let mut st = self.state.write();
            st.config.saved_rooms.retain(|r| r.id != slot_id);
            st.room_statuses.remove(slot_id);
            let (rid, st_agg, msg_agg) = recompute_aggregate_room(&st.room_statuses);
            st.room_id = rid;
            st.room_state = st_agg;
            st.room_message = msg_agg;
            let list = ordered_room_statuses(&st.config.saved_rooms, &st.room_statuses);
            (st.config.clone(), rid, list)
        };
        self.chat_feed.sync_active_slots(&rooms_list);
        if rooms_list
            .iter()
            .any(|r| r.platform == LivePlatform::Bilibili && r.state != ConnectionState::Disconnected)
        {
            if let Some(rid) = next_room_id {
                self.official_fx
                    .catalog()
                    .spawn_background_refresh(&self.rt_handle, rid, false);
                self.official_fx.spawn_prewarm_guards(&self.rt_handle);
            }
        }
        self.storage.enqueue_save_config(updated_cfg);
        self.publish_full_snapshot();
    }

    pub fn connect_room(&self, room_id: u64, cookie_override: Option<String>) {
        let auto_connect = self.state.read().config.auto_connect_room;
        self.connect_room_profile(SavedRoomProfile {
            id: "primary".into(),
            label: format!("主直播间 {room_id}"),
            auto_connect,
            target: RoomConnectionKind::BilibiliDirect {
                room_id,
                cookie_override,
            },
        });
    }

    pub fn disconnect_room(&self) {
        self.liveroom.lock().disconnect_all();
        {
            let mut st = self.state.write();
            for entry in st.room_statuses.values_mut() {
                entry.state = ConnectionState::Disconnected;
                entry.message = Some("已断开连接".into());
            }
            st.room_state = ConnectionState::Disconnected;
            st.room_message = Some("已断开全部直播间".into());
        }
        self.publish_full_snapshot();
    }

    pub fn set_douyin_webview_driver(&self, driver: Arc<dyn DouyinWebviewDriver>) {
        self.liveroom.lock().set_douyin_webview_driver(driver);
        // Auto-connect any saved DouyinWebview profiles that were deferred during startup
        let deferred_douyin: Vec<SavedRoomProfile> = {
            let st = self.state.read();
            st.config
                .saved_rooms
                .iter()
                .filter(|r| {
                    r.auto_connect && matches!(r.target, RoomConnectionKind::DouyinWebview { .. })
                })
                .cloned()
                .collect()
        };
        for prof in deferred_douyin {
            self.connect_room_profile(prof);
        }
    }

    pub async fn replay_douyin_jsonl(&self, path: std::path::PathBuf, speed: f64) -> Result<usize> {
        let records = firefly_liveroom::douyin::relay_and_recorder::load_jsonl_records(&path)
            .map_err(|e| anyhow!(e))?;
        let mut prev_ts: Option<i64> = None;
        let mut count = 0usize;
        for rec in records {
            if speed > 0.0 {
                if let Some(prev) = prev_ts {
                    let delta_ms = (rec.recorded_at_ms - prev).clamp(0, 5_000);
                    let sleep_ms = ((delta_ms as f64) / speed).round() as u64;
                    if sleep_ms > 0 {
                        tokio::time::sleep(std::time::Duration::from_millis(sleep_ms)).await;
                    }
                }
            }
            prev_ts = Some(rec.recorded_at_ms);
            self.liveroom.lock().inject_event(rec.event);
            count += 1;
        }
        Ok(count)
    }

    pub fn show_douyin_companion_window(&self, slot_id: Option<&str>) -> Result<()> {
        self.liveroom
            .lock()
            .show_douyin_companion_window(slot_id)
            .map_err(|e| anyhow!(e))
    }

    pub fn hide_douyin_companion_window(&self, slot_id: Option<&str>) -> Result<()> {
        self.liveroom
            .lock()
            .hide_douyin_companion_window(slot_id)
            .map_err(|e| anyhow!(e))
    }

    pub fn set_douyin_recording_path(
        &self,
        slot_id: Option<&str>,
        path: Option<std::path::PathBuf>,
    ) -> Result<()> {
        self.liveroom
            .lock()
            .set_douyin_recording_path(slot_id, path)
            .map_err(|e| anyhow!(e))
    }

    pub fn douyin_diagnostics(&self, slot_id: Option<&str>) -> Vec<DouyinCollectorDiagnostics> {
        self.liveroom.lock().douyin_diagnostics(slot_id)
    }


    // ---- Provider auth / QR login / Cookie management ----

    pub async fn auth_statuses(&self) -> Vec<ProviderAuthStatus> {
        self.registry.list_auth_statuses().await
    }

    pub async fn qr_login_start(&self, provider: &str) -> Result<QrLoginSession> {
        self.qr_login_start_channel(provider, None).await
    }

    pub async fn qr_login_start_channel(
        &self,
        provider: &str,
        channel: Option<&str>,
    ) -> Result<QrLoginSession> {
        let p = self
            .registry
            .get(provider)
            .ok_or_else(|| anyhow!("未知音源: {provider}"))?;
        p.qr_login_start_channel(channel)
            .await
            .map_err(|e| anyhow!(e))
    }

    pub async fn qr_login_poll(self: &Arc<Self>, session: &QrLoginSession) -> Result<QrLoginPollResult> {
        let p = self
            .registry
            .get(&session.provider)
            .ok_or_else(|| anyhow!("未知音源: {}", session.provider))?;
        let res = p.qr_login_poll(session).await.map_err(|e| anyhow!(e))?;
        if res.status == QrLoginStatus::Success {
            self.persist_sessions();
            if session.provider == "bilibili-video" {
                self.refresh_bilibili_direct_rooms();
            } else if session.provider == "netease" {
                let eng = Arc::clone(self);
                self.rt_handle.spawn(async move {
                    let _ = eng.sync_netease_daily_recommend(true).await;
                });
            }
            self.emit_toast(
                "success",
                format!("{} 登录成功", p.display_name()),
                res.nickname.clone().unwrap_or_default(),
            );
        }
        Ok(res)
    }

    pub async fn set_provider_cookie(self: &Arc<Self>, provider: &str, cookie: &str) -> Result<ProviderAuthStatus> {
        let p = self
            .registry
            .get(provider)
            .ok_or_else(|| anyhow!("未知音源: {provider}"))?;
        p.set_cookie(cookie).await.map_err(|e| anyhow!(e))?;
        self.persist_sessions();
        if provider == "bilibili-video" {
            self.refresh_bilibili_direct_rooms();
        } else if provider == "netease" {
            let eng = Arc::clone(self);
            self.rt_handle.spawn(async move {
                let _ = eng.sync_netease_daily_recommend(true).await;
            });
        }
        Ok(p.auth_status().await)
    }

    /// Reconnect active BilibiliDirect rooms (without explicit cookie_override) so they immediately
    /// upgrade to authenticated full danmaku reception after Bilibili QR login / cookie update.
    pub(crate) fn refresh_bilibili_direct_rooms(&self) {
        let default_cookie = self
            .registry
            .get("bilibili-video")
            .and_then(|p| p.save_session());
        let active_ids: HashSet<String> = self
            .liveroom
            .lock()
            .active_slot_ids()
            .into_iter()
            .collect();
        if active_ids.is_empty() {
            return;
        }
        let targets: Vec<(String, RoomConnectionKind)> = {
            let st = self.state.read();
            st.config
                .saved_rooms
                .iter()
                .filter(|r| active_ids.contains(&r.id))
                .filter(|r| match &r.target {
                    RoomConnectionKind::BilibiliDirect {
                        cookie_override, ..
                    } => cookie_override
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .is_none(),
                    _ => false,
                })
                .map(|r| (r.id.clone(), r.target.clone()))
                .collect()
        };
        if targets.is_empty() {
            return;
        }
        let mut mgr = self.liveroom.lock();
        for (slot_id, kind) in targets {
            tracing::info!(%slot_id, "Reconnecting Bilibili live room with newly authenticated cookie");
            mgr.connect_slot(slot_id, kind, default_cookie.clone());
        }
    }

    pub async fn logout_provider(&self, provider: &str) -> Result<()> {
        let p = self
            .registry
            .get(provider)
            .ok_or_else(|| anyhow!("未知音源: {provider}"))?;
        p.logout().await.map_err(|e| anyhow!(e))?;
        self.persist_sessions();
        Ok(())
    }
}
