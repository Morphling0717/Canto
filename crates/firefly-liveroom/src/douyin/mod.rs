//! Clean-room pure-Rust Douyin Live Webcast protocol decoder, room identity model,
//! dynamic gift catalog, loopback-safe external WS relay, and redacted JSONL recorder/replayer.
//!
//! Architectural invariants (V2.1):
//! - Zero third-party reverse-engineered signing scripts (`a_bogus.js` / `sign.js`).
//! - Strict 4-way separation of `input_room`, `web_rid`, `internal_room_id` (String for 19-digit safety),
//!   and `slot_room_code` (deterministic `u53` safe integer `< 2^53`).
//! - All Douyin viewers carry `guard_level = 0` (never impersonating Bilibili guards); native VIP
//!   membership (`V` / `V年`) is stored in `LiveUser.douyin_vip`.
//! - All Douyin diamond valuations stay `PriceConfidence::Estimated` with raw diamond counts preserved.

pub mod pb_webcast;
pub mod relay_and_recorder;
pub mod url_parser;

use crate::{LiveRoomEvent, LiveRoomTelemetry};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, RwLock};
use tokio::sync::{broadcast, watch};
use tokio::task::JoinHandle;

pub const DOUYIN_DECODER_VERSION: &str = "douyin-pb-v1";
pub const DOUYIN_COLLECTOR_VERSION: &str = "douyin-wv2-v1";

/// Strict 4-way Douyin room identity separation (V2.1 §2.2).
/// Never mixes `account_unique_id` with any room identifier, and preserves 19-digit
/// single-session `internal_room_id` as `String` so JavaScript `JSON.parse` never loses precision.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct DouyinRoomIdentity {
    /// Original user input (raw URL, mobile share text, or numeric room code).
    pub input_room: String,
    /// External persistent room identifier from `live.douyin.com/{web_rid}`.
    pub web_rid: String,
    /// Per-broadcast 19-digit internal Douyin room ID (`room.id_str`), stored as String.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub internal_room_id: Option<String>,
    /// Deterministic JS-safe integer (`< 2^53`) used as Canto's internal numeric slot room key.
    pub slot_room_code: u64,
}

impl DouyinRoomIdentity {
    pub fn from_web_rid(input_room: impl Into<String>, web_rid: impl Into<String>) -> Self {
        let input_room = input_room.into();
        let web_rid = web_rid.into().trim().to_string();
        let slot_room_code = stable_u53_room_code(&web_rid);
        Self {
            input_room,
            web_rid,
            internal_room_id: None,
            slot_room_code,
        }
    }
}

/// Map a Douyin `web_rid` deterministically into a non-zero JavaScript-safe integer (`< 2^53`).
/// - Pure decimal `web_rid` up to 15 digits (`< 10^15 < 2^53`) is preserved numerically.
/// - Longer or alphanumeric `web_rid` values are FNV-1a hashed into `[2^51, 2^53 - 1]`.
pub fn stable_u53_room_code(web_rid: &str) -> u64 {
    const MAX_JS_SAFE: u64 = (1u64 << 53) - 1;
    let trimmed = web_rid.trim();
    if !trimmed.is_empty() && trimmed.len() <= 15 && trimmed.bytes().all(|b| b.is_ascii_digit()) {
        if let Ok(n) = trimmed.parse::<u64>() {
            if n > 0 && n <= MAX_JS_SAFE {
                return n;
            }
        }
    }
    // Deterministic 64-bit FNV-1a mapped into high u53 band `[2^51, 2^53 - 1]`
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in trimmed.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let band_mask = (1u64 << 51) - 1;
    (1u64 << 51) | (hash & band_mask)
}

/// Entry cached from Douyin `/webcast/gift/list/` or inline `GiftStruct` frames.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DouyinGiftCatalogEntry {
    pub gift_id: u64,
    pub name: String,
    pub diamond_count: u64,
    pub combo: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
}

/// Thread-safe dynamic Douyin gift metadata catalog populated passively from `/webcast/gift/list/`
/// responses and inline `WebcastGiftMessage` payloads.
#[derive(Debug, Clone, Default)]
pub struct DouyinGiftCatalog {
    inner: Arc<RwLock<HashMap<u64, DouyinGiftCatalogEntry>>>,
}

impl DouyinGiftCatalog {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.inner.read().map(|g| g.len()).unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn lookup(&self, gift_id: u64) -> Option<DouyinGiftCatalogEntry> {
        self.inner.read().ok()?.get(&gift_id).cloned()
    }

    pub fn upsert(&self, entry: DouyinGiftCatalogEntry) {
        if entry.gift_id == 0 {
            return;
        }
        if let Ok(mut guard) = self.inner.write() {
            match guard.get_mut(&entry.gift_id) {
                Some(existing) => {
                    if !entry.name.is_empty() {
                        existing.name = entry.name;
                    }
                    if entry.diamond_count > 0 {
                        existing.diamond_count = entry.diamond_count;
                    }
                    if entry.combo {
                        existing.combo = true;
                    }
                    if entry.icon_url.is_some() {
                        existing.icon_url = entry.icon_url;
                    }
                }
                None => {
                    guard.insert(entry.gift_id, entry);
                }
            }
        }
    }

    /// Parse Douyin `/webcast/gift/list/` JSON response body and upsert all discovered gifts.
    pub fn ingest_webcast_gift_list_json(&self, raw_json: &[u8]) -> usize {
        let Ok(val) = serde_json::from_slice::<serde_json::Value>(raw_json) else {
            return 0;
        };
        let mut collected: Vec<DouyinGiftCatalogEntry> = Vec::new();
        let data = &val["data"];
        let mut collect_arr = |arr: &Vec<serde_json::Value>| {
            for item in arr {
                if let Some(ent) = parse_gift_json_entry(item) {
                    collected.push(ent);
                }
            }
        };
        if let Some(arr) = data["gifts"].as_array() {
            collect_arr(arr);
        }
        if let Some(arr) = data["gifts_info"].as_array() {
            collect_arr(arr);
        }
        if let Some(pages) = data["pages"].as_array() {
            for page in pages {
                if let Some(arr) = page["gifts"].as_array() {
                    collect_arr(arr);
                }
                if let Some(arr) = page["gifts_info"].as_array() {
                    collect_arr(arr);
                }
            }
        }
        let count = collected.len();
        for ent in collected {
            self.upsert(ent);
        }
        count
    }
}

fn parse_gift_json_entry(v: &serde_json::Value) -> Option<DouyinGiftCatalogEntry> {
    let gift_id = v["id"]
        .as_u64()
        .or_else(|| v["gift_id"].as_u64())
        .or_else(|| v["id"].as_str().and_then(|s| s.parse().ok()))?;
    if gift_id == 0 {
        return None;
    }
    let name = v["name"].as_str().unwrap_or_default().trim().to_string();
    let diamond_count = v["diamond_count"].as_u64().unwrap_or(0);
    let combo = v["combo"].as_bool().unwrap_or(false);
    let icon_url = extract_first_http_url(&v["icon"]["url_list"])
        .or_else(|| extract_first_http_url(&v["image"]["url_list"]));
    Some(DouyinGiftCatalogEntry {
        gift_id,
        name,
        diamond_count,
        combo,
        icon_url,
    })
}

fn extract_first_http_url(v: &serde_json::Value) -> Option<String> {
    v.as_array()?
        .iter()
        .filter_map(|x| x.as_str())
        .find(|s| s.starts_with("http://") || s.starts_with("https://"))
        .map(normalize_douyin_https_url)
}

pub fn normalize_douyin_https_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("https://{rest}")
    } else if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else {
        trimmed.to_string()
    }
}

/// Low-sensitivity runtime diagnostics for a Douyin collector slot (never contains cookies/tokens).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DouyinCollectorDiagnostics {
    pub slot_id: String,
    pub collector_kind: String,
    pub collector_version: String,
    pub decoder_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub webview2_runtime_version: Option<String>,
    pub room_identity: DouyinRoomIdentity,
    pub state: crate::ConnectionState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_live_status: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_required_hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ws_opened_at_ms: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_frame_at_ms: Option<i64>,
    pub rx_ws_frames: u64,
    pub rx_binary_frames: u64,
    pub rx_text_frames: u64,
    pub decoded_messages: u64,
    pub push_frame_decode_errors: u64,
    pub gzip_decompress_errors: u64,
    pub response_decode_errors: u64,
    pub unknown_method_count: u64,
    pub reconnect_count: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_reconnect_reason: Option<String>,
    pub is_muted: bool,
    pub mute_guard_triggered: u64,
    pub is_document_playing_audio: bool,
    pub video_paused: bool,
    pub gift_catalog_size: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub working_set_mb: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub process_cpu_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_profile_mode: Option<String>,
}

/// Target passed from `LiveRoomManager` to the platform-specific WebView2 host driver.
#[derive(Debug, Clone)]
pub struct DouyinWebviewTarget {
    pub slot_id: String,
    pub identity: DouyinRoomIdentity,
    /// When `true`, enables minimal background timer unthrottling (`--disable-background-timer-throttling`)
    /// for Phase 2 A/B verification against default WebView2 behavior.
    pub background_timer_keepalive: bool,
}

/// Runtime plumbing passed from `LiveRoomManager` into a `DouyinWebviewDriver` collector task.
pub struct DouyinWebviewContext {
    pub tx: broadcast::Sender<LiveRoomEvent>,
    pub telemetry: Arc<LiveRoomTelemetry>,
    pub douyin_gifts: DouyinGiftCatalog,
    pub stop_rx: watch::Receiver<bool>,
    pub slot_gen: Arc<AtomicU64>,
    pub my_gen: u64,
    pub shared_room_id: Arc<AtomicU64>,
    pub recorder: Option<Arc<relay_and_recorder::DouyinJsonlRecorder>>,
}

/// Platform host abstraction injected by `apps/desktop/src-tauri` on Windows so `firefly-liveroom`
/// remains pure platform-agnostic Rust with fast headless unit tests.
pub trait DouyinWebviewDriver: Send + Sync {
    fn spawn_webview_collector(
        &self,
        rt: &tokio::runtime::Handle,
        target: DouyinWebviewTarget,
        ctx: DouyinWebviewContext,
    ) -> JoinHandle<()>;

    fn show_companion_window(&self, slot_id: Option<&str>) -> Result<(), String>;
    fn hide_companion_window(&self, slot_id: Option<&str>) -> Result<(), String>;
    fn set_recording_path(
        &self,
        slot_id: Option<&str>,
        path: Option<std::path::PathBuf>,
    ) -> Result<(), String>;
    fn diagnostics(&self, slot_id: Option<&str>) -> Vec<DouyinCollectorDiagnostics>;
}
