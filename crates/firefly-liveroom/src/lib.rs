pub mod bilibili;
pub mod gift_catalog;
pub mod money;
pub mod openblive;
pub mod pb_wire;
pub mod protocol;
pub mod radar;

pub use gift_catalog::{DynamicGiftCatalog, GiftCatalogEntry};
pub use money::{
    assess_gift_money, assess_guard_money, assess_red_pocket_money, assess_super_chat_money,
    Batteries, BlindGiftInfo, CurrencyStatus, GoldCoins, MonetarySummary, PriceConfidence,
    RawGiftMoneyInput, Yuan,
};
pub use radar::{UnknownCmdEntry, UnknownCmdRadar};

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{broadcast, watch};
use tokio::task::JoinHandle;

fn default_medal_lighted() -> bool {
    true
}

fn default_action_touwei() -> String {
    "投喂".into()
}

fn default_guard_unit() -> String {
    "月".into()
}

fn default_one_u32() -> u32 {
    1
}

/// Platform identifier for future multi-platform live room providers.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LivePlatform {
    #[default]
    Bilibili,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FanMedal {
    pub name: String,
    pub level: u32,
    /// Whether the fan medal is currently lighted (灯牌点亮). Defaults to `true` for backwards compat.
    #[serde(default = "default_medal_lighted")]
    pub is_lighted: bool,
    /// Whether this medal belongs to the currently connected live room (vs another streamer's medal).
    #[serde(default)]
    pub is_current_room: bool,
    /// Optional room ID that this medal belongs to.
    #[serde(default)]
    pub room_id: Option<u64>,
    /// Optional anchor UID that this medal belongs to.
    #[serde(default)]
    pub anchor_uid: Option<u64>,
}

impl FanMedal {
    /// Convenience constructor for a lighted medal belonging to the current live room.
    pub fn current_room(name: impl Into<String>, level: u32) -> Self {
        Self {
            name: name.into(),
            level,
            is_lighted: true,
            is_current_room: true,
            room_id: None,
            anchor_uid: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LiveUser {
    pub uid: String,
    pub name: String,
    /// Whether this user is the live room owner / streamer (主播).
    #[serde(default)]
    pub is_anchor: bool,
    /// Whether this user is a room moderator (房管) or streamer.
    #[serde(default)]
    pub is_admin: bool,
    /// Bilibili guard level in this room: 0 = none, 1 = 总督, 2 = 提督, 3 = 舰长
    #[serde(default)]
    pub guard_level: u8,
    #[serde(default)]
    pub medal: Option<FanMedal>,
    /// Viewer avatar URL extracted directly from WSS payloads (never scraped via space API).
    #[serde(default)]
    pub avatar_url: Option<String>,
    /// Optional Bilibili荣耀等级 (wealth level).
    #[serde(default)]
    pub wealth_level: u8,
    /// Optional hex name color (e.g. `#00D1F1`).
    #[serde(default)]
    pub name_color: Option<String>,
}

impl LiveUser {
    pub fn host() -> Self {
        Self {
            uid: "host".into(),
            name: "主播".into(),
            is_anchor: true,
            is_admin: true,
            ..Self::default()
        }
    }

    pub fn system() -> Self {
        Self {
            uid: "system".into(),
            name: "空闲歌单".into(),
            ..Self::default()
        }
    }

    pub fn is_host_or_anchor(&self) -> bool {
        self.is_anchor || self.uid == "host"
    }

    pub fn is_guard(&self) -> bool {
        matches!(self.guard_level, 1..=3)
    }

    /// Returns true when the user wears a lighted fan medal belonging to this live room
    /// (or matching the host-configured `medal_name` if explicitly specified).
    pub fn has_lighted_fan_medal(&self, configured_medal_name: &str, min_level: u32) -> bool {
        let Some(medal) = &self.medal else {
            return false;
        };
        if medal.name.trim().is_empty() || !medal.is_lighted {
            return false;
        }
        let cfg_name = configured_medal_name.trim();
        if !cfg_name.is_empty() {
            medal.name == cfg_name && medal.level >= min_level
        } else {
            medal.is_current_room && medal.level >= min_level.max(1)
        }
    }
}

/// Inline emoji or room sticker embedded inside a `DANMU_MSG`.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct DanmakuEmot {
    pub token: String,
    pub url: String,
    #[serde(default)]
    pub width: u32,
    #[serde(default)]
    pub height: u32,
    #[serde(default)]
    pub is_dynamic: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DanmakuMessage {
    pub room_id: u64,
    pub text: String,
    pub user: LiveUser,
    pub timestamp_ms: i64,
    /// Present when this message originated from a SuperChat (醒目留言), carrying RMB amount.
    #[serde(default)]
    pub sc_price_cny: Option<u64>,
    /// Platform message ID (`extra.id_str` / OpenBLive `msg_id`) for reconnect deduplication.
    #[serde(default)]
    pub msg_id: Option<String>,
    /// Inline emoticons (`extra.emots`) referenced by token inside `text`.
    #[serde(default)]
    pub emots: Vec<DanmakuEmot>,
    /// Large room/general sticker (`info[0][13]` / `dm_type == 1`).
    #[serde(default)]
    pub sticker: Option<DanmakuEmot>,
    /// Optional `@reply` target username (`extra.reply_uname`).
    #[serde(default)]
    pub reply_uname: Option<String>,
    #[serde(default)]
    pub reply_uname_color: Option<String>,
    /// Optional 24-bit RGB danmaku text color.
    #[serde(default)]
    pub color: Option<u32>,
    /// True when flagged by Bilibili as a lottery / red-pocket / rhythm-storm auto-command (`info[0][9] > 0`).
    #[serde(default)]
    pub is_lottery_danmaku: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GiftEvent {
    pub room_id: u64,
    pub user: LiveUser,
    #[serde(default)]
    pub gift_id: u64,
    pub gift_name: String,
    #[serde(default = "default_action_touwei")]
    pub action: String,
    pub num: u32,
    pub total_coin: u64,
    pub is_paid: bool,
    pub timestamp_ms: i64,
    #[serde(default)]
    pub gift_icon: Option<String>,
    #[serde(default)]
    pub batch_combo_id: Option<String>,
    /// Unique server event token (`rnd` / OpenBLive `msg_id`) for reconnect deduplication.
    #[serde(default)]
    pub event_id: Option<String>,
    #[serde(default)]
    pub money: MonetarySummary,
    #[serde(default)]
    pub blind_gift: Option<BlindGiftInfo>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GiftComboEvent {
    pub room_id: u64,
    pub user: LiveUser,
    pub gift_id: u64,
    pub gift_name: String,
    #[serde(default = "default_action_touwei")]
    pub action: String,
    pub combo_num: u32,
    pub batch_combo_id: String,
    pub total_coin: u64,
    #[serde(default)]
    pub gift_icon: Option<String>,
    #[serde(default)]
    pub money: MonetarySummary,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RedPocketPhase {
    #[default]
    New,
    Start,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RedPocketEvent {
    pub room_id: u64,
    pub lot_id: u64,
    pub phase: RedPocketPhase,
    pub user: LiveUser,
    pub gift_name: String,
    #[serde(default = "default_one_u32")]
    pub num: u32,
    #[serde(default)]
    pub duration_secs: u32,
    #[serde(default)]
    pub money: MonetarySummary,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GuardEvent {
    pub room_id: u64,
    pub user: LiveUser,
    pub guard_level: u8,
    pub gift_name: String,
    #[serde(default = "default_one_u32")]
    pub num: u32,
    #[serde(default = "default_guard_unit")]
    pub unit: String,
    /// Server-reported purchase second (`start_time`) used for cross-CMD guard correlation.
    #[serde(default)]
    pub start_time: Option<i64>,
    /// Optional platform order / payflow ID (`payflow_id` / OpenBLive `msg_id`).
    #[serde(default)]
    pub order_id: Option<String>,
    #[serde(default)]
    pub toast_msg: Option<String>,
    /// True when originated from `USER_TOAST_MSG[_V2]` (carries actual discounted spend & months).
    #[serde(default)]
    pub is_toast_authoritative: bool,
    #[serde(default)]
    pub money: MonetarySummary,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SuperChatEvent {
    pub room_id: u64,
    pub user: LiveUser,
    pub message: String,
    pub price_cny: u64,
    pub timestamp_ms: i64,
    #[serde(default)]
    pub sc_id: u64,
    #[serde(default)]
    pub duration_secs: u32,
    #[serde(default)]
    pub start_time: Option<i64>,
    #[serde(default)]
    pub end_time: Option<i64>,
    #[serde(default)]
    pub bg_color: Option<String>,
    #[serde(default)]
    pub bg_bottom_color: Option<String>,
    #[serde(default)]
    pub bg_price_color: Option<String>,
    #[serde(default)]
    pub msg_id: Option<String>,
    #[serde(default)]
    pub money: MonetarySummary,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InteractAction {
    #[default]
    Enter,
    Follow,
    Share,
    SpecialFollow,
    MutualFollow,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct InteractEvent {
    pub room_id: u64,
    pub user: LiveUser,
    pub action: InteractAction,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct EntryEffectEvent {
    pub room_id: u64,
    pub uid: String,
    pub copy_writing: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub privilege_type: u8,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LikeClickEvent {
    pub room_id: u64,
    pub user: LiveUser,
    pub like_text: String,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RoomStatsEvent {
    pub room_id: u64,
    #[serde(default)]
    pub online_rank_count: Option<u64>,
    #[serde(default)]
    pub watched_count: Option<u64>,
    #[serde(default)]
    pub watched_text: Option<String>,
    #[serde(default)]
    pub like_total: Option<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RoomLiveStateEvent {
    pub room_id: u64,
    pub is_live: bool,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub area_name: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RoomWarningEvent {
    pub room_id: u64,
    pub message: String,
    #[serde(default)]
    pub is_cutoff: bool,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionState {
    #[default]
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
}

/// Connection method for a mounted live room slot (Direct Bilibili WSS or Official OpenBLive).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RoomConnectionKind {
    BilibiliDirect {
        room_id: u64,
        #[serde(default)]
        cookie_override: Option<String>,
    },
    BilibiliOpenLive {
        auth_code: String,
        access_key_id: String,
        access_key_secret: String,
        app_id: i64,
        #[serde(default)]
        endpoint: Option<String>,
    },
}

impl RoomConnectionKind {
    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::BilibiliDirect { .. } => "bilibili_direct",
            Self::BilibiliOpenLive { .. } => "bilibili_open_live",
        }
    }

    pub fn initial_room_id(&self) -> Option<u64> {
        match self {
            Self::BilibiliDirect { room_id, .. } => Some(*room_id),
            Self::BilibiliOpenLive { .. } => None,
        }
    }
}

/// Persisted multi-room profile stored in `AppConfig`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedRoomProfile {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub auto_connect: bool,
    pub target: RoomConnectionKind,
}

/// Runtime status of a mounted live room slot exposed to the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoomStatusInfo {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub room_id: Option<u64>,
    pub state: ConnectionState,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LiveRoomEvent {
    Danmaku(DanmakuMessage),
    Gift(GiftEvent),
    GiftCombo(GiftComboEvent),
    RedPocket(RedPocketEvent),
    GuardBuy(GuardEvent),
    SuperChat(SuperChatEvent),
    SuperChatDelete {
        room_id: u64,
        ids: Vec<u64>,
    },
    Interact(InteractEvent),
    EntryEffect(EntryEffectEvent),
    LikeClick(LikeClickEvent),
    RoomStats(RoomStatsEvent),
    RoomLiveState(RoomLiveStateEvent),
    RoomWarning(RoomWarningEvent),
    LoginNotice {
        #[serde(default)]
        slot_id: String,
        room_id: u64,
        message: String,
    },
    StatusChanged {
        #[serde(default)]
        slot_id: String,
        room_id: u64,
        state: ConnectionState,
        message: Option<String>,
    },
}

/// Low-sensitivity telemetry + redacted unknown CMD skeleton radar exposed to diagnostics.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LiveRoomDiagnosticsSnapshot {
    pub rx_packets: u64,
    pub parsed_events: u64,
    pub unknown_cmd_total: u64,
    pub last_rx_ms: i64,
    pub unknown_radar: Vec<UnknownCmdEntry>,
    pub radar_overflow_dropped: u64,
    pub radar_approx_bytes: usize,
}

#[derive(Default)]
pub struct LiveRoomTelemetry {
    pub rx_packets: AtomicU64,
    pub parsed_events: AtomicU64,
    pub unknown_cmd_total: AtomicU64,
    pub last_rx_ms: AtomicI64,
    pub radar: Mutex<UnknownCmdRadar>,
}

impl LiveRoomTelemetry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record_rx(&self) {
        self.rx_packets.fetch_add(1, Ordering::Relaxed);
        self.last_rx_ms
            .store(chrono::Utc::now().timestamp_millis(), Ordering::Relaxed);
    }

    pub fn record_parsed(&self, count: u64) {
        self.parsed_events.fetch_add(count, Ordering::Relaxed);
    }

    pub fn record_unknown(&self, cmd: &str, raw: &serde_json::Value) {
        self.unknown_cmd_total.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut g) = self.radar.lock() {
            g.record(cmd, raw);
        }
    }

    pub fn snapshot(&self) -> LiveRoomDiagnosticsSnapshot {
        let (unknown_radar, radar_overflow_dropped, radar_approx_bytes) = self
            .radar
            .lock()
            .map(|g| (g.snapshot(), g.overflow_dropped(), g.approx_bytes()))
            .unwrap_or_default();
        LiveRoomDiagnosticsSnapshot {
            rx_packets: self.rx_packets.load(Ordering::Relaxed),
            parsed_events: self.parsed_events.load(Ordering::Relaxed),
            unknown_cmd_total: self.unknown_cmd_total.load(Ordering::Relaxed),
            last_rx_ms: self.last_rx_ms.load(Ordering::Relaxed),
            unknown_radar,
            radar_overflow_dropped,
            radar_approx_bytes,
        }
    }
}

struct ActiveRoomHandle {
    stop_tx: watch::Sender<bool>,
    task: JoinHandle<()>,
    room_id: Arc<AtomicU64>,
}

/// High-level multi-room manager supporting concurrent Direct WSS & OpenBLive connections
/// plus offline mock event injection for testing.
pub struct LiveRoomManager {
    tx: broadcast::Sender<LiveRoomEvent>,
    slots: HashMap<String, ActiveRoomHandle>,
    slot_gens: HashMap<String, Arc<AtomicU64>>,
    rt_handle: Option<tokio::runtime::Handle>,
    telemetry: Arc<LiveRoomTelemetry>,
    gift_catalog: DynamicGiftCatalog,
}

impl Default for LiveRoomManager {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveRoomManager {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(2048);
        Self {
            tx,
            slots: HashMap::new(),
            slot_gens: HashMap::new(),
            rt_handle: tokio::runtime::Handle::try_current().ok(),
            telemetry: Arc::new(LiveRoomTelemetry::new()),
            gift_catalog: DynamicGiftCatalog::new(),
        }
    }

    pub fn new_with_handle(rt_handle: tokio::runtime::Handle) -> Self {
        let (tx, _) = broadcast::channel(2048);
        Self {
            tx,
            slots: HashMap::new(),
            slot_gens: HashMap::new(),
            rt_handle: Some(rt_handle),
            telemetry: Arc::new(LiveRoomTelemetry::new()),
            gift_catalog: DynamicGiftCatalog::new(),
        }
    }

    pub fn diagnostics_snapshot(&self) -> LiveRoomDiagnosticsSnapshot {
        self.telemetry.snapshot()
    }

    pub fn gift_catalog(&self) -> &DynamicGiftCatalog {
        &self.gift_catalog
    }

    fn resolve_rt_handle(&self) -> Option<tokio::runtime::Handle> {
        self.rt_handle
            .clone()
            .or_else(|| tokio::runtime::Handle::try_current().ok())
    }

    pub fn subscribe(&self) -> broadcast::Receiver<LiveRoomEvent> {
        self.tx.subscribe()
    }

    pub fn current_room_id(&self) -> Option<u64> {
        self.slots
            .get("primary")
            .or_else(|| self.slots.values().next())
            .map(|h| h.room_id.load(Ordering::Acquire))
            .filter(|&id| id > 0)
    }

    pub fn active_slot_ids(&self) -> Vec<String> {
        self.slots.keys().cloned().collect()
    }

    /// Connect or replace a specific room slot (supports concurrent multi-room mounting!).
    pub fn connect_slot(
        &mut self,
        slot_id: String,
        kind: RoomConnectionKind,
        default_cookie: Option<String>,
    ) {
        self.disconnect_slot_inner(&slot_id, false);
        let (stop_tx, stop_rx) = watch::channel(false);
        let initial_room_id = kind.initial_room_id().unwrap_or(0);
        let shared_room_id = Arc::new(AtomicU64::new(initial_room_id));
        let gen_counter = self
            .slot_gens
            .entry(slot_id.clone())
            .or_insert_with(|| Arc::new(AtomicU64::new(0)))
            .clone();
        let my_gen = gen_counter.fetch_add(1, Ordering::AcqRel) + 1;

        let Some(rt_handle) = self.resolve_rt_handle() else {
            tracing::error!(slot_id = %slot_id, "LiveRoomManager::connect_slot called without a Tokio runtime handle");
            let _ = self.tx.send(LiveRoomEvent::StatusChanged {
                slot_id,
                room_id: initial_room_id,
                state: ConnectionState::Disconnected,
                message: Some("运行时未就绪，无法连接直播间".into()),
            });
            return;
        };

        let handle = match kind {
            RoomConnectionKind::BilibiliDirect {
                room_id,
                cookie_override,
            } => bilibili::spawn_bilibili_room_task_with_meta(
                &rt_handle,
                bilibili::BilibiliRoomTarget {
                    slot_id: slot_id.clone(),
                    room_id,
                    cookie: cookie_override
                        .filter(|s| !s.trim().is_empty())
                        .or(default_cookie),
                },
                self.tx.clone(),
                stop_rx,
                gen_counter,
                my_gen,
                Arc::clone(&shared_room_id),
                Arc::clone(&self.telemetry),
                self.gift_catalog.clone(),
            ),
            RoomConnectionKind::BilibiliOpenLive {
                auth_code,
                access_key_id,
                access_key_secret,
                app_id,
                endpoint,
            } => openblive::spawn_openblive_room_task_with_meta(
                &rt_handle,
                openblive::OpenBLiveTarget {
                    slot_id: slot_id.clone(),
                    auth_code,
                    access_key_id,
                    access_key_secret,
                    app_id,
                    endpoint,
                },
                self.tx.clone(),
                stop_rx,
                gen_counter,
                my_gen,
                Arc::clone(&shared_room_id),
                Arc::clone(&self.telemetry),
            ),
        };

        self.slots.insert(
            slot_id,
            ActiveRoomHandle {
                stop_tx,
                task: handle,
                room_id: shared_room_id,
            },
        );
    }

    pub fn disconnect_slot(&mut self, slot_id: &str) {
        self.disconnect_slot_inner(slot_id, true);
    }

    fn disconnect_slot_inner(&mut self, slot_id: &str, emit_status: bool) {
        if let Some(gen_counter) = self.slot_gens.get(slot_id) {
            gen_counter.fetch_add(1, Ordering::AcqRel);
        }
        if let Some(handle) = self.slots.remove(slot_id) {
            let room_id = handle.room_id.load(Ordering::Acquire);
            let _ = handle.stop_tx.send(true);
            let task = handle.task;
            if let Some(rt) = self.resolve_rt_handle() {
                rt.spawn(async move {
                    tokio::time::sleep(Duration::from_millis(2500)).await;
                    task.abort();
                });
            } else {
                task.abort();
            }
            if emit_status {
                let _ = self.tx.send(LiveRoomEvent::StatusChanged {
                    slot_id: slot_id.to_string(),
                    room_id,
                    state: ConnectionState::Disconnected,
                    message: Some("已断开直播间".into()),
                });
            }
        }
    }

    pub fn disconnect_all(&mut self) {
        let keys: Vec<String> = self.slots.keys().cloned().collect();
        for k in keys {
            self.disconnect_slot(&k);
        }
    }

    /// Legacy single-room connect helper (mounts onto `"primary"` slot).
    pub fn connect(&mut self, room_id: u64, cookie: Option<String>) {
        self.connect_slot(
            "primary".into(),
            RoomConnectionKind::BilibiliDirect {
                room_id,
                cookie_override: cookie,
            },
            None,
        );
    }

    /// Legacy single-room disconnect helper (disconnects `"primary"`, or all if no primary).
    pub fn disconnect(&mut self) {
        if self.slots.contains_key("primary") {
            self.disconnect_slot("primary");
        } else {
            self.disconnect_all();
        }
    }

    /// Inject any raw `LiveRoomEvent` directly onto the bus (for offline mock drills & tests).
    pub fn inject_event(&self, event: LiveRoomEvent) {
        let _ = self.tx.send(event);
    }

    /// Inject a simulated danmaku message (super handy for testing commands & OBS preview offline!).
    pub fn inject_mock_danmaku(&self, user: LiveUser, text: impl Into<String>) {
        let room_id = self.current_room_id().unwrap_or(0);
        let _ = self.tx.send(LiveRoomEvent::Danmaku(DanmakuMessage {
            room_id,
            text: text.into(),
            user,
            timestamp_ms: chrono::Utc::now().timestamp_millis(),
            ..DanmakuMessage::default()
        }));
    }

    /// Inject a simulated SuperChat (醒目留言) event through the exact live SC pipeline.
    pub fn inject_mock_super_chat(&self, user: LiveUser, message: impl Into<String>, price_cny: u64) {
        let room_id = self.current_room_id().unwrap_or(0);
        let now_s = chrono::Utc::now().timestamp();
        let duration_secs = if price_cny >= 100 {
            300
        } else if price_cny >= 50 {
            120
        } else {
            60
        };
        let _ = self.tx.send(LiveRoomEvent::SuperChat(SuperChatEvent {
            room_id,
            user,
            message: message.into(),
            price_cny,
            timestamp_ms: now_s * 1000,
            sc_id: (now_s as u64).wrapping_mul(1000).wrapping_add(price_cny),
            duration_secs,
            start_time: Some(now_s),
            end_time: Some(now_s + duration_secs as i64),
            money: assess_super_chat_money(price_cny, Some(1000)),
            ..SuperChatEvent::default()
        }));
    }
}
