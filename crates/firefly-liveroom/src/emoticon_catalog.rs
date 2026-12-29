//! Full-category Bilibili live emoticon catalog & "Frozen Static -> 60fps Animated WebP/GIF"
//! resurrection engine (`DynamicEmoticonCatalog` v2).
//!
//! Covers all 5 Bilibili live-room emoticon categories:
//! 1. Official emojis & animated Little-TV (`type=1`: `id=1` 小黄脸, `id=2` `tv_小电视`).
//! 2. Live-room general / 2233 / hot-word stickers (`GetEmoticons` + core reply packages).
//! 3. Current-room streamer fan-club & Guard exclusive stickers (`GetEmoticons` `room_{room_id}_*`).
//! 4. UP monthly Charging (`UPOWER_{mid}_{alias}`, `type=12`) exclusive emoticons.
//! 5. Bilibili Workshop / Garb / Theme-suit / Digital-Card (`收藏集`, `type=3`) emoticon packs.
//!
//! ### v2 Improvements (Fixing 5800..6999 ID Gap Truncation & 65k Cap Lockout)
//! - Bilibili's `/x/emote/package?business=reply` spans `1..~10,750+` (~144k total emotes, ~10.7k
//!   animated WebP/GIF emotes concentrated in `5500..11000+`), with a ~1,200-ID dead gap around
//!   `5800..6999`. v2 raises `MAX_CATALOG_TOKENS` to `320_000` (with priority retention for animated
//!   entries), bumps `INDEX_SCHEMA_VERSION` to `2` (auto-discarding truncated v1 caches), uses
//!   compact `@bfs/` URL prefix compression (~7 MB on disk), and runs a 4-way concurrent reverse scan
//!   (`KNOWN_ACTIVE_PKG_FLOOR` down to `26`, never aborting on mid-range gaps) so 99.9% of all
//!   animated packs load within ~2-4 seconds on cold start.
//! - Exposes `subscribe_updates()` (`tokio::sync::watch::Receiver<u64>`) so `LiveChatFeed` can
//!   retroactively upgrade already-displayed static messages in-place when background sync or
//!   real-time new-pack discovery completes.

use crate::{DanmakuEmot, DanmakuMessage};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::watch;

const BILI_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const INDEX_SCHEMA_VERSION: u32 = 4;
const MAX_CATALOG_TOKENS: usize = 320_000;
const MAX_QUERIED_PREFIXES: usize = 512;
const BATCH_PKG_IDS: u32 = 250;
const SYNC_CONCURRENCY: usize = 4;
const BATCH_DELAY_MS: u64 = 60;
const KNOWN_ACTIVE_PKG_FLOOR: u32 = 11_000;
const MAX_PKG_ID_CEILING: u32 = 30_000;
const TAIL_EMPTY_STREAK_LIMIT: u32 = 8; // 8 * 250 = 2,000 empty IDs above KNOWN_ACTIVE_PKG_FLOOR
const DAILY_TAIL_SYNC_SECS: i64 = 86_400;
const ROOM_REFRESH_COOLDOWN: Duration = Duration::from_secs(300);
const TAIL_PROBE_COOLDOWN: Duration = Duration::from_secs(30);

const BFS_PREFIX_0: &str = "https://i0.hdslb.com/bfs/";
const BFS_PREFIX_1: &str = "https://i1.hdslb.com/bfs/";
const BFS_PREFIX_2: &str = "https://i2.hdslb.com/bfs/";

fn compact_bili_url(url: &str) -> String {
    if let Some(rest) = url.strip_prefix(BFS_PREFIX_0) {
        format!("@0/{rest}")
    } else if let Some(rest) = url.strip_prefix(BFS_PREFIX_1) {
        format!("@1/{rest}")
    } else if let Some(rest) = url.strip_prefix(BFS_PREFIX_2) {
        format!("@2/{rest}")
    } else {
        url.to_string()
    }
}

fn expand_bili_url(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix("@0/") {
        format!("{BFS_PREFIX_0}{rest}")
    } else if let Some(rest) = raw.strip_prefix("@1/") {
        format!("{BFS_PREFIX_1}{rest}")
    } else if let Some(rest) = raw.strip_prefix("@2/") {
        format!("{BFS_PREFIX_2}{rest}")
    } else {
        raw.to_string()
    }
}

/// Normalize Bilibili CDN URLs (`https://...`, `http://...`, or protocol-relative `//i0.hdslb.com/...`)
/// into clean `https://` URLs.
pub fn normalize_bili_https_url(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("https://") {
        if rest.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        if rest.is_empty() {
            None
        } else {
            Some(format!("https://{rest}"))
        }
    } else if let Some(rest) = trimmed.strip_prefix("//") {
        if rest.is_empty() || rest.starts_with('/') {
            None
        } else {
            Some(format!("https://{rest}"))
        }
    } else {
        None
    }
}

/// Extract the 40-char lowercase hexadecimal SHA-1 filename stem from a Bilibili `hdslb.com` URL,
/// stripping query strings (`?...`), fragments (`#...`), and resize suffixes (`@100w_100h.webp`).
pub fn extract_hdslb_sha1(url: &str) -> Option<String> {
    let no_frag = url.split('#').next().unwrap_or(url);
    let no_query = no_frag.split('?').next().unwrap_or(no_frag);
    let no_at = no_query.split('@').next().unwrap_or(no_query);
    let filename = no_at.rsplit('/').next()?;
    let stem = filename.split('.').next()?;
    if stem.len() == 40 && stem.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(stem.to_ascii_lowercase())
    } else {
        None
    }
}

/// Extract non-nested `[...]` emoticon tokens (`1..=64` inner chars) from a danmaku string in order,
/// deduplicating repeated tokens while handling stray leading `[` characters (`"[[doge]"` -> `"[doge]"`).
pub fn extract_bracket_tokens(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut open_byte: Option<usize> = None;
    for (idx, ch) in text.char_indices() {
        match ch {
            '[' => {
                open_byte = Some(idx);
            }
            ']' => {
                if let Some(start) = open_byte.take() {
                    let inner = &text[start + 1..idx];
                    let char_cnt = inner.chars().count();
                    if (1..=64).contains(&char_cnt) && !inner.chars().any(|c| c.is_control()) {
                        let candidate = text[start..=idx].to_string();
                        if !out.contains(&candidate) {
                            out.push(candidate);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Strip Bilibili live-room wrapper prefixes like `upower_[夜奏未终动态表情包_摘面具]` ->
/// `"[夜奏未终动态表情包_摘面具]"` so both exact unique keys and canonical bracketed tokens match.
pub fn unwrap_live_emot_token(raw: &str) -> &str {
    let trimmed = raw.trim();
    for prefix in ["upower_", "UPOWER_"] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            if rest.starts_with('[') && rest.ends_with(']') {
                return rest;
            }
        }
    }
    trimmed
}

fn extract_prefix_from_token(tok: &str) -> Option<String> {
    let unwrapped = unwrap_live_emot_token(tok);
    let inner = unwrapped
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))?;
    let (prefix, _alias) = inner.split_once('_')?;
    let p = prefix.trim();
    let char_len = p.chars().count();
    if (2..=28).contains(&char_len) {
        Some(p.to_string())
    } else {
        None
    }
}

fn strip_emoticon_pack_suffixes(prefix: &str) -> Vec<String> {
    let mut out = Vec::new();
    let trimmed = prefix.trim();
    if trimmed.is_empty() {
        return out;
    }
    out.push(trimmed.to_string());
    for suffix in [
        "·动态表情包",
        "-动态表情包",
        "动态表情包",
        "·表情包",
        "-表情包",
        "表情包",
        "·动态",
        "动态",
    ] {
        if let Some(stripped) = trimmed.strip_suffix(suffix) {
            let s = stripped.trim().trim_end_matches(['·', '-', '_', ' ']);
            if s.chars().count() >= 2 && !out.iter().any(|x| x == s) {
                out.push(s.to_string());
            }
        }
    }
    out
}

fn derive_short_alias(token: &str) -> String {
    let unwrapped = unwrap_live_emot_token(token);
    let inner = unwrapped
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']');
    if let Some(rest) = inner.strip_prefix("UPOWER_") {
        if let Some((_mid, alias)) = rest.split_once('_') {
            if !alias.trim().is_empty() {
                return alias.trim().to_string();
            }
        }
    }
    if let Some((_prefix, alias)) = inner.rsplit_once('_') {
        if !alias.trim().is_empty() {
            return alias.trim().to_string();
        }
    }
    inner.to_string()
}

fn is_room_unique_key(key: &str) -> bool {
    key.trim()
        .as_bytes()
        .get(..5)
        .is_some_and(|b| b.eq_ignore_ascii_case(b"room_"))
}

fn is_official_unique_key(key: &str) -> bool {
    key.trim()
        .as_bytes()
        .get(..9)
        .is_some_and(|b| b.eq_ignore_ascii_case(b"official_"))
}

fn same_static_image(url_a: &str, url_b: &str) -> bool {
    let a = url_a.trim();
    let b = url_b.trim();
    if a.is_empty() || b.is_empty() {
        return false;
    }
    match (extract_hdslb_sha1(a), extract_hdslb_sha1(b)) {
        (Some(sa), Some(sb)) => sa == sb,
        _ => a == b,
    }
}

/// True for explicitly namespaced pack tokens like `"[夜奏未终动态表情包_摘面具]"`,
/// `"upower_[夜奏未终动态表情包_摘面具]"`, or `"[UPOWER_123456_打call]"` which cannot collide
/// with bare generic room aliases like `"打call"` or `"吃瓜"`.
fn is_namespaced_pack_token(raw: &str) -> bool {
    let unwrapped = unwrap_live_emot_token(raw);
    if !(unwrapped.starts_with('[') && unwrapped.ends_with(']')) {
        return false;
    }
    let inner = &unwrapped[1..unwrapped.len() - 1];
    inner.contains('_') && !inner.is_empty()
}

fn url_is_inherently_animated(url: &str) -> bool {
    let base = url
        .split(['?', '#', '@'])
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase();
    base.ends_with(".gif") || base.ends_with(".apng")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EmotCatalogEntry {
    pub token: String,
    #[serde(default)]
    pub alias: String,
    pub static_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anim_url: Option<String>,
    #[serde(default = "default_emot_dim")]
    pub width: u32,
    #[serde(default = "default_emot_dim")]
    pub height: u32,
    #[serde(default)]
    pub is_large_sticker: bool,
}

fn default_emot_dim() -> u32 {
    28
}

impl EmotCatalogEntry {
    pub fn preferred_url(&self, animate_emots: bool) -> (&str, bool) {
        if animate_emots {
            if let Some(ref anim) = self.anim_url {
                return (anim.as_str(), true);
            }
        }
        let inherent_gif = url_is_inherently_animated(&self.static_url);
        (self.static_url.as_str(), inherent_gif)
    }

    pub fn effective_anim_url(&self) -> Option<&str> {
        if let Some(ref anim) = self.anim_url {
            Some(anim.as_str())
        } else if url_is_inherently_animated(&self.static_url) {
            Some(self.static_url.as_str())
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnimatedUpgrade {
    pub anim_url: String,
    pub alias: String,
    pub width: u32,
    pub height: u32,
}

/// Compact v2 disk entry: compresses common `https://i0.hdslb.com/bfs/` prefixes and omits
/// derivable aliases / default sizes, shrinking ~144k entries from ~32 MB to ~7-9 MB on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct CompactPersistedEntry {
    t: String,
    s: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    a: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    al: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    l: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    w: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    h: Option<u32>,
}

fn is_false(v: &bool) -> bool {
    !*v
}

impl CompactPersistedEntry {
    fn from_entry(e: &EmotCatalogEntry) -> Self {
        let default_dim = if e.is_large_sticker { 120 } else { 28 };
        let derived = derive_short_alias(&e.token);
        Self {
            t: e.token.clone(),
            s: compact_bili_url(&e.static_url),
            a: e.anim_url.as_deref().map(compact_bili_url),
            al: (!e.alias.is_empty() && e.alias != derived).then(|| e.alias.clone()),
            l: e.is_large_sticker,
            w: (e.width != default_dim).then_some(e.width),
            h: (e.height != default_dim).then_some(e.height),
        }
    }

    fn into_entry(self) -> EmotCatalogEntry {
        let default_dim = if self.l { 120 } else { 28 };
        let alias = self
            .al
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| derive_short_alias(&self.t));
        EmotCatalogEntry {
            token: self.t,
            alias,
            static_url: expand_bili_url(&self.s),
            anim_url: self.a.as_deref().map(expand_bili_url),
            width: self.w.unwrap_or(default_dim),
            height: self.h.unwrap_or(default_dim),
            is_large_sticker: self.l,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedEmoticonIndexV2 {
    version: u32,
    max_scanned_pkg_id: u32,
    last_sync_unix_secs: i64,
    entries: Vec<CompactPersistedEntry>,
}

#[derive(Default)]
struct CatalogState {
    by_token: HashMap<String, EmotCatalogEntry>,
    by_unique: HashMap<String, EmotCatalogEntry>,
    by_static_sha1: HashMap<String, AnimatedUpgrade>,
    max_scanned_pkg_id: u32,
    last_sync_unix_secs: i64,
    disk_loaded: bool,
}

impl CatalogState {
    /// Returns `true` if this upsert added or upgraded an animated URL mapping.
    fn upsert_entry(&mut self, unique_key: Option<&str>, mut incoming: EmotCatalogEntry) -> bool {
        if incoming.token.trim().is_empty() || incoming.static_url.trim().is_empty() {
            return false;
        }
        if incoming.alias.is_empty() {
            incoming.alias = derive_short_alias(&incoming.token);
        }

        let trimmed_uk = unique_key.map(str::trim).filter(|s| !s.is_empty());
        let room_scoped = trimmed_uk.is_some_and(is_room_unique_key)
            || is_room_unique_key(&incoming.token);

        // Room-exclusive streamer stickers (`room_{room_id}_{id}`) share bare display aliases like
        // `"打call"` or `"吃瓜"` with Bilibili's official stickers and other rooms. Store them
        // strictly in `by_unique` so they NEVER inherit an official `anim_url` or pollute global
        // `by_token` / `by_static_sha1`.
        if room_scoped {
            if let Some(uk) = trimmed_uk {
                if self.by_unique.len() < MAX_CATALOG_TOKENS || self.by_unique.contains_key(uk) {
                    self.by_unique.insert(uk.to_string(), incoming);
                }
            }
            return false;
        }

        // Preserve already-known animated WebP/GIF URL ONLY when the static image SHA-1 (or exact
        // URL) actually matches — NEVER cross-inherit `anim_url` across two different artworks that
        // happen to share the same display text!
        if incoming.anim_url.is_none() {
            if let Some(sha1) = extract_hdslb_sha1(&incoming.static_url) {
                if let Some(upg) = self.by_static_sha1.get(&sha1) {
                    incoming.anim_url = Some(upg.anim_url.clone());
                }
            }
            if incoming.anim_url.is_none() {
                if let Some(existing) = self.by_token.get(&incoming.token) {
                    if existing.anim_url.is_some()
                        && same_static_image(&incoming.static_url, &existing.static_url)
                    {
                        incoming.anim_url = existing.anim_url.clone();
                    }
                }
            }
        }

        let mut added_anim = false;
        if let Some(ref anim_url) = incoming.anim_url {
            if let Some(sha1) = extract_hdslb_sha1(&incoming.static_url) {
                let is_new_sha = !self.by_static_sha1.contains_key(&sha1);
                self.by_static_sha1.insert(
                    sha1,
                    AnimatedUpgrade {
                        anim_url: anim_url.clone(),
                        alias: incoming.alias.clone(),
                        width: incoming.width,
                        height: incoming.height,
                    },
                );
                if is_new_sha {
                    added_anim = true;
                }
            }
        }

        if let Some(uk) = trimmed_uk {
            if self.by_unique.len() < MAX_CATALOG_TOKENS || self.by_unique.contains_key(uk) {
                self.by_unique.insert(uk.to_string(), incoming.clone());
            }
        }

        // Unbracketed `official_*` general live stickers (`official_147` -> `"打call"`, `"吃瓜"`)
        // are always addressed via `emoticon_unique` / SHA-1 and MUST NOT enter global `by_token`
        // where they would collide with or overwrite Pack #1 `小黄脸` inline `[吃瓜]` / `[打call]`.
        let official_unbracketed = (trimmed_uk.is_some_and(is_official_unique_key)
            || is_official_unique_key(&incoming.token))
            && !incoming.token.trim().starts_with('[');
        if official_unbracketed {
            return added_anim;
        }

        // Never let a static-only entry with a DIFFERENT static image overwrite an existing
        // animated global token entry in `by_token`.
        if let Some(existing) = self.by_token.get(&incoming.token) {
            if existing.anim_url.is_some()
                && incoming.anim_url.is_none()
                && !same_static_image(&incoming.static_url, &existing.static_url)
            {
                return added_anim;
            }
        }

        // Priority retention: animated entries can always evict a static-only entry if cap reached
        let has_key = self.by_token.contains_key(&incoming.token);
        if has_key || self.by_token.len() < MAX_CATALOG_TOKENS {
            if incoming.anim_url.is_some()
                && self
                    .by_token
                    .get(&incoming.token)
                    .is_none_or(|e| e.anim_url.is_none())
            {
                added_anim = true;
            }
            self.by_token.insert(incoming.token.clone(), incoming);
        } else if incoming.anim_url.is_some() {
            if let Some(victim_key) = self
                .by_token
                .iter()
                .find(|(_, v)| v.anim_url.is_none())
                .map(|(k, _)| k.clone())
            {
                self.by_token.remove(&victim_key);
                self.by_token.insert(incoming.token.clone(), incoming);
                added_anim = true;
            }
        }

        added_anim
    }
}

struct CatalogMeta {
    cache_path: Mutex<Option<PathBuf>>,
    sync_started: AtomicBool,
    prefix_lookup_in_flight: AtomicBool,
    room_refresh_times: Mutex<HashMap<u64, Instant>>,
    queried_prefixes: Mutex<HashSet<String>>,
    last_tail_probe: Mutex<Option<Instant>>,
    revision: AtomicU64,
    update_tx: watch::Sender<u64>,
}

impl Default for CatalogMeta {
    fn default() -> Self {
        let (update_tx, _) = watch::channel(0u64);
        Self {
            cache_path: Mutex::new(None),
            sync_started: AtomicBool::new(false),
            prefix_lookup_in_flight: AtomicBool::new(false),
            room_refresh_times: Mutex::new(HashMap::new()),
            queried_prefixes: Mutex::new(HashSet::new()),
            last_tail_probe: Mutex::new(None),
            revision: AtomicU64::new(0),
            update_tx,
        }
    }
}

#[derive(Clone, Default)]
pub struct DynamicEmoticonCatalog {
    state: Arc<RwLock<CatalogState>>,
    meta: Arc<CatalogMeta>,
}

impl DynamicEmoticonCatalog {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_cache_path(path: PathBuf) -> Self {
        let cat = Self::new();
        cat.set_cache_path(path);
        cat
    }

    pub fn set_cache_path(&self, path: PathBuf) {
        if let Ok(mut g) = self.meta.cache_path.lock() {
            *g = Some(path);
        }
    }

    pub fn cache_path(&self) -> Option<PathBuf> {
        self.meta.cache_path.lock().ok().and_then(|g| g.clone())
    }

    /// Subscribe to catalog revision bumps (fired whenever new animated emoticons are loaded).
    pub fn subscribe_updates(&self) -> watch::Receiver<u64> {
        self.meta.update_tx.subscribe()
    }

    fn notify_updated(&self) {
        let rev = self.meta.revision.fetch_add(1, Ordering::AcqRel) + 1;
        let _ = self.meta.update_tx.send(rev);
    }

    pub fn token_count(&self) -> usize {
        self.state.read().map(|g| g.by_token.len()).unwrap_or(0)
    }

    pub fn animated_sha1_count(&self) -> usize {
        self.state
            .read()
            .map(|g| g.by_static_sha1.len())
            .unwrap_or(0)
    }

    /// Synchronously load persisted v2 index from `{data_dir}/bilibili_emoticon_index.json` if not yet loaded.
    /// Automatically ignores outdated v1 caches (which suffered from ID-gap truncation at 6025 / 65k cap).
    pub fn load_from_disk_sync(&self) -> usize {
        {
            if let Ok(g) = self.state.read() {
                if g.disk_loaded {
                    return g.by_token.len();
                }
            }
        }
        let Some(path) = self.cache_path() else {
            return 0;
        };
        if !path.exists() {
            if let Ok(mut g) = self.state.write() {
                g.disk_loaded = true;
            }
            return 0;
        }
        let Ok(bytes) = std::fs::read(&path) else {
            return 0;
        };
        let Ok(parsed) = serde_json::from_slice::<PersistedEmoticonIndexV2>(&bytes) else {
            tracing::info!(
                path = %path.display(),
                "Rebuilding bilibili_emoticon_index.json (schema upgraded from v1 -> v2)"
            );
            if let Ok(mut g) = self.state.write() {
                g.disk_loaded = true;
            }
            return 0;
        };
        if parsed.version != INDEX_SCHEMA_VERSION {
            tracing::info!(
                old_version = parsed.version,
                new_version = INDEX_SCHEMA_VERSION,
                "Upgrading persisted Bilibili emoticon index schema to v2"
            );
            if let Ok(mut g) = self.state.write() {
                g.disk_loaded = true;
            }
            return 0;
        }
        let Ok(mut g) = self.state.write() else {
            return 0;
        };
        g.disk_loaded = true;
        g.max_scanned_pkg_id = g.max_scanned_pkg_id.max(parsed.max_scanned_pkg_id);
        g.last_sync_unix_secs = g.last_sync_unix_secs.max(parsed.last_sync_unix_secs);
        for compact in parsed.entries {
            g.upsert_entry(None, compact.into_entry());
        }
        let loaded = g.by_token.len();
        drop(g);
        if loaded > 0 {
            self.notify_updated();
        }
        loaded
    }

    /// Atomically persist the current emoticon index to disk in compact v2 format.
    pub fn save_to_disk_sync(&self) -> std::io::Result<()> {
        let Some(path) = self.cache_path() else {
            return Ok(());
        };
        let snapshot = {
            let Ok(g) = self.state.read() else {
                return Ok(());
            };
            let mut entries: Vec<CompactPersistedEntry> = g
                .by_token
                .values()
                .map(CompactPersistedEntry::from_entry)
                .collect();
            entries.sort_by(|a, b| a.t.cmp(&b.t));
            PersistedEmoticonIndexV2 {
                version: INDEX_SCHEMA_VERSION,
                max_scanned_pkg_id: g.max_scanned_pkg_id,
                last_sync_unix_secs: g.last_sync_unix_secs,
                entries,
            }
        };
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp_path = path.with_extension("json.tmp");
        let json_bytes = serde_json::to_vec(&snapshot)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        std::fs::write(&tmp_path, json_bytes)?;
        if path.exists() {
            let _ = std::fs::remove_file(&path);
        }
        std::fs::rename(&tmp_path, &path)?;
        Ok(())
    }

    /// Ingest parsed entries directly (used by HTTP fetchers and unit tests).
    pub fn ingest_entries(&self, entries: Vec<(Option<String>, EmotCatalogEntry)>) -> usize {
        let Ok(mut g) = self.state.write() else {
            return 0;
        };
        let count = entries.len();
        let mut added_anim = false;
        for (uk, entry) in entries {
            if g.upsert_entry(uk.as_deref(), entry) {
                added_anim = true;
            }
        }
        drop(g);
        if added_anim {
            self.notify_updated();
        }
        count
    }

    /// Enrich a `DanmakuMessage` in-place:
    /// 1. Resolves missing URLs on `emoticon_unique`-only `dm.sticker` (stripping `upower_` wrappers).
    /// 2. Upgrades frozen static `.png` URLs in `dm.sticker` and `dm.emots` to dual-URL form
    ///    (`static_url` preserved + `animated_url` set to 60fps transparent `.webp`/`.gif`),
    ///    setting `url` and `is_dynamic` according to `animate_emots`.
    /// 3. Resets bogus `<= 32px` live placeholder sticker sizes (`20x20`) to `0` so the frontend
    ///    renders at the sticker's true natural aspect ratio.
    /// 4. Populates missing `[...]` inline tokens in `dm.text` (skipping redundant push when
    ///    `dm.sticker` already represents the entire single-token message).
    ///
    /// Returns any unresolved `[Prefix_Alias]` prefixes encountered so callers can trigger an
    /// asynchronous single-flight fallback lookup without blocking message delivery.
    pub fn enrich_danmaku(&self, dm: &mut DanmakuMessage, animate_emots: bool) -> Vec<String> {
        let Ok(g) = self.state.read() else {
            return Vec::new();
        };
        let mut missing_prefixes = Vec::new();
        let mut push_missing_prefix = |tok: &str| {
            if let Some(p) = extract_prefix_from_token(tok) {
                if !missing_prefixes.iter().any(|x| x == &p) {
                    missing_prefixes.push(p);
                }
            }
        };

        let lookup_entry = |key: &str| -> Option<&EmotCatalogEntry> {
            let trimmed = key.trim();
            if trimmed.is_empty() {
                return None;
            }
            if is_room_unique_key(trimmed) {
                return g.by_unique.get(trimmed);
            }
            let unwrapped = unwrap_live_emot_token(trimmed);
            g.by_unique
                .get(trimmed)
                .or_else(|| g.by_token.get(trimmed))
                .or_else(|| {
                    if unwrapped != trimmed {
                        g.by_token
                            .get(unwrapped)
                            .or_else(|| g.by_unique.get(unwrapped))
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    if !unwrapped.starts_with('[') {
                        let bracketed = format!("[{unwrapped}]");
                        g.by_token.get(&bracketed)
                    } else {
                        None
                    }
                })
        };

        let apply_dual_urls =
            |emot: &mut DanmakuEmot, static_src: &str, anim_src: Option<&str>, is_sticker: bool| {
                if emot.static_url.is_none() && !static_src.is_empty() {
                    emot.static_url = Some(static_src.to_string());
                }
                if let Some(anim) = anim_src.filter(|s| !s.is_empty()) {
                    emot.animated_url = Some(anim.to_string());
                    if animate_emots {
                        emot.url = anim.to_string();
                        emot.is_dynamic = true;
                    } else {
                        emot.url = emot
                            .static_url
                            .clone()
                            .unwrap_or_else(|| static_src.to_string());
                        emot.is_dynamic = false;
                    }
                } else {
                    let inherent = url_is_inherently_animated(static_src);
                    if inherent {
                        emot.animated_url = Some(static_src.to_string());
                    }
                    emot.url = static_src.to_string();
                    emot.is_dynamic = inherent && animate_emots;
                }
                // Clear Bilibili's bogus 20x20 live sticker placeholder dimensions so frontend
                // renders the true intrinsic aspect ratio without squishing non-square WebPs.
                if is_sticker && (emot.width <= 32 || emot.height <= 32) {
                    emot.width = 0;
                    emot.height = 0;
                }
            };

        // 1. Resolve & upgrade `dm.sticker` if present
        if let Some(ref mut st) = dm.sticker {
            let room_sticker = is_room_unique_key(&st.token);
            if st.label.is_none() {
                if let Some(known) = g.by_unique.get(st.token.trim()) {
                    if !known.token.trim().is_empty() && !is_room_unique_key(&known.token) {
                        st.label = Some(known.token.clone());
                    }
                }
            }
            // Preserve local `/custom-emotes/` or `/danmaku-assets/` overrides untouched
            if st.url.starts_with("/custom-emotes/") || st.url.starts_with("/danmaku-assets/") {
                // Keep caller/local override as-is
            } else if st.url.is_empty() {
                let resolved = if room_sticker {
                    g.by_unique.get(st.token.trim())
                } else {
                    lookup_entry(&st.token).or_else(|| lookup_entry(&dm.text))
                };
                if let Some(entry) = resolved {
                    if st.label.is_none()
                        && !entry.token.trim().is_empty()
                        && !is_room_unique_key(&entry.token)
                    {
                        st.label = Some(entry.token.clone());
                    }
                    apply_dual_urls(st, &entry.static_url, entry.effective_anim_url(), true);
                } else if !room_sticker {
                    push_missing_prefix(&st.token);
                    push_missing_prefix(&dm.text);
                }
            } else {
                let base_static = st.static_url.clone().unwrap_or_else(|| st.url.clone());
                let mut found_anim: Option<String> = st.animated_url.clone();
                if found_anim.is_none() {
                    if let Some(sha1) = extract_hdslb_sha1(&base_static) {
                        if let Some(upg) = g.by_static_sha1.get(&sha1) {
                            found_anim = Some(upg.anim_url.clone());
                        }
                    }
                }
                // Never fall back to bare display-name lookup (`dm.text` like "打call") for
                // room-exclusive stickers (`room_*`) or across mismatched static PNG hashes:
                // otherwise a streamer's room "打call" sticker gets hijacked by Bilibili's
                // official animated "打call" sticker!
                if found_anim.is_none() && !room_sticker {
                    let candidate = lookup_entry(&st.token).or_else(|| {
                        if is_namespaced_pack_token(&dm.text) {
                            lookup_entry(&dm.text)
                        } else {
                            None
                        }
                    });
                    if let Some(entry) = candidate {
                        if same_static_image(&base_static, &entry.static_url)
                            || is_namespaced_pack_token(&st.token)
                            || is_namespaced_pack_token(&dm.text)
                        {
                            found_anim = entry.effective_anim_url().map(str::to_string);
                        }
                    } else {
                        push_missing_prefix(&st.token);
                        push_missing_prefix(&dm.text);
                    }
                }
                apply_dual_urls(st, &base_static, found_anim.as_deref(), true);
            }
            if st.url.is_empty() {
                dm.sticker = None;
            }
        }

        // 2. Upgrade existing `dm.emots` static PNGs -> dual-URL animated WebP/GIF
        for emot in &mut dm.emots {
            if emot.url.starts_with("/custom-emotes/") || emot.url.starts_with("/danmaku-assets/") {
                continue;
            }
            let base_static = emot.static_url.clone().unwrap_or_else(|| emot.url.clone());
            let mut found_anim: Option<String> = emot.animated_url.clone();
            if found_anim.is_none() {
                if let Some(sha1) = extract_hdslb_sha1(&base_static) {
                    if let Some(upg) = g.by_static_sha1.get(&sha1) {
                        found_anim = Some(upg.anim_url.clone());
                    }
                }
            }
            if found_anim.is_none() && !is_room_unique_key(&emot.token) {
                if let Some(entry) = lookup_entry(&emot.token) {
                    if same_static_image(&base_static, &entry.static_url)
                        || is_namespaced_pack_token(&emot.token)
                    {
                        found_anim = entry.effective_anim_url().map(str::to_string);
                    }
                } else {
                    push_missing_prefix(&emot.token);
                }
            }
            apply_dual_urls(emot, &base_static, found_anim.as_deref(), false);
        }

        // 3. Whole-message standalone large sticker promotion when `dm.sticker` is absent.
        //    STRICTLY requires explicit bracketed `[...]` syntax so ordinary unbracketed chat
        //    words like `"吃瓜"` or `"打call"` are NEVER hijacked into giant stickers!
        let trimmed_text = dm.text.trim();
        let is_single_bracket_token = trimmed_text.starts_with('[')
            && trimmed_text.ends_with(']')
            && extract_bracket_tokens(trimmed_text).len() == 1;
        if dm.sticker.is_none() && dm.emots.is_empty() && is_single_bracket_token {
            if let Some(entry) = lookup_entry(trimmed_text) {
                if entry.is_large_sticker {
                    let mut st = DanmakuEmot {
                        token: entry.token.clone(),
                        url: entry.static_url.clone(),
                        animated_url: None,
                        static_url: Some(entry.static_url.clone()),
                        label: Some(entry.token.clone()),
                        width: 0,
                        height: 0,
                        is_dynamic: false,
                    };
                    apply_dual_urls(&mut st, &entry.static_url, entry.effective_anim_url(), true);
                    dm.sticker = Some(st);
                    return missing_prefixes;
                }
            }
        }

        // 4. Scan all `[...]` tokens in `dm.text` and populate any missing inline `dm.emots`
        //    Skip when `dm.sticker` already represents this entire single-token message (e.g.
        //    `text = "[夜奏未终动态表情包_摘面具]"` with `sticker = Some(...)`).
        let sticker_covers_whole_text = dm.sticker.is_some()
            && trimmed_text.starts_with('[')
            && trimmed_text.ends_with(']')
            && extract_bracket_tokens(trimmed_text).len() == 1;

        if !sticker_covers_whole_text {
            let tokens = extract_bracket_tokens(&dm.text);
            for tok in tokens {
                if dm.emots.iter().any(|e| e.token == tok) {
                    continue;
                }
                if let Some(entry) = lookup_entry(&tok) {
                    let mut em = DanmakuEmot {
                        token: tok,
                        url: entry.static_url.clone(),
                        animated_url: None,
                        static_url: Some(entry.static_url.clone()),
                        label: None,
                        width: entry.width,
                        height: entry.height,
                        is_dynamic: false,
                    };
                    apply_dual_urls(&mut em, &entry.static_url, entry.effective_anim_url(), false);
                    dm.emots.push(em);
                } else {
                    push_missing_prefix(&tok);
                }
            }
        }

        missing_prefixes
    }

    /// Start the non-blocking background disk load + core official pack preload + fast 4-way
    /// reverse concurrent `/x/emote/package` crawler once per process lifetime.
    pub fn ensure_background_sync_started(&self, rt_handle: &tokio::runtime::Handle) {
        if cfg!(test) {
            return;
        }
        if self
            .meta
            .sync_started
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }

        let cat = self.clone();
        rt_handle.spawn(async move {
            let disk_count = tokio::task::spawn_blocking({
                let c = cat.clone();
                move || c.load_from_disk_sync()
            })
            .await
            .unwrap_or(0);

            let Ok(client) = build_bili_http_client() else {
                return;
            };

            // Phase 1: Always ensure core official packs (1..=25: 小黄脸 + 动态 tv_小电视 + 2233/热词) are present immediately
            if disk_count < 150 {
                let core_ids: Vec<u32> = (1..=25).collect();
                let (entries, max_id) = fetch_reply_emote_packages(&client, &core_ids).await;
                if !entries.is_empty() {
                    cat.ingest_reply_batch(entries, max_id, false);
                }
            }

            let (cur_max_id, last_sync, cur_anim_count) = {
                cat.state
                    .read()
                    .map(|g| {
                        (
                            g.max_scanned_pkg_id,
                            g.last_sync_unix_secs,
                            g.by_static_sha1.len(),
                        )
                    })
                    .unwrap_or((0, 0, 0))
            };
            let now_secs = chrono::Utc::now().timestamp();

            // Warm v2 cache covering the full baseline floor synced within 24h: zero network crawl needed!
            if cur_max_id >= KNOWN_ACTIVE_PKG_FLOOR
                && cur_anim_count >= 1000
                && now_secs.saturating_sub(last_sync) < DAILY_TAIL_SYNC_SECS
            {
                tracing::debug!(
                    cached_tokens = disk_count,
                    cur_anim_count,
                    cur_max_id,
                    "Loaded warm v2 Bilibili emoticon index from disk"
                );
                return;
            }

            let mut total_added = 0usize;

            // Phase 2: Full baseline coverage (26..=KNOWN_ACTIVE_PKG_FLOOR) in REVERSE order
            // (11000 -> 26) with polite 4-way concurrency so modern animated packs (5500..11000+)
            // load in ~2-3s and mid-range ID gaps (e.g. 5800..6999) NEVER abort the crawl!
            if cur_max_id < KNOWN_ACTIVE_PKG_FLOOR || cur_anim_count < 1000 {
                let mut batches: Vec<(u32, u32)> = Vec::new();
                let mut end = KNOWN_ACTIVE_PKG_FLOOR;
                while end >= 26 {
                    let start = end.saturating_sub(BATCH_PKG_IDS - 1).max(26);
                    batches.push((start, end));
                    if start == 26 {
                        break;
                    }
                    end = start - 1;
                }

                let batches = Arc::new(batches);
                let cursor = Arc::new(AtomicUsize::new(0));
                let added_counter = Arc::new(AtomicUsize::new(0));
                let mut handles = Vec::with_capacity(SYNC_CONCURRENCY);

                for _ in 0..SYNC_CONCURRENCY {
                    let b_arc = Arc::clone(&batches);
                    let cur_arc = Arc::clone(&cursor);
                    let add_arc = Arc::clone(&added_counter);
                    let c_clone = cat.clone();
                    let cli = client.clone();
                    handles.push(tokio::spawn(async move {
                        loop {
                            let idx = cur_arc.fetch_add(1, Ordering::Relaxed);
                            let Some(&(start, end)) = b_arc.get(idx) else {
                                break;
                            };
                            let ids: Vec<u32> = (start..=end).collect();
                            let (entries, batch_max_id) =
                                fetch_reply_emote_packages(&cli, &ids).await;
                            if !entries.is_empty() {
                                add_arc.fetch_add(entries.len(), Ordering::Relaxed);
                                c_clone.ingest_reply_batch(entries, batch_max_id.max(end), false);
                            }
                            tokio::time::sleep(Duration::from_millis(BATCH_DELAY_MS)).await;
                        }
                    }));
                }

                for h in handles {
                    let _ = h.await;
                }
                total_added += added_counter.load(Ordering::Relaxed);
                if let Ok(mut g) = cat.state.write() {
                    if g.max_scanned_pkg_id < KNOWN_ACTIVE_PKG_FLOOR {
                        g.max_scanned_pkg_id = KNOWN_ACTIVE_PKG_FLOOR;
                    }
                }
                // Checkpoint right after baseline reverse crawl so animated packs are persisted immediately
                let c = cat.clone();
                let _ = tokio::task::spawn_blocking(move || c.save_to_disk_sync()).await;
            }

            // Phase 3: Tail delta probe upward above KNOWN_ACTIVE_PKG_FLOOR for newly released packs
            let tail_base = cat
                .state
                .read()
                .map(|g| g.max_scanned_pkg_id.max(KNOWN_ACTIVE_PKG_FLOOR))
                .unwrap_or(KNOWN_ACTIVE_PKG_FLOOR);
            let mut start_id = tail_base + 1;
            let mut empty_streak = 0u32;

            while start_id <= MAX_PKG_ID_CEILING && empty_streak < TAIL_EMPTY_STREAK_LIMIT {
                let end_id = (start_id + BATCH_PKG_IDS - 1).min(MAX_PKG_ID_CEILING);
                let ids: Vec<u32> = (start_id..=end_id).collect();
                let (entries, batch_max_id) = fetch_reply_emote_packages(&client, &ids).await;
                if entries.is_empty() {
                    empty_streak += 1;
                } else {
                    empty_streak = 0;
                    total_added += entries.len();
                    cat.ingest_reply_batch(entries, batch_max_id.max(end_id), false);
                }
                start_id = end_id + 1;
                tokio::time::sleep(Duration::from_millis(BATCH_DELAY_MS)).await;
            }

            // Stamp sync completion timestamp & persist atomically
            if let Ok(mut g) = cat.state.write() {
                g.last_sync_unix_secs = chrono::Utc::now().timestamp();
            }
            cat.notify_updated();
            let c = cat.clone();
            if let Ok(Err(err)) = tokio::task::spawn_blocking(move || c.save_to_disk_sync()).await {
                tracing::warn!(%err, "Failed to persist bilibili_emoticon_index.json");
            } else {
                tracing::info!(
                    tokens = cat.token_count(),
                    animated_sha1 = cat.animated_sha1_count(),
                    added = total_added,
                    "Synced Bilibili v2 full-category animated emoticon index"
                );
            }
        });
    }

    fn ingest_reply_batch(&self, entries: Vec<EmotCatalogEntry>, max_id: u32, stamp_now: bool) {
        let mut added_anim = false;
        if let Ok(mut g) = self.state.write() {
            if max_id > g.max_scanned_pkg_id {
                g.max_scanned_pkg_id = max_id;
            }
            if stamp_now {
                g.last_sync_unix_secs = chrono::Utc::now().timestamp();
            }
            for e in entries {
                if g.upsert_entry(None, e) {
                    added_anim = true;
                }
            }
        }
        if added_anim {
            self.notify_updated();
        }
    }

    /// Fetch room-scoped streamer fan-club / Guard / official live emoticons via `GetEmoticons`
    /// (carries `Cookie` when logged in; enforces 5-minute per-room cooldown).
    pub async fn refresh_room_emoticons(
        &self,
        client: &reqwest::Client,
        room_id: u64,
        cookie: Option<&str>,
        force: bool,
    ) -> usize {
        if room_id == 0 {
            return 0;
        }
        if !force {
            if let Ok(g) = self.meta.room_refresh_times.lock() {
                if let Some(last) = g.get(&room_id) {
                    if last.elapsed() < ROOM_REFRESH_COOLDOWN {
                        return 0;
                    }
                }
            }
        }
        if let Ok(mut g) = self.meta.room_refresh_times.lock() {
            if g.len() >= 64 && !g.contains_key(&room_id) {
                g.clear();
            }
            g.insert(room_id, Instant::now());
        }

        let url = format!(
            "https://api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id={room_id}"
        );
        let mut req = client
            .get(&url)
            .timeout(Duration::from_secs(6))
            .header("Referer", format!("https://live.bilibili.com/{room_id}"));
        if let Some(ck) = cookie.map(str::trim).filter(|s| !s.is_empty()) {
            req = req.header("Cookie", ck);
        }
        let Ok(resp) = req.send().await else {
            return 0;
        };
        let Ok(json) = resp.json::<serde_json::Value>().await else {
            return 0;
        };
        if json["code"].as_i64() != Some(0) {
            return 0;
        }
        let parsed = parse_live_get_emoticons_json(&json);
        self.ingest_entries(parsed)
    }

    /// Spawn a polite single-flight background discovery task for newly launched `[Prefix_Alias]`
    /// Garb / Digital-Card / Suit / UPOWER emoticon packages encountered in live chat.
    pub fn spawn_missing_prefixes_lookup(
        &self,
        rt_handle: &tokio::runtime::Handle,
        prefixes: Vec<String>,
    ) {
        if cfg!(test) || prefixes.is_empty() {
            return;
        }
        let mut to_query = Vec::new();
        if let Ok(mut seen) = self.meta.queried_prefixes.lock() {
            for p in prefixes {
                if seen.len() >= MAX_QUERIED_PREFIXES {
                    break;
                }
                if seen.insert(p.clone()) {
                    to_query.push(p);
                }
            }
        }
        if to_query.is_empty() {
            return;
        }
        if self
            .meta
            .prefix_lookup_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }

        let cat = self.clone();
        rt_handle.spawn(async move {
            let _guard = ResetFlagOnDrop(&cat.meta.prefix_lookup_in_flight);
            let Ok(client) = build_bili_http_client() else {
                return;
            };

            let mut added_any = false;

            // 1. Fast cooldown-gated tail probe on `/x/emote/package` (up to 8 batches = 2,000 IDs)
            //    to immediately discover newly published Digital Cards, UPOWER packs, or Garb suits.
            let allow_tail = cat
                .meta
                .last_tail_probe
                .lock()
                .ok()
                .map(|mut g| {
                    let ok = g
                        .map(|t| t.elapsed() >= TAIL_PROBE_COOLDOWN)
                        .unwrap_or(true);
                    if ok {
                        *g = Some(Instant::now());
                    }
                    ok
                })
                .unwrap_or(false);
            if allow_tail {
                let mut cursor_id = cat
                    .state
                    .read()
                    .map(|g| g.max_scanned_pkg_id.max(KNOWN_ACTIVE_PKG_FLOOR))
                    .unwrap_or(KNOWN_ACTIVE_PKG_FLOOR)
                    + 1;
                let mut empty_batches = 0u32;
                for _ in 0..8 {
                    if cursor_id > MAX_PKG_ID_CEILING || empty_batches >= 2 {
                        break;
                    }
                    let end_id = (cursor_id + BATCH_PKG_IDS - 1).min(MAX_PKG_ID_CEILING);
                    let ids: Vec<u32> = (cursor_id..=end_id).collect();
                    let (entries, max_id) = fetch_reply_emote_packages(&client, &ids).await;
                    if entries.is_empty() {
                        empty_batches += 1;
                    } else {
                        empty_batches = 0;
                        cat.ingest_reply_batch(entries, max_id.max(end_id), true);
                        added_any = true;
                    }
                    cursor_id = end_id + 1;
                    tokio::time::sleep(Duration::from_millis(BATCH_DELAY_MS)).await;
                }
            }

            // 2. Garb mall search -> `suit/detail` fallback (trying both full prefix & suffix-stripped core)
            for prefix in to_query.into_iter().take(2) {
                if prefix.eq_ignore_ascii_case("UPOWER") || prefix.eq_ignore_ascii_case("tv") {
                    continue;
                }
                for kw in strip_emoticon_pack_suffixes(&prefix) {
                    let suit_entries = fetch_garb_suit_emoticons_by_keyword(&client, &kw).await;
                    if !suit_entries.is_empty() {
                        cat.ingest_entries(suit_entries.into_iter().map(|e| (None, e)).collect());
                        added_any = true;
                        break;
                    }
                }
            }

            if added_any {
                cat.notify_updated();
                let c = cat.clone();
                let _ = tokio::task::spawn_blocking(move || c.save_to_disk_sync()).await;
            }
        });
    }
}

struct ResetFlagOnDrop<'a>(&'a AtomicBool);
impl Drop for ResetFlagOnDrop<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn build_bili_http_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .user_agent(BILI_UA)
        .build()
}

/// Parse `GET https://api.bilibili.com/x/emote/package?business=reply&ids=...` JSON response.
/// Returns `(entries, max_package_id_seen)`.
pub fn parse_reply_emote_packages_json(val: &serde_json::Value) -> (Vec<EmotCatalogEntry>, u32) {
    let mut out = Vec::new();
    let mut max_pkg_id = 0u32;
    let Some(packages) = val["data"]["packages"].as_array() else {
        return (out, max_pkg_id);
    };

    for pkg in packages {
        let pkg_id = pkg["id"].as_u64().unwrap_or(0) as u32;
        if pkg_id > max_pkg_id {
            max_pkg_id = pkg_id;
        }
        let pkg_type = pkg["type"].as_u64().unwrap_or(0);
        // Ignore pure text kaomoji packages (`type == 4`) that carry no image URL
        if pkg_type == 4 {
            continue;
        }
        let Some(emotes) = pkg["emote"].as_array() else {
            continue;
        };
        for em in emotes {
            let Some(token) = em["text"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let static_url = normalize_bili_https_url(em["url"].as_str());
            let webp_url = normalize_bili_https_url(em["webp_url"].as_str());
            let gif_url = normalize_bili_https_url(em["gif_url"].as_str());

            let Some(base_static) = static_url
                .or_else(|| gif_url.clone())
                .or_else(|| webp_url.clone())
            else {
                continue;
            };
            let anim_url = webp_url.or(gif_url).or_else(|| {
                url_is_inherently_animated(&base_static).then(|| base_static.clone())
            });

            let size_flag = em["meta"]["size"].as_u64().unwrap_or(1);
            let is_large = size_flag >= 2 || matches!(pkg_type, 3 | 12);
            let default_px = if is_large { 120 } else { 28 };
            let alias = em["meta"]["alias"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| derive_short_alias(token));

            out.push(EmotCatalogEntry {
                token: token.to_string(),
                alias,
                static_url: base_static,
                anim_url,
                width: default_px,
                height: default_px,
                is_large_sticker: is_large,
            });
        }
    }

    (out, max_pkg_id)
}

/// Parse `GET https://api.live.bilibili.com/xlive/web-ucenter/v2/emoticon/GetEmoticons?platform=pc&room_id=...`.
pub fn parse_live_get_emoticons_json(
    val: &serde_json::Value,
) -> Vec<(Option<String>, EmotCatalogEntry)> {
    let mut out = Vec::new();
    let Some(pkgs) = val["data"]["data"].as_array() else {
        return out;
    };

    for pkg in pkgs {
        let pkg_type = pkg["pkg_type"].as_u64().unwrap_or(0);
        let Some(list) = pkg["emoticons"].as_array() else {
            continue;
        };
        for em in list {
            let unique = em["emoticon_unique"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let raw_emoji = em["emoji"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let Some(token) = raw_emoji.map(str::to_string).or_else(|| unique.clone()) else {
                continue;
            };
            let Some(static_url) = normalize_bili_https_url(em["url"].as_str())
                .or_else(|| normalize_bili_https_url(em["img_url"].as_str()))
            else {
                continue;
            };
            let webp_url = normalize_bili_https_url(em["webp_url"].as_str())
                .or_else(|| normalize_bili_https_url(em["url_webp"].as_str()));
            let gif_url = normalize_bili_https_url(em["gif_url"].as_str());
            let is_dyn_flag = em["is_dynamic"].as_u64().unwrap_or(0) != 0
                || em["is_dynamic"].as_bool().unwrap_or(false);
            let anim_url = webp_url.or(gif_url).or_else(|| {
                (is_dyn_flag || url_is_inherently_animated(&static_url)).then(|| static_url.clone())
            });

            let w = em["width"].as_u64().unwrap_or(0) as u32;
            let h = em["height"].as_u64().unwrap_or(0) as u32;
            let is_large = pkg_type == 2
                || w >= 60
                || unique
                    .as_deref()
                    .is_some_and(|u| u.starts_with("room_") || u.starts_with("upower_"));
            let dim = if is_large { 120 } else { 28 };

            let entry = EmotCatalogEntry {
                alias: derive_short_alias(&token),
                token: token.clone(),
                static_url,
                anim_url,
                width: if w > 32 { w } else { dim },
                height: if h > 32 { h } else { dim },
                is_large_sticker: is_large,
            };

            let is_unique_only_sticker = unique
                .as_deref()
                .is_some_and(|u| is_room_unique_key(u) || is_official_unique_key(u))
                || is_room_unique_key(&token)
                || is_official_unique_key(&token);

            // Never push `room_*` or unbracketed `official_*` stickers into global bracketed
            // `by_token` (synthesizing `"[吃瓜]"` / `"[打call]"` would overwrite Pack #1 `小黄脸`
            // 28x28 inline emojis of the same name!).
            if !is_unique_only_sticker && !token.starts_with('[') {
                let mut bracketed = entry.clone();
                bracketed.token = format!("[{token}]");
                out.push((None, bracketed));
            }
            out.push((unique, entry));
        }
    }

    out
}

/// Parse `GET https://api.bilibili.com/x/garb/v2/mall/suit/detail?item_id=...` for `emoji_package` items.
pub fn parse_garb_suit_detail_json(val: &serde_json::Value) -> Vec<EmotCatalogEntry> {
    let mut out = Vec::new();
    let Some(pkgs) = val["data"]["suit_items"]["emoji_package"].as_array() else {
        return out;
    };
    for pkg in pkgs {
        let Some(items) = pkg["items"].as_array() else {
            continue;
        };
        for item in items {
            let Some(token) = item["name"].as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                continue;
            };
            let props = &item["properties"];
            let static_url = normalize_bili_https_url(props["image"].as_str());
            let webp_url = normalize_bili_https_url(props["image_webp"].as_str());
            let gif_url = normalize_bili_https_url(props["image_gif"].as_str());
            let Some(base_static) = static_url
                .or_else(|| webp_url.clone())
                .or_else(|| gif_url.clone())
            else {
                continue;
            };
            let anim_url = webp_url.or(gif_url);
            out.push(EmotCatalogEntry {
                token: token.to_string(),
                alias: derive_short_alias(token),
                static_url: base_static,
                anim_url,
                width: 120,
                height: 120,
                is_large_sticker: true,
            });
        }
    }
    out
}

async fn fetch_reply_emote_packages(
    client: &reqwest::Client,
    ids: &[u32],
) -> (Vec<EmotCatalogEntry>, u32) {
    if ids.is_empty() {
        return (Vec::new(), 0);
    }
    let csv: String = ids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let url = format!("https://api.bilibili.com/x/emote/package?business=reply&ids={csv}");
    let Ok(resp) = client
        .get(&url)
        .header("Referer", "https://www.bilibili.com/")
        .send()
        .await
    else {
        return (Vec::new(), 0);
    };
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return (Vec::new(), 0);
    };
    if json["code"].as_i64() != Some(0) {
        return (Vec::new(), 0);
    }
    parse_reply_emote_packages_json(&json)
}

fn percent_encode_query_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

async fn fetch_garb_suit_emoticons_by_keyword(
    client: &reqwest::Client,
    keyword: &str,
) -> Vec<EmotCatalogEntry> {
    let encoded = percent_encode_query_component(keyword);
    let search_url = format!(
        "https://api.bilibili.com/x/garb/v2/mall/home/search?key_word={encoded}&pn=1&ps=4"
    );
    let Ok(resp) = client
        .get(&search_url)
        .header("Referer", "https://www.bilibili.com/")
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return Vec::new();
    };
    let Some(list) = json["data"]["list"].as_array() else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in list.iter().take(3) {
        let item_id = item["item_id"].as_u64().unwrap_or(0);
        if item_id == 0 {
            continue;
        }
        let detail_url =
            format!("https://api.bilibili.com/x/garb/v2/mall/suit/detail?item_id={item_id}");
        if let Ok(d_resp) = client
            .get(&detail_url)
            .header("Referer", "https://www.bilibili.com/")
            .send()
            .await
        {
            if let Ok(d_json) = d_resp.json::<serde_json::Value>().await {
                out.extend(parse_garb_suit_detail_json(&d_json));
            }
        }
    }
    out
}

/// Format an unresolved raw Bilibili emoticon token into a clean human-readable `[短名]` fallback
/// (e.g. `"[UPOWER_34932979516_飞吻]"` -> `"[飞吻]"`), never leaking long numeric UIDs into chat.
pub fn humanize_unresolved_emot_token(token: &str) -> String {
    let alias = derive_short_alias(token);
    format!("[{alias}]")
}

#[allow(dead_code)]
fn _assert_path_helper(_p: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::LiveUser;

    #[test]
    fn normalizes_protocol_relative_urls_and_extracts_hdslb_sha1() {
        assert_eq!(
            normalize_bili_https_url(Some("//i0.hdslb.com/bfs/garb/item/abc.png")).as_deref(),
            Some("https://i0.hdslb.com/bfs/garb/item/abc.png")
        );
        assert_eq!(
            normalize_bili_https_url(Some("http://i0.hdslb.com/bfs/emote/1.gif")).as_deref(),
            Some("https://i0.hdslb.com/bfs/emote/1.gif")
        );
        assert_eq!(normalize_bili_https_url(Some("///evil")), None);

        let sha = extract_hdslb_sha1(
            "https://i0.hdslb.com/bfs/garb/item/862CA382a1b2c3d4e5f60123456789abcdef0123.png@100w_100h.webp?x=1",
        );
        assert_eq!(
            sha.as_deref(),
            Some("862ca382a1b2c3d4e5f60123456789abcdef0123")
        );
        assert_eq!(
            extract_bracket_tokens("太稳了[[doge]哈哈[逻辑小猫动态_猫猫祟祟][doge]"),
            vec!["[doge]", "[逻辑小猫动态_猫猫祟祟]"]
        );
        assert_eq!(
            humanize_unresolved_emot_token("[UPOWER_34932979516_飞吻]"),
            "[飞吻]"
        );
        assert_eq!(
            unwrap_live_emot_token("upower_[夜奏未终动态表情包_摘面具]"),
            "[夜奏未终动态表情包_摘面具]"
        );
        assert_eq!(
            strip_emoticon_pack_suffixes("夜奏未终动态表情包"),
            vec!["夜奏未终动态表情包", "夜奏未终", "夜奏未终动态"]
        );
    }

    #[test]
    fn resurrects_real_live_room_1900561793_yezhou_digital_card_packet_dual_url_no_dup_emots() {
        // Exact production response from `/x/emote/package?business=reply&ids=8058`
        let pkg_8058 = serde_json::json!({
            "code": 0,
            "data": {
                "packages": [
                    {
                        "id": 8058,
                        "type": 3,
                        "text": "夜奏未终动态表情包",
                        "emote": [
                            {
                                "id": 110360,
                                "package_id": 8058,
                                "text": "[夜奏未终动态表情包_摘面具]",
                                "url": "https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png",
                                "gif_url": "https://i0.hdslb.com/bfs/emote/0c068e1b45678571685140bd17ae134997d1b498.gif",
                                "webp_url": "https://i0.hdslb.com/bfs/emote/c23fc1a44a0144f082fe8ca306883b9f7309072e.webp",
                                "meta": { "size": 2, "alias": "摘面具" }
                            }
                        ]
                    }
                ]
            }
        });

        let cat = DynamicEmoticonCatalog::new();
        let mut rx = cat.subscribe_updates();
        let (entries, max_id) = parse_reply_emote_packages_json(&pkg_8058);
        assert_eq!(max_id, 8058);
        cat.ingest_entries(entries.into_iter().map(|e| (None, e)).collect());
        assert!(*rx.borrow_and_update() >= 1);

        // Exact live DANMU_MSG captured from room 1900561793 (`width: 20, height: 20, upower_[...]`)
        let mut dm = DanmakuMessage {
            room_id: 1900561793,
            text: "[夜奏未终动态表情包_摘面具]".into(),
            user: LiveUser::default(),
            sticker: Some(DanmakuEmot {
                token: "upower_[夜奏未终动态表情包_摘面具]".into(),
                url: "https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png".into(),
                width: 20,
                height: 20,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };

        let missing = cat.enrich_danmaku(&mut dm, true);
        assert!(missing.is_empty());
        // Must NOT push a duplicate entry into `dm.emots` when `dm.sticker` already covers the whole message!
        assert!(dm.emots.is_empty());
        let st = dm.sticker.expect("upgraded sticker");
        assert!(st.is_dynamic);
        assert_eq!(
            st.url,
            "https://i0.hdslb.com/bfs/emote/c23fc1a44a0144f082fe8ca306883b9f7309072e.webp"
        );
        assert_eq!(
            st.animated_url.as_deref(),
            Some("https://i0.hdslb.com/bfs/emote/c23fc1a44a0144f082fe8ca306883b9f7309072e.webp")
        );
        assert_eq!(
            st.static_url.as_deref(),
            Some("https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png")
        );
        // Bogus 20x20 live placeholder dimensions must be cleared to 0 so natural WebP aspect ratio wins
        assert_eq!(st.width, 0);
        assert_eq!(st.height, 0);

        // Also test missing-prefix extraction when token is wrapped in `upower_[...]` on a cold catalog
        let cold = DynamicEmoticonCatalog::new();
        let mut cold_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "摘面具".into(),
            sticker: Some(DanmakuEmot {
                token: "upower_[夜奏未终动态表情包_摘面具]".into(),
                url: "https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png".into(),
                width: 20,
                height: 20,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        let cold_missing = cold.enrich_danmaku(&mut cold_dm, true);
        assert_eq!(cold_missing, vec!["夜奏未终动态表情包"]);
    }

    #[test]
    fn resurrects_frozen_live_static_png_to_animated_webp_by_sha1_and_respects_toggle() {
        let reply_pkg = serde_json::json!({
            "code": 0,
            "data": {
                "packages": [
                    {
                        "id": 5203,
                        "type": 3,
                        "text": "逻辑小猫动态",
                        "emote": [
                            {
                                "text": "[逻辑小猫动态_猫猫祟祟]",
                                "url": "http://i0.hdslb.com/bfs/garb/862ca382a1b2c3d4e5f60123456789abcdef0123.png",
                                "gif_url": "http://i0.hdslb.com/bfs/garb/99999999a1b2c3d4e5f60123456789abcdef0123.gif",
                                "webp_url": "//i0.hdslb.com/bfs/garb/77777777a1b2c3d4e5f60123456789abcdef0123.webp",
                                "meta": { "size": 2, "alias": "猫猫祟祟" }
                            }
                        ]
                    },
                    {
                        "id": 1,
                        "type": 1,
                        "text": "小黄脸",
                        "emote": [
                            {
                                "text": "[doge]",
                                "url": "https://i0.hdslb.com/bfs/emote/3087d273a78ccaff4bb1e9972e2ba2a7583c9f11.png",
                                "meta": { "size": 1 }
                            }
                        ]
                    },
                    {
                        "id": 7511,
                        "type": 12,
                        "text": "充电表情",
                        "emote": [
                            {
                                "text": "[UPOWER_123456_打call]",
                                "url": "https://i0.hdslb.com/bfs/emote/1111222233334444555566667777888899990000.png",
                                "webp_url": "https://i0.hdslb.com/bfs/emote/aaaa222233334444555566667777888899990000.webp",
                                "meta": { "size": 2, "alias": "打call" }
                            }
                        ]
                    }
                ]
            }
        });

        let cat = DynamicEmoticonCatalog::new();
        let (entries, max_id) = parse_reply_emote_packages_json(&reply_pkg);
        assert_eq!(max_id, 7511);
        cat.ingest_entries(entries.into_iter().map(|e| (None, e)).collect());

        // Case A: Bilibili live DANMU_MSG sends ONLY static `.png` (`is_dynamic=false`) and short alias text `"猫猫祟祟"`!
        let mut frozen_live_dm = DanmakuMessage {
            room_id: 22747736,
            text: "猫猫祟祟".into(),
            user: LiveUser::default(),
            sticker: Some(DanmakuEmot {
                token: "猫猫祟祟".into(),
                url: "https://i0.hdslb.com/bfs/garb/862ca382a1b2c3d4e5f60123456789abcdef0123.png@162w_162h.webp".into(),
                width: 162,
                height: 162,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };

        // With `animate_emots = false`, active `url` stays static PNG while `animated_url` is still populated for instant UI toggling
        cat.enrich_danmaku(&mut frozen_live_dm, false);
        assert!(!frozen_live_dm.sticker.as_ref().unwrap().is_dynamic);
        assert!(frozen_live_dm.sticker.as_ref().unwrap().url.contains("862ca382"));
        assert!(frozen_live_dm
            .sticker
            .as_ref()
            .unwrap()
            .animated_url
            .as_deref()
            .unwrap()
            .ends_with(".webp"));

        // With `animate_emots = true`, 40-hex SHA-1 match resurrects genuine transparent animated WebP!
        cat.enrich_danmaku(&mut frozen_live_dm, true);
        let st = frozen_live_dm.sticker.expect("resurrected sticker");
        assert!(st.is_dynamic);
        assert_eq!(
            st.url,
            "https://i0.hdslb.com/bfs/garb/77777777a1b2c3d4e5f60123456789abcdef0123.webp"
        );

        // Case B: Inline mixed message without `extra.emots` populates both `[doge]` and animated `[UPOWER_123456_打call]`
        let mut inline_dm = DanmakuMessage {
            room_id: 22747736,
            text: "好听[doge][UPOWER_123456_打call][未知新包_比心]".into(),
            ..DanmakuMessage::default()
        };
        let missing = cat.enrich_danmaku(&mut inline_dm, true);
        assert_eq!(missing, vec!["未知新包"]);
        assert_eq!(inline_dm.emots.len(), 2);
        assert_eq!(inline_dm.emots[0].token, "[doge]");
        assert!(!inline_dm.emots[0].is_dynamic);
        assert_eq!(inline_dm.emots[1].token, "[UPOWER_123456_打call]");
        assert!(inline_dm.emots[1].is_dynamic);
        assert!(inline_dm.emots[1].url.ends_with(".webp"));
        assert!(inline_dm.emots[1].static_url.as_deref().unwrap().ends_with(".png"));
    }

    #[test]
    fn parses_live_room_emoticons_without_downgrading_animated_webp_and_persists_v2_compact() {
        let dir = std::env::temp_dir().join(format!(
            "canto_emot_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let cache_file = dir.join("bilibili_emoticon_index.json");

        // Write an outdated v1 truncated file first and verify v2 loader cleanly discards it!
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            &cache_file,
            r#"{"version":1,"max_scanned_pkg_id":6025,"last_sync_unix_secs":1798090454,"entries":[]}"#,
        )
        .unwrap();
        let cat_from_v1 = DynamicEmoticonCatalog::with_cache_path(cache_file.clone());
        assert_eq!(cat_from_v1.load_from_disk_sync(), 0);

        let cat = DynamicEmoticonCatalog::with_cache_path(cache_file.clone());

        // 1. Seed animated entry from reply package
        cat.ingest_entries(vec![(
            None,
            EmotCatalogEntry {
                token: "[星蝶_比心]".into(),
                alias: "比心".into(),
                static_url: "https://i0.hdslb.com/bfs/garb/aaaa111122223333444455556666777788889999.png".into(),
                anim_url: Some("https://i0.hdslb.com/bfs/garb/bbbb111122223333444455556666777788889999.webp".into()),
                width: 120,
                height: 120,
                is_large_sticker: true,
            },
        )]);

        // 2. Merge `GetEmoticons` room response containing static-only version of `[星蝶_比心]` + room sticker `room_888_01`
        let live_json = serde_json::json!({
            "code": 0,
            "data": {
                "data": [
                    {
                        "pkg_type": 2,
                        "emoticons": [
                            {
                                "emoji": "主播贴贴",
                                "emoticon_unique": "room_888_01",
                                "url": "//i0.hdslb.com/bfs/live/cccc111122223333444455556666777788889999.png",
                                "width": 162,
                                "height": 162,
                                "is_dynamic": 0
                            },
                            {
                                "emoji": "[星蝶_比心]",
                                "emoticon_unique": "garb_99",
                                "url": "https://i0.hdslb.com/bfs/garb/aaaa111122223333444455556666777788889999.png",
                                "width": 162,
                                "height": 162,
                                "is_dynamic": 0
                            }
                        ]
                    }
                ]
            }
        });
        cat.ingest_entries(parse_live_get_emoticons_json(&live_json));

        // Verify `GetEmoticons` static merge did NOT erase `anim_url`!
        let mut dm1 = DanmakuMessage {
            room_id: 888,
            text: "[星蝶_比心]".into(),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut dm1, true);
        assert!(dm1.sticker.as_ref().unwrap().url.ends_with(".webp"));
        assert!(dm1.sticker.as_ref().unwrap().is_dynamic);

        // Verify `emoticon_unique`-only room sticker resolves cleanly
        let mut dm2 = DanmakuMessage {
            room_id: 888,
            text: "主播贴贴".into(),
            sticker: Some(DanmakuEmot {
                token: "room_888_01".into(),
                url: String::new(),
                width: 0,
                height: 0,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut dm2, true);
        assert_eq!(
            dm2.sticker.as_ref().unwrap().url,
            "https://i0.hdslb.com/bfs/live/cccc111122223333444455556666777788889999.png"
        );

        // 3. Compact v3 disk persistence round-trip (only global `by_token` persists; room-only
        //    `room_888_01` stays isolated in memory `by_unique` and never pollutes the global index)
        cat.save_to_disk_sync().expect("save v3 index to disk");
        let saved_str = std::fs::read_to_string(&cache_file).unwrap();
        assert!(saved_str.contains("\"@0/garb/"), "expected compact @0/ prefix in disk file");
        assert!(
            !saved_str.contains("主播贴贴"),
            "room-exclusive sticker alias must never leak into global persisted token cache"
        );
        let cat_reloaded = DynamicEmoticonCatalog::with_cache_path(cache_file);
        assert_eq!(cat_reloaded.load_from_disk_sync(), 1);
        let mut dm3 = DanmakuMessage {
            room_id: 888,
            text: "[星蝶_比心]".into(),
            ..DanmakuMessage::default()
        };
        cat_reloaded.enrich_danmaku(&mut dm3, true);
        assert!(dm3.sticker.as_ref().unwrap().url.ends_with(".webp"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn room_sticker_never_collides_with_same_name_official_animated_sticker_or_plain_text() {
        let cat = DynamicEmoticonCatalog::new();

        // 1. Official Bilibili animated `[打call]` sticker is already in global catalog
        let official_static = "https://i0.hdslb.com/bfs/emote/1111111111111111111111111111111111111111.png";
        let official_webp = "https://i0.hdslb.com/bfs/emote/2222222222222222222222222222222222222222.webp";
        let room_chibi_png = "https://i0.hdslb.com/bfs/live/3333333333333333333333333333333333333333.png";

        cat.ingest_entries(vec![
            (
                Some("official_147".into()),
                EmotCatalogEntry {
                    token: "打call".into(),
                    alias: "打call".into(),
                    static_url: official_static.into(),
                    anim_url: Some(official_webp.into()),
                    width: 120,
                    height: 120,
                    is_large_sticker: true,
                },
            ),
            (
                None,
                EmotCatalogEntry {
                    token: "[打call]".into(),
                    alias: "打call".into(),
                    static_url: official_static.into(),
                    anim_url: Some(official_webp.into()),
                    width: 120,
                    height: 120,
                    is_large_sticker: true,
                },
            ),
        ]);

        // 2. Room `GetEmoticons` merges a room-exclusive streamer sticker ALSO named `"打call"`!
        let room_json = serde_json::json!({
            "code": 0,
            "data": {
                "data": [
                    {
                        "pkg_type": 2,
                        "emoticons": [
                            {
                                "emoji": "打call",
                                "emoticon_unique": "room_1900561793_999",
                                "url": room_chibi_png,
                                "width": 162,
                                "height": 162,
                                "is_dynamic": 0
                            }
                        ]
                    }
                ]
            }
        });
        cat.ingest_entries(parse_live_get_emoticons_json(&room_json));

        // 3A. Viewer sends the room-exclusive `"打call"` sticker (`room_1900561793_999` + chibi PNG):
        //     MUST stay chibi PNG and MUST NOT be hijacked by official animated `"打call"`!
        let mut room_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "打call".into(),
            sticker: Some(DanmakuEmot {
                token: "room_1900561793_999".into(),
                url: room_chibi_png.into(),
                width: 162,
                height: 162,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut room_dm, true);
        let st_room = room_dm.sticker.expect("room sticker preserved");
        assert_eq!(st_room.url, room_chibi_png);
        assert!(!st_room.is_dynamic);
        assert!(st_room.animated_url.is_none());

        // 3B. Even if `emoticon_unique` is omitted and `token` falls back to bare `"打call"`,
        //     mismatched SHA-1 MUST still block hijacking by official `"打call"`!
        let mut bare_token_room_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "打call".into(),
            sticker: Some(DanmakuEmot {
                token: "打call".into(),
                url: room_chibi_png.into(),
                width: 162,
                height: 162,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut bare_token_room_dm, true);
        let st_bare = bare_token_room_dm.sticker.expect("bare-token room sticker preserved");
        assert_eq!(st_bare.url, room_chibi_png);
        assert!(!st_bare.is_dynamic);

        // 3C. Viewer sends Bilibili's OFFICIAL `"打call"` sticker -> STILL resurrects official animated WebP!
        let mut official_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "打call".into(),
            sticker: Some(DanmakuEmot {
                token: "official_147".into(),
                url: official_static.into(),
                width: 162,
                height: 162,
                is_dynamic: false,
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut official_dm, true);
        let st_off = official_dm.sticker.expect("official sticker upgraded");
        assert_eq!(st_off.url, official_webp);
        assert!(st_off.is_dynamic);

        // 3D. Viewer types plain unbracketed text `"打call"` -> MUST stay plain text (NOT promoted to sticker)!
        let mut plain_text_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "打call".into(),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut plain_text_dm, true);
        assert!(plain_text_dm.sticker.is_none());
        assert!(plain_text_dm.emots.is_empty());

        // 3E. Unbracketed `official_*` large stickers in `GetEmoticons` MUST NEVER synthesize
        //     fake `"[吃瓜]"` keys that clobber Pack #1 `小黄脸` 28x28 inline `[吃瓜]`!
        let yellow_face_chigua = "https://i0.hdslb.com/bfs/emote/4444444444444444444444444444444444444444.png";
        let official_large_chigua = "https://i0.hdslb.com/bfs/live/5555555555555555555555555555555555555555.png";
        cat.ingest_entries(vec![(
            None,
            EmotCatalogEntry {
                token: "[吃瓜]".into(),
                alias: "吃瓜".into(),
                static_url: yellow_face_chigua.into(),
                anim_url: None,
                width: 28,
                height: 28,
                is_large_sticker: false,
            },
        )]);
        let get_emots_with_official = serde_json::json!({
            "code": 0,
            "data": {
                "data": [
                    {
                        "pkg_type": 2,
                        "emoticons": [
                            {
                                "emoji": "吃瓜",
                                "emoticon_unique": "official_150",
                                "url": official_large_chigua,
                                "width": 162,
                                "height": 162,
                                "is_dynamic": 0
                            },
                            {
                                "emoji": "晚安~",
                                "emoticon_unique": "room_1900561793_888",
                                "url": room_chibi_png,
                                "width": 162,
                                "height": 162,
                                "is_dynamic": 0
                            }
                        ]
                    }
                ]
            }
        });
        cat.ingest_entries(parse_live_get_emoticons_json(&get_emots_with_official));

        let mut inline_chigua_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "前排[吃瓜]看戏".into(),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut inline_chigua_dm, true);
        assert!(inline_chigua_dm.sticker.is_none());
        assert_eq!(inline_chigua_dm.emots.len(), 1);
        assert_eq!(
            inline_chigua_dm.emots[0].url, yellow_face_chigua,
            "Pack #1 小黄脸 [吃瓜] must NEVER be overwritten by 162x162 official_150 large sticker"
        );

        let mut wanan_room_dm = DanmakuMessage {
            room_id: 1900561793,
            text: "晚安~".into(),
            sticker: Some(DanmakuEmot {
                token: "room_1900561793_888".into(),
                url: room_chibi_png.into(),
                ..DanmakuEmot::default()
            }),
            ..DanmakuMessage::default()
        };
        cat.enrich_danmaku(&mut wanan_room_dm, true);
        assert_eq!(
            wanan_room_dm.sticker.as_ref().and_then(|s| s.label.as_deref()),
            Some("晚安~"),
            "enrich_danmaku must populate authoritative sticker.label from room catalog"
        );
    }
}
