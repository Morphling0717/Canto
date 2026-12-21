//! Music search, manual enqueue, pending queue management, saved playlists,
//! NetEase daily sync, local library scanning, and blacklist CRUD.

use super::{reserve_play_slot, save_paused_album_if_playing};
use crate::config::{AutoPlayMode, PlayOrderMode};
use crate::event::EngineEvent;
use crate::model::{
    BlacklistEntry, BlacklistKind, PlaybackMode, PlayerStatus, QueueItem, RequestPriority,
    SavedPlaylist,
};
use crate::plugins::diange;
use crate::FireflyEngine;
use anyhow::{anyhow, Result};
use firefly_liveroom::LiveUser;
use firefly_miaosic::{MediaInfo, MediaKind};
use std::path::PathBuf;
use std::sync::Arc;
use uuid::Uuid;

impl FireflyEngine {
    pub async fn search(
        &self,
        provider: &str,
        keyword: &str,
        page: usize,
        size: usize,
    ) -> Result<Vec<MediaInfo>> {
        // Also support pasting BV / URL / song ID directly into search box!
        let providers = if provider == "all" {
            self.registry.list_names()
        } else {
            vec![provider.to_string()]
        };

        if let Some(meta) = self.registry.resolve_media_across(&providers, keyword).await {
            if let Ok(info) = self.registry.get_media_info(&meta).await {
                return Ok(vec![info]);
            }
        }

        if provider == "all" {
            let targets = ["netease", "qq", "kuwo", "kugou", "migu", "bilibili-video", "local"];
            let mut set = tokio::task::JoinSet::new();
            for (idx, p) in targets.into_iter().enumerate() {
                let reg = Arc::clone(&self.registry);
                let kw = keyword.to_string();
                set.spawn(async move {
                    // 6s per-source timeout so one stalled upstream API never blocks multi-source search.
                    let items = tokio::time::timeout(
                        std::time::Duration::from_secs(6),
                        reg.search(p, &kw, page, 4),
                    )
                    .await
                    .ok()
                    .and_then(|r| r.ok())
                    .unwrap_or_default();
                    (idx, items)
                });
            }
            let mut buckets: Vec<(usize, Vec<MediaInfo>)> = Vec::new();
            while let Some(Ok(res)) = set.join_next().await {
                buckets.push(res);
            }
            buckets.sort_by_key(|(idx, _)| *idx);
            let merged: Vec<MediaInfo> = buckets.into_iter().flat_map(|(_, v)| v).collect();
            return Ok(merged);
        }

        self.registry
            .search(provider, keyword, page, size)
            .await
            .map_err(|e| anyhow!(e))
    }

    pub async fn enqueue_manual(
        self: &Arc<Self>,
        media: MediaInfo,
        mode: PlaybackMode,
        play_now: bool,
    ) -> Result<QueueItem> {
        let (item, reserved_slot) = self.enqueue_manual_prepare(media, mode, play_now);

        if let Some(slot) = reserved_slot {
            self.play_item_reserved(item.clone(), slot).await?;
        } else {
            self.persist_queue();
            self.publish_full_snapshot();
        }
        Ok(item)
    }

    /// Non-blocking manual enqueue for interactive Desktop/Mobile HTTP/Tauri callers:
    /// synchronously reserves the play slot (or appends to queue), publishes the `Loading`/queue
    /// snapshot immediately, and spawns stream/lyric/audio preparation off the request path (< 5ms).
    pub fn enqueue_manual_nowait(
        self: &Arc<Self>,
        media: MediaInfo,
        mode: PlaybackMode,
        play_now: bool,
    ) -> QueueItem {
        let (item, reserved_slot) = self.enqueue_manual_prepare(media, mode, play_now);
        if let Some(slot) = reserved_slot {
            self.begin_reserved_slot_nowait(item.clone(), slot);
        } else {
            self.persist_queue();
            self.publish_full_snapshot();
        }
        item
    }

    fn enqueue_manual_prepare(
        self: &Arc<Self>,
        media: MediaInfo,
        mode: PlaybackMode,
        play_now: bool,
    ) -> (QueueItem, Option<super::ReservedPlaySlot>) {
        let effective_requested = if media.media_kind == MediaKind::Video {
            mode
        } else {
            PlaybackMode::AudioOnly
        };
        let item = QueueItem::new(
            media,
            LiveUser::host(),
            effective_requested,
            RequestPriority::Host,
            false,
        );

        if play_now {
            self.stage_router.lock().notify_manual_internal_action();
        }
        let external_ducking = self.is_external_ducking_active();
        let reserved_slot = {
            let mut st = self.state.write();
            let auto_mode = st.config.diange.effective_auto_play_mode();
            let defer_auto = auto_mode == AutoPlayMode::ManualAll
                || (auto_mode == AutoPlayMode::AudioOnlyAuto
                    && effective_requested == PlaybackMode::VideoStage);
            let playing_album = matches!(st.status, PlayerStatus::Playing | PlayerStatus::Loading)
                && st
                    .now_playing
                    .as_ref()
                    .map(|np| np.item.is_album)
                    .unwrap_or(false);
            if play_now
                || (!external_ducking
                    && (st.status == PlayerStatus::Idle
                        || st.status == PlayerStatus::Error
                        || playing_album)
                    && !defer_auto)
            {
                if playing_album {
                    let _ = save_paused_album_if_playing(&mut st);
                }
                st.consecutive_play_errors = 0;
                Some(reserve_play_slot(&mut st, &item))
            } else {
                let sc_sort = st.config.diange.sc_sort_by_price;
                diange::insert_with_priority_and_sc(&mut st.queue, item.clone(), sc_sort);
                None
            }
        };
        // Ensure idle-triggered manual enqueue also clears any stale external suppression flag!
        if reserved_slot.is_some() && !play_now {
            self.stage_router.lock().notify_manual_internal_action();
        }
        (item, reserved_slot)
    }

    pub async fn import_playlist_to_idle(self: &Arc<Self>, uri: &str) -> Result<usize> {
        self.import_playlist_to(None, uri).await
    }

    /// Import a playlist URL into `playlist_id`, or create & activate a new named playlist when `None` / `"__new__"`.
    pub async fn import_playlist_to(
        self: &Arc<Self>,
        playlist_id: Option<&str>,
        uri: &str,
    ) -> Result<usize> {
        let trimmed_uri = uri.trim();
        let is_netease_daily = trimmed_uri.eq_ignore_ascii_case("netease://daily-recommend")
            || trimmed_uri
                .to_ascii_lowercase()
                .contains("discover/recommend/taste");
        if is_netease_daily && matches!(playlist_id, None | Some("") | Some("__new__")) {
            let cnt = self.sync_netease_daily_recommend(true).await?;
            self.set_active_playlist("netease_daily_recommend");
            return Ok(cnt);
        }

        let playlist = self
            .registry
            .match_and_fetch_playlist(trimmed_uri)
            .await
            .map_err(|e| anyhow!(e))?;
        let count = playlist.medias.len();
        if count == 0 {
            return Err(anyhow!(
                "未能从该歌单获取到曲目（可能为私密歌单、空歌单或需要登录对应平台账号）"
            ));
        }
        let stored_uri = firefly_miaosic::extract_first_http_url(trimmed_uri)
            .unwrap_or_else(|| trimmed_uri.to_string());
        let new_items: Vec<QueueItem> = playlist
            .medias
            .into_iter()
            .map(|media| {
                QueueItem::new(
                    media,
                    LiveUser::system(),
                    PlaybackMode::AudioOnly,
                    RequestPriority::Normal,
                    true,
                )
            })
            .collect();

        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let now_ms = chrono::Utc::now().timestamp_millis();

        let cfg_to_save = {
            let mut st = self.state.write();
            let create_new = matches!(playlist_id, None | Some("") | Some("__new__"));
            if create_new {
                let new_id = Uuid::new_v4().simple().to_string();
                let mut sp = SavedPlaylist::new(new_id.clone(), playlist.title.clone(), new_items);
                sp.source_uri = Some(stored_uri);
                sp.auto_daily_sync = is_netease_daily;
                sp.last_synced_date = Some(today);
                sp.updated_at_ms = now_ms;
                st.saved_playlists.push(sp);
                st.config.active_playlist_id = new_id;
                st.idle_cursor = 0;
                st.last_idle_index = None;
                Some(st.config.clone())
            } else {
                let target_id = playlist_id
                    .unwrap_or(&st.config.active_playlist_id)
                    .to_string();
                if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == target_id) {
                    pl.items.extend(new_items);
                    if pl.source_uri.is_none() {
                        pl.source_uri = Some(stored_uri);
                    }
                    pl.last_synced_date = Some(today);
                    pl.updated_at_ms = now_ms;
                } else if let Some(first) = st.saved_playlists.first_mut() {
                    first.items.extend(new_items);
                    first.updated_at_ms = now_ms;
                }
                None
            }
        };
        if let Some(cfg) = cfg_to_save {
            self.storage.enqueue_save_config(cfg);
        }
        self.persist_playlists();
        self.emit_toast(
            "success",
            "导入歌单成功",
            format!("《{}》共导入 {count} 首曲目（已永久保存）", playlist.title),
        );
        self.publish_full_snapshot();
        Ok(count)
    }

    /// Auto-fetch or refresh NetEase Cloud Music's Daily Recommend playlist (`每日推荐`) when logged in.
    pub async fn sync_netease_daily_recommend(self: &Arc<Self>, force: bool) -> Result<usize> {
        const DAILY_ID: &str = "netease_daily_recommend";
        const DAILY_URI: &str = "netease://daily-recommend";

        let Some(netease) = self.registry.get("netease") else {
            return Ok(0);
        };
        let auth = netease.auth_status().await;
        if !auth.logged_in {
            return Ok(0);
        }

        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        if !force {
            let already_synced = {
                let st = self.state.read();
                st.saved_playlists.iter().any(|p| {
                    p.id == DAILY_ID
                        && p.last_synced_date.as_deref() == Some(today.as_str())
                        && !p.items.is_empty()
                })
            };
            if already_synced {
                return Ok(0);
            }
        }

        let playlist = self
            .registry
            .match_and_fetch_playlist(DAILY_URI)
            .await
            .map_err(|e| anyhow!(e))?;
        let count = playlist.medias.len();
        if count == 0 {
            return Ok(0);
        }

        let new_items: Vec<QueueItem> = playlist
            .medias
            .into_iter()
            .map(|media| {
                QueueItem::new(
                    media,
                    LiveUser::system(),
                    PlaybackMode::AudioOnly,
                    RequestPriority::Normal,
                    true,
                )
            })
            .collect();
        let now_ms = chrono::Utc::now().timestamp_millis();
        let display_name = format!("网易云每日推荐 ({today})");

        {
            let mut st = self.state.write();
            if let Some(existing) = st.saved_playlists.iter_mut().find(|p| p.id == DAILY_ID) {
                existing.name = display_name.clone();
                existing.items = new_items;
                existing.source_uri = Some(DAILY_URI.to_string());
                existing.auto_daily_sync = true;
                existing.last_synced_date = Some(today.clone());
                existing.updated_at_ms = now_ms;
            } else {
                let mut sp = SavedPlaylist::new(DAILY_ID, display_name.clone(), new_items);
                sp.source_uri = Some(DAILY_URI.to_string());
                sp.auto_daily_sync = true;
                sp.last_synced_date = Some(today.clone());
                sp.updated_at_ms = now_ms;
                // Place at index 0 if the default playlist is empty, otherwise right after index 0
                if st.saved_playlists.is_empty() || st.saved_playlists[0].items.is_empty() {
                    st.saved_playlists.insert(0, sp);
                } else {
                    st.saved_playlists.insert(1, sp);
                }
            }
        }
        self.persist_playlists();
        tracing::info!(count, %today, "Synced NetEase Daily Recommend playlist");
        if force {
            self.emit_toast(
                "success",
                "网易云每日推荐已更新",
                format!("{display_name} 共 {count} 首曲目"),
            );
        }
        self.publish_full_snapshot();
        Ok(count)
    }

    /// Re-fetch tracks for any saved playlist that has a saved `source_uri` (no need to re-paste URL).
    pub async fn refresh_playlist(self: &Arc<Self>, playlist_id: &str) -> Result<usize> {
        if playlist_id == "netease_daily_recommend" {
            return self.sync_netease_daily_recommend(true).await;
        }
        let (uri, name) = {
            let st = self.state.read();
            let pl = st
                .saved_playlists
                .iter()
                .find(|p| p.id == playlist_id)
                .ok_or_else(|| anyhow!("歌单不存在"))?;
            let uri = pl
                .source_uri
                .clone()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| anyhow!("该歌单为手动创建的本地歌单，无外部同步链接"))?;
            (uri, pl.name.clone())
        };

        let playlist = self
            .registry
            .match_and_fetch_playlist(&uri)
            .await
            .map_err(|e| anyhow!(e))?;
        let count = playlist.medias.len();
        if count == 0 {
            return Err(anyhow!(
                "刷新同步未获取到任何曲目（已保留原有歌单内容，请检查来源链接或登录状态）"
            ));
        }
        let new_items: Vec<QueueItem> = playlist
            .medias
            .into_iter()
            .map(|media| {
                QueueItem::new(
                    media,
                    LiveUser::system(),
                    PlaybackMode::AudioOnly,
                    RequestPriority::Normal,
                    true,
                )
            })
            .collect();
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let now_ms = chrono::Utc::now().timestamp_millis();

        {
            let mut st = self.state.write();
            if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == playlist_id) {
                pl.items = new_items;
                pl.last_synced_date = Some(today);
                pl.updated_at_ms = now_ms;
            }
        }
        self.persist_playlists();
        self.emit_toast("success", "歌单已刷新同步", format!("《{name}》共 {count} 首曲目"));
        self.publish_full_snapshot();
        Ok(count)
    }

    /// Play a specific track from a saved playlist immediately and set that playlist as active.
    pub async fn play_playlist_item(
        self: &Arc<Self>,
        playlist_id: &str,
        item_id: &str,
    ) -> Result<()> {
        let picked = self.pick_playlist_item_for_play(playlist_id, item_id)?;
        self.stage_router.lock().notify_manual_internal_action();
        self.play_item(picked).await
    }

    /// Non-blocking playlist item play for interactive Mobile/Desktop controls (< 5ms response).
    pub fn play_playlist_item_nowait(
        self: &Arc<Self>,
        playlist_id: &str,
        item_id: &str,
    ) -> Result<()> {
        let picked = self.pick_playlist_item_for_play(playlist_id, item_id)?;
        self.play_item_nowait(picked);
        Ok(())
    }

    fn pick_playlist_item_for_play(
        &self,
        playlist_id: &str,
        item_id: &str,
    ) -> Result<QueueItem> {
        let (item, updated_cfg) = {
            let mut st = self.state.write();
            let Some(pl_idx) = st.saved_playlists.iter().position(|p| p.id == playlist_id) else {
                return Err(anyhow!("歌单不存在"));
            };
            let Some(item_idx) = st.saved_playlists[pl_idx]
                .items
                .iter()
                .position(|i| i.id == item_id)
            else {
                return Err(anyhow!("歌单中未找到该曲目"));
            };
            st.config.active_playlist_id = playlist_id.to_string();
            let len = st.saved_playlists[pl_idx].items.len();
            st.idle_cursor = (item_idx + 1) % len.max(1);
            st.last_idle_index = Some(item_idx);
            let cfg_clone = st.config.clone();

            let source_pl_id = st.saved_playlists[pl_idx].id.clone();
            let source_item_id = st.saved_playlists[pl_idx].items[item_idx].id.clone();
            let mut item = st.saved_playlists[pl_idx].items[item_idx].clone();
            item.id = Uuid::new_v4().to_string();
            item.is_idle = true;
            item.source_playlist_id = Some(source_pl_id);
            item.source_playlist_item_id = Some(source_item_id);
            (item, cfg_clone)
        };
        self.storage.enqueue_save_config(updated_cfg);
        Ok(item)
    }

    pub fn create_playlist(&self, name: String) -> SavedPlaylist {
        let title = if name.trim().is_empty() {
            "新建歌单".to_string()
        } else {
            name.trim().to_string()
        };
        let pl = SavedPlaylist::new(Uuid::new_v4().simple().to_string(), title, Vec::new());
        let updated_cfg = {
            let mut st = self.state.write();
            st.saved_playlists.push(pl.clone());
            st.config.active_playlist_id = pl.id.clone();
            st.idle_cursor = 0;
            st.last_idle_index = None;
            st.config.clone()
        };
        self.storage.enqueue_save_config(updated_cfg);
        self.persist_playlists();
        self.publish_full_snapshot();
        pl
    }

    pub fn rename_playlist(&self, playlist_id: &str, name: String) {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return;
        }
        {
            let mut st = self.state.write();
            if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == playlist_id) {
                pl.name = trimmed.to_string();
            }
        }
        self.persist_playlists();
        self.publish_full_snapshot();
    }

    pub fn delete_playlist(&self, playlist_id: &str) {
        let cfg_to_save = {
            let mut st = self.state.write();
            if st.saved_playlists.len() <= 1 {
                // Keep at least one playlist; just clear it instead
                if let Some(only) = st.saved_playlists.first_mut() {
                    only.items.clear();
                }
                None
            } else {
                st.saved_playlists.retain(|p| p.id != playlist_id);
                if st.config.active_playlist_id == playlist_id {
                    if let Some(first) = st.saved_playlists.first() {
                        st.config.active_playlist_id = first.id.clone();
                        st.idle_cursor = 0;
                        st.last_idle_index = None;
                        Some(st.config.clone())
                    } else {
                        None
                    }
                } else {
                    None
                }
            }
        };
        if let Some(cfg) = cfg_to_save {
            self.storage.enqueue_save_config(cfg);
        }
        self.persist_playlists();
        self.publish_full_snapshot();
    }

    pub fn set_active_playlist(&self, playlist_id: &str) {
        let cfg_to_save = {
            let mut st = self.state.write();
            if st.saved_playlists.iter().any(|p| p.id == playlist_id) {
                st.config.active_playlist_id = playlist_id.to_string();
                st.idle_cursor = 0;
                st.last_idle_index = None;
                Some(st.config.clone())
            } else {
                None
            }
        };
        if let Some(cfg) = cfg_to_save {
            self.storage.enqueue_save_config(cfg);
        }
        self.publish_full_snapshot();
    }

    pub fn add_media_to_playlist(&self, playlist_id: Option<&str>, media: MediaInfo) {
        let item = QueueItem::new(
            media,
            LiveUser::system(),
            PlaybackMode::AudioOnly,
            RequestPriority::Normal,
            true,
        );
        let pl_name = {
            let mut st = self.state.write();
            let target_id = playlist_id
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| st.config.active_playlist_id.clone());
            if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == target_id) {
                pl.items.push(item.clone());
                Some(pl.name.clone())
            } else if let Some(first) = st.saved_playlists.first_mut() {
                first.items.push(item.clone());
                Some(first.name.clone())
            } else {
                None
            }
        };
        self.persist_playlists();
        if let Some(name) = pl_name {
            self.emit_toast("success", "已收藏到歌单", format!("《{}》→ {name}", item.media.title));
        }
        self.publish_full_snapshot();
    }

    pub fn set_play_order_mode(&self, mode: PlayOrderMode) {
        let updated_cfg = {
            let mut st = self.state.write();
            st.config.play_order_mode = mode;
            st.config.clone()
        };
        self.storage.enqueue_save_config(updated_cfg.clone());
        self.events.publish(crate::event::EngineEvent::ConfigUpdated(updated_cfg));
    }


    pub fn rescan_local_library(&self) -> usize {
        let local_dirs: Vec<PathBuf> = self
            .state
            .read()
            .config
            .local_music_dirs
            .iter()
            .map(PathBuf::from)
            .collect();
        let provider = Arc::new(firefly_miaosic::providers::local::LocalProvider::new(local_dirs));
        self.registry.register(provider);
        self.emit_toast("success", "本地曲库已重新扫描", "已完成配置目录的音频文件索引更新");
        self.state.read().config.local_music_dirs.len()
    }


    /// Manually play a specific item currently in the pending queue (removes it from queue & plays now).
    pub async fn play_queue_item(self: &Arc<Self>, item_id: &str) -> Result<()> {
        let picked = {
            let mut st = self.state.write();
            st.queue
                .iter()
                .position(|q| q.id == item_id)
                .map(|idx| st.queue.remove(idx))
        };
        if let Some(item) = picked {
            self.persist_queue();
            self.play_item(item).await?;
        }
        Ok(())
    }

    /// Non-blocking queue item play for interactive Mobile/Desktop controls (< 5ms response).
    pub fn play_queue_item_nowait(self: &Arc<Self>, item_id: &str) -> Result<()> {
        let picked = {
            let mut st = self.state.write();
            st.queue
                .iter()
                .position(|q| q.id == item_id)
                .map(|idx| st.queue.remove(idx))
        };
        let Some(item) = picked else {
            return Err(anyhow!("队列中未找到该曲目"));
        };
        self.play_item_nowait(item);
        Ok(())
    }

    pub fn remove_queue_item(&self, item_id: &str) {
        let updated_queue = {
            let mut st = self.state.write();
            st.queue.retain(|q| q.id != item_id);
            st.queue.clone()
        };
        self.events.publish(EngineEvent::QueueUpdated(updated_queue));
        self.persist_queue();
        self.publish_full_snapshot();
        self.reconcile_stage_router(false);
    }

    pub fn promote_queue_item(&self, item_id: &str) {
        let updated_queue = {
            let mut st = self.state.write();
            if let Some(idx) = st.queue.iter().position(|q| q.id == item_id) {
                let mut item = st.queue.remove(idx);
                item.priority = RequestPriority::Host;
                st.queue.insert(0, item);
            }
            st.queue.clone()
        };
        self.events.publish(EngineEvent::QueueUpdated(updated_queue));
        self.persist_queue();
        self.publish_full_snapshot();
        self.reconcile_stage_router(false);
    }

    pub fn reorder_queue(&self, from: usize, to: usize) {
        let updated_queue = {
            let mut st = self.state.write();
            if from < st.queue.len() && to < st.queue.len() && from != to {
                let item = st.queue.remove(from);
                st.queue.insert(to, item);
            }
            st.queue.clone()
        };
        self.events.publish(EngineEvent::QueueUpdated(updated_queue));
        self.persist_queue();
        self.publish_full_snapshot();
        self.reconcile_stage_router(false);
    }

    pub fn clear_queue(&self) {
        {
            self.state.write().queue.clear();
        }
        self.events.publish(EngineEvent::QueueUpdated(Vec::new()));
        self.persist_queue();
        self.publish_full_snapshot();
        self.reconcile_stage_router(false);
    }

    pub fn remove_idle_item(&self, item_id: &str) {
        let active_id = self.state.read().config.active_playlist_id.clone();
        self.remove_playlist_item(&active_id, item_id);
    }

    pub fn remove_playlist_item(&self, playlist_id: &str, item_id: &str) {
        {
            let mut st = self.state.write();
            if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == playlist_id) {
                pl.items.retain(|q| q.id != item_id);
            }
        }
        self.persist_playlists();
        self.publish_full_snapshot();
    }

    pub fn clear_idle_playlist(&self) {
        {
            let mut st = self.state.write();
            let active_id = st.config.active_playlist_id.clone();
            if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == active_id) {
                pl.items.clear();
            }
        }
        self.persist_playlists();
        self.publish_full_snapshot();
    }

    pub fn add_blacklist(
        &self,
        kind: BlacklistKind,
        value: String,
        exact: bool,
        reason: String,
    ) -> Result<BlacklistEntry> {
        let trimmed_value = value.trim().to_string();
        if trimmed_value.is_empty() {
            return Err(anyhow!("黑名单匹配内容不能为空"));
        }
        let entry = BlacklistEntry::new(kind, trimmed_value, exact, reason.trim().to_string());
        // Persist to SQLite BEFORE mutating in-memory state (and strictly OUTSIDE `state.write()`)
        // so disk errors never leave memory diverged from SQLite.
        let mut candidate = self.state.read().blacklist.clone();
        candidate.push(entry.clone());
        let expected_len = candidate.len();
        self.storage.save_blacklist(&candidate)?;

        let reconcile_list = {
            let mut st = self.state.write();
            st.blacklist.push(entry.clone());
            (st.blacklist.len() != expected_len).then(|| st.blacklist.clone())
        };
        if let Some(latest) = reconcile_list {
            self.storage.enqueue_save_blacklist(latest);
        }
        self.publish_full_snapshot();
        Ok(entry)
    }

    pub fn remove_blacklist(&self, id: &str) {
        let updated = {
            let mut st = self.state.write();
            st.blacklist.retain(|b| b.id != id);
            st.blacklist.clone()
        };
        self.storage.enqueue_save_blacklist(updated);
        self.publish_full_snapshot();
    }

}
