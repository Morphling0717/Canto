//! Music search, manual enqueue, pending queue management, saved playlists,
//! NetEase daily sync, local library scanning, and blacklist CRUD.

use super::{reserve_play_slot, save_paused_album_if_playing};
use crate::config::{AutoPlayMode, PlayOrderMode};
use crate::event::EngineEvent;
use crate::model::{
    BlacklistEntry, BlacklistKind, PlaybackMode, PlayerStatus, PlaylistRefreshMode,
    PlaylistRefreshResult, PlaylistTrackOrigin, QueueItem, RequestPriority, SavedPlaylist,
};
use crate::plugins::diange;
use crate::FireflyEngine;
use anyhow::{anyhow, Result};
use firefly_liveroom::LiveUser;
use firefly_miaosic::{MediaInfo, MediaKind};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use uuid::Uuid;

pub(crate) fn media_dedup_key(media: &MediaInfo) -> String {
    let provider = media.meta.provider.trim().to_ascii_lowercase();
    let ident = media.meta.identifier.trim();
    if !ident.is_empty() {
        format!("{provider}:{ident}")
    } else {
        format!(
            "{provider}:{}|{}",
            media.title.trim().to_ascii_lowercase(),
            media.artist.trim().to_ascii_lowercase()
        )
    }
}

fn new_playlist_queue_item(media: MediaInfo, origin: PlaylistTrackOrigin) -> QueueItem {
    let mut item = QueueItem::new(
        media,
        LiveUser::system(),
        PlaybackMode::AudioOnly,
        RequestPriority::Normal,
        true,
    );
    item.playlist_origin = origin;
    item
}

/// Merge newly fetched remote playlist tracks with existing tracks safely.
/// - `Overwrite`: strictly mirrors `remote_medias` (`Synced`).
/// - `MergeKeepManual`: updates remote `Synced` tracks while preserving 100% of user-added `Manual`
///   tracks (and when `preserve_non_remote_legacy == true`, also preserves pre-upgrade `Legacy`
///   tracks absent from the remote list by upgrading them to `Manual`, guaranteeing zero loss!).
pub(crate) fn merge_synced_playlist_items(
    existing: &[QueueItem],
    remote_medias: Vec<MediaInfo>,
    mode: PlaylistRefreshMode,
    preserve_non_remote_legacy: bool,
) -> (Vec<QueueItem>, PlaylistRefreshResult) {
    let mut prev_keys: HashSet<String> = HashSet::with_capacity(existing.len());
    let mut existing_id_by_key: HashMap<String, String> = HashMap::with_capacity(existing.len());
    for it in existing {
        let k = media_dedup_key(&it.media);
        prev_keys.insert(k.clone());
        existing_id_by_key.entry(k).or_insert_with(|| it.id.clone());
    }

    if mode == PlaylistRefreshMode::Overwrite {
        let mut seen = HashSet::with_capacity(remote_medias.len());
        let mut merged = Vec::with_capacity(remote_medias.len());
        let mut added_from_remote = 0usize;
        for media in remote_medias {
            let k = media_dedup_key(&media);
            if !seen.insert(k.clone()) {
                continue;
            }
            if !prev_keys.contains(&k) {
                added_from_remote += 1;
            }
            let mut item = new_playlist_queue_item(media, PlaylistTrackOrigin::Synced);
            if let Some(stable_id) = existing_id_by_key.get(&k) {
                item.id = stable_id.clone();
            }
            merged.push(item);
        }
        let total = merged.len();
        return (
            merged,
            PlaylistRefreshResult {
                total,
                synced_count: total,
                added_from_remote,
                preserved_manual_count: 0,
            },
        );
    }

    let remote_keys: HashSet<String> = remote_medias.iter().map(media_dedup_key).collect();

    // Collect every Manual track (plus non-remote Legacy tracks when `preserve_non_remote_legacy`)
    let mut preserved_manual: Vec<(String, QueueItem)> = Vec::new();
    let mut manual_by_key: HashMap<String, QueueItem> = HashMap::new();
    for it in existing {
        let k = media_dedup_key(&it.media);
        let should_keep = match it.playlist_origin {
            PlaylistTrackOrigin::Manual => true,
            PlaylistTrackOrigin::Legacy => preserve_non_remote_legacy && !remote_keys.contains(&k),
            PlaylistTrackOrigin::Synced => false,
        };
        if should_keep && !manual_by_key.contains_key(&k) {
            let mut kept = it.clone();
            kept.playlist_origin = PlaylistTrackOrigin::Manual;
            kept.is_idle = true;
            manual_by_key.insert(k.clone(), kept.clone());
            preserved_manual.push((k, kept));
        }
    }

    let mut seen_merged: HashSet<String> =
        HashSet::with_capacity(remote_medias.len() + preserved_manual.len());
    let mut merged: Vec<QueueItem> =
        Vec::with_capacity(remote_medias.len() + preserved_manual.len());
    let mut synced_count = 0usize;
    let mut added_from_remote = 0usize;
    let mut preserved_manual_count = 0usize;

    // 1. Remote tracks in fresh remote order (reusing stable IDs and preserving Manual flag if also manually added)
    for media in remote_medias {
        let k = media_dedup_key(&media);
        if !seen_merged.insert(k.clone()) {
            continue;
        }
        if let Some(manual_item) = manual_by_key.get(&k) {
            merged.push(manual_item.clone());
            preserved_manual_count += 1;
            synced_count += 1;
            continue;
        }
        if !prev_keys.contains(&k) {
            added_from_remote += 1;
        }
        let mut item = new_playlist_queue_item(media, PlaylistTrackOrigin::Synced);
        if let Some(stable_id) = existing_id_by_key.get(&k) {
            item.id = stable_id.clone();
        }
        synced_count += 1;
        merged.push(item);
    }

    // 2. Append remaining user-added Manual tracks in their preserved order
    for (k, manual_item) in preserved_manual {
        if seen_merged.insert(k) {
            merged.push(manual_item);
            preserved_manual_count += 1;
        }
    }

    let total = merged.len();
    (
        merged,
        PlaylistRefreshResult {
            total,
            synced_count,
            added_from_remote,
            preserved_manual_count,
        },
    )
}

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
        let create_new = matches!(playlist_id, None | Some("") | Some("__new__"));
        let stored_uri = firefly_miaosic::extract_first_http_url(trimmed_uri)
            .unwrap_or_else(|| trimmed_uri.to_string());
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let now_ms = chrono::Utc::now().timestamp_millis();

        let (added_count, cfg_to_save) = {
            let mut st = self.state.write();
            if create_new {
                let mut seen = HashSet::with_capacity(count);
                let new_items: Vec<QueueItem> = playlist
                    .medias
                    .into_iter()
                    .filter(|m| seen.insert(media_dedup_key(m)))
                    .map(|m| new_playlist_queue_item(m, PlaylistTrackOrigin::Synced))
                    .collect();
                let added = new_items.len();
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
                (added, Some(st.config.clone()))
            } else {
                let target_id = playlist_id
                    .unwrap_or(&st.config.active_playlist_id)
                    .to_string();
                let mut added = 0usize;
                let target_idx = st
                    .saved_playlists
                    .iter()
                    .position(|p| p.id == target_id)
                    .or_else(|| (!st.saved_playlists.is_empty()).then_some(0));
                if let Some(pl) = target_idx.and_then(|i| st.saved_playlists.get_mut(i)) {
                    let was_empty_unlinked = pl.items.is_empty() && pl.source_uri.is_none();
                    let origin = if was_empty_unlinked {
                        PlaylistTrackOrigin::Synced
                    } else {
                        PlaylistTrackOrigin::Manual
                    };
                    let mut existing_keys: HashSet<String> =
                        pl.items.iter().map(|it| media_dedup_key(&it.media)).collect();
                    for media in playlist.medias {
                        let k = media_dedup_key(&media);
                        if existing_keys.insert(k) {
                            pl.items.push(new_playlist_queue_item(media, origin));
                            added += 1;
                        }
                    }
                    // Only bind `source_uri` if merging into a brand-new empty unlinked playlist;
                    // never silently hijack a non-empty local playlist into an overwritable synced box!
                    if was_empty_unlinked {
                        pl.source_uri = Some(stored_uri);
                        pl.last_synced_date = Some(today);
                    }
                    pl.updated_at_ms = now_ms;
                }
                (added, None)
            }
        };
        if let Some(cfg) = cfg_to_save {
            self.storage.enqueue_save_config(cfg);
        }
        self.persist_playlists();
        self.emit_toast(
            "success",
            "导入歌单成功",
            if added_count < count && !create_new {
                format!(
                    "《{}》去重后新增 {added_count} 首曲目（跳过 {} 首已存在曲目）",
                    playlist.title,
                    count.saturating_sub(added_count)
                )
            } else {
                format!("《{}》共导入 {added_count} 首曲目（已永久保存）", playlist.title)
            },
        );
        self.publish_full_snapshot();
        Ok(added_count)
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

        let now_ms = chrono::Utc::now().timestamp_millis();
        let display_name = format!("网易云每日推荐 ({today})");

        let preserved_manual = {
            let mut st = self.state.write();
            if let Some(existing) = st.saved_playlists.iter_mut().find(|p| p.id == DAILY_ID) {
                let (merged, rep) = merge_synced_playlist_items(
                    &existing.items,
                    playlist.medias,
                    PlaylistRefreshMode::MergeKeepManual,
                    false, // Daily Recommend replaces yesterday's Legacy recommendations while preserving Manual drops
                );
                existing.name = display_name.clone();
                existing.items = merged;
                existing.source_uri = Some(DAILY_URI.to_string());
                existing.auto_daily_sync = true;
                existing.last_synced_date = Some(today.clone());
                existing.updated_at_ms = now_ms;
                rep.preserved_manual_count
            } else {
                let new_items: Vec<QueueItem> = playlist
                    .medias
                    .into_iter()
                    .map(|m| new_playlist_queue_item(m, PlaylistTrackOrigin::Synced))
                    .collect();
                let mut sp = SavedPlaylist::new(DAILY_ID, display_name.clone(), new_items);
                sp.source_uri = Some(DAILY_URI.to_string());
                sp.auto_daily_sync = true;
                sp.last_synced_date = Some(today.clone());
                sp.updated_at_ms = now_ms;
                if st.saved_playlists.is_empty() || st.saved_playlists[0].items.is_empty() {
                    st.saved_playlists.insert(0, sp);
                } else {
                    st.saved_playlists.insert(1, sp);
                }
                0
            }
        };
        self.persist_playlists();
        tracing::info!(count, preserved_manual, %today, "Synced NetEase Daily Recommend playlist");
        if force {
            self.emit_toast(
                "success",
                "网易云每日推荐已更新",
                if preserved_manual > 0 {
                    format!("{display_name} 同步 {count} 首，已保留 {preserved_manual} 首手动加歌")
                } else {
                    format!("{display_name} 共 {count} 首曲目")
                },
            );
        }
        self.publish_full_snapshot();
        Ok(count)
    }

    /// Re-fetch tracks for any saved playlist that has a saved `source_uri` (defaults to safe
    /// incremental merge that preserves all user-added `Manual` tracks).
    pub async fn refresh_playlist(self: &Arc<Self>, playlist_id: &str) -> Result<usize> {
        let rep = self
            .refresh_playlist_with_mode(playlist_id, PlaylistRefreshMode::MergeKeepManual)
            .await?;
        Ok(rep.total)
    }

    /// Re-fetch tracks for a linked playlist with explicit `MergeKeepManual` (safe default) or
    /// `Overwrite` (explicit reset to remote mirror) semantics.
    pub async fn refresh_playlist_with_mode(
        self: &Arc<Self>,
        playlist_id: &str,
        mode: PlaylistRefreshMode,
    ) -> Result<PlaylistRefreshResult> {
        if playlist_id == "netease_daily_recommend" && mode == PlaylistRefreshMode::MergeKeepManual
        {
            let synced = self.sync_netease_daily_recommend(true).await?;
            let (total, manual_cnt) = {
                let st = self.state.read();
                st.saved_playlists
                    .iter()
                    .find(|p| p.id == playlist_id)
                    .map(|p| {
                        let m = p
                            .items
                            .iter()
                            .filter(|i| i.playlist_origin == PlaylistTrackOrigin::Manual)
                            .count();
                        (p.items.len(), m)
                    })
                    .unwrap_or((synced, 0))
            };
            return Ok(PlaylistRefreshResult {
                total,
                synced_count: synced,
                added_from_remote: synced,
                preserved_manual_count: manual_cnt,
            });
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
        if playlist.medias.is_empty() {
            return Err(anyhow!(
                "刷新同步未获取到任何曲目（已保留原有歌单内容，请检查来源链接或登录状态）"
            ));
        }

        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        let now_ms = chrono::Utc::now().timestamp_millis();

        let report = {
            let mut st = self.state.write();
            if let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == playlist_id) {
                let (merged, rep) = merge_synced_playlist_items(
                    &pl.items,
                    playlist.medias,
                    mode,
                    true, // Always protect legacy tracks absent from remote on user-imported playlists!
                );
                pl.items = merged;
                pl.last_synced_date = Some(today);
                pl.updated_at_ms = now_ms;
                rep
            } else {
                return Err(anyhow!("歌单不存在"));
            }
        };
        self.persist_playlists();
        let detail = match mode {
            PlaylistRefreshMode::Overwrite => {
                format!("《{name}》已完全重置为远端原样（共 {} 首）", report.total)
            }
            PlaylistRefreshMode::MergeKeepManual => {
                if report.preserved_manual_count > 0 {
                    format!(
                        "《{name}》同步远端 {} 首（新增 {} 首），完整保留 {} 首手动曲目",
                        report.synced_count, report.added_from_remote, report.preserved_manual_count
                    )
                } else {
                    format!(
                        "《{name}》共 {} 首曲目（新增 {} 首）",
                        report.total, report.added_from_remote
                    )
                }
            }
        };
        self.emit_toast("success", "歌单已刷新同步", detail);
        self.publish_full_snapshot();
        Ok(report)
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
        self.create_playlist_with_sources(name, Vec::new())
    }

    /// Create a new pure-local saved playlist, optionally seeding it with deduplicated copies
    /// of tracks from one or more existing saved playlists (all tagged `Manual`, zero link binding).
    pub fn create_playlist_with_sources(
        &self,
        name: String,
        source_playlist_ids: Vec<String>,
    ) -> SavedPlaylist {
        let title = if name.trim().is_empty() {
            "新建歌单".to_string()
        } else {
            name.trim().to_string()
        };
        let (pl, updated_cfg) = {
            let mut st = self.state.write();
            let mut seen_keys: HashSet<String> = HashSet::new();
            let mut seeded_items: Vec<QueueItem> = Vec::new();
            for src_id in &source_playlist_ids {
                if let Some(src_pl) = st.saved_playlists.iter().find(|p| p.id == *src_id) {
                    for it in &src_pl.items {
                        let k = media_dedup_key(&it.media);
                        if seen_keys.insert(k) {
                            seeded_items.push(new_playlist_queue_item(
                                it.media.clone(),
                                PlaylistTrackOrigin::Manual,
                            ));
                        }
                    }
                }
            }
            let pl = SavedPlaylist::new(Uuid::new_v4().simple().to_string(), title, seeded_items);
            st.saved_playlists.push(pl.clone());
            st.config.active_playlist_id = pl.id.clone();
            st.idle_cursor = 0;
            st.last_idle_index = None;
            (pl, st.config.clone())
        };
        self.storage.enqueue_save_config(updated_cfg);
        self.persist_playlists();
        self.publish_full_snapshot();
        pl
    }

    /// Reorder saved playlists according to `ordered_ids` (defensively preserving any playlists
    /// omitted from `ordered_ids` in their original relative order so no box can ever be lost).
    pub fn reorder_playlists(&self, ordered_ids: Vec<String>) {
        if ordered_ids.is_empty() {
            return;
        }
        let changed = {
            let mut st = self.state.write();
            if st.saved_playlists.len() <= 1 {
                false
            } else {
                let mut by_id: HashMap<String, (usize, SavedPlaylist)> = st
                    .saved_playlists
                    .drain(..)
                    .enumerate()
                    .map(|(orig_idx, p)| (p.id.clone(), (orig_idx, p)))
                    .collect();
                let mut next: Vec<SavedPlaylist> = Vec::with_capacity(by_id.len());
                for id in ordered_ids {
                    if let Some((_, pl)) = by_id.remove(&id) {
                        next.push(pl);
                    }
                }
                // Preserve any omitted boxes in their exact original relative order
                if !by_id.is_empty() {
                    let mut rest: Vec<(usize, SavedPlaylist)> = by_id.into_values().collect();
                    rest.sort_by_key(|(orig_idx, _)| *orig_idx);
                    next.extend(rest.into_iter().map(|(_, p)| p));
                }
                st.saved_playlists = next;
                true
            }
        };
        if changed {
            self.persist_playlists();
            self.publish_full_snapshot();
        }
    }

    /// Clone any saved playlist (especially a linked or daily-sync box) into a standalone pure-local
    /// copy inserted right next to the source box, with all tracks marked `Manual`.
    pub fn duplicate_playlist_as_local(&self, playlist_id: &str) -> Result<SavedPlaylist> {
        let now_ms = chrono::Utc::now().timestamp_millis();
        let (cloned_pl, updated_cfg) = {
            let mut st = self.state.write();
            let Some(pos) = st.saved_playlists.iter().position(|p| p.id == playlist_id) else {
                return Err(anyhow!("歌单不存在"));
            };
            let src = &st.saved_playlists[pos];
            let base_name = src.name.trim_end_matches("（本地副本）").trim();
            let mut copy_name = format!("{base_name}（本地副本）");
            let mut suffix = 2usize;
            while st.saved_playlists.iter().any(|p| p.name == copy_name) {
                copy_name = format!("{base_name}（本地副本 {suffix}）");
                suffix += 1;
            }
            let copied_items: Vec<QueueItem> = src
                .items
                .iter()
                .map(|it| new_playlist_queue_item(it.media.clone(), PlaylistTrackOrigin::Manual))
                .collect();
            let mut copy = SavedPlaylist::new(
                Uuid::new_v4().simple().to_string(),
                copy_name,
                copied_items,
            );
            copy.updated_at_ms = now_ms;
            let insert_at = (pos + 1).min(st.saved_playlists.len());
            st.saved_playlists.insert(insert_at, copy.clone());
            st.config.active_playlist_id = copy.id.clone();
            st.idle_cursor = 0;
            st.last_idle_index = None;
            (copy, st.config.clone())
        };
        self.storage.enqueue_save_config(updated_cfg);
        self.persist_playlists();
        self.emit_toast(
            "success",
            "已生成本地副本",
            format!("《{}》共 {} 首（纯本地保存，不受刷新影响）", cloned_pl.name, cloned_pl.items.len()),
        );
        self.publish_full_snapshot();
        Ok(cloned_pl)
    }

    /// Detach a linked playlist's external `source_uri` / `auto_daily_sync` in-place, turning it
    /// into a pure-local playlist with all tracks marked `Manual`.
    pub fn detach_playlist_source(&self, playlist_id: &str) -> Result<()> {
        let pl_name = {
            let mut st = self.state.write();
            let Some(pl) = st.saved_playlists.iter_mut().find(|p| p.id == playlist_id) else {
                return Err(anyhow!("歌单不存在"));
            };
            pl.source_uri = None;
            pl.auto_daily_sync = false;
            pl.last_synced_date = None;
            pl.updated_at_ms = chrono::Utc::now().timestamp_millis();
            for it in &mut pl.items {
                it.playlist_origin = PlaylistTrackOrigin::Manual;
            }
            pl.name.clone()
        };
        self.persist_playlists();
        self.emit_toast(
            "info",
            "已解除外链绑定",
            format!("《{pl_name}》已转为纯本地盒匣，全部曲目永久保留"),
        );
        self.publish_full_snapshot();
        Ok(())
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
        let key = media_dedup_key(&media);
        let item = new_playlist_queue_item(media, PlaylistTrackOrigin::Manual);
        let outcome = {
            let mut st = self.state.write();
            let target_id = playlist_id
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| st.config.active_playlist_id.clone());
            let target_idx = st
                .saved_playlists
                .iter()
                .position(|p| p.id == target_id)
                .or_else(|| (!st.saved_playlists.is_empty()).then_some(0));
            if let Some(pl) = target_idx.and_then(|i| st.saved_playlists.get_mut(i)) {
                if let Some(existing) = pl
                    .items
                    .iter_mut()
                    .find(|it| media_dedup_key(&it.media) == key)
                {
                    // Even if already present, explicitly upgrade to `Manual` so future refreshes protect it!
                    let upgraded = existing.playlist_origin != PlaylistTrackOrigin::Manual;
                    existing.playlist_origin = PlaylistTrackOrigin::Manual;
                    Some((pl.name.clone(), true, upgraded))
                } else {
                    pl.items.push(item.clone());
                    pl.updated_at_ms = chrono::Utc::now().timestamp_millis();
                    Some((pl.name.clone(), false, false))
                }
            } else {
                None
            }
        };
        if let Some((name, already_exists, upgraded)) = outcome {
            if !already_exists || upgraded {
                self.persist_playlists();
            }
            if already_exists {
                self.emit_toast(
                    "info",
                    "该曲目已在盒匣中",
                    format!("《{}》已存在于 {name}（已标记为手动保留，刷新不丢）", item.media.title),
                );
            } else {
                self.emit_toast(
                    "success",
                    "已收藏到歌单",
                    format!("《{}》→ {name}", item.media.title),
                );
            }
            self.publish_full_snapshot();
        }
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

#[cfg(test)]
mod playlist_safe_sync_tests {
    use super::*;
    use firefly_miaosic::{MediaMeta, Picture};

    fn mk_media(provider: &str, id: &str, title: &str) -> MediaInfo {
        MediaInfo {
            meta: MediaMeta {
                provider: provider.into(),
                identifier: id.into(),
            },
            title: title.into(),
            artist: "测试歌手".into(),
            artists: vec!["测试歌手".into()],
            album: String::new(),
            duration_secs: Some(210),
            cover: Picture::default(),
            media_kind: MediaKind::Audio,
        }
    }

    #[test]
    fn merge_synced_playlist_items_preserves_manual_and_non_remote_legacy_while_updating_synced() {
        let mut s1 = new_playlist_queue_item(mk_media("netease", "1", "远端保留曲"), PlaylistTrackOrigin::Synced);
        let s1_id = s1.id.clone();
        let s_removed = new_playlist_queue_item(mk_media("netease", "2", "远端已删曲"), PlaylistTrackOrigin::Synced);
        let m1 = new_playlist_queue_item(mk_media("qq", "99", "手动混装QQ曲"), PlaylistTrackOrigin::Manual);
        let leg_manual = new_playlist_queue_item(mk_media("bilibili-video", "BV1xx", "老版手动B站曲"), PlaylistTrackOrigin::Legacy);
        let leg_remote = new_playlist_queue_item(mk_media("netease", "3", "老版远端曲"), PlaylistTrackOrigin::Legacy);
        s1.is_idle = true;

        let existing = vec![s1, s_removed, m1.clone(), leg_manual.clone(), leg_remote];
        let remote = vec![
            mk_media("netease", "1", "远端保留曲"),
            mk_media("netease", "3", "老版远端曲"),
            mk_media("netease", "4", "远端新增曲"),
        ];

        let (merged, rep) = merge_synced_playlist_items(
            &existing,
            remote.clone(),
            PlaylistRefreshMode::MergeKeepManual,
            true,
        );
        let titles: Vec<&str> = merged.iter().map(|i| i.media.title.as_str()).collect();
        assert_eq!(
            titles,
            vec!["远端保留曲", "老版远端曲", "远端新增曲", "手动混装QQ曲", "老版手动B站曲"]
        );
        // Stable QueueItem ID preserved for retained remote track
        assert_eq!(merged[0].id, s1_id);
        assert_eq!(merged[0].playlist_origin, PlaylistTrackOrigin::Synced);
        assert_eq!(merged[1].playlist_origin, PlaylistTrackOrigin::Synced);
        assert_eq!(merged[2].playlist_origin, PlaylistTrackOrigin::Synced);
        assert_eq!(merged[3].playlist_origin, PlaylistTrackOrigin::Manual);
        assert_eq!(merged[4].playlist_origin, PlaylistTrackOrigin::Manual);
        assert_eq!(rep.total, 5);
        assert_eq!(rep.synced_count, 3);
        assert_eq!(rep.added_from_remote, 1);
        assert_eq!(rep.preserved_manual_count, 2);

        // Explicit Overwrite mode strictly mirrors remote
        let (overwritten, orep) = merge_synced_playlist_items(
            &existing,
            remote,
            PlaylistRefreshMode::Overwrite,
            true,
        );
        assert_eq!(overwritten.len(), 3);
        assert_eq!(orep.preserved_manual_count, 0);
    }

    #[tokio::test]
    async fn reorder_create_with_sources_duplicate_detach_and_dedup_persist_cleanly() {
        let dir = std::env::temp_dir().join(format!(
            "canto_pl_safe_sync_{}",
            Uuid::new_v4().simple()
        ));
        let eng = FireflyEngine::new_without_capture(Some(dir.clone())).unwrap();

        let pl_a = eng.create_playlist("盒匣A".into());
        let pl_b = eng.create_playlist("盒匣B".into());
        let default_id = eng.snapshot().saved_playlists[0].id.clone();

        // Populate A & B with overlapping song to verify dedup
        eng.add_media_to_playlist(Some(&pl_a.id), mk_media("netease", "10", "共有曲"));
        eng.add_media_to_playlist(Some(&pl_a.id), mk_media("netease", "10", "共有曲")); // duplicate ignored!
        eng.add_media_to_playlist(Some(&pl_a.id), mk_media("qq", "20", "A专属曲"));
        eng.add_media_to_playlist(Some(&pl_b.id), mk_media("netease", "10", "共有曲"));
        eng.add_media_to_playlist(Some(&pl_b.id), mk_media("kugou", "30", "B专属曲"));

        let snap_a = eng.snapshot().saved_playlists.into_iter().find(|p| p.id == pl_a.id).unwrap();
        assert_eq!(snap_a.items.len(), 2, "duplicate add_media_to_playlist must be deduplicated");
        assert_eq!(snap_a.items[0].playlist_origin, PlaylistTrackOrigin::Manual);

        // Create new local playlist seeded from A + B
        let merged_box = eng.create_playlist_with_sources(
            "合集新册".into(),
            vec![pl_a.id.clone(), pl_b.id.clone()],
        );
        assert_eq!(merged_box.items.len(), 3);
        assert!(merged_box.source_uri.is_none());
        assert!(merged_box
            .items
            .iter()
            .all(|i| i.playlist_origin == PlaylistTrackOrigin::Manual));

        // Duplicate as local copy & verify placed immediately adjacent
        let copy = eng.duplicate_playlist_as_local(&pl_a.id).unwrap();
        assert_eq!(copy.name, "盒匣A（本地副本）");
        assert_eq!(copy.items.len(), 2);

        // Reorder explicitly (omitting one ID to verify defensive preservation)
        eng.reorder_playlists(vec![merged_box.id.clone(), pl_b.id.clone(), pl_a.id.clone()]);
        let ids_after: Vec<String> = eng
            .snapshot()
            .saved_playlists
            .into_iter()
            .map(|p| p.id)
            .collect();
        assert_eq!(ids_after[0], merged_box.id);
        assert_eq!(ids_after[1], pl_b.id);
        assert_eq!(ids_after[2], pl_a.id);
        assert!(ids_after.contains(&default_id));
        assert!(ids_after.contains(&copy.id));

        // Verify order survived SQLite round-trip!
        let persisted: Vec<String> = eng
            .storage
            .load_saved_playlists()
            .into_iter()
            .map(|p| p.id)
            .collect();
        assert_eq!(persisted, ids_after);

        // Detach external source cleanly
        {
            let mut st = eng.state.write();
            let target = st.saved_playlists.iter_mut().find(|p| p.id == pl_a.id).unwrap();
            target.source_uri = Some("https://music.163.com/#/playlist?id=123".into());
            target.auto_daily_sync = true;
            target.items[0].playlist_origin = PlaylistTrackOrigin::Synced;
        }
        eng.detach_playlist_source(&pl_a.id).unwrap();
        let detached = eng
            .snapshot()
            .saved_playlists
            .into_iter()
            .find(|p| p.id == pl_a.id)
            .unwrap();
        assert!(detached.source_uri.is_none());
        assert!(!detached.auto_daily_sync);
        assert!(detached
            .items
            .iter()
            .all(|i| i.playlist_origin == PlaylistTrackOrigin::Manual));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
