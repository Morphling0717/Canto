//! Local disk LRU cache, pre-warmer, and VAP JSON validator for Bilibili official live effects.
//!
//! Stores downloaded official MP4 + VAP layout JSON files under `{data_dir}/bili_official_fx/`:
//! - Atomic write (`.tmp` -> `rename`) so partial downloads never corrupt `<video>` playback.
//! - Single-flight per-`effect_id` download locks so concurrent OBS + Desktop + Spout2 viewers
//!   share one upstream CDN fetch.
//! - Bounded disk LRU (`256 MiB` default cap) that ALWAYS pins Guard trio (`397` / `398` / `399`).
//! - Strict domain allowlist (`*.hdslb.com` / `*.bilivideo.com`), ISO-BMFF `ftyp` magic check,
//!   optional MD5 verification, and VAP v2 `rgbFrame`/`aFrame` geometry validation.

use anyhow::{anyhow, bail, Context, Result};
use dashmap::DashMap;
use firefly_liveroom::{
    is_allowed_bili_fx_url, DynamicOfficialFxCatalog, OfficialFxCatalogItem, OfficialFxRecord,
    GUARD_ADMIRAL_EFFECT_ID, GUARD_CAPTAIN_EFFECT_ID, GUARD_GOVERNOR_EFFECT_ID,
};
use md5::Digest as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tokio::sync::Mutex as AsyncMutex;

const BILI_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Default maximum disk budget for cached official Bilibili MP4 + JSON files (`256 MiB`).
pub const OFFICIAL_FX_CACHE_BUDGET_BYTES: u64 = 256 * 1024 * 1024;
/// Hard single-file download safety cap for an official MP4 (`16 MiB`).
pub const MAX_OFFICIAL_FX_MP4_BYTES: usize = 16 * 1024 * 1024;
/// Hard single-file download safety cap for a VAP companion JSON (`4 MiB`).
pub const MAX_OFFICIAL_FX_JSON_BYTES: usize = 4 * 1024 * 1024;

fn is_pinned_guard_effect(effect_id: u64) -> bool {
    matches!(
        effect_id,
        GUARD_CAPTAIN_EFFECT_ID | GUARD_ADMIRAL_EFFECT_ID | GUARD_GOVERNOR_EFFECT_ID
    )
}

/// Sniff ISO-BMFF (`mp4`/`m4v`) file header (`bytes[4..8] == b"ftyp"`).
pub fn is_valid_mp4_header(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[4..8] == b"ftyp"
}

/// Sniff Matroska/WebM EBML header (`1A 45 DF A3`).
pub fn is_valid_webm_header(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && bytes[0..4] == [0x1A, 0x45, 0xDF, 0xA3]
}

/// Validate a Tencent VAP v2 companion JSON (`info.w/h`, `videoW/H`, `rgbFrame`, `aFrame`).
pub fn validate_vap_layout_json(bytes: &[u8]) -> Result<()> {
    let val: serde_json::Value =
        serde_json::from_slice(bytes).context("VAP layout JSON parse error")?;
    let info = val
        .get("info")
        .and_then(|v| v.as_object())
        .ok_or_else(|| anyhow!("VAP layout JSON missing `info` object"))?;

    let w = info.get("w").and_then(|v| v.as_u64()).unwrap_or(0);
    let h = info.get("h").and_then(|v| v.as_u64()).unwrap_or(0);
    let vw = info.get("videoW").and_then(|v| v.as_u64()).unwrap_or(0);
    let vh = info.get("videoH").and_then(|v| v.as_u64()).unwrap_or(0);
    if w == 0 || h == 0 || vw == 0 || vh == 0 || vw > 4096 || vh > 4096 {
        bail!("VAP layout JSON invalid canvas/video dimensions ({w}x{h} / {vw}x{vh})");
    }

    let check_rect = |key: &str| -> Result<()> {
        let arr = info
            .get(key)
            .and_then(|v| v.as_array())
            .ok_or_else(|| anyhow!("VAP layout JSON missing `{key}`"))?;
        if arr.len() != 4 {
            bail!("VAP `{key}` must contain 4 numbers");
        }
        let x = arr[0].as_u64().ok_or_else(|| anyhow!("bad `{key}[0]`"))?;
        let y = arr[1].as_u64().ok_or_else(|| anyhow!("bad `{key}[1]`"))?;
        let rw = arr[2].as_u64().ok_or_else(|| anyhow!("bad `{key}[2]`"))?;
        let rh = arr[3].as_u64().ok_or_else(|| anyhow!("bad `{key}[3]`"))?;
        if rw == 0 || rh == 0 || x.saturating_add(rw) > vw || y.saturating_add(rh) > vh {
            bail!("VAP `{key}` [{x},{y},{rw},{rh}] exceeds video bounds {vw}x{vh}");
        }
        Ok(())
    };
    check_rect("rgbFrame")?;
    check_rect("aFrame")?;
    Ok(())
}

fn cache_key_stem(rec: &OfficialFxRecord) -> String {
    let tag: String = if rec.md5.len() >= 8 && rec.md5.bytes().all(|b| b.is_ascii_hexdigit()) {
        rec.md5[..8].to_ascii_lowercase()
    } else {
        let mut hasher = md5::Md5::new();
        hasher.update(rec.mp4_url.as_bytes());
        hasher.update(b"|");
        hasher.update(rec.json_url.as_bytes());
        let hex_full = format!("{:x}", hasher.finalize());
        hex_full[..8].to_string()
    };
    format!("fx_{}_{}", rec.effect_id, tag)
}

#[derive(Clone)]
pub struct OfficialFxStore {
    cache_dir: PathBuf,
    catalog: DynamicOfficialFxCatalog,
    budget_bytes: u64,
    locks: Arc<DashMap<u64, Arc<AsyncMutex<()>>>>,
    http: reqwest::Client,
}

impl OfficialFxStore {
    pub fn new(data_dir: &Path, catalog: DynamicOfficialFxCatalog) -> Self {
        Self::with_budget(data_dir, catalog, OFFICIAL_FX_CACHE_BUDGET_BYTES)
    }

    pub fn with_budget(
        data_dir: &Path,
        catalog: DynamicOfficialFxCatalog,
        budget_bytes: u64,
    ) -> Self {
        let cache_dir = data_dir.join("bili_official_fx");
        let _ = std::fs::create_dir_all(&cache_dir);
        let http = reqwest::Client::builder()
            .user_agent(BILI_UA)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            cache_dir,
            catalog,
            budget_bytes,
            locks: Arc::new(DashMap::new()),
            http,
        }
    }

    pub fn catalog(&self) -> &DynamicOfficialFxCatalog {
        &self.catalog
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    fn effect_paths(&self, rec: &OfficialFxRecord) -> (PathBuf, PathBuf) {
        let stem = cache_key_stem(rec);
        (
            self.cache_dir.join(format!("{stem}.mp4")),
            self.cache_dir.join(format!("{stem}.json")),
        )
    }

    pub fn is_effect_cached_sync(&self, effect_id: u64) -> bool {
        let Some(rec) = self.catalog.lookup_effect_sync(effect_id) else {
            return false;
        };
        let (mp4_p, json_p) = self.effect_paths(&rec);
        mp4_p.is_file() && json_p.is_file()
    }

    pub fn list_catalog_summary_sync(&self) -> Vec<OfficialFxCatalogItem> {
        self.catalog
            .list_catalog_summary_sync(|eid| self.is_effect_cached_sync(eid))
    }

    fn lock_for(&self, effect_id: u64) -> Arc<AsyncMutex<()>> {
        self.locks
            .entry(effect_id)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    /// Background non-blocking pre-warm of the three official Guard animations (`397` / `398` / `399`).
    pub fn spawn_prewarm_guards(&self, rt: &tokio::runtime::Handle) {
        let this = self.clone();
        rt.spawn(async move {
            for eid in [
                GUARD_CAPTAIN_EFFECT_ID,
                GUARD_ADMIRAL_EFFECT_ID,
                GUARD_GOVERNOR_EFFECT_ID,
            ] {
                if let Err(err) = this.ensure_layout_json(eid).await {
                    tracing::debug!(effect_id = eid, %err, "Guard VAP JSON prewarm skipped");
                    continue;
                }
                if let Err(err) = this.ensure_video_mp4_path(eid).await {
                    tracing::debug!(effect_id = eid, %err, "Guard VAP MP4 prewarm skipped");
                }
            }
        });
    }

    /// Return validated VAP `layout.json` bytes for `effect_id` (from disk cache or single-flight CDN fetch).
    pub async fn ensure_layout_json(&self, effect_id: u64) -> Result<Vec<u8>> {
        let rec = self
            .catalog
            .lookup_effect_sync(effect_id)
            .ok_or_else(|| anyhow!("unknown official effect_id {effect_id}"))?;
        if !is_allowed_bili_fx_url(&rec.json_url) {
            bail!("blocked non-Bilibili VAP layout URL for effect {effect_id}");
        }
        let (_, json_path) = self.effect_paths(&rec);
        if let Ok(bytes) = tokio::fs::read(&json_path).await {
            if validate_vap_layout_json(&bytes).is_ok() {
                return Ok(bytes);
            }
            let _ = tokio::fs::remove_file(&json_path).await;
        }

        let mutex = self.lock_for(effect_id);
        let _guard = mutex.lock().await;

        if let Ok(bytes) = tokio::fs::read(&json_path).await {
            if validate_vap_layout_json(&bytes).is_ok() {
                return Ok(bytes);
            }
        }

        let resp = self
            .http
            .get(&rec.json_url)
            .header("Referer", "https://live.bilibili.com/")
            .send()
            .await
            .with_context(|| format!("fetch VAP layout JSON for effect {effect_id}"))?;
        if !resp.status().is_success() {
            bail!("VAP layout JSON HTTP {} for effect {effect_id}", resp.status());
        }
        if let Some(cl) = resp.content_length() {
            if cl as usize > MAX_OFFICIAL_FX_JSON_BYTES {
                bail!("VAP layout JSON exceeds size limit ({cl} bytes)");
            }
        }
        let bytes = resp.bytes().await?.to_vec();
        if bytes.len() > MAX_OFFICIAL_FX_JSON_BYTES {
            bail!("VAP layout JSON exceeds size limit");
        }
        validate_vap_layout_json(&bytes)?;

        let _ = tokio::fs::create_dir_all(&self.cache_dir).await;
        let tmp = json_path.with_extension("json.tmp");
        tokio::fs::write(&tmp, &bytes).await?;
        let _ = tokio::fs::rename(&tmp, &json_path).await;
        Ok(bytes)
    }

    /// Ensure the official MP4 for `effect_id` is cached on local disk and return its path
    /// (for zero-copy HTTP 206 Range streaming to `<video>`).
    pub async fn ensure_video_mp4_path(&self, effect_id: u64) -> Result<PathBuf> {
        let rec = self
            .catalog
            .lookup_effect_sync(effect_id)
            .ok_or_else(|| anyhow!("unknown official effect_id {effect_id}"))?;
        if !is_allowed_bili_fx_url(&rec.mp4_url) {
            bail!("blocked non-Bilibili VAP MP4 URL for effect {effect_id}");
        }
        let (mp4_path, _) = self.effect_paths(&rec);
        if mp4_path.is_file() {
            if let Ok(meta) = tokio::fs::metadata(&mp4_path).await {
                if meta.len() >= 12 {
                    return Ok(mp4_path);
                }
            }
        }

        let mutex = self.lock_for(effect_id);
        let _guard = mutex.lock().await;

        if mp4_path.is_file() {
            if let Ok(meta) = tokio::fs::metadata(&mp4_path).await {
                if meta.len() >= 12 {
                    return Ok(mp4_path);
                }
            }
        }

        let resp = self
            .http
            .get(&rec.mp4_url)
            .header("Referer", "https://live.bilibili.com/")
            .send()
            .await
            .with_context(|| format!("fetch VAP MP4 for effect {effect_id}"))?;
        if !resp.status().is_success() {
            bail!("VAP MP4 HTTP {} for effect {effect_id}", resp.status());
        }
        if let Some(cl) = resp.content_length() {
            if cl as usize > MAX_OFFICIAL_FX_MP4_BYTES {
                bail!("VAP MP4 exceeds 16 MiB cap ({cl} bytes)");
            }
        }
        let bytes = resp.bytes().await?.to_vec();
        if bytes.len() > MAX_OFFICIAL_FX_MP4_BYTES || !is_valid_mp4_header(&bytes) {
            bail!("VAP MP4 failed ISO-BMFF ftyp magic header validation");
        }
        if rec.md5.len() == 32 && rec.md5.bytes().all(|b| b.is_ascii_hexdigit()) {
            let actual = format!("{:x}", md5::Md5::digest(&bytes));
            if !actual.eq_ignore_ascii_case(&rec.md5) {
                tracing::warn!(
                    effect_id,
                    expected = %rec.md5,
                    actual = %actual,
                    "Official VAP MP4 MD5 mismatch (upstream file may have refreshed); accepting verified ftyp stream"
                );
            }
        }

        let _ = tokio::fs::create_dir_all(&self.cache_dir).await;
        let tmp = mp4_path.with_extension("mp4.tmp");
        tokio::fs::write(&tmp, &bytes).await?;
        tokio::fs::rename(&tmp, &mp4_path).await?;

        let cache_dir = self.cache_dir.clone();
        let budget = self.budget_bytes;
        let _ = tokio::task::spawn_blocking(move || enforce_disk_lru(&cache_dir, budget)).await;

        Ok(mp4_path)
    }
}

/// Evict oldest non-pinned (`!= 397/398/399`) cached MP4/JSON files when directory exceeds `budget_bytes`.
pub fn enforce_disk_lru(cache_dir: &Path, budget_bytes: u64) -> usize {
    let Ok(rd) = std::fs::read_dir(cache_dir) else {
        return 0;
    };
    struct Entry {
        path: PathBuf,
        size: u64,
        modified: SystemTime,
        pinned: bool,
    }
    let mut entries = Vec::new();
    let mut total: u64 = 0;

    for item in rd.flatten() {
        let path = item.path();
        if !path.is_file() {
            continue;
        }
        let Ok(meta) = item.metadata() else {
            continue;
        };
        let size = meta.len();
        let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        let effect_id = name
            .strip_prefix("fx_")
            .and_then(|rest| rest.split('_').next())
            .and_then(|id_s| id_s.parse::<u64>().ok())
            .unwrap_or(0);
        total = total.saturating_add(size);
        entries.push(Entry {
            path,
            size,
            modified,
            pinned: is_pinned_guard_effect(effect_id),
        });
    }

    if total <= budget_bytes {
        return 0;
    }

    entries.sort_by_key(|e| e.modified);
    let mut removed = 0usize;
    for entry in entries {
        if total <= budget_bytes {
            break;
        }
        if entry.pinned {
            continue;
        }
        if std::fs::remove_file(&entry.path).is_ok() {
            total = total.saturating_sub(entry.size);
            removed += 1;
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn validates_right_and_bottom_alpha_vap_layouts_and_rejects_out_of_bounds() {
        let guard_397 = br#"{"info":{"v":2,"w":720,"h":1280,"videoW":1088,"videoH":1280,"rgbFrame":[0,0,720,1280],"aFrame":[724,0,360,640],"fps":30,"f":213}}"#;
        assert!(validate_vap_layout_json(guard_397).is_ok());

        let gift_bottom_alpha = br#"{"info":{"v":2,"w":750,"h":750,"videoW":768,"videoH":1136,"rgbFrame":[0,0,750,750],"aFrame":[0,754,375,375],"fps":30,"f":90}}"#;
        assert!(validate_vap_layout_json(gift_bottom_alpha).is_ok());

        let bad_oob = br#"{"info":{"v":2,"w":720,"h":1280,"videoW":1088,"videoH":1280,"rgbFrame":[0,0,720,1280],"aFrame":[900,0,360,640]}}"#;
        assert!(validate_vap_layout_json(bad_oob).is_err());
    }

    #[test]
    fn sniffs_mp4_and_webm_magic_headers_strictly() {
        let valid_mp4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00";
        assert!(is_valid_mp4_header(valid_mp4));
        assert!(!is_valid_mp4_header(b"<script>alert(1)</script>"));

        let valid_webm = b"\x1A\x45\xDF\xA3\x9F\x42\x86\x81\x01\x42\xF7\x81";
        assert!(is_valid_webm_header(valid_webm));
        assert!(!is_valid_webm_header(valid_mp4));
    }

    #[test]
    fn disk_lru_evicts_old_gifts_but_always_pins_guard_trio() {
        let dir = std::env::temp_dir().join(format!("canto-fx-lru-{}", Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();

        let guard_file = dir.join("fx_397_54e3edf4.mp4");
        let gift_old = dir.join("fx_701_11111111.mp4");
        let gift_new = dir.join("fx_643_22222222.mp4");

        std::fs::write(&guard_file, vec![0u8; 1024]).unwrap();
        std::fs::write(&gift_old, vec![0u8; 1024]).unwrap();
        std::thread::sleep(Duration::from_millis(30));
        std::fs::write(&gift_new, vec![0u8; 1024]).unwrap();

        // Budget = 2048 bytes -> must evict 1 file: `gift_old` (NEVER pinned `397`!)
        let evicted = enforce_disk_lru(&dir, 2048);
        assert_eq!(evicted, 1);
        assert!(guard_file.exists(), "pinned 397 guard file must survive LRU");
        assert!(!gift_old.exists(), "oldest gift file must be evicted");
        assert!(gift_new.exists(), "newest gift file must survive LRU");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
