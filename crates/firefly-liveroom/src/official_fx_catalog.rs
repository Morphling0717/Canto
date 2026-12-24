//! Dynamic Bilibili Official Live Effect (VAP MP4 + JSON) & Gift Animation Catalog.
//!
//! Fetches and indexes Bilibili's unauthenticated public live-room effect catalogs:
//! 1. `GetEffectConfListV2` (primary: `data.full_sc_resource.conf_list`) with fallback to
//!    `GetEffectConfList` (`data.conf_list`) — ~2,515+ official transparent-alpha VAP MP4 + JSON animations.
//! 2. `giftPanel/giftConfig` — ~1,039+ gifts carrying authoritative `effect_id`, `webp`, `gif`, `img_basic`,
//!    `name`, `price`, and `coin_type`.
//! 3. `giftPanel/getGiftDetail` — on-demand single-gift lookup for brand-new seasonal/limited-time gifts
//!    or unboxed blind-box prizes that were not present when the catalog last synced.
//!
//! Built-in verified Guard onboarding effects (`397` Captain / `398` Admiral / `399` Governor) are seeded
//! as offline-safe fallbacks and automatically updated whenever online sync succeeds.
//!
//! Security: Strictly allowlists HTTPS URLs hosted on official Bilibili CDN domains
//! (`*.hdslb.com` / `*.bilivideo.com`). Malformed or non-Bilibili records are ignored cleanly.

use crate::emoticon_catalog::normalize_bili_https_url;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

const BILI_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const INDEX_SCHEMA_VERSION: u32 = 1;
const REFRESH_TTL_SECS: i64 = 6 * 3600; // 6 hours
const DETAIL_NEGATIVE_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_EFFECT_RECORDS: usize = 8_192;
const MAX_GIFT_META_RECORDS: usize = 8_192;

pub const GUARD_CAPTAIN_EFFECT_ID: u64 = 397;
pub const GUARD_ADMIRAL_EFFECT_ID: u64 = 398;
pub const GUARD_GOVERNOR_EFFECT_ID: u64 = 399;

/// Known Bilibili blind-box opening VAP effect IDs (`live.gift.blindboxresult.img`).
pub const KNOWN_BLIND_BOX_EFFECT_IDS: &[u64] = &[633, 715, 1382, 1841, 2347, 6624, 6625];

pub fn is_known_blind_box_effect(effect_id: u64, display_name: &str) -> bool {
    KNOWN_BLIND_BOX_EFFECT_IDS.contains(&effect_id) || display_name.contains("盲盒")
}

/// Map Bilibili's inverted `guard_level` (`3=舰长`, `2=提督`, `1=总督`) to verified official effect IDs.
pub fn resolve_guard_effect_id(guard_level: u8) -> Option<u64> {
    match guard_level {
        3 => Some(GUARD_CAPTAIN_EFFECT_ID),
        2 => Some(GUARD_ADMIRAL_EFFECT_ID),
        1 => Some(GUARD_GOVERNOR_EFFECT_ID),
        _ => None,
    }
}

/// Strictly verify that a URL uses HTTPS on an official Bilibili CDN domain (`hdslb.com` / `bilivideo.com`).
pub fn is_allowed_bili_fx_url(raw: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host_lc = host.to_ascii_lowercase();
    host_lc == "hdslb.com"
        || host_lc.ends_with(".hdslb.com")
        || host_lc == "bilivideo.com"
        || host_lc.ends_with(".bilivideo.com")
}

fn sanitize_bili_fx_url(raw: Option<&str>, expected_ext: Option<&str>) -> Option<String> {
    let normalized = normalize_bili_https_url(raw)?;
    if !is_allowed_bili_fx_url(&normalized) {
        return None;
    }
    if let Some(ext) = expected_ext {
        let path_part = normalized
            .split('#')
            .next()
            .unwrap_or(&normalized)
            .split('?')
            .next()
            .unwrap_or(&normalized)
            .to_ascii_lowercase();
        if !path_part.ends_with(ext) {
            return None;
        }
    }
    Some(normalized)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OfficialFxRecord {
    pub effect_id: u64,
    #[serde(default)]
    pub effect_type: u32,
    pub mp4_url: String,
    pub json_url: String,
    #[serde(default)]
    pub bind_gift_ids: Vec<u64>,
    #[serde(default)]
    pub md5: String,
    #[serde(default)]
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OfficialGiftMeta {
    pub gift_id: u64,
    pub name: String,
    #[serde(default)]
    pub price_gold: u64,
    #[serde(default)]
    pub coin_type: String,
    #[serde(default)]
    pub effect_id: Option<u64>,
    #[serde(default)]
    pub img_basic: Option<String>,
    #[serde(default)]
    pub webp: Option<String>,
    #[serde(default)]
    pub gif: Option<String>,
}

/// Compact summary item served to Darkroom UI for searching & auditioning official animations.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OfficialFxCatalogItem {
    pub effect_id: u64,
    /// `"guard"` | `"blind_box"` | `"gift"` | `"entry"` | `"special"`
    pub kind: String,
    #[serde(default)]
    pub effect_type: u32,
    #[serde(default)]
    pub is_blind_box: bool,
    pub display_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guard_level: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gift_id: Option<u64>,
    #[serde(default)]
    pub price_gold: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub file_size: u64,
    #[serde(default)]
    pub cached_locally: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PersistedOfficialFxIndex {
    version: u32,
    last_sync_ts: i64,
    effects: BTreeMap<u64, OfficialFxRecord>,
    gifts: BTreeMap<u64, OfficialGiftMeta>,
}

#[derive(Default)]
struct CatalogInner {
    effects: HashMap<u64, OfficialFxRecord>,
    gifts: HashMap<u64, OfficialGiftMeta>,
    /// Secondary fallback lookup built from `effect.bind_gift_ids` when `gift.effect_id` is absent.
    bind_gift_to_effect: HashMap<u64, u64>,
    last_sync_ts: i64,
}

impl CatalogInner {
    fn seed_builtin_guards(&mut self) {
        let builtins = [
            OfficialFxRecord {
                effect_id: GUARD_CAPTAIN_EFFECT_ID,
                effect_type: 3,
                mp4_url: "https://i0.hdslb.com/bfs/live/d84f5d5acba55418cfcb2afc78f15054fb3f2a52.mp4".into(),
                json_url: "https://i0.hdslb.com/bfs/live/b1916c8b0046b2546e480cf668b1befe698cbebf.json".into(),
                bind_gift_ids: Vec::new(),
                md5: "54e3edf4fccfb36b974148534e83c799".into(),
                file_size: 1_115_286,
            },
            OfficialFxRecord {
                effect_id: GUARD_ADMIRAL_EFFECT_ID,
                effect_type: 3,
                mp4_url: "https://i0.hdslb.com/bfs/live/bedb6d6eda54fc41021f101436df476d002de0cd.mp4".into(),
                json_url: "https://i0.hdslb.com/bfs/live/6c6392057672ed040111c5c438277e0606b32f21.json".into(),
                bind_gift_ids: Vec::new(),
                md5: "9127eceea4c88275d7d440515357a33b".into(),
                file_size: 1_431_289,
            },
            OfficialFxRecord {
                effect_id: GUARD_GOVERNOR_EFFECT_ID,
                effect_type: 3,
                mp4_url: "https://i0.hdslb.com/bfs/live/0e4f2dd7be9ea1f924b77eaa14fa415fa2a0c67c.mp4".into(),
                json_url: "https://i0.hdslb.com/bfs/live/032fafc0e29e2db4b48ae7ad13e75c9e550acc95.json".into(),
                bind_gift_ids: Vec::new(),
                md5: "58921267963fc100f004f105db609edd".into(),
                file_size: 1_430_453,
            },
        ];
        for rec in builtins {
            self.effects.entry(rec.effect_id).or_insert(rec);
        }
    }

    fn rebuild_bind_gift_index(&mut self) {
        self.bind_gift_to_effect.clear();
        // Sort deterministically by effect_id ascending; prefer larger non-empty mp4 if multiple
        // records share a gift_id (when authoritative `gift.effect_id` is unavailable).
        let mut records: Vec<&OfficialFxRecord> = self.effects.values().collect();
        records.sort_by_key(|r| r.effect_id);
        for rec in records {
            for &gid in &rec.bind_gift_ids {
                if gid == 0 {
                    continue;
                }
                match self.bind_gift_to_effect.get(&gid).copied() {
                    None => {
                        self.bind_gift_to_effect.insert(gid, rec.effect_id);
                    }
                    Some(prev_id) => {
                        let prev_sz = self
                            .effects
                            .get(&prev_id)
                            .map(|e| e.file_size)
                            .unwrap_or(0);
                        if rec.file_size > prev_sz {
                            self.bind_gift_to_effect.insert(gid, rec.effect_id);
                        }
                    }
                }
            }
        }
    }

    fn resolve_gift_effect_id(&self, gift_id: u64) -> Option<u64> {
        if gift_id == 0 {
            return None;
        }
        // 1. Authoritative `giftConfig` / `roomGiftList` primary `effect_id`
        if let Some(meta) = self.gifts.get(&gift_id) {
            if let Some(eid) = meta.effect_id.filter(|&id| id > 0) {
                if self.effects.contains_key(&eid) {
                    return Some(eid);
                }
            }
        }
        // 2. Fallback to `conf_list.bind_gift_ids` reverse index
        self.bind_gift_to_effect
            .get(&gift_id)
            .copied()
            .filter(|eid| self.effects.contains_key(eid))
    }
}

#[derive(Clone)]
pub struct DynamicOfficialFxCatalog {
    inner: Arc<RwLock<CatalogInner>>,
    persist_path: Option<PathBuf>,
    refresh_in_flight: Arc<AtomicBool>,
    enrich_in_flight: Arc<AtomicBool>,
    detail_checked_at: Arc<Mutex<HashMap<u64, Instant>>>,
    http: reqwest::Client,
}

impl Default for DynamicOfficialFxCatalog {
    fn default() -> Self {
        Self::new_in_memory()
    }
}

impl DynamicOfficialFxCatalog {
    pub fn new_in_memory() -> Self {
        let mut inner = CatalogInner::default();
        inner.seed_builtin_guards();
        Self {
            inner: Arc::new(RwLock::new(inner)),
            persist_path: None,
            refresh_in_flight: Arc::new(AtomicBool::new(false)),
            enrich_in_flight: Arc::new(AtomicBool::new(false)),
            detail_checked_at: Arc::new(Mutex::new(HashMap::new())),
            http: build_fx_http_client(),
        }
    }

    pub fn load_or_new(data_dir: &Path) -> Self {
        let path = data_dir.join("bilibili_official_fx_index.json");
        let mut inner = CatalogInner::default();
        if let Ok(raw) = std::fs::read(&path) {
            if let Ok(saved) = serde_json::from_slice::<PersistedOfficialFxIndex>(&raw) {
                if saved.version == INDEX_SCHEMA_VERSION {
                    for (id, rec) in saved.effects {
                        if is_allowed_bili_fx_url(&rec.mp4_url)
                            && is_allowed_bili_fx_url(&rec.json_url)
                        {
                            inner.effects.insert(id, rec);
                        }
                    }
                    inner.gifts = saved.gifts.into_iter().collect();
                    inner.last_sync_ts = saved.last_sync_ts;
                }
            }
        }
        inner.seed_builtin_guards();
        inner.rebuild_bind_gift_index();
        Self {
            inner: Arc::new(RwLock::new(inner)),
            persist_path: Some(path),
            refresh_in_flight: Arc::new(AtomicBool::new(false)),
            enrich_in_flight: Arc::new(AtomicBool::new(false)),
            detail_checked_at: Arc::new(Mutex::new(HashMap::new())),
            http: build_fx_http_client(),
        }
    }

    pub fn effect_count_sync(&self) -> usize {
        self.inner.read().map(|g| g.effects.len()).unwrap_or(0)
    }

    pub fn lookup_effect_sync(&self, effect_id: u64) -> Option<OfficialFxRecord> {
        let guard = self.inner.read().ok()?;
        guard.effects.get(&effect_id).cloned()
    }

    pub fn lookup_guard_effect_sync(&self, guard_level: u8) -> Option<OfficialFxRecord> {
        let eid = resolve_guard_effect_id(guard_level)?;
        self.lookup_effect_sync(eid)
    }

    pub fn resolve_gift_effect_id_sync(&self, gift_id: u64) -> Option<u64> {
        let guard = self.inner.read().ok()?;
        guard.resolve_gift_effect_id(gift_id)
    }

    /// Resolve blind-box opening effect (`original_gift_id` -> e.g. `#715 心动盲盒`) and optional
    /// distinct prize effect (`prize_gift_id`) for high-value jackpot follow-up playback.
    pub fn resolve_blind_box_effects_sync(
        &self,
        box_gift_id: u64,
        prize_gift_id: u64,
    ) -> (Option<u64>, Option<u64>) {
        let Ok(guard) = self.inner.read() else {
            return (None, None);
        };
        let box_eid = guard.resolve_gift_effect_id(box_gift_id);
        let prize_eid = guard.resolve_gift_effect_id(prize_gift_id);
        match box_eid {
            Some(beid) => (Some(beid), prize_eid.filter(|&peid| peid != beid)),
            None => (prize_eid, None),
        }
    }

    pub fn lookup_gift_meta_sync(&self, gift_id: u64) -> Option<OfficialGiftMeta> {
        let guard = self.inner.read().ok()?;
        guard.gifts.get(&gift_id).cloned()
    }

    /// Directly upsert official effect records and gift metadata into the in-memory index
    /// and rebuild reverse lookup tables (used by runtime syncing and unit tests).
    pub fn upsert_effects_and_gifts_sync(
        &self,
        effects: &[OfficialFxRecord],
        gifts: &[OfficialGiftMeta],
    ) {
        if let Ok(mut guard) = self.inner.write() {
            for rec in effects {
                guard.effects.insert(rec.effect_id, rec.clone());
            }
            for meta in gifts {
                guard.gifts.insert(meta.gift_id, meta.clone());
            }
            guard.rebuild_bind_gift_index();
        }
    }

    /// Upsert entries already discovered by `roomGiftList` (`gift_catalog.rs`) so room-specific
    /// seasonal gifts with `effect_id` immediately resolve without waiting for `giftConfig`.
    pub fn absorb_room_gift_entries(&self, entries: &[crate::GiftCatalogEntry]) {
        if entries.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.inner.write() {
            for e in entries {
                if e.id == 0 {
                    continue;
                }
                if guard.gifts.len() >= MAX_GIFT_META_RECORDS && !guard.gifts.contains_key(&e.id) {
                    break;
                }
                let entry = guard.gifts.entry(e.id).or_insert_with(|| OfficialGiftMeta {
                    gift_id: e.id,
                    name: e.name.clone(),
                    price_gold: e.price_gold,
                    coin_type: e.coin_type.clone(),
                    effect_id: e.effect_id,
                    img_basic: e.img_basic.clone(),
                    webp: e.webp.clone(),
                    gif: e.gif.clone(),
                });
                if entry.name.is_empty() && !e.name.is_empty() {
                    entry.name = e.name.clone();
                }
                if entry.effect_id.is_none() && e.effect_id.is_some() {
                    entry.effect_id = e.effect_id;
                }
                if entry.img_basic.is_none() {
                    entry.img_basic = e.img_basic.clone();
                }
                if entry.webp.is_none() {
                    entry.webp = e.webp.clone();
                }
                if entry.gif.is_none() {
                    entry.gif = e.gif.clone();
                }
            }
        }
    }

    /// Return a UI-friendly summary catalog covering ALL playable official VAP effects:
    /// 1) Built-in Guard onboarding trio (`397`/`398`/`399`) + other `type=3` Guard/Honor effects;
    /// 2) Blind-box opening effects (`kind="blind_box"`, e.g. `#715`, `#6624`, `#1841`);
    /// 3) Full-screen gift effects (`kind="gift"`, all ~2,170 `type=1` effects, named sorted by price desc);
    /// 4) Official entry banners (`kind="entry"`, ~200 `type=5` effects);
    /// 5) Special / wealth-level / PK effects (`kind="special"`, ~93 `type=2` effects).
    pub fn list_catalog_summary_sync<F>(&self, is_cached: F) -> Vec<OfficialFxCatalogItem>
    where
        F: Fn(u64) -> bool,
    {
        let Ok(guard) = self.inner.read() else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(guard.effects.len());
        let mut emitted = std::collections::HashSet::with_capacity(guard.effects.len());

        // 1. Guard trio always pinned at the top
        for (gl, eid, label, price_gold) in [
            (3u8, GUARD_CAPTAIN_EFFECT_ID, "恭喜舰长登船（官方大航海）", 198_000u64),
            (2u8, GUARD_ADMIRAL_EFFECT_ID, "恭喜提督就任（官方大航海）", 1_998_000u64),
            (1u8, GUARD_GOVERNOR_EFFECT_ID, "恭喜总督上任（官方大航海）", 19_998_000u64),
        ] {
            if let Some(rec) = guard.effects.get(&eid) {
                emitted.insert(eid);
                out.push(OfficialFxCatalogItem {
                    effect_id: eid,
                    kind: "guard".into(),
                    effect_type: rec.effect_type,
                    is_blind_box: false,
                    display_name: label.into(),
                    guard_level: Some(gl),
                    gift_id: None,
                    price_gold,
                    icon_url: None,
                    file_size: rec.file_size,
                    cached_locally: is_cached(eid),
                });
            }
        }

        // Map each effect_id to its highest-price named gift metadata (from both `gift.effect_id`
        // and `rec.bind_gift_ids`) so enriched gifts automatically attach real names, prices & icons.
        let mut best_gift_by_effect: HashMap<u64, &OfficialGiftMeta> = HashMap::new();
        for meta in guard.gifts.values() {
            if meta.name.trim().is_empty() {
                continue;
            }
            if let Some(eid) = guard.resolve_gift_effect_id(meta.gift_id) {
                match best_gift_by_effect.get(&eid) {
                    None => {
                        best_gift_by_effect.insert(eid, meta);
                    }
                    Some(prev) => {
                        if meta.price_gold > prev.price_gold {
                            best_gift_by_effect.insert(eid, meta);
                        }
                    }
                }
            }
        }
        // Also scan `rec.bind_gift_ids` directly for any effect whose gift maps cleanly in `gifts`
        for rec in guard.effects.values() {
            if best_gift_by_effect.contains_key(&rec.effect_id) {
                continue;
            }
            for &gid in &rec.bind_gift_ids {
                if let Some(meta) = guard.gifts.get(&gid) {
                    if meta.name.trim().is_empty() {
                        continue;
                    }
                    match best_gift_by_effect.get(&rec.effect_id) {
                        None => {
                            best_gift_by_effect.insert(rec.effect_id, meta);
                        }
                        Some(prev) => {
                            if meta.price_gold > prev.price_gold {
                                best_gift_by_effect.insert(rec.effect_id, meta);
                            }
                        }
                    }
                }
            }
        }

        let mut blind_boxes: Vec<OfficialFxCatalogItem> = Vec::new();
        let mut gift_items: Vec<OfficialFxCatalogItem> = Vec::new();
        let mut extra_guards: Vec<OfficialFxCatalogItem> = Vec::new();
        let mut entry_items: Vec<OfficialFxCatalogItem> = Vec::new();
        let mut special_items: Vec<OfficialFxCatalogItem> = Vec::new();

        for rec in guard.effects.values() {
            if emitted.contains(&rec.effect_id) {
                continue;
            }
            let meta = best_gift_by_effect.get(&rec.effect_id).copied();
            let first_bind_gid = rec.bind_gift_ids.first().copied();
            let meta_name = meta.map(|m| m.name.as_str()).unwrap_or("");
            let is_bb = is_known_blind_box_effect(rec.effect_id, meta_name);

            let (kind, display_name) = if is_bb {
                let label = if !meta_name.is_empty() {
                    meta_name.to_string()
                } else {
                    format!("官方盲盒动画 #{}", rec.effect_id)
                };
                ("blind_box", label)
            } else if rec.effect_type == 3 {
                let label = if !meta_name.is_empty() {
                    meta_name.to_string()
                } else {
                    format!("大航海/荣耀特效 #{}", rec.effect_id)
                };
                ("guard", label)
            } else if rec.effect_type == 5 {
                ("entry", format!("官方进房横幅 #{}", rec.effect_id))
            } else if rec.effect_type == 2 {
                let label = if !meta_name.is_empty() {
                    meta_name.to_string()
                } else {
                    format!("荣耀/活动特效 #{}", rec.effect_id)
                };
                ("special", label)
            } else {
                let label = if !meta_name.is_empty() {
                    meta_name.to_string()
                } else if let Some(gid) = first_bind_gid {
                    format!("活动/限定礼物 #{gid}")
                } else {
                    format!("官方全屏特效 #{}", rec.effect_id)
                };
                ("gift", label)
            };

            let item = OfficialFxCatalogItem {
                effect_id: rec.effect_id,
                kind: kind.into(),
                effect_type: rec.effect_type,
                is_blind_box: is_bb,
                display_name,
                guard_level: None,
                gift_id: meta.map(|m| m.gift_id).or(first_bind_gid),
                price_gold: meta.map(|m| m.price_gold).unwrap_or(0),
                icon_url: meta.and_then(|m| {
                    m.webp
                        .clone()
                        .or_else(|| m.img_basic.clone())
                        .or_else(|| m.gif.clone())
                }),
                file_size: rec.file_size,
                cached_locally: is_cached(rec.effect_id),
            };

            match kind {
                "blind_box" => blind_boxes.push(item),
                "guard" => extra_guards.push(item),
                "entry" => entry_items.push(item),
                "special" => special_items.push(item),
                _ => gift_items.push(item),
            }
        }

        let sort_by_price_then_named = |a: &OfficialFxCatalogItem, b: &OfficialFxCatalogItem| {
            let a_has_icon = a.icon_url.is_some();
            let b_has_icon = b.icon_url.is_some();
            b.price_gold
                .cmp(&a.price_gold)
                .then_with(|| b_has_icon.cmp(&a_has_icon))
                .then_with(|| a.display_name.cmp(&b.display_name))
                .then_with(|| a.effect_id.cmp(&b.effect_id))
        };
        blind_boxes.sort_by(sort_by_price_then_named);
        gift_items.sort_by(sort_by_price_then_named);
        extra_guards.sort_by(|a, b| b.file_size.cmp(&a.file_size).then_with(|| b.effect_id.cmp(&a.effect_id)));
        entry_items.sort_by(|a, b| b.file_size.cmp(&a.file_size).then_with(|| b.effect_id.cmp(&a.effect_id)));
        special_items.sort_by(|a, b| b.file_size.cmp(&a.file_size).then_with(|| b.effect_id.cmp(&a.effect_id)));

        out.extend(extra_guards);
        out.extend(blind_boxes);
        out.extend(gift_items);
        out.extend(entry_items);
        out.extend(special_items);
        out
    }

    /// Returns true if the catalog has a significant number of `type=1` gift effects whose
    /// `bind_gift_ids` have not yet been enriched with Chinese names/prices/icons via `getGiftDetail`.
    pub fn needs_name_enrichment(&self) -> bool {
        if self.enrich_in_flight.load(Ordering::Acquire) {
            return false;
        }
        let Ok(guard) = self.inner.read() else {
            return false;
        };
        let mut missing = 0usize;
        for rec in guard.effects.values() {
            if rec.effect_type != 1 {
                continue;
            }
            let has_named = rec.bind_gift_ids.iter().any(|gid| {
                guard
                    .gifts
                    .get(gid)
                    .map(|m| !m.name.trim().is_empty())
                    .unwrap_or(false)
            });
            if !has_named && rec.bind_gift_ids.iter().any(|&gid| gid > 0) {
                missing += 1;
                if missing >= 25 {
                    return true;
                }
            }
        }
        false
    }

    /// Gently batch-enrich missing gift names, prices, and icons for all ~1,528 event/seasonal
    /// `type=1` effects via `getGiftDetail?gift_ids=...` (60 IDs per batch, 120ms spacing),
    /// then persist atomically so subsequent startups load all 2,170+ named gifts offline.
    pub fn spawn_enrich_missing_gift_names(&self, rt: &tokio::runtime::Handle, room_id: u64) {
        if !self.needs_name_enrichment() {
            return;
        }
        if self
            .enrich_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let this = self.clone();
        rt.spawn(async move {
            this.enrich_missing_gift_names_inner(room_id).await;
            this.enrich_in_flight.store(false, Ordering::Release);
        });
    }

    async fn enrich_missing_gift_names_inner(&self, room_id: u64) {
        let missing_gids: Vec<u64> = {
            let Ok(guard) = self.inner.read() else {
                return;
            };
            let mut set = std::collections::BTreeSet::new();
            for rec in guard.effects.values() {
                if rec.effect_type != 1 {
                    continue;
                }
                for &gid in &rec.bind_gift_ids {
                    if gid == 0 {
                        continue;
                    }
                    let has_named = guard
                        .gifts
                        .get(&gid)
                        .map(|m| !m.name.trim().is_empty())
                        .unwrap_or(false);
                    if !has_named {
                        set.insert(gid);
                    }
                }
            }
            // Reverse so newest high gift_ids enrich first
            set.into_iter().rev().collect()
        };

        if missing_gids.is_empty() {
            return;
        }

        let effective_room = if room_id > 0 { room_id } else { 1 };
        let mut total_added = 0usize;
        let mut batch_idx = 0usize;

        for chunk in missing_gids.chunks(60) {
            batch_idx += 1;
            if let Some((metas, effs)) =
                fetch_gift_detail_batch(&self.http, effective_room, chunk).await
            {
                if !metas.is_empty() || !effs.is_empty() {
                    if let Ok(mut guard) = self.inner.write() {
                        for m in metas {
                            if guard.gifts.len() < MAX_GIFT_META_RECORDS
                                || guard.gifts.contains_key(&m.gift_id)
                            {
                                guard.gifts.insert(m.gift_id, m);
                                total_added += 1;
                            }
                        }
                        for rec in effs {
                            if guard.effects.len() < MAX_EFFECT_RECORDS
                                || guard.effects.contains_key(&rec.effect_id)
                            {
                                guard.effects.entry(rec.effect_id).or_insert(rec);
                            }
                        }
                        guard.rebuild_bind_gift_index();
                    }
                }
            }
            // Polite pacing between batches
            if batch_idx.is_multiple_of(8) {
                self.persist_snapshot_async().await;
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }

        if total_added > 0 {
            self.persist_snapshot_async().await;
            tracing::info!(
                enriched_gifts = total_added,
                "Batch-enriched remaining official Bilibili gift names & icons via getGiftDetail"
            );
        }
    }

    async fn persist_snapshot_async(&self) {
        let Some(path) = self.persist_path.clone() else {
            return;
        };
        let payload = {
            let Ok(guard) = self.inner.read() else {
                return;
            };
            PersistedOfficialFxIndex {
                version: INDEX_SCHEMA_VERSION,
                last_sync_ts: guard.last_sync_ts,
                effects: guard.effects.iter().map(|(&k, v)| (k, v.clone())).collect(),
                gifts: guard.gifts.iter().map(|(&k, v)| (k, v.clone())).collect(),
            }
        };
        let _ = tokio::task::spawn_blocking(move || save_index_atomic(&path, &payload)).await;
    }

    pub fn needs_refresh(&self) -> bool {
        let Ok(guard) = self.inner.read() else {
            return true;
        };
        if guard.effects.len() <= 3 || guard.gifts.is_empty() {
            return true;
        }
        let now = chrono::Utc::now().timestamp();
        now.saturating_sub(guard.last_sync_ts) >= REFRESH_TTL_SECS
    }

    /// Spawn a background catalog sync if stale or forced. Never blocks the caller.
    pub fn spawn_background_refresh(
        &self,
        rt: &tokio::runtime::Handle,
        room_id: u64,
        force: bool,
    ) {
        if !force && !self.needs_refresh() {
            return;
        }
        let this = self.clone();
        let rt_clone = rt.clone();
        rt.spawn(async move {
            let _ = this.refresh_for_room(room_id, force).await;
            this.spawn_enrich_missing_gift_names(&rt_clone, room_id);
        });
    }

    /// Fetch `GetEffectConfListV2` (fallback `GetEffectConfList`) and `giftConfig` for `room_id`.
    /// Single-flight protected so concurrent callers never duplicate upstream HTTP requests.
    pub async fn refresh_for_room(&self, room_id: u64, force: bool) -> (usize, usize) {
        if !force && !self.needs_refresh() {
            return (0, 0);
        }
        if self
            .refresh_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return (0, 0);
        }

        let effective_room = if room_id > 0 { room_id } else { 1 };
        let (effects, gifts) = tokio::join!(
            fetch_effect_conf_list(&self.http, effective_room),
            fetch_gift_config(&self.http, effective_room),
        );

        let eff_count = effects.len();
        let gift_count = gifts.len();

        let snapshot_to_save = {
            if let Ok(mut guard) = self.inner.write() {
                for rec in effects {
                    if guard.effects.len() >= MAX_EFFECT_RECORDS
                        && !guard.effects.contains_key(&rec.effect_id)
                    {
                        break;
                    }
                    guard.effects.insert(rec.effect_id, rec);
                }
                for meta in gifts {
                    if guard.gifts.len() >= MAX_GIFT_META_RECORDS
                        && !guard.gifts.contains_key(&meta.gift_id)
                    {
                        break;
                    }
                    guard.gifts.insert(meta.gift_id, meta);
                }
                guard.seed_builtin_guards();
                guard.rebuild_bind_gift_index();
                if eff_count > 0 || gift_count > 0 {
                    guard.last_sync_ts = chrono::Utc::now().timestamp();
                    Some(PersistedOfficialFxIndex {
                        version: INDEX_SCHEMA_VERSION,
                        last_sync_ts: guard.last_sync_ts,
                        effects: guard.effects.iter().map(|(&k, v)| (k, v.clone())).collect(),
                        gifts: guard.gifts.iter().map(|(&k, v)| (k, v.clone())).collect(),
                    })
                } else {
                    None
                }
            } else {
                None
            }
        };

        self.refresh_in_flight.store(false, Ordering::Release);

        if let (Some(path), Some(payload)) = (self.persist_path.as_ref(), snapshot_to_save) {
            let path = path.clone();
            let _ = tokio::task::spawn_blocking(move || save_index_atomic(&path, &payload)).await;
        }

        if eff_count > 0 || gift_count > 0 {
            tracing::info!(
                room_id = effective_room,
                official_effects = eff_count,
                official_gifts = gift_count,
                "Synced Bilibili official VAP gift/guard effect catalog"
            );
        }
        (eff_count, gift_count)
    }

    /// Background on-demand `getGiftDetail` lookup for a newly launched / unknown `gift_id`.
    /// Negative-cached for 30 minutes per `gift_id` to prevent repeated requests on non-FX gifts.
    pub fn spawn_on_demand_gift_detail(
        &self,
        rt: &tokio::runtime::Handle,
        gift_id: u64,
        room_id: u64,
    ) {
        if gift_id == 0 {
            return;
        }
        {
            let Ok(mut map) = self.detail_checked_at.lock() else {
                return;
            };
            if let Some(last) = map.get(&gift_id) {
                if last.elapsed() < DETAIL_NEGATIVE_TTL {
                    return;
                }
            }
            if map.len() > 2_048 {
                map.retain(|_, t| t.elapsed() < DETAIL_NEGATIVE_TTL);
            }
            map.insert(gift_id, Instant::now());
        }

        let this = self.clone();
        rt.spawn(async move {
            let effective_room = if room_id > 0 { room_id } else { 1 };
            let Some((meta, effects)) =
                fetch_single_gift_detail(&this.http, effective_room, gift_id).await
            else {
                return;
            };
            let snapshot_to_save = {
                if let Ok(mut guard) = this.inner.write() {
                    let mut changed = false;
                    if let Some(m) = meta {
                        guard.gifts.insert(m.gift_id, m);
                        changed = true;
                    }
                    for rec in effects {
                        guard.effects.insert(rec.effect_id, rec);
                        changed = true;
                    }
                    if changed {
                        guard.rebuild_bind_gift_index();
                        Some(PersistedOfficialFxIndex {
                            version: INDEX_SCHEMA_VERSION,
                            last_sync_ts: guard.last_sync_ts,
                            effects: guard.effects.iter().map(|(&k, v)| (k, v.clone())).collect(),
                            gifts: guard.gifts.iter().map(|(&k, v)| (k, v.clone())).collect(),
                        })
                    } else {
                        None
                    }
                } else {
                    None
                }
            };
            if let (Some(path), Some(payload)) = (this.persist_path.as_ref(), snapshot_to_save) {
                let path = path.clone();
                let _ =
                    tokio::task::spawn_blocking(move || save_index_atomic(&path, &payload)).await;
            }
        });
    }
}

fn build_fx_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(BILI_UA)
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

fn save_index_atomic(path: &Path, payload: &PersistedOfficialFxIndex) {
    let Some(parent) = path.parent() else {
        return;
    };
    let _ = std::fs::create_dir_all(parent);
    let Ok(bytes) = serde_json::to_vec(payload) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, &bytes).is_ok() {
        let _ = std::fs::rename(&tmp, path);
    }
}

/// Parse BOTH `GetEffectConfListV2` (`data.full_sc_resource.conf_list`) and non-V2
/// `GetEffectConfList` (`data.conf_list`) payloads cleanly, filtering to official CDN `.mp4` + `.json`.
pub fn parse_effect_conf_list_json(val: &serde_json::Value) -> Vec<OfficialFxRecord> {
    let list = val["data"]["full_sc_resource"]["conf_list"]
        .as_array()
        .or_else(|| val["data"]["conf_list"].as_array());
    let Some(records) = list else {
        return Vec::new();
    };
    parse_effect_record_array(records)
}

fn parse_effect_record_array(records: &[serde_json::Value]) -> Vec<OfficialFxRecord> {
    let mut out = Vec::with_capacity(records.len());
    for item in records {
        let effect_id = item["id"].as_u64().unwrap_or(0);
        if effect_id == 0 {
            continue;
        }
        let mp4_url = sanitize_bili_fx_url(item["web_mp4"].as_str(), Some(".mp4"))
            .or_else(|| sanitize_bili_fx_url(item["vertical_mp4"].as_str(), Some(".mp4")))
            .or_else(|| sanitize_bili_fx_url(item["horizontal_mp4"].as_str(), Some(".mp4")));
        let json_url = sanitize_bili_fx_url(item["web_mp4_json"].as_str(), Some(".json"));
        let (Some(mp4_url), Some(json_url)) = (mp4_url, json_url) else {
            continue;
        };
        let effect_type = item["type"].as_u64().unwrap_or(0) as u32;
        let bind_gift_ids = item["bind_gift_ids"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_u64().filter(|&id| id > 0))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let md5 = item["web_mp4_md5"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let file_size = item["web_mp4_file_size"].as_u64().unwrap_or(0);
        out.push(OfficialFxRecord {
            effect_id,
            effect_type,
            mp4_url,
            json_url,
            bind_gift_ids,
            md5,
            file_size,
        });
    }
    out
}

/// Parse `xlive/web-room/v1/giftPanel/giftConfig` (`data.list`).
pub fn parse_gift_config_json(val: &serde_json::Value) -> Vec<OfficialGiftMeta> {
    let Some(list) = val["data"]["list"].as_array() else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(list.len());
    for item in list {
        let gift_id = item["id"].as_u64().unwrap_or(0);
        if gift_id == 0 {
            continue;
        }
        let name = item["name"].as_str().unwrap_or_default().trim().to_string();
        let price_gold = item["price"].as_u64().unwrap_or(0);
        let coin_type = item["coin_type"].as_str().unwrap_or_default().to_string();
        let effect_id = item["effect_id"].as_u64().filter(|&id| id > 0);
        let img_basic = sanitize_bili_fx_url(item["img_basic"].as_str(), None);
        let webp = sanitize_bili_fx_url(item["webp"].as_str(), None);
        let gif = sanitize_bili_fx_url(item["gif"].as_str(), None);
        out.push(OfficialGiftMeta {
            gift_id,
            name,
            price_gold,
            coin_type,
            effect_id,
            img_basic,
            webp,
            gif,
        });
    }
    out
}

/// Parse ALL items in `xlive/web-room/v1/giftPanel/getGiftDetail` (`data.list[*]`).
pub fn parse_gift_detail_batch_json(
    val: &serde_json::Value,
) -> (Vec<OfficialGiftMeta>, Vec<OfficialFxRecord>) {
    let Some(list) = val["data"]["list"].as_array() else {
        return (Vec::new(), Vec::new());
    };
    let mut metas = Vec::with_capacity(list.len());
    let mut effects = Vec::new();
    for entry in list {
        let cfg = &entry["config"];
        let gift_id = cfg["id"].as_u64().unwrap_or(0);
        if gift_id > 0 {
            let name = cfg["name"].as_str().unwrap_or_default().trim().to_string();
            metas.push(OfficialGiftMeta {
                gift_id,
                name,
                price_gold: cfg["price"].as_u64().unwrap_or(0),
                coin_type: cfg["coin_type"].as_str().unwrap_or_default().to_string(),
                effect_id: cfg["effect_id"].as_u64().filter(|&id| id > 0),
                img_basic: sanitize_bili_fx_url(cfg["img_basic"].as_str(), None),
                webp: sanitize_bili_fx_url(cfg["webp"].as_str(), None),
                gif: sanitize_bili_fx_url(cfg["gif"].as_str(), None),
            });
        }
        if let Some(arr) = entry["full_sc_effect"].as_array() {
            let mut parsed = parse_effect_record_array(arr);
            for rec in &mut parsed {
                if gift_id > 0 && !rec.bind_gift_ids.contains(&gift_id) {
                    rec.bind_gift_ids.push(gift_id);
                }
            }
            effects.extend(parsed);
        }
    }
    (metas, effects)
}

/// Parse single-gift `xlive/web-room/v1/giftPanel/getGiftDetail` (`data.list[0]`).
pub fn parse_gift_detail_json(
    val: &serde_json::Value,
) -> Option<(Option<OfficialGiftMeta>, Vec<OfficialFxRecord>)> {
    let (mut metas, effects) = parse_gift_detail_batch_json(val);
    let meta = if metas.is_empty() {
        None
    } else {
        Some(metas.remove(0))
    };
    if meta.is_none() && effects.is_empty() {
        None
    } else {
        Some((meta, effects))
    }
}

async fn fetch_effect_conf_list(client: &reqwest::Client, room_id: u64) -> Vec<OfficialFxRecord> {
    let referer = format!("https://live.bilibili.com/{room_id}");
    // 1. Primary V2 endpoint
    let v2_url = format!(
        "https://api.live.bilibili.com/xlive/general-interface/v1/fullScSpecialEffect/GetEffectConfListV2?platform=pc&room_id={room_id}&source=live&build=0&base_version=0"
    );
    if let Ok(resp) = client
        .get(&v2_url)
        .header("Referer", &referer)
        .timeout(Duration::from_secs(12))
        .send()
        .await
    {
        if let Ok(json) = resp.json::<serde_json::Value>().await {
            if json["code"].as_i64() == Some(0) {
                let parsed = parse_effect_conf_list_json(&json);
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }
    }

    // 2. Fallback V1 endpoint
    let v1_url = format!(
        "https://api.live.bilibili.com/xlive/general-interface/v1/fullScSpecialEffect/GetEffectConfList?platform=pc&room_id={room_id}&area_parent_id=0&area_id=0&source=live&build=0&base_version="
    );
    if let Ok(resp) = client
        .get(&v1_url)
        .header("Referer", &referer)
        .timeout(Duration::from_secs(12))
        .send()
        .await
    {
        if let Ok(json) = resp.json::<serde_json::Value>().await {
            if json["code"].as_i64() == Some(0) {
                return parse_effect_conf_list_json(&json);
            }
        }
    }
    Vec::new()
}

async fn fetch_gift_config(client: &reqwest::Client, room_id: u64) -> Vec<OfficialGiftMeta> {
    let url = format!(
        "https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/giftConfig?platform=pc&room_id={room_id}"
    );
    let Ok(resp) = client
        .get(&url)
        .header("Referer", format!("https://live.bilibili.com/{room_id}"))
        .timeout(Duration::from_secs(10))
        .send()
        .await
    else {
        return Vec::new();
    };
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return Vec::new();
    };
    if json["code"].as_i64() != Some(0) {
        return Vec::new();
    }
    parse_gift_config_json(&json)
}

async fn fetch_gift_detail_batch(
    client: &reqwest::Client,
    room_id: u64,
    gift_ids: &[u64],
) -> Option<(Vec<OfficialGiftMeta>, Vec<OfficialFxRecord>)> {
    if gift_ids.is_empty() {
        return None;
    }
    let joined = gift_ids
        .iter()
        .map(|id| id.to_string())
        .collect::<Vec<_>>()
        .join(",");
    let url = format!(
        "https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/getGiftDetail?platform=pc&room_id={room_id}&area_parent_id=0&area_id=0&source=live&build=-99998&gift_ids={joined}&ruid=0"
    );
    let resp = client
        .get(&url)
        .header("Referer", format!("https://live.bilibili.com/{room_id}"))
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    let json = resp.json::<serde_json::Value>().await.ok()?;
    if json["code"].as_i64() != Some(0) {
        return None;
    }
    let res = parse_gift_detail_batch_json(&json);
    if res.0.is_empty() && res.1.is_empty() {
        None
    } else {
        Some(res)
    }
}

async fn fetch_single_gift_detail(
    client: &reqwest::Client,
    room_id: u64,
    gift_id: u64,
) -> Option<(Option<OfficialGiftMeta>, Vec<OfficialFxRecord>)> {
    let (mut metas, effects) = fetch_gift_detail_batch(client, room_id, &[gift_id]).await?;
    let meta = if metas.is_empty() {
        None
    } else {
        Some(metas.remove(0))
    };
    Some((meta, effects))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_inverted_bilibili_guard_levels_and_seeds_builtin_fallbacks() {
        assert_eq!(resolve_guard_effect_id(3), Some(397));
        assert_eq!(resolve_guard_effect_id(2), Some(398));
        assert_eq!(resolve_guard_effect_id(1), Some(399));
        assert_eq!(resolve_guard_effect_id(0), None);
        assert_eq!(resolve_guard_effect_id(4), None);

        let cat = DynamicOfficialFxCatalog::new_in_memory();
        let cap = cat.lookup_guard_effect_sync(3).expect("captain 397 seeded");
        assert_eq!(cap.effect_id, 397);
        assert!(cap.mp4_url.ends_with(".mp4"));
        assert!(cap.json_url.ends_with(".json"));
        assert!(cat.lookup_guard_effect_sync(2).is_some());
        assert!(cat.lookup_guard_effect_sync(1).is_some());
    }

    #[test]
    fn parses_both_v2_and_v1_conf_list_and_blocks_non_bilibili_hosts() {
        let v2 = serde_json::json!({
            "code": 0,
            "data": {
                "full_sc_resource": {
                    "conf_list": [
                        {
                            "id": 701,
                            "type": 1,
                            "web_mp4": "https://i0.hdslb.com/bfs/live/supercar.mp4",
                            "web_mp4_json": "https://i0.hdslb.com/bfs/live/supercar.json",
                            "bind_gift_ids": [32092],
                            "web_mp4_md5": "AABBCC",
                            "web_mp4_file_size": 295520
                        },
                        {
                            "id": 9999,
                            "type": 1,
                            "web_mp4": "https://evil.example.com/bfs/live/spoof.mp4",
                            "web_mp4_json": "https://i0.hdslb.com/bfs/live/spoof.json",
                            "bind_gift_ids": [123]
                        },
                        {
                            "id": 9998,
                            "type": 1,
                            "web_mp4": "https://hdslb.com.evil.com/x.mp4",
                            "web_mp4_json": "https://i0.hdslb.com/x.json"
                        }
                    ]
                }
            }
        });
        let recs_v2 = parse_effect_conf_list_json(&v2);
        assert_eq!(recs_v2.len(), 1);
        assert_eq!(recs_v2[0].effect_id, 701);
        assert_eq!(recs_v2[0].md5, "aabbcc");

        let v1 = serde_json::json!({
            "code": 0,
            "data": {
                "conf_list": [
                    {
                        "id": 643,
                        "type": 1,
                        "web_mp4": "http://i1.hdslb.com/bfs/live/firework.mp4",
                        "web_mp4_json": "//i2.hdslb.com/bfs/live/firework.json",
                        "bind_gift_ids": [31883],
                        "web_mp4_file_size": 500000
                    }
                ]
            }
        });
        let recs_v1 = parse_effect_conf_list_json(&v1);
        assert_eq!(recs_v1.len(), 1);
        assert_eq!(recs_v1[0].effect_id, 643);
        assert!(recs_v1[0].mp4_url.starts_with("https://i1.hdslb.com/"));
        assert!(recs_v1[0].json_url.starts_with("https://i2.hdslb.com/"));
    }

    #[test]
    fn gift_config_primary_effect_id_takes_precedence_and_detail_parses() {
        let detail = serde_json::json!({
            "code": 0,
            "data": {
                "list": [{
                    "config": {
                        "id": 32092,
                        "name": "极速超跑",
                        "price": 100000,
                        "coin_type": "gold",
                        "effect_id": 701,
                        "img_basic": "https://s1.hdslb.com/bfs/live/car.png",
                        "webp": "https://i0.hdslb.com/bfs/live/car.webp",
                        "gif": "https://i0.hdslb.com/bfs/live/car.gif"
                    },
                    "full_sc_effect": [{
                        "id": 701,
                        "type": 1,
                        "web_mp4": "https://i0.hdslb.com/bfs/live/car.mp4",
                        "web_mp4_json": "https://i0.hdslb.com/bfs/live/car.json",
                        "bind_gift_ids": [32092],
                        "web_mp4_file_size": 295520
                    }]
                }]
            }
        });
        let (meta, effs) = parse_gift_detail_json(&detail).expect("parsed detail");
        let meta = meta.expect("gift meta");
        assert_eq!(meta.gift_id, 32092);
        assert_eq!(meta.effect_id, Some(701));
        assert_eq!(effs.len(), 1);
        assert_eq!(effs[0].effect_id, 701);

        let cat = DynamicOfficialFxCatalog::new_in_memory();
        {
            let mut g = cat.inner.write().unwrap();
            // Insert two effects binding gift 32092 (701 and larger 999); authoritative gift.effect_id=701 must win!
            g.effects.insert(701, effs[0].clone());
            g.effects.insert(
                999,
                OfficialFxRecord {
                    effect_id: 999,
                    effect_type: 1,
                    mp4_url: "https://i0.hdslb.com/bfs/live/other.mp4".into(),
                    json_url: "https://i0.hdslb.com/bfs/live/other.json".into(),
                    bind_gift_ids: vec![32092],
                    md5: String::new(),
                    file_size: 9_000_000,
                },
            );
            g.gifts.insert(32092, meta);
            g.rebuild_bind_gift_index();
        }
        assert_eq!(cat.resolve_gift_effect_id_sync(32092), Some(701));

        let summary = cat.list_catalog_summary_sync(|eid| eid == 397);
        assert_eq!(summary[0].effect_id, 397);
        assert!(summary[0].cached_locally);
        assert!(summary.iter().any(|it| it.effect_id == 701 && it.display_name == "极速超跑"));
    }

    #[test]
    fn batch_detail_parses_multiple_gifts_and_categorizes_all_5_fx_kinds() {
        let batch = serde_json::json!({
            "code": 0,
            "data": {
                "list": [
                    {
                        "config": {
                            "id": 32251,
                            "name": "心动盲盒",
                            "price": 15000,
                            "coin_type": "gold",
                            "effect_id": 715,
                            "webp": "https://i0.hdslb.com/bfs/live/box.webp"
                        },
                        "full_sc_effect": [{
                            "id": 715,
                            "type": 1,
                            "web_mp4": "https://i0.hdslb.com/bfs/live/715.mp4",
                            "web_mp4_json": "https://i0.hdslb.com/bfs/live/715.json",
                            "bind_gift_ids": [32251],
                            "web_mp4_file_size": 190000
                        }]
                    },
                    {
                        "config": {
                            "id": 33513,
                            "name": "焰皇神碑",
                            "price": 100000,
                            "coin_type": "gold",
                            "effect_id": 1338,
                            "webp": "https://i0.hdslb.com/bfs/live/monument.webp"
                        },
                        "full_sc_effect": [{
                            "id": 1338,
                            "type": 1,
                            "web_mp4": "https://i0.hdslb.com/bfs/live/1338.mp4",
                            "web_mp4_json": "https://i0.hdslb.com/bfs/live/1338.json",
                            "bind_gift_ids": [33513],
                            "web_mp4_file_size": 824696
                        }]
                    }
                ]
            }
        });
        let (metas, effs) = parse_gift_detail_batch_json(&batch);
        assert_eq!(metas.len(), 2);
        assert_eq!(effs.len(), 2);

        let cat = DynamicOfficialFxCatalog::new_in_memory();
        {
            let mut g = cat.inner.write().unwrap();
            for e in effs {
                g.effects.insert(e.effect_id, e);
            }
            for m in metas {
                g.gifts.insert(m.gift_id, m);
            }
            g.effects.insert(
                6279,
                OfficialFxRecord {
                    effect_id: 6279,
                    effect_type: 5,
                    mp4_url: "https://i0.hdslb.com/bfs/live/6279.mp4".into(),
                    json_url: "https://i0.hdslb.com/bfs/live/6279.json".into(),
                    bind_gift_ids: Vec::new(),
                    md5: String::new(),
                    file_size: 200_000,
                },
            );
            g.effects.insert(
                1076,
                OfficialFxRecord {
                    effect_id: 1076,
                    effect_type: 2,
                    mp4_url: "https://i0.hdslb.com/bfs/live/1076.mp4".into(),
                    json_url: "https://i0.hdslb.com/bfs/live/1076.json".into(),
                    bind_gift_ids: Vec::new(),
                    md5: String::new(),
                    file_size: 113_000,
                },
            );
            g.rebuild_bind_gift_index();
        }

        // Blind box 32251 -> #715 primary; prize 33513 -> #1338 distinct secondary!
        assert_eq!(cat.resolve_blind_box_effects_sync(32251, 33513), (Some(715), Some(1338)));
        // Ordinary prize without own full-screen effect -> #715 primary, None secondary!
        assert_eq!(cat.resolve_blind_box_effects_sync(32251, 999999), (Some(715), None));

        let summary = cat.list_catalog_summary_sync(|_| false);
        assert!(summary.iter().any(|x| x.effect_id == 397 && x.kind == "guard"));
        assert!(summary.iter().any(|x| x.effect_id == 715 && x.kind == "blind_box" && x.is_blind_box));
        assert!(summary.iter().any(|x| x.effect_id == 1338 && x.kind == "gift" && x.display_name == "焰皇神碑"));
        assert!(summary.iter().any(|x| x.effect_id == 6279 && x.kind == "entry"));
        assert!(summary.iter().any(|x| x.effect_id == 1076 && x.kind == "special"));
    }
}
