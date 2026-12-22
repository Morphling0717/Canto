//! Isolated live danmaku & interaction feed engine (`LiveChatFeed`).
//!
//! Architectural invariants (V3.1):
//! 1. **Complete bus isolation**: NEVER publishes onto `FireflyEngine.events` (`EventBus`) and NEVER
//!    inflates `StageSnapshot`. All subscribers consume `/ws/chat` via `LiveChatFeed`'s own channel.
//! 2. **Separate bounded domains**: Display ring buffer (`300` items) is completely decoupled from
//!    `active_super_chats` (`64`), `active_combos` (`128`), `active_red_pockets` (`64`),
//!    `guard_reconcile` (`64`), `recent_dm_ids` (`512`), and `session_stats`. Evicting old display
//!    items NEVER decrements session totals or loses active SCs/combos/red-pockets.
//! 3. **Domain-scoped reconciliation**:
//!    - T03: Guard cross-CMD merge (`GUARD_BUY` <-> `USER_TOAST_MSG[_V2]`) ONLY when opposite CMD
//!      kinds match `(room_id, uid, guard_level, start_time)`; two same-CMD guard buys NEVER merge.
//!    - T04: Red pockets reconcile lifecycle (`New` -> `Start`) strictly by `lot_id`.
//!    - T05: Gift combos reconcile by `batch_combo_id` (`SEND_GIFT` increments; `COMBO_SEND` settles
//!      authoritatively via signed delta so totals never double-count even after reconnect replays).
//!    - T07: `SUPER_CHAT_MESSAGE_DELETE` immediately removes matching `sc_id`s from `active_super_chats`.
//!    - T10: Room switching increments `room_generation`, wipes room A state completely, and pushes
//!      a fresh `Snapshot`.
//! 4. **Single monetary truth**: Reads ONLY `MonetarySummary` produced by `firefly_liveroom::money`;
//!    NEVER invents or recomputes currency unit math.

use crate::config::{DanmakuAssistantConfig, DanmakuEnterMode};
use firefly_liveroom::{
    assess_gift_money, assess_guard_money, assess_red_pocket_money, assess_super_chat_money,
    BlindGiftInfo, CurrencyStatus, DanmakuEmot, DanmakuMessage, EntryEffectEvent, FanMedal,
    GiftComboEvent, GiftEvent, GuardEvent, InteractAction, InteractEvent, LikeClickEvent,
    LiveRoomEvent, LiveUser, MonetarySummary, PriceConfidence, RawGiftMoneyInput, RedPocketEvent,
    RedPocketPhase, RoomLiveStateEvent, RoomStatsEvent, RoomWarningEvent, SuperChatEvent,
};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::broadcast;

pub const CHAT_DISPLAY_CAP: usize = 300;
pub const ACTIVE_SC_CAP: usize = 64;
pub const ACTIVE_COMBO_CAP: usize = 128;
pub const ACTIVE_RED_POCKET_CAP: usize = 64;
pub const GUARD_RECONCILE_CAP: usize = 64;
pub const RECENT_DM_ID_CAP: usize = 512;
pub const CHAT_BROADCAST_CAP: usize = 1024;

const COMBO_IDLE_TTL_MS: i64 = 30_000;
const RED_POCKET_TTL_MS: i64 = 600_000;
const GUARD_RECONCILE_TTL_MS: i64 = 10_000;
const DM_DEDUP_TTL_MS: i64 = 30_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ChatFeedItemKind {
    Danmaku {
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        emots: Vec<DanmakuEmot>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sticker: Option<DanmakuEmot>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reply_uname: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        reply_uname_color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<u32>,
        #[serde(default)]
        is_lottery_danmaku: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        msg_id: Option<String>,
    },
    Gift {
        gift_id: u64,
        gift_name: String,
        action: String,
        num: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gift_icon: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        batch_combo_id: Option<String>,
        money: MonetarySummary,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        blind_gift: Option<BlindGiftInfo>,
        #[serde(default)]
        is_combo_settled: bool,
    },
    SuperChat {
        sc_id: u64,
        message: String,
        price_cny: u64,
        duration_secs: u32,
        start_time_ms: i64,
        end_time_ms: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bg_color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bg_bottom_color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bg_price_color: Option<String>,
        money: MonetarySummary,
    },
    Guard {
        guard_level: u8,
        gift_name: String,
        num: u32,
        unit: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        toast_msg: Option<String>,
        is_toast_authoritative: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        order_id: Option<String>,
        money: MonetarySummary,
    },
    RedPocket {
        lot_id: u64,
        phase: RedPocketPhase,
        gift_name: String,
        num: u32,
        duration_secs: u32,
        money: MonetarySummary,
    },
    Interact {
        action: InteractAction,
    },
    EntryEffect {
        copy_writing: String,
        privilege_type: u8,
    },
    Like {
        like_text: String,
    },
    SystemNotice {
        level: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatFeedItem {
    pub id: String,
    pub seq: u64,
    pub room_id: u64,
    pub timestamp_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<LiveUser>,
    #[serde(flatten)]
    pub payload: ChatFeedItemKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActiveSuperChat {
    pub sc_id: u64,
    pub item_id: String,
    pub room_id: u64,
    pub user: LiveUser,
    pub message: String,
    pub price_cny: u64,
    pub duration_secs: u32,
    pub start_time_ms: i64,
    pub end_time_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bg_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bg_bottom_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bg_price_color: Option<String>,
    pub money: MonetarySummary,
}

/// Session-wide audience interaction totals, strictly decoupled from the 300-item display ring buffer.
/// All monetary figures are **audience-side spend** in milli-CNY (`1_000 == ¥1.00`), NEVER streamer payout.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChatSessionStats {
    pub danmaku_count: u64,
    pub paid_gift_count: u64,
    pub free_gift_count: u64,
    pub unknown_currency_gift_count: u64,
    pub super_chat_count: u64,
    pub guard_count: u64,
    pub red_pocket_count: u64,
    pub enter_count: u64,
    pub like_click_count: u64,
    /// Confirmed audience spend in milli-CNY (ONLY `CurrencyStatus::Paid && PriceConfidence::Verified`).
    pub confirmed_spend_milli_cny: u64,
    /// Estimated audience spend in milli-CNY (kept strictly separate from confirmed spend).
    pub estimated_spend_milli_cny: u64,
    /// Aggregate blind-box net profit (unboxed listed value - box spend) in milli-CNY.
    pub blind_box_net_profit_milli_cny: i64,
    /// Aggregate free/silver coin value (NEVER added to CNY spend).
    pub free_coin_total: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChatRoomRuntimeState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_live: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub online_rank_count: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watched_count: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watched_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub like_total: Option<u64>,
}

/// Wire frame protocol broadcast over `/ws/chat` (V3.1 §3).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ChatFeedEvent {
    Snapshot {
        room_generation: u64,
        seq: u64,
        items: Vec<ChatFeedItem>,
        active_super_chats: Vec<ActiveSuperChat>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        latest_ticker: Option<Box<ChatFeedItem>>,
        room_state: Box<ChatRoomRuntimeState>,
        session_stats: ChatSessionStats,
        config: Box<DanmakuAssistantConfig>,
    },
    Append {
        room_generation: u64,
        seq: u64,
        item: Box<ChatFeedItem>,
        session_stats: ChatSessionStats,
    },
    Upsert {
        room_generation: u64,
        seq: u64,
        item: Box<ChatFeedItem>,
        session_stats: ChatSessionStats,
    },
    Ticker {
        room_generation: u64,
        seq: u64,
        item: Box<ChatFeedItem>,
    },
    DeleteSc {
        room_generation: u64,
        seq: u64,
        sc_ids: Vec<u64>,
    },
    StatsUpdated {
        room_generation: u64,
        seq: u64,
        room_state: Box<ChatRoomRuntimeState>,
        session_stats: ChatSessionStats,
    },
    ConfigUpdated {
        room_generation: u64,
        seq: u64,
        config: Box<DanmakuAssistantConfig>,
    },
    Cleared {
        room_generation: u64,
        seq: u64,
    },
}

/// Low-sensitivity telemetry snapshot exported into diagnostics bundle (ZERO viewer PII or raw chat text!).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatFeedDiagnosticsSnapshot {
    pub room_generation: u64,
    pub current_seq: u64,
    pub active_items_len: usize,
    pub active_sc_len: usize,
    pub active_combos_len: usize,
    pub active_red_pockets_len: usize,
    pub guard_reconcile_len: usize,
    pub ws_subscriber_count: usize,
    pub total_ingested: u64,
    pub total_dropped_filtered: u64,
    pub ws_slow_client_disconnects: u64,
    pub ws_lagged_resyncs: u64,
}

#[derive(Debug, Clone)]
struct ActiveComboState {
    item_id: String,
    room_id: u64,
    user: LiveUser,
    gift_id: u64,
    gift_name: String,
    action: String,
    gift_icon: Option<String>,
    total_num: u32,
    money: MonetarySummary,
    accounted_confirmed: u64,
    accounted_estimated: u64,
    accounted_free_coin: u64,
    settled_by_combo_send: bool,
    seen_event_ids: HashSet<String>,
    last_updated_ms: i64,
}

#[derive(Debug, Clone)]
struct ActiveRedPocketState {
    item_id: String,
    phase: RedPocketPhase,
    user: LiveUser,
    gift_name: String,
    num: u32,
    duration_secs: u32,
    money: MonetarySummary,
    accounted_confirmed: u64,
    accounted_estimated: u64,
    last_updated_ms: i64,
}

#[derive(Debug, Clone)]
struct GuardReconcileState {
    item_id: String,
    room_id: u64,
    uid: String,
    guard_level: u8,
    start_time: Option<i64>,
    order_id: Option<String>,
    from_toast: bool,
    accounted_confirmed: u64,
    accounted_estimated: u64,
    created_at_ms: i64,
}

struct ChatFeedInner {
    room_generation: u64,
    seq: u64,
    config: DanmakuAssistantConfig,
    items: VecDeque<ChatFeedItem>,
    active_super_chats: Vec<ActiveSuperChat>,
    active_combos: HashMap<String, ActiveComboState>,
    active_red_pockets: HashMap<u64, ActiveRedPocketState>,
    guard_reconcile: VecDeque<GuardReconcileState>,
    recent_dm_ids: VecDeque<(String, i64)>,
    recent_dm_set: HashSet<String>,
    recent_gift_event_ids: VecDeque<(String, i64)>,
    recent_gift_event_set: HashSet<String>,
    latest_ticker: Option<ChatFeedItem>,
    room_state: ChatRoomRuntimeState,
    session_stats: ChatSessionStats,
}

impl ChatFeedInner {
    fn new(config: DanmakuAssistantConfig) -> Self {
        Self {
            room_generation: 1,
            seq: 0,
            config,
            items: VecDeque::with_capacity(CHAT_DISPLAY_CAP),
            active_super_chats: Vec::new(),
            active_combos: HashMap::new(),
            active_red_pockets: HashMap::new(),
            guard_reconcile: VecDeque::new(),
            recent_dm_ids: VecDeque::new(),
            recent_dm_set: HashSet::new(),
            recent_gift_event_ids: VecDeque::new(),
            recent_gift_event_set: HashSet::new(),
            latest_ticker: None,
            room_state: ChatRoomRuntimeState::default(),
            session_stats: ChatSessionStats::default(),
        }
    }

    fn next_seq(&mut self) -> u64 {
        self.seq = self.seq.saturating_add(1);
        self.seq
    }

    fn push_display_item(&mut self, item: ChatFeedItem) {
        if self.items.len() >= CHAT_DISPLAY_CAP {
            self.items.pop_front();
        }
        self.items.push_back(item);
    }

    fn upsert_display_item(&mut self, item: ChatFeedItem) {
        if let Some(existing) = self.items.iter_mut().rev().find(|it| it.id == item.id) {
            *existing = item;
        } else {
            self.push_display_item(item);
        }
    }

    fn prune_expired(&mut self, now_ms: i64) {
        // 1. Expired SuperChats
        self.active_super_chats.retain(|sc| sc.end_time_ms > now_ms);

        // 2. Idle Combos (> 30s) or over cap
        self.active_combos
            .retain(|_, c| now_ms.saturating_sub(c.last_updated_ms) <= COMBO_IDLE_TTL_MS);
        while self.active_combos.len() > ACTIVE_COMBO_CAP {
            if let Some(oldest_key) = self
                .active_combos
                .iter()
                .min_by_key(|(_, c)| c.last_updated_ms)
                .map(|(k, _)| k.clone())
            {
                self.active_combos.remove(&oldest_key);
            } else {
                break;
            }
        }

        // 3. Expired Red Pockets (> 10min) or over cap
        self.active_red_pockets
            .retain(|_, rp| now_ms.saturating_sub(rp.last_updated_ms) <= RED_POCKET_TTL_MS);
        while self.active_red_pockets.len() > ACTIVE_RED_POCKET_CAP {
            if let Some(oldest_lot) = self
                .active_red_pockets
                .iter()
                .min_by_key(|(_, rp)| rp.last_updated_ms)
                .map(|(&k, _)| k)
            {
                self.active_red_pockets.remove(&oldest_lot);
            } else {
                break;
            }
        }

        // 4. Guard reconcile entries (> 10s) or over cap
        while let Some(front) = self.guard_reconcile.front() {
            if now_ms.saturating_sub(front.created_at_ms) > GUARD_RECONCILE_TTL_MS
                || self.guard_reconcile.len() > GUARD_RECONCILE_CAP
            {
                self.guard_reconcile.pop_front();
            } else {
                break;
            }
        }

        // 5. Recent DM / Gift reconnect dedup IDs (> 30s) or over cap
        while let Some((id, ts)) = self.recent_dm_ids.front() {
            if now_ms.saturating_sub(*ts) > DM_DEDUP_TTL_MS
                || self.recent_dm_ids.len() > RECENT_DM_ID_CAP
            {
                let old = id.clone();
                self.recent_dm_ids.pop_front();
                self.recent_dm_set.remove(&old);
            } else {
                break;
            }
        }
        while let Some((id, ts)) = self.recent_gift_event_ids.front() {
            if now_ms.saturating_sub(*ts) > DM_DEDUP_TTL_MS
                || self.recent_gift_event_ids.len() > RECENT_DM_ID_CAP
            {
                let old = id.clone();
                self.recent_gift_event_ids.pop_front();
                self.recent_gift_event_set.remove(&old);
            } else {
                break;
            }
        }
    }

    fn is_user_blocked(&self, user: &LiveUser) -> bool {
        if self.config.blocked_uids.is_empty() {
            return false;
        }
        let uid = user.uid.trim();
        if uid.is_empty() || uid == "0" {
            return false;
        }
        self.config
            .blocked_uids
            .iter()
            .any(|b| b.eq_ignore_ascii_case(uid))
    }

    fn is_text_blocked(&self, text: &str) -> bool {
        if self.config.blocked_keywords.is_empty() || text.trim().is_empty() {
            return false;
        }
        let lower = text.to_ascii_lowercase();
        self.config
            .blocked_keywords
            .iter()
            .any(|kw| !kw.is_empty() && lower.contains(&kw.to_ascii_lowercase()))
    }

    fn add_money_to_stats(&mut self, money: &MonetarySummary) {
        if money.currency_status == CurrencyStatus::Paid
            && money.confidence == PriceConfidence::Verified
        {
            if let Some(c) = money.confirmed_spend_milli_cny {
                self.session_stats.confirmed_spend_milli_cny = self
                    .session_stats
                    .confirmed_spend_milli_cny
                    .saturating_add(c);
            }
        } else if let Some(e) = money.estimated_spend_milli_cny {
            self.session_stats.estimated_spend_milli_cny = self
                .session_stats
                .estimated_spend_milli_cny
                .saturating_add(e);
        }
        if money.currency_status == CurrencyStatus::Free && money.free_coin > 0 {
            self.session_stats.free_coin_total = self
                .session_stats
                .free_coin_total
                .saturating_add(money.free_coin);
        }
    }

    fn adjust_stats_spend(&mut self, old_confirmed: u64, new_confirmed: u64, old_est: u64, new_est: u64) {
        self.session_stats.confirmed_spend_milli_cny = self
            .session_stats
            .confirmed_spend_milli_cny
            .saturating_sub(old_confirmed)
            .saturating_add(new_confirmed);
        self.session_stats.estimated_spend_milli_cny = self
            .session_stats
            .estimated_spend_milli_cny
            .saturating_sub(old_est)
            .saturating_add(new_est);
    }

    fn build_snapshot_event(&self) -> ChatFeedEvent {
        ChatFeedEvent::Snapshot {
            room_generation: self.room_generation,
            seq: self.seq,
            items: self.items.iter().cloned().collect(),
            active_super_chats: self.active_super_chats.clone(),
            latest_ticker: self.latest_ticker.clone().map(Box::new),
            room_state: Box::new(self.room_state.clone()),
            session_stats: self.session_stats.clone(),
            config: Box::new(self.config.clone()),
        }
    }
}

pub struct LiveChatFeed {
    inner: RwLock<ChatFeedInner>,
    tx: broadcast::Sender<ChatFeedEvent>,
    total_ingested: AtomicU64,
    total_dropped_filtered: AtomicU64,
    ws_slow_client_disconnects: AtomicU64,
    ws_lagged_resyncs: AtomicU64,
    mock_counter: AtomicU64,
}

impl LiveChatFeed {
    pub fn new(config: DanmakuAssistantConfig) -> Self {
        let (tx, _) = broadcast::channel(CHAT_BROADCAST_CAP);
        Self {
            inner: RwLock::new(ChatFeedInner::new(config)),
            tx,
            total_ingested: AtomicU64::new(0),
            total_dropped_filtered: AtomicU64::new(0),
            ws_slow_client_disconnects: AtomicU64::new(0),
            ws_lagged_resyncs: AtomicU64::new(0),
            mock_counter: AtomicU64::new(1),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ChatFeedEvent> {
        self.tx.subscribe()
    }

    pub fn record_ws_slow_disconnect(&self) {
        self.ws_slow_client_disconnects.fetch_add(1, Ordering::Relaxed);
    }

    pub fn record_ws_lagged_resync(&self) {
        self.ws_lagged_resyncs.fetch_add(1, Ordering::Relaxed);
    }

    pub fn snapshot_event(&self) -> ChatFeedEvent {
        let now = chrono::Utc::now().timestamp_millis();
        let mut inner = self.inner.write();
        inner.prune_expired(now);
        inner.build_snapshot_event()
    }

    pub fn diagnostics_snapshot(&self) -> ChatFeedDiagnosticsSnapshot {
        let inner = self.inner.read();
        ChatFeedDiagnosticsSnapshot {
            room_generation: inner.room_generation,
            current_seq: inner.seq,
            active_items_len: inner.items.len(),
            active_sc_len: inner.active_super_chats.len(),
            active_combos_len: inner.active_combos.len(),
            active_red_pockets_len: inner.active_red_pockets.len(),
            guard_reconcile_len: inner.guard_reconcile.len(),
            ws_subscriber_count: self.tx.receiver_count(),
            total_ingested: self.total_ingested.load(Ordering::Relaxed),
            total_dropped_filtered: self.total_dropped_filtered.load(Ordering::Relaxed),
            ws_slow_client_disconnects: self.ws_slow_client_disconnects.load(Ordering::Relaxed),
            ws_lagged_resyncs: self.ws_lagged_resyncs.load(Ordering::Relaxed),
        }
    }

    pub fn update_config(&self, config: DanmakuAssistantConfig) {
        let ev = {
            let mut inner = self.inner.write();
            if inner.config == config {
                return;
            }
            inner.config = config.clone();
            let seq = inner.next_seq();
            ChatFeedEvent::ConfigUpdated {
                room_generation: inner.room_generation,
                seq,
                config: Box::new(config),
            }
        };
        let _ = self.tx.send(ev);
    }

    /// Clear ONLY the visible display feed (keeps active session stats & room generation).
    pub fn clear_display(&self) {
        let ev = {
            let mut inner = self.inner.write();
            inner.items.clear();
            inner.latest_ticker = None;
            let seq = inner.next_seq();
            ChatFeedEvent::Cleared {
                room_generation: inner.room_generation,
                seq,
            }
        };
        let _ = self.tx.send(ev);
    }

    /// Reset ONLY the in-memory session aggregate counters (never persists viewer details to disk,
    /// preserves visible feed & active SC timers, and broadcasts `StatsUpdated` immediately).
    pub fn reset_session_stats(&self) {
        let ev = {
            let mut inner = self.inner.write();
            inner.session_stats = ChatSessionStats::default();
            let seq = inner.next_seq();
            ChatFeedEvent::StatsUpdated {
                room_generation: inner.room_generation,
                seq,
                room_state: Box::new(inner.room_state.clone()),
                session_stats: inner.session_stats.clone(),
            }
        };
        let _ = self.tx.send(ev);
    }

    /// T10: Called whenever the primary live room switches (e.g. room A -> room B).
    /// Increments `room_generation`, wipes ALL room-scoped buffers/maps/stats, and broadcasts
    /// a clean new `Snapshot` so zero room A items/SCs/combos/stats leak into room B!
    pub fn notify_room_changed(&self, new_room_id: Option<u64>) {
        let snap = {
            let mut inner = self.inner.write();
            if inner.room_state.room_id == new_room_id {
                return;
            }
            inner.room_generation = inner.room_generation.saturating_add(1);
            inner.seq = 0;
            inner.items.clear();
            inner.active_super_chats.clear();
            inner.active_combos.clear();
            inner.active_red_pockets.clear();
            inner.guard_reconcile.clear();
            inner.recent_dm_ids.clear();
            inner.recent_dm_set.clear();
            inner.recent_gift_event_ids.clear();
            inner.recent_gift_event_set.clear();
            inner.latest_ticker = None;
            inner.session_stats = ChatSessionStats::default();
            inner.room_state = ChatRoomRuntimeState {
                room_id: new_room_id,
                ..ChatRoomRuntimeState::default()
            };
            inner.build_snapshot_event()
        };
        let _ = self.tx.send(snap);
    }

    /// Ingest any `LiveRoomEvent` from Bilibili Direct WSS or OpenBLive.
    /// `is_song_command` is computed by the caller when `Danmaku` matches song-request/control syntax.
    pub fn ingest_event(&self, event: &LiveRoomEvent, is_song_command: bool) {
        let now_ms = chrono::Utc::now().timestamp_millis();
        self.total_ingested.fetch_add(1, Ordering::Relaxed);

        let outbound: Option<ChatFeedEvent> = {
            let mut inner = self.inner.write();
            inner.prune_expired(now_ms);
            match event {
                LiveRoomEvent::Danmaku(dm) => {
                    self.ingest_danmaku_locked(&mut inner, dm, is_song_command, now_ms)
                }
                LiveRoomEvent::Gift(g) => self.ingest_gift_locked(&mut inner, g, now_ms),
                LiveRoomEvent::GiftCombo(c) => self.ingest_combo_locked(&mut inner, c, now_ms),
                LiveRoomEvent::SuperChat(sc) => self.ingest_super_chat_locked(&mut inner, sc, now_ms),
                LiveRoomEvent::SuperChatDelete { ids, .. } => {
                    self.ingest_super_chat_delete_locked(&mut inner, ids)
                }
                LiveRoomEvent::GuardBuy(g) => self.ingest_guard_locked(&mut inner, g, now_ms),
                LiveRoomEvent::RedPocket(rp) => self.ingest_red_pocket_locked(&mut inner, rp, now_ms),
                LiveRoomEvent::Interact(ev) => self.ingest_interact_locked(&mut inner, ev, now_ms),
                LiveRoomEvent::EntryEffect(ee) => {
                    self.ingest_entry_effect_locked(&mut inner, ee, now_ms)
                }
                LiveRoomEvent::LikeClick(like) => {
                    self.ingest_like_click_locked(&mut inner, like, now_ms)
                }
                LiveRoomEvent::RoomStats(st) => self.ingest_room_stats_locked(&mut inner, st),
                LiveRoomEvent::RoomLiveState(ls) => self.ingest_live_state_locked(&mut inner, ls, now_ms),
                LiveRoomEvent::RoomWarning(w) => self.ingest_warning_locked(&mut inner, w),
                LiveRoomEvent::LoginNotice { room_id, message, .. } => {
                    let seq = inner.next_seq();
                    let item = ChatFeedItem {
                        id: format!("sys-{seq}"),
                        seq,
                        room_id: *room_id,
                        timestamp_ms: now_ms,
                        user: None,
                        payload: ChatFeedItemKind::SystemNotice {
                            level: "warning".into(),
                            message: format!("未登录脱敏提醒：{message}"),
                        },
                    };
                    inner.push_display_item(item.clone());
                    Some(ChatFeedEvent::Append {
                        room_generation: inner.room_generation,
                        seq,
                        item: Box::new(item),
                        session_stats: inner.session_stats.clone(),
                    })
                }
                LiveRoomEvent::StatusChanged { .. } => None,
            }
        };

        if let Some(ev) = outbound {
            let _ = self.tx.send(ev);
        }
    }

    fn ingest_danmaku_locked(
        &self,
        inner: &mut ChatFeedInner,
        dm: &DanmakuMessage,
        is_song_command: bool,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        // Reconnect dedup ONLY on verified platform msg_id (NEVER deduplicate identical plain text!)
        if let Some(ref mid) = dm.msg_id {
            if !mid.is_empty() {
                if inner.recent_dm_set.contains(mid) {
                    return None;
                }
                inner.recent_dm_set.insert(mid.clone());
                inner.recent_dm_ids.push_back((mid.clone(), now_ms));
            }
        }

        inner.session_stats.danmaku_count = inner.session_stats.danmaku_count.saturating_add(1);

        if inner.is_user_blocked(&dm.user)
            || inner.is_text_blocked(&dm.text)
            || (inner.config.hide_lottery_danmaku && dm.is_lottery_danmaku)
            || (inner.config.hide_song_commands && is_song_command)
        {
            self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
            return None;
        }

        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: dm
                .msg_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|m| format!("dm-{m}"))
                .unwrap_or_else(|| format!("seq-{seq}")),
            seq,
            room_id: dm.room_id,
            timestamp_ms: if dm.timestamp_ms > 0 { dm.timestamp_ms } else { now_ms },
            user: Some(dm.user.clone()),
            payload: ChatFeedItemKind::Danmaku {
                text: dm.text.clone(),
                emots: dm.emots.clone(),
                sticker: dm.sticker.clone(),
                reply_uname: dm.reply_uname.clone(),
                reply_uname_color: dm.reply_uname_color.clone(),
                color: dm.color,
                is_lottery_danmaku: dm.is_lottery_danmaku,
                msg_id: dm.msg_id.clone(),
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_gift_locked(
        &self,
        inner: &mut ChatFeedInner,
        g: &GiftEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        // Reconnect event_id (`rnd` / OpenBLive `msg_id`) dedup
        if let Some(ref eid) = g.event_id {
            if !eid.is_empty() {
                if inner.recent_gift_event_set.contains(eid) {
                    return None;
                }
                inner.recent_gift_event_set.insert(eid.clone());
                inner.recent_gift_event_ids.push_back((eid.clone(), now_ms));
            }
        }

        let is_free = g.money.currency_status == CurrencyStatus::Free;
        let is_paid = g.money.currency_status == CurrencyStatus::Paid;

        // T05: Non-blind gifts with a `batch_combo_id` reconcile incrementally in `active_combos`.
        if let Some(combo_id) = g
            .batch_combo_id
            .as_deref()
            .filter(|s| !s.is_empty())
            .filter(|_| g.blind_gift.is_none())
        {
            if let Some(existing) = inner.active_combos.get_mut(combo_id) {
                if existing.settled_by_combo_send {
                    // Late or replayed SEND_GIFT after COMBO_SEND already settled final total -> ignore!
                    return None;
                }
                if let Some(ref eid) = g.event_id {
                    if !existing.seen_event_ids.insert(eid.clone()) {
                        return None;
                    }
                }
                existing.total_num = existing.total_num.saturating_add(g.num);
                existing.last_updated_ms = now_ms;
                if existing.gift_icon.is_none() && g.gift_icon.is_some() {
                    existing.gift_icon = g.gift_icon.clone();
                }

                let add_confirmed = if is_paid && g.money.confidence == PriceConfidence::Verified {
                    g.money.confirmed_spend_milli_cny.unwrap_or(0)
                } else {
                    0
                };
                let add_estimated = if !(is_paid && g.money.confidence == PriceConfidence::Verified) {
                    g.money.estimated_spend_milli_cny.unwrap_or(0)
                } else {
                    0
                };
                let add_free = if is_free { g.money.free_coin } else { 0 };

                existing.accounted_confirmed = existing.accounted_confirmed.saturating_add(add_confirmed);
                existing.accounted_estimated = existing.accounted_estimated.saturating_add(add_estimated);
                existing.accounted_free_coin = existing.accounted_free_coin.saturating_add(add_free);

                // Accumulate combined MonetarySummary strictly in integer milli-CNY
                existing.money.confirmed_spend_milli_cny = (existing.accounted_confirmed > 0)
                    .then_some(existing.accounted_confirmed);
                existing.money.estimated_spend_milli_cny = (existing.accounted_estimated > 0)
                    .then_some(existing.accounted_estimated);
                if let Some(lv) = g.money.listed_value_milli_cny {
                    existing.money.listed_value_milli_cny = Some(
                        existing
                            .money
                            .listed_value_milli_cny
                            .unwrap_or(0)
                            .saturating_add(lv),
                    );
                }
                existing.money.free_coin = existing.accounted_free_coin;

                let updated_clone = existing.clone();
                inner.add_money_to_stats(&g.money);

                if !should_display_gift(inner, &updated_clone.money, &updated_clone.user) {
                    self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
                    return None;
                }

                let seq = inner.next_seq();
                let item = ChatFeedItem {
                    id: updated_clone.item_id,
                    seq,
                    room_id: updated_clone.room_id,
                    timestamp_ms: now_ms,
                    user: Some(updated_clone.user),
                    payload: ChatFeedItemKind::Gift {
                        gift_id: updated_clone.gift_id,
                        gift_name: updated_clone.gift_name,
                        action: updated_clone.action,
                        num: updated_clone.total_num,
                        gift_icon: updated_clone.gift_icon,
                        batch_combo_id: Some(combo_id.to_string()),
                        money: updated_clone.money,
                        blind_gift: None,
                        is_combo_settled: false,
                    },
                };
                inner.upsert_display_item(item.clone());
                return Some(ChatFeedEvent::Upsert {
                    room_generation: inner.room_generation,
                    seq,
                    item: Box::new(item),
                    session_stats: inner.session_stats.clone(),
                });
            }

            // First packet of a new combo
            let item_id = format!("combo-{combo_id}");
            let add_confirmed = if is_paid && g.money.confidence == PriceConfidence::Verified {
                g.money.confirmed_spend_milli_cny.unwrap_or(0)
            } else {
                0
            };
            let add_estimated = if !(is_paid && g.money.confidence == PriceConfidence::Verified) {
                g.money.estimated_spend_milli_cny.unwrap_or(0)
            } else {
                0
            };
            let add_free = if is_free { g.money.free_coin } else { 0 };
            let mut seen_ids = HashSet::new();
            if let Some(ref eid) = g.event_id {
                seen_ids.insert(eid.clone());
            }

            inner.active_combos.insert(
                combo_id.to_string(),
                ActiveComboState {
                    item_id: item_id.clone(),
                    room_id: g.room_id,
                    user: g.user.clone(),
                    gift_id: g.gift_id,
                    gift_name: g.gift_name.clone(),
                    action: g.action.clone(),
                    gift_icon: g.gift_icon.clone(),
                    total_num: g.num,
                    money: g.money.clone(),
                    accounted_confirmed: add_confirmed,
                    accounted_estimated: add_estimated,
                    accounted_free_coin: add_free,
                    settled_by_combo_send: false,
                    seen_event_ids: seen_ids,
                    last_updated_ms: now_ms,
                },
            );
            record_gift_count_and_money(inner, &g.money, None);

            if !should_display_gift(inner, &g.money, &g.user) {
                self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
                return None;
            }

            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: item_id,
                seq,
                room_id: g.room_id,
                timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
                user: Some(g.user.clone()),
                payload: ChatFeedItemKind::Gift {
                    gift_id: g.gift_id,
                    gift_name: g.gift_name.clone(),
                    action: g.action.clone(),
                    num: g.num,
                    gift_icon: g.gift_icon.clone(),
                    batch_combo_id: Some(combo_id.to_string()),
                    money: g.money.clone(),
                    blind_gift: None,
                    is_combo_settled: false,
                },
            };
            inner.push_display_item(item.clone());
            return Some(ChatFeedEvent::Append {
                room_generation: inner.room_generation,
                seq,
                item: Box::new(item),
                session_stats: inner.session_stats.clone(),
            });
        }

        // Standalone gift (or blind box draw)
        record_gift_count_and_money(inner, &g.money, g.blind_gift.as_ref());

        if !should_display_gift(inner, &g.money, &g.user) {
            self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
            return None;
        }

        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: format!("gift-{seq}"),
            seq,
            room_id: g.room_id,
            timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
            user: Some(g.user.clone()),
            payload: ChatFeedItemKind::Gift {
                gift_id: g.gift_id,
                gift_name: g.gift_name.clone(),
                action: g.action.clone(),
                num: g.num,
                gift_icon: g.gift_icon.clone(),
                batch_combo_id: g.batch_combo_id.clone(),
                money: g.money.clone(),
                blind_gift: g.blind_gift.clone(),
                is_combo_settled: false,
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_combo_locked(
        &self,
        inner: &mut ChatFeedInner,
        c: &GiftComboEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        let target_confirmed = if c.money.currency_status == CurrencyStatus::Paid
            && c.money.confidence == PriceConfidence::Verified
        {
            c.money.confirmed_spend_milli_cny.unwrap_or(0)
        } else {
            0
        };
        let target_estimated = if !(c.money.currency_status == CurrencyStatus::Paid
            && c.money.confidence == PriceConfidence::Verified)
        {
            c.money.estimated_spend_milli_cny.unwrap_or(0)
        } else {
            0
        };

        if let Some(existing) = inner.active_combos.get_mut(&c.batch_combo_id) {
            let old_c = existing.accounted_confirmed;
            let old_e = existing.accounted_estimated;
            existing.total_num = c.combo_num.max(existing.total_num);
            existing.money = c.money.clone();
            existing.accounted_confirmed = target_confirmed;
            existing.accounted_estimated = target_estimated;
            existing.settled_by_combo_send = true;
            existing.last_updated_ms = now_ms;
            if existing.gift_icon.is_none() && c.gift_icon.is_some() {
                existing.gift_icon = c.gift_icon.clone();
            }
            let updated = existing.clone();
            // Authoritative delta calibration — NEVER double counts! (T05)
            inner.adjust_stats_spend(old_c, target_confirmed, old_e, target_estimated);

            if !should_display_gift(inner, &updated.money, &updated.user) {
                return None;
            }
            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: updated.item_id,
                seq,
                room_id: updated.room_id,
                timestamp_ms: now_ms,
                user: Some(updated.user),
                payload: ChatFeedItemKind::Gift {
                    gift_id: updated.gift_id,
                    gift_name: updated.gift_name,
                    action: updated.action,
                    num: updated.total_num,
                    gift_icon: updated.gift_icon,
                    batch_combo_id: Some(c.batch_combo_id.clone()),
                    money: updated.money,
                    blind_gift: None,
                    is_combo_settled: true,
                },
            };
            inner.upsert_display_item(item.clone());
            return Some(ChatFeedEvent::Upsert {
                room_generation: inner.room_generation,
                seq,
                item: Box::new(item),
                session_stats: inner.session_stats.clone(),
            });
        }

        // COMBO_SEND arrived without prior SEND_GIFT (e.g. joined mid-combo)
        let item_id = format!("combo-{}", c.batch_combo_id);
        inner.active_combos.insert(
            c.batch_combo_id.clone(),
            ActiveComboState {
                item_id: item_id.clone(),
                room_id: c.room_id,
                user: c.user.clone(),
                gift_id: c.gift_id,
                gift_name: c.gift_name.clone(),
                action: c.action.clone(),
                gift_icon: c.gift_icon.clone(),
                total_num: c.combo_num,
                money: c.money.clone(),
                accounted_confirmed: target_confirmed,
                accounted_estimated: target_estimated,
                accounted_free_coin: if c.money.currency_status == CurrencyStatus::Free {
                    c.money.free_coin
                } else {
                    0
                },
                settled_by_combo_send: true,
                seen_event_ids: HashSet::new(),
                last_updated_ms: now_ms,
            },
        );
        record_gift_count_and_money(inner, &c.money, None);

        if !should_display_gift(inner, &c.money, &c.user) {
            return None;
        }
        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: item_id,
            seq,
            room_id: c.room_id,
            timestamp_ms: if c.timestamp_ms > 0 { c.timestamp_ms } else { now_ms },
            user: Some(c.user.clone()),
            payload: ChatFeedItemKind::Gift {
                gift_id: c.gift_id,
                gift_name: c.gift_name.clone(),
                action: c.action.clone(),
                num: c.combo_num,
                gift_icon: c.gift_icon.clone(),
                batch_combo_id: Some(c.batch_combo_id.clone()),
                money: c.money.clone(),
                blind_gift: None,
                is_combo_settled: true,
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_super_chat_locked(
        &self,
        inner: &mut ChatFeedInner,
        sc: &SuperChatEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        // Dedup by sc_id if already active (reconnect replay)
        if sc.sc_id > 0 && inner.active_super_chats.iter().any(|x| x.sc_id == sc.sc_id) {
            return None;
        }

        inner.session_stats.super_chat_count = inner.session_stats.super_chat_count.saturating_add(1);
        inner.add_money_to_stats(&sc.money);

        if !inner.config.show_super_chat
            || inner.is_user_blocked(&sc.user)
            || inner.is_text_blocked(&sc.message)
        {
            self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
            return None;
        }

        let seq = inner.next_seq();
        let item_id = if sc.sc_id > 0 {
            format!("sc-{}", sc.sc_id)
        } else {
            format!("sc-seq-{seq}")
        };
        let duration_secs = sc.duration_secs.max(30);
        let start_time_ms = sc
            .start_time
            .map(|s| s.saturating_mul(1000))
            .unwrap_or_else(|| if sc.timestamp_ms > 0 { sc.timestamp_ms } else { now_ms });
        let end_time_ms = sc
            .end_time
            .map(|s| s.saturating_mul(1000))
            .filter(|&e| e > start_time_ms)
            .unwrap_or_else(|| start_time_ms.saturating_add(i64::from(duration_secs) * 1000));

        if end_time_ms > now_ms {
            if inner.active_super_chats.len() >= ACTIVE_SC_CAP {
                inner.active_super_chats.remove(0);
            }
            inner.active_super_chats.push(ActiveSuperChat {
                sc_id: sc.sc_id,
                item_id: item_id.clone(),
                room_id: sc.room_id,
                user: sc.user.clone(),
                message: sc.message.clone(),
                price_cny: sc.price_cny,
                duration_secs,
                start_time_ms,
                end_time_ms,
                bg_color: sc.bg_color.clone(),
                bg_bottom_color: sc.bg_bottom_color.clone(),
                bg_price_color: sc.bg_price_color.clone(),
                money: sc.money.clone(),
            });
        }

        let item = ChatFeedItem {
            id: item_id,
            seq,
            room_id: sc.room_id,
            timestamp_ms: start_time_ms,
            user: Some(sc.user.clone()),
            payload: ChatFeedItemKind::SuperChat {
                sc_id: sc.sc_id,
                message: sc.message.clone(),
                price_cny: sc.price_cny,
                duration_secs,
                start_time_ms,
                end_time_ms,
                bg_color: sc.bg_color.clone(),
                bg_bottom_color: sc.bg_bottom_color.clone(),
                bg_price_color: sc.bg_price_color.clone(),
                money: sc.money.clone(),
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_super_chat_delete_locked(
        &self,
        inner: &mut ChatFeedInner,
        ids: &[u64],
    ) -> Option<ChatFeedEvent> {
        if ids.is_empty() {
            return None;
        }
        // T07: Remove withdrawn SC IDs immediately from active ticker AND notify clients
        inner.active_super_chats.retain(|sc| !ids.contains(&sc.sc_id));
        inner.items.retain(|it| match &it.payload {
            ChatFeedItemKind::SuperChat { sc_id, .. } => !ids.contains(sc_id),
            _ => true,
        });
        let seq = inner.next_seq();
        Some(ChatFeedEvent::DeleteSc {
            room_generation: inner.room_generation,
            seq,
            sc_ids: ids.to_vec(),
        })
    }

    fn ingest_guard_locked(
        &self,
        inner: &mut ChatFeedInner,
        g: &GuardEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        // 1. Exact duplicate order_id replay -> ignore safely
        if let Some(ref oid) = g.order_id {
            if inner
                .guard_reconcile
                .iter()
                .any(|e| e.order_id.as_deref() == Some(oid.as_str()))
            {
                return None;
            }
        }

        // 2. T03 STRICT CROSS-CMD RECONCILIATION:
        //    Only match an existing record if `from_toast != g.is_toast_authoritative`
        //    (1 GUARD_BUY pairs with 1 USER_TOAST_MSG[_V2]).
        //    Two same-CMD guard buys (e.g. 2x GUARD_BUY or 2x USER_TOAST_MSG with distinct orders)
        //    MUST NEVER swallow each other!
        let matched_idx = inner.guard_reconcile.iter().position(|e| {
            e.from_toast != g.is_toast_authoritative
                && e.room_id == g.room_id
                && e.uid == g.user.uid
                && e.guard_level == g.guard_level
                && match (e.start_time, g.start_time) {
                    (Some(a), Some(b)) => (a - b).abs() <= 1,
                    _ => now_ms.saturating_sub(e.created_at_ms) <= 5_000,
                }
        });

        let new_confirmed = if g.money.currency_status == CurrencyStatus::Paid
            && g.money.confidence == PriceConfidence::Verified
        {
            g.money.confirmed_spend_milli_cny.unwrap_or(0)
        } else {
            0
        };
        let new_estimated = if !(g.money.currency_status == CurrencyStatus::Paid
            && g.money.confidence == PriceConfidence::Verified)
        {
            g.money.estimated_spend_milli_cny.unwrap_or(0)
        } else {
            0
        };

        if let Some(idx) = matched_idx {
            if !g.is_toast_authoritative {
                // `USER_TOAST_MSG` already arrived and is authoritative; late `GUARD_BUY` is redundant!
                return None;
            }
            // Upgrade previous `GUARD_BUY` item in-place with authoritative `USER_TOAST_MSG[_V2]`
            let (item_id, old_c, old_e) = {
                let e = &mut inner.guard_reconcile[idx];
                let old_c = e.accounted_confirmed;
                let old_e = e.accounted_estimated;
                e.from_toast = true;
                e.order_id = g.order_id.clone();
                e.accounted_confirmed = new_confirmed;
                e.accounted_estimated = new_estimated;
                (e.item_id.clone(), old_c, old_e)
            };
            inner.adjust_stats_spend(old_c, new_confirmed, old_e, new_estimated);

            if !inner.config.show_guard || inner.is_user_blocked(&g.user) {
                return None;
            }
            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: item_id,
                seq,
                room_id: g.room_id,
                timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
                user: Some(g.user.clone()),
                payload: ChatFeedItemKind::Guard {
                    guard_level: g.guard_level,
                    gift_name: g.gift_name.clone(),
                    num: g.num,
                    unit: g.unit.clone(),
                    toast_msg: g.toast_msg.clone(),
                    is_toast_authoritative: true,
                    order_id: g.order_id.clone(),
                    money: g.money.clone(),
                },
            };
            inner.upsert_display_item(item.clone());
            return Some(ChatFeedEvent::Upsert {
                room_generation: inner.room_generation,
                seq,
                item: Box::new(item),
                session_stats: inner.session_stats.clone(),
            });
        }

        // Brand-new independent guard purchase
        let seq = inner.next_seq();
        let item_id = format!("guard-{seq}");
        inner.session_stats.guard_count = inner.session_stats.guard_count.saturating_add(1);
        inner.add_money_to_stats(&g.money);
        inner.guard_reconcile.push_back(GuardReconcileState {
            item_id: item_id.clone(),
            room_id: g.room_id,
            uid: g.user.uid.clone(),
            guard_level: g.guard_level,
            start_time: g.start_time,
            order_id: g.order_id.clone(),
            from_toast: g.is_toast_authoritative,
            accounted_confirmed: new_confirmed,
            accounted_estimated: new_estimated,
            created_at_ms: now_ms,
        });

        if !inner.config.show_guard || inner.is_user_blocked(&g.user) {
            self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
            return None;
        }

        let item = ChatFeedItem {
            id: item_id,
            seq,
            room_id: g.room_id,
            timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
            user: Some(g.user.clone()),
            payload: ChatFeedItemKind::Guard {
                guard_level: g.guard_level,
                gift_name: g.gift_name.clone(),
                num: g.num,
                unit: g.unit.clone(),
                toast_msg: g.toast_msg.clone(),
                is_toast_authoritative: g.is_toast_authoritative,
                order_id: g.order_id.clone(),
                money: g.money.clone(),
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_red_pocket_locked(
        &self,
        inner: &mut ChatFeedInner,
        rp: &RedPocketEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        let new_confirmed = if rp.money.currency_status == CurrencyStatus::Paid
            && rp.money.confidence == PriceConfidence::Verified
        {
            rp.money.confirmed_spend_milli_cny.unwrap_or(0)
        } else {
            0
        };
        let new_estimated = if !(rp.money.currency_status == CurrencyStatus::Paid
            && rp.money.confidence == PriceConfidence::Verified)
        {
            rp.money.estimated_spend_milli_cny.unwrap_or(0)
        } else {
            0
        };

        // T04: Reconcile red pocket lifecycle by `lot_id` (NEVER double-count across _NEW / _V2_NEW / _START!)
        if rp.lot_id > 0 {
            if let Some(existing) = inner.active_red_pockets.get_mut(&rp.lot_id) {
                if rp.phase == RedPocketPhase::Start {
                    existing.phase = RedPocketPhase::Start;
                }
                if rp.duration_secs > 0 {
                    existing.duration_secs = rp.duration_secs;
                }
                if !rp.gift_name.is_empty() {
                    existing.gift_name = rp.gift_name.clone();
                }
                if existing.user.avatar_url.is_none() && rp.user.avatar_url.is_some() {
                    existing.user = rp.user.clone();
                }
                existing.last_updated_ms = now_ms;

                // Only upgrade money if new estimate/confirmed is strictly better
                let old_c = existing.accounted_confirmed;
                let old_e = existing.accounted_estimated;
                let should_replace_money =
                    old_c == 0 && (new_confirmed > 0 || new_estimated > old_e);
                let mut delta = None;
                if should_replace_money {
                    existing.money = rp.money.clone();
                    existing.accounted_confirmed = new_confirmed;
                    existing.accounted_estimated = new_estimated;
                    delta = Some((old_c, new_confirmed, old_e, new_estimated));
                }

                let updated = existing.clone();
                if let Some((oc, nc, oe, ne)) = delta {
                    inner.adjust_stats_spend(oc, nc, oe, ne);
                }

                if !inner.config.show_red_pocket || inner.is_user_blocked(&updated.user) {
                    return None;
                }
                let seq = inner.next_seq();
                let item = ChatFeedItem {
                    id: updated.item_id,
                    seq,
                    room_id: rp.room_id,
                    timestamp_ms: now_ms,
                    user: Some(updated.user),
                    payload: ChatFeedItemKind::RedPocket {
                        lot_id: rp.lot_id,
                        phase: updated.phase,
                        gift_name: updated.gift_name,
                        num: updated.num,
                        duration_secs: updated.duration_secs,
                        money: updated.money,
                    },
                };
                inner.upsert_display_item(item.clone());
                return Some(ChatFeedEvent::Upsert {
                    room_generation: inner.room_generation,
                    seq,
                    item: Box::new(item),
                    session_stats: inner.session_stats.clone(),
                });
            }
        }

        let seq = inner.next_seq();
        let item_id = if rp.lot_id > 0 {
            format!("rp-{}", rp.lot_id)
        } else {
            format!("rp-seq-{seq}")
        };
        inner.session_stats.red_pocket_count = inner.session_stats.red_pocket_count.saturating_add(1);
        inner.add_money_to_stats(&rp.money);

        if rp.lot_id > 0 {
            inner.active_red_pockets.insert(
                rp.lot_id,
                ActiveRedPocketState {
                    item_id: item_id.clone(),
                    phase: rp.phase,
                    user: rp.user.clone(),
                    gift_name: rp.gift_name.clone(),
                    num: rp.num,
                    duration_secs: rp.duration_secs,
                    money: rp.money.clone(),
                    accounted_confirmed: new_confirmed,
                    accounted_estimated: new_estimated,
                    last_updated_ms: now_ms,
                },
            );
        }

        if !inner.config.show_red_pocket || inner.is_user_blocked(&rp.user) {
            self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
            return None;
        }

        let item = ChatFeedItem {
            id: item_id,
            seq,
            room_id: rp.room_id,
            timestamp_ms: if rp.timestamp_ms > 0 { rp.timestamp_ms } else { now_ms },
            user: Some(rp.user.clone()),
            payload: ChatFeedItemKind::RedPocket {
                lot_id: rp.lot_id,
                phase: rp.phase,
                gift_name: rp.gift_name.clone(),
                num: rp.num,
                duration_secs: rp.duration_secs,
                money: rp.money.clone(),
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_interact_locked(
        &self,
        inner: &mut ChatFeedInner,
        ev: &InteractEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        if ev.action == InteractAction::Enter {
            inner.session_stats.enter_count = inner.session_stats.enter_count.saturating_add(1);
        }
        if inner.is_user_blocked(&ev.user) {
            return None;
        }

        // Follow / Share always appear in main feed (valuable host engagement!); Enter respects `enter_mode`.
        if ev.action == InteractAction::Enter {
            match inner.config.enter_mode {
                DanmakuEnterMode::Off => return None,
                DanmakuEnterMode::GuardOnly if !ev.user.is_guard() => return None,
                DanmakuEnterMode::Ticker => {
                    let seq = inner.next_seq();
                    let item = ChatFeedItem {
                        id: format!("ticker-{seq}"),
                        seq,
                        room_id: ev.room_id,
                        timestamp_ms: if ev.timestamp_ms > 0 { ev.timestamp_ms } else { now_ms },
                        user: Some(ev.user.clone()),
                        payload: ChatFeedItemKind::Interact { action: ev.action },
                    };
                    inner.latest_ticker = Some(item.clone());
                    return Some(ChatFeedEvent::Ticker {
                        room_generation: inner.room_generation,
                        seq,
                        item: Box::new(item),
                    });
                }
                DanmakuEnterMode::GuardOnly | DanmakuEnterMode::All => {}
            }
        }

        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: format!("interact-{seq}"),
            seq,
            room_id: ev.room_id,
            timestamp_ms: if ev.timestamp_ms > 0 { ev.timestamp_ms } else { now_ms },
            user: Some(ev.user.clone()),
            payload: ChatFeedItemKind::Interact { action: ev.action },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_entry_effect_locked(
        &self,
        inner: &mut ChatFeedInner,
        ee: &EntryEffectEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        inner.session_stats.enter_count = inner.session_stats.enter_count.saturating_add(1);
        if inner.config.enter_mode == DanmakuEnterMode::Off {
            return None;
        }
        let user = LiveUser {
            uid: ee.uid.clone(),
            name: String::new(),
            guard_level: ee.privilege_type,
            avatar_url: ee.avatar_url.clone(),
            ..LiveUser::default()
        };
        if inner.is_user_blocked(&user) {
            return None;
        }
        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: format!("entry-{seq}"),
            seq,
            room_id: ee.room_id,
            timestamp_ms: if ee.timestamp_ms > 0 { ee.timestamp_ms } else { now_ms },
            user: Some(user),
            payload: ChatFeedItemKind::EntryEffect {
                copy_writing: ee.copy_writing.clone(),
                privilege_type: ee.privilege_type,
            },
        };
        if inner.config.enter_mode == DanmakuEnterMode::Ticker && ee.privilege_type == 0 {
            inner.latest_ticker = Some(item.clone());
            return Some(ChatFeedEvent::Ticker {
                room_generation: inner.room_generation,
                seq,
                item: Box::new(item),
            });
        }
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_like_click_locked(
        &self,
        inner: &mut ChatFeedInner,
        like: &LikeClickEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        inner.session_stats.like_click_count = inner.session_stats.like_click_count.saturating_add(1);
        if !inner.config.show_like || inner.is_user_blocked(&like.user) {
            return None;
        }
        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: format!("like-{seq}"),
            seq,
            room_id: like.room_id,
            timestamp_ms: if like.timestamp_ms > 0 { like.timestamp_ms } else { now_ms },
            user: Some(like.user.clone()),
            payload: ChatFeedItemKind::Like {
                like_text: like.like_text.clone(),
            },
        };
        inner.latest_ticker = Some(item.clone());
        Some(ChatFeedEvent::Ticker {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
        })
    }

    fn ingest_room_stats_locked(
        &self,
        inner: &mut ChatFeedInner,
        st: &RoomStatsEvent,
    ) -> Option<ChatFeedEvent> {
        let mut changed = false;
        if st.room_id > 0 && inner.room_state.room_id.is_none() {
            inner.room_state.room_id = Some(st.room_id);
            changed = true;
        }
        if let Some(v) = st.online_rank_count {
            if inner.room_state.online_rank_count != Some(v) {
                inner.room_state.online_rank_count = Some(v);
                changed = true;
            }
        }
        if let Some(v) = st.watched_count {
            if inner.room_state.watched_count != Some(v) {
                inner.room_state.watched_count = Some(v);
                changed = true;
            }
        }
        if let Some(ref t) = st.watched_text {
            if inner.room_state.watched_text.as_deref() != Some(t.as_str()) {
                inner.room_state.watched_text = Some(t.clone());
                changed = true;
            }
        }
        if let Some(v) = st.like_total {
            if inner.room_state.like_total != Some(v) {
                inner.room_state.like_total = Some(v);
                changed = true;
            }
        }
        if !changed {
            return None;
        }
        let seq = inner.next_seq();
        Some(ChatFeedEvent::StatsUpdated {
            room_generation: inner.room_generation,
            seq,
            room_state: Box::new(inner.room_state.clone()),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_live_state_locked(
        &self,
        inner: &mut ChatFeedInner,
        ls: &RoomLiveStateEvent,
        now_ms: i64,
    ) -> Option<ChatFeedEvent> {
        let prev_live = inner.room_state.is_live;
        inner.room_state.is_live = Some(ls.is_live);
        if let Some(ref t) = ls.title {
            inner.room_state.title = Some(t.clone());
        }
        if let Some(ref a) = ls.area_name {
            inner.room_state.area_name = Some(a.clone());
        }
        let seq = inner.next_seq();
        if prev_live != Some(ls.is_live) {
            let item = ChatFeedItem {
                id: format!("sys-{seq}"),
                seq,
                room_id: ls.room_id,
                timestamp_ms: now_ms,
                user: None,
                payload: ChatFeedItemKind::SystemNotice {
                    level: if ls.is_live { "success".into() } else { "info".into() },
                    message: if ls.is_live {
                        "直播间已开播".into()
                    } else {
                        "直播间已下播".into()
                    },
                },
            };
            inner.push_display_item(item.clone());
            return Some(ChatFeedEvent::Append {
                room_generation: inner.room_generation,
                seq,
                item: Box::new(item),
                session_stats: inner.session_stats.clone(),
            });
        }
        Some(ChatFeedEvent::StatsUpdated {
            room_generation: inner.room_generation,
            seq,
            room_state: Box::new(inner.room_state.clone()),
            session_stats: inner.session_stats.clone(),
        })
    }

    fn ingest_warning_locked(
        &self,
        inner: &mut ChatFeedInner,
        w: &RoomWarningEvent,
    ) -> Option<ChatFeedEvent> {
        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: format!("warn-{seq}"),
            seq,
            room_id: w.room_id,
            timestamp_ms: w.timestamp_ms,
            user: None,
            payload: ChatFeedItemKind::SystemNotice {
                level: if w.is_cutoff { "error".into() } else { "warning".into() },
                message: if w.is_cutoff {
                    format!("超管切断提示：{}", w.message)
                } else {
                    format!("超管警告：{}", w.message)
                },
            },
        };
        inner.push_display_item(item.clone());
        Some(ChatFeedEvent::Append {
            room_generation: inner.room_generation,
            seq,
            item: Box::new(item),
            session_stats: inner.session_stats.clone(),
        })
    }

    /// Inject rich synthetic drill events for host testing & UI preview (no real viewer PII!).
    pub fn inject_mock_kind(&self, kind: &str) {
        let idx = self.mock_counter.fetch_add(1, Ordering::Relaxed);
        let now_ms = chrono::Utc::now().timestamp_millis();
        let now_sec = now_ms / 1000;
        let room_id = self.inner.read().room_state.room_id.unwrap_or(223344);

        let mk_user = |name: &str, guard_level: u8, medal_lvl: u32| LiveUser {
            uid: format!("mock_{idx}"),
            name: name.to_string(),
            guard_level,
            medal: (medal_lvl > 0).then(|| FanMedal::current_room("萤火牌", medal_lvl)),
            wealth_level: if guard_level > 0 { 28 } else { 12 },
            ..LiveUser::default()
        };

        match kind.trim().to_ascii_lowercase().as_str() {
            "emots" => {
                self.ingest_event(
                    &LiveRoomEvent::Danmaku(DanmakuMessage {
                        room_id,
                        text: "这首副歌太稳了[打call][大笑]".into(),
                        user: mk_user("模拟听众", 3, 16),
                        timestamp_ms: now_ms,
                        msg_id: Some(format!("mock-dm-{idx}")),
                        emots: vec![
                            DanmakuEmot {
                                token: "[打call]".into(),
                                url: "https://i0.hdslb.com/bfs/live/4d851853766013895989451123456.png".into(),
                                width: 60,
                                height: 60,
                                is_dynamic: false,
                            },
                        ],
                        ..DanmakuMessage::default()
                    }),
                    false,
                );
            }
            "sticker" => {
                self.ingest_event(
                    &LiveRoomEvent::Danmaku(DanmakuMessage {
                        room_id,
                        text: "打call".into(),
                        user: mk_user("表情包观众", 0, 12),
                        timestamp_ms: now_ms,
                        msg_id: Some(format!("mock-sticker-{idx}")),
                        sticker: Some(DanmakuEmot {
                            token: "打call".into(),
                            url: "https://i0.hdslb.com/bfs/garb/open/a63a6fe988403dbb0076b79144c0fd2f13271352.png".into(),
                            width: 140,
                            height: 140,
                            is_dynamic: false,
                        }),
                        ..DanmakuMessage::default()
                    }),
                    false,
                );
            }
            "reply" => {
                self.ingest_event(
                    &LiveRoomEvent::Danmaku(DanmakuMessage {
                        room_id,
                        text: "我也想听这首！主播唱完下一首安排上~".into(),
                        user: mk_user("回复观众", 0, 9),
                        timestamp_ms: now_ms,
                        msg_id: Some(format!("mock-reply-{idx}")),
                        reply_uname: Some("模拟听众".into()),
                        reply_uname_color: Some("#FB7299".into()),
                        ..DanmakuMessage::default()
                    }),
                    false,
                );
            }
            "gift_gold" => {
                let (money, blind) = assess_gift_money(&RawGiftMoneyInput {
                    coin_type: Some("gold"),
                    num: 5,
                    unit_price_gold: 1000,
                    total_coin: 5000,
                    ..Default::default()
                });
                self.ingest_event(
                    &LiveRoomEvent::Gift(GiftEvent {
                        room_id,
                        user: mk_user("打赏老板", 3, 21),
                        gift_id: 31036,
                        gift_name: "小花花".into(),
                        action: "投喂".into(),
                        num: 5,
                        total_coin: 5000,
                        is_paid: true,
                        timestamp_ms: now_ms,
                        event_id: Some(format!("mock-gold-{idx}")),
                        money,
                        blind_gift: blind,
                        ..GiftEvent::default()
                    }),
                    false,
                );
            }
            "gift_silver" => {
                let (money, blind) = assess_gift_money(&RawGiftMoneyInput {
                    coin_type: Some("silver"),
                    num: 10,
                    unit_price_gold: 100,
                    total_coin: 1000,
                    ..Default::default()
                });
                self.ingest_event(
                    &LiveRoomEvent::Gift(GiftEvent {
                        room_id,
                        user: mk_user("免费投喂", 0, 5),
                        gift_id: 1,
                        gift_name: "辣条".into(),
                        action: "投喂".into(),
                        num: 10,
                        total_coin: 1000,
                        is_paid: false,
                        timestamp_ms: now_ms,
                        event_id: Some(format!("mock-silver-{idx}")),
                        money,
                        blind_gift: blind,
                        ..GiftEvent::default()
                    }),
                    false,
                );
            }
            "blind_box" => {
                let (money, blind) = assess_gift_money(&RawGiftMoneyInput {
                    coin_type: Some("gold"),
                    num: 1,
                    unit_price_gold: 17_000,
                    total_coin: 25_000,
                    blind_original_unit_price_gold: Some(25_000),
                    blind_original_gift_name: Some("璀璨盲盒".into()),
                    blind_gift_action: Some("爆出".into()),
                    ..Default::default()
                });
                self.ingest_event(
                    &LiveRoomEvent::Gift(GiftEvent {
                        room_id,
                        user: mk_user("盲盒试水", 2, 24),
                        gift_id: 36382,
                        gift_name: "晶钻".into(),
                        action: "爆出".into(),
                        num: 1,
                        total_coin: 25_000,
                        is_paid: true,
                        timestamp_ms: now_ms,
                        event_id: Some(format!("mock-blind-{idx}")),
                        money,
                        blind_gift: blind,
                        ..GiftEvent::default()
                    }),
                    false,
                );
            }
            "combo" => {
                let combo_id = format!("mock-combo-{idx}");
                let user = mk_user("连击老板", 3, 18);
                let (m1, _) = assess_gift_money(&RawGiftMoneyInput {
                    coin_type: Some("gold"),
                    num: 3,
                    unit_price_gold: 100,
                    total_coin: 300,
                    ..Default::default()
                });
                self.ingest_event(
                    &LiveRoomEvent::Gift(GiftEvent {
                        room_id,
                        user: user.clone(),
                        gift_id: 31164,
                        gift_name: "粉丝团灯牌".into(),
                        action: "投喂".into(),
                        num: 3,
                        total_coin: 300,
                        is_paid: true,
                        timestamp_ms: now_ms,
                        batch_combo_id: Some(combo_id.clone()),
                        event_id: Some(format!("mock-combo-a-{idx}")),
                        money: m1,
                        ..GiftEvent::default()
                    }),
                    false,
                );
                let (m_final, _) = assess_gift_money(&RawGiftMoneyInput {
                    coin_type: Some("gold"),
                    num: 10,
                    unit_price_gold: 100,
                    total_coin: 1000,
                    ..Default::default()
                });
                self.ingest_event(
                    &LiveRoomEvent::GiftCombo(GiftComboEvent {
                        room_id,
                        user,
                        gift_id: 31164,
                        gift_name: "粉丝团灯牌".into(),
                        action: "投喂".into(),
                        combo_num: 10,
                        batch_combo_id: combo_id,
                        total_coin: 1000,
                        gift_icon: None,
                        money: m_final,
                        timestamp_ms: now_ms + 50,
                    }),
                    false,
                );
            }
            "red_pocket" => {
                let lot_id = 900_000 + idx;
                let user = mk_user("红包老板", 2, 22);
                let m = assess_red_pocket_money(500, None, Some("gold"));
                self.ingest_event(
                    &LiveRoomEvent::RedPocket(RedPocketEvent {
                        room_id,
                        lot_id,
                        phase: RedPocketPhase::New,
                        user: user.clone(),
                        gift_name: "电池红包".into(),
                        num: 1,
                        duration_secs: 180,
                        money: m.clone(),
                        timestamp_ms: now_ms,
                    }),
                    false,
                );
                self.ingest_event(
                    &LiveRoomEvent::RedPocket(RedPocketEvent {
                        room_id,
                        lot_id,
                        phase: RedPocketPhase::Start,
                        user,
                        gift_name: "电池红包".into(),
                        num: 1,
                        duration_secs: 180,
                        money: m,
                        timestamp_ms: now_ms + 20,
                    }),
                    false,
                );
            }
            "super_chat" => {
                let sc_id = 800_000 + idx;
                self.ingest_event(
                    &LiveRoomEvent::SuperChat(SuperChatEvent {
                        room_id,
                        user: mk_user("SC老板", 2, 20),
                        message: "主播辛苦啦！喝口水休息一下，下一首想听《夜曲》！".into(),
                        price_cny: 50,
                        timestamp_ms: now_ms,
                        sc_id,
                        duration_secs: 120,
                        start_time: Some(now_sec),
                        end_time: Some(now_sec + 120),
                        bg_color: Some("#EDF5FF".into()),
                        bg_bottom_color: Some("#2A60B2".into()),
                        bg_price_color: Some("#7497CD".into()),
                        msg_id: Some(format!("mock-sc-{idx}")),
                        money: assess_super_chat_money(50, Some(1000)),
                    }),
                    false,
                );
            }
            "guard" => {
                let user = mk_user("新上舰舰长", 3, 15);
                self.ingest_event(
                    &LiveRoomEvent::GuardBuy(GuardEvent {
                        room_id,
                        user: user.clone(),
                        guard_level: 3,
                        gift_name: "舰长".into(),
                        num: 1,
                        unit: "月".into(),
                        start_time: Some(now_sec),
                        order_id: None,
                        toast_msg: None,
                        is_toast_authoritative: false,
                        money: assess_guard_money(198_000, false),
                        timestamp_ms: now_ms,
                    }),
                    false,
                );
                self.ingest_event(
                    &LiveRoomEvent::GuardBuy(GuardEvent {
                        room_id,
                        user,
                        guard_level: 3,
                        gift_name: "舰长".into(),
                        num: 1,
                        unit: "月".into(),
                        start_time: Some(now_sec),
                        order_id: Some(format!("mock-guard-order-{idx}")),
                        toast_msg: Some("新上舰舰长 在直播间开通了1个月舰长".into()),
                        is_toast_authoritative: true,
                        money: assess_guard_money(138_000, true),
                        timestamp_ms: now_ms + 30,
                    }),
                    false,
                );
            }
            "enter" => {
                self.ingest_event(
                    &LiveRoomEvent::Interact(InteractEvent {
                        room_id,
                        user: mk_user("进房路人", 0, 3),
                        action: InteractAction::Enter,
                        timestamp_ms: now_ms,
                    }),
                    false,
                );
            }
            "follow" => {
                self.ingest_event(
                    &LiveRoomEvent::Interact(InteractEvent {
                        room_id,
                        user: mk_user("新关注粉丝", 0, 0),
                        action: InteractAction::Follow,
                        timestamp_ms: now_ms,
                    }),
                    false,
                );
            }
            "burst" => {
                for sub in [
                    "danmaku",
                    "reply",
                    "gift_silver",
                    "gift_gold",
                    "blind_box",
                    "combo",
                    "red_pocket",
                    "super_chat",
                    "guard",
                    "follow",
                    "enter",
                    "danmaku",
                ] {
                    self.inject_mock_kind(sub);
                }
            }
            _ => {
                self.ingest_event(
                    &LiveRoomEvent::Danmaku(DanmakuMessage {
                        room_id,
                        text: format!("主播晚上好！今天歌单选得太舒服了 #{idx}"),
                        user: mk_user("歌匣观众", 0, 11),
                        timestamp_ms: now_ms,
                        msg_id: Some(format!("mock-dm-{idx}")),
                        ..DanmakuMessage::default()
                    }),
                    false,
                );
            }
        }
    }
}

fn should_display_gift(inner: &ChatFeedInner, money: &MonetarySummary, user: &LiveUser) -> bool {
    if !inner.config.show_gifts || inner.is_user_blocked(user) {
        return false;
    }
    if money.currency_status == CurrencyStatus::Free && !inner.config.show_free_gifts {
        return false;
    }
    if money.currency_status == CurrencyStatus::Paid && inner.config.min_gift_milli_cny > 0 {
        let spend = money.display_spend_milli_cny().unwrap_or(0);
        if spend < inner.config.min_gift_milli_cny {
            return false;
        }
    }
    true
}

fn record_gift_count_and_money(
    inner: &mut ChatFeedInner,
    money: &MonetarySummary,
    blind: Option<&BlindGiftInfo>,
) {
    match money.currency_status {
        CurrencyStatus::Paid => {
            inner.session_stats.paid_gift_count =
                inner.session_stats.paid_gift_count.saturating_add(1);
        }
        CurrencyStatus::Free => {
            inner.session_stats.free_gift_count =
                inner.session_stats.free_gift_count.saturating_add(1);
        }
        CurrencyStatus::Unknown | CurrencyStatus::Unsupported => {
            inner.session_stats.unknown_currency_gift_count = inner
                .session_stats
                .unknown_currency_gift_count
                .saturating_add(1);
        }
    }
    inner.add_money_to_stats(money);
    if let Some(b) = blind {
        if let Some(profit) = b.net_profit_milli_cny {
            inner.session_stats.blind_box_net_profit_milli_cny = inner
                .session_stats
                .blind_box_net_profit_milli_cny
                .saturating_add(profit);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_user(uid: &str, name: &str) -> LiveUser {
        LiveUser {
            uid: uid.into(),
            name: name.into(),
            guard_level: 3,
            ..LiveUser::default()
        }
    }

    #[test]
    fn t03_two_independent_same_cmd_guard_buys_never_swallow_each_other_while_cross_cmd_reconciles() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        let user = test_user("100088", "土豪舰长");
        let now_sec = chrono::Utc::now().timestamp();

        // Two independent GUARD_BUY within 1 second -> BOTH MUST BE KEPT!
        feed.ingest_event(
            &LiveRoomEvent::GuardBuy(GuardEvent {
                room_id: 1001,
                user: user.clone(),
                guard_level: 3,
                gift_name: "舰长".into(),
                num: 1,
                unit: "月".into(),
                start_time: Some(now_sec),
                order_id: None,
                toast_msg: None,
                is_toast_authoritative: false,
                money: assess_guard_money(198_000, false),
                timestamp_ms: now_sec * 1000,
            }),
            false,
        );
        feed.ingest_event(
            &LiveRoomEvent::GuardBuy(GuardEvent {
                room_id: 1001,
                user: user.clone(),
                guard_level: 3,
                gift_name: "舰长".into(),
                num: 1,
                unit: "月".into(),
                start_time: Some(now_sec + 1),
                order_id: None,
                toast_msg: None,
                is_toast_authoritative: false,
                money: assess_guard_money(198_000, false),
                timestamp_ms: (now_sec + 1) * 1000,
            }),
            false,
        );

        let snap1 = feed.snapshot_event();
        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = snap1 {
            assert_eq!(items.len(), 2, "two same-CMD GUARD_BUY events must never merge");
            assert_eq!(session_stats.guard_count, 2);
            assert_eq!(session_stats.estimated_spend_milli_cny, 396_000);
            assert_eq!(session_stats.confirmed_spend_milli_cny, 0);
        } else {
            panic!("expected Snapshot");
        }

        // Now authoritative USER_TOAST_MSG_V2 arrives for the first order (discounted ¥138)
        feed.ingest_event(
            &LiveRoomEvent::GuardBuy(GuardEvent {
                room_id: 1001,
                user,
                guard_level: 3,
                gift_name: "舰长".into(),
                num: 1,
                unit: "月".into(),
                start_time: Some(now_sec),
                order_id: Some("order-1".into()),
                toast_msg: Some("开通了1个月舰长".into()),
                is_toast_authoritative: true,
                money: assess_guard_money(138_000, true),
                timestamp_ms: now_sec * 1000 + 200,
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), 2, "cross-CMD toast upgrades existing GUARD_BUY in place");
            assert_eq!(session_stats.guard_count, 2);
            assert_eq!(session_stats.confirmed_spend_milli_cny, 138_000);
            assert_eq!(session_stats.estimated_spend_milli_cny, 198_000);
        } else {
            panic!("expected Snapshot");
        }
    }

    #[test]
    fn t04_red_pocket_lifecycle_merges_by_lot_id_without_double_counting() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        let user = test_user("100077", "红包老板");
        let m = assess_red_pocket_money(500, None, Some("gold"));

        feed.ingest_event(
            &LiveRoomEvent::RedPocket(RedPocketEvent {
                room_id: 1001,
                lot_id: 55501,
                phase: RedPocketPhase::New,
                user: user.clone(),
                gift_name: "电池红包".into(),
                num: 1,
                duration_secs: 180,
                money: m.clone(),
                timestamp_ms: chrono::Utc::now().timestamp_millis(),
            }),
            false,
        );
        feed.ingest_event(
            &LiveRoomEvent::RedPocket(RedPocketEvent {
                room_id: 1001,
                lot_id: 55501,
                phase: RedPocketPhase::Start,
                user,
                gift_name: "电池红包".into(),
                num: 1,
                duration_secs: 180,
                money: m,
                timestamp_ms: chrono::Utc::now().timestamp_millis() + 50,
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), 1);
            assert_eq!(session_stats.red_pocket_count, 1);
            assert_eq!(session_stats.estimated_spend_milli_cny, 50_000);
            assert_eq!(session_stats.confirmed_spend_milli_cny, 0);
            match &items[0].payload {
                ChatFeedItemKind::RedPocket { phase, .. } => assert_eq!(*phase, RedPocketPhase::Start),
                other => panic!("expected RedPocket, got {other:?}"),
            }
        } else {
            panic!("expected Snapshot");
        }
    }

    #[test]
    fn t05_combo_reconciles_without_double_counting_and_ignores_post_settle_replay() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        let user = test_user("100066", "连击观众");
        let now_ms = chrono::Utc::now().timestamp_millis();

        let (m2, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 2,
            unit_price_gold: 100,
            total_coin: 200,
            ..Default::default()
        });
        let (m3, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 3,
            unit_price_gold: 100,
            total_coin: 300,
            ..Default::default()
        });
        let (m10, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 10,
            unit_price_gold: 100,
            total_coin: 1000,
            ..Default::default()
        });

        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1001,
                user: user.clone(),
                gift_id: 31164,
                gift_name: "灯牌".into(),
                action: "投喂".into(),
                num: 2,
                total_coin: 200,
                is_paid: true,
                timestamp_ms: now_ms,
                batch_combo_id: Some("cb-99".into()),
                event_id: Some("e-1".into()),
                money: m2.clone(),
                ..GiftEvent::default()
            }),
            false,
        );
        // Replay exact same event_id after reconnect -> MUST NOT double count
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1001,
                user: user.clone(),
                gift_id: 31164,
                gift_name: "灯牌".into(),
                action: "投喂".into(),
                num: 2,
                total_coin: 200,
                is_paid: true,
                timestamp_ms: now_ms + 10,
                batch_combo_id: Some("cb-99".into()),
                event_id: Some("e-1".into()),
                money: m2,
                ..GiftEvent::default()
            }),
            false,
        );
        // Second batch +3
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1001,
                user: user.clone(),
                gift_id: 31164,
                gift_name: "灯牌".into(),
                action: "投喂".into(),
                num: 3,
                total_coin: 300,
                is_paid: true,
                timestamp_ms: now_ms + 20,
                batch_combo_id: Some("cb-99".into()),
                event_id: Some("e-2".into()),
                money: m3,
                ..GiftEvent::default()
            }),
            false,
        );
        // COMBO_SEND settles authoritatively at 10 (¥1.00 = 1000 milli_cny)
        feed.ingest_event(
            &LiveRoomEvent::GiftCombo(GiftComboEvent {
                room_id: 1001,
                user: user.clone(),
                gift_id: 31164,
                gift_name: "灯牌".into(),
                action: "投喂".into(),
                combo_num: 10,
                batch_combo_id: "cb-99".into(),
                total_coin: 1000,
                gift_icon: None,
                money: m10,
                timestamp_ms: now_ms + 50,
            }),
            false,
        );
        // Stale post-settle SEND_GIFT replay -> ignored!
        let (m1, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 1,
            unit_price_gold: 100,
            total_coin: 100,
            ..Default::default()
        });
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1001,
                user,
                gift_id: 31164,
                gift_name: "灯牌".into(),
                action: "投喂".into(),
                num: 1,
                total_coin: 100,
                is_paid: true,
                timestamp_ms: now_ms + 60,
                batch_combo_id: Some("cb-99".into()),
                event_id: Some("e-late".into()),
                money: m1,
                ..GiftEvent::default()
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), 1);
            assert_eq!(session_stats.confirmed_spend_milli_cny, 1_000);
            match &items[0].payload {
                ChatFeedItemKind::Gift { num, is_combo_settled, .. } => {
                    assert_eq!(*num, 10);
                    assert!(*is_combo_settled);
                }
                other => panic!("expected Gift, got {other:?}"),
            }
        } else {
            panic!("expected Snapshot");
        }
    }

    #[test]
    fn t07_super_chat_delete_and_t10_room_switch_clear_everything_cleanly() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        feed.notify_room_changed(Some(1001));
        let now_sec = chrono::Utc::now().timestamp();

        feed.ingest_event(
            &LiveRoomEvent::SuperChat(SuperChatEvent {
                room_id: 1001,
                user: test_user("100055", "SC观众"),
                message: "测试SC".into(),
                price_cny: 30,
                timestamp_ms: now_sec * 1000,
                sc_id: 7771,
                duration_secs: 60,
                start_time: Some(now_sec),
                end_time: Some(now_sec + 60),
                money: assess_super_chat_money(30, Some(1000)),
                ..SuperChatEvent::default()
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot { active_super_chats, room_generation, .. } = feed.snapshot_event() {
            assert_eq!(active_super_chats.len(), 1);
            assert_eq!(room_generation, 2);
        }

        // T07: Delete SC
        feed.ingest_event(
            &LiveRoomEvent::SuperChatDelete {
                room_id: 1001,
                ids: vec![7771],
            },
            false,
        );
        if let ChatFeedEvent::Snapshot { active_super_chats, items, .. } = feed.snapshot_event() {
            assert!(active_super_chats.is_empty());
            assert!(items.is_empty());
        }

        // T10: Room switch A (1001) -> B (2002) wipes all state & increments room_generation
        feed.inject_mock_kind("danmaku");
        feed.inject_mock_kind("gift_gold");
        feed.notify_room_changed(Some(2002));
        if let ChatFeedEvent::Snapshot {
            room_generation,
            seq,
            items,
            active_super_chats,
            room_state,
            session_stats,
            ..
        } = feed.snapshot_event()
        {
            assert_eq!(room_generation, 3);
            assert_eq!(seq, 0);
            assert!(items.is_empty());
            assert!(active_super_chats.is_empty());
            assert_eq!(room_state.room_id, Some(2002));
            assert_eq!(session_stats, ChatSessionStats::default());
        } else {
            panic!("expected Snapshot");
        }
    }

    #[test]
    fn burst_10k_danmaku_stays_strictly_bounded_and_preserves_session_stats() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        let user = test_user("100099", "压测观众");
        let now_ms = chrono::Utc::now().timestamp_millis();

        for i in 0..10_000u64 {
            feed.ingest_event(
                &LiveRoomEvent::Danmaku(DanmakuMessage {
                    room_id: 1001,
                    text: format!("同一句弹幕测试不误去重 {i}"),
                    user: user.clone(),
                    timestamp_ms: now_ms + i as i64,
                    msg_id: Some(format!("burst-{i}")),
                    ..DanmakuMessage::default()
                }),
                false,
            );
        }

        let diag = feed.diagnostics_snapshot();
        assert_eq!(diag.active_items_len, CHAT_DISPLAY_CAP);
        assert_eq!(diag.total_ingested, 10_000);
        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), CHAT_DISPLAY_CAP);
            assert_eq!(
                session_stats.danmaku_count, 10_000,
                "300-item display eviction must NEVER lose session stats!"
            );
        }
    }

    #[test]
    fn phase3_filter_rules_and_session_stats_reset_keep_accounting_accurate() {
        let cfg = DanmakuAssistantConfig {
            hide_lottery_danmaku: true,
            hide_song_commands: true,
            min_gift_milli_cny: 5_000, // ¥5.00 display floor
            blocked_keywords: vec!["广告词".into()],
            blocked_uids: vec!["999001".into()],
            ..Default::default()
        };
        let feed = LiveChatFeed::new(cfg);

        let normal = test_user("100001", "正常观众");
        let blocked = test_user("999001", "黑名单用户");
        let now_ms = chrono::Utc::now().timestamp_millis();

        // 1. Blocked UID danmaku -> filtered from display
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 1001,
                text: "你好".into(),
                user: blocked,
                timestamp_ms: now_ms,
                msg_id: Some("f-uid".into()),
                ..DanmakuMessage::default()
            }),
            false,
        );
        // 2. Blocked keyword -> filtered
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 1001,
                text: "快看广告词福利".into(),
                user: normal.clone(),
                timestamp_ms: now_ms + 1,
                msg_id: Some("f-kw".into()),
                ..DanmakuMessage::default()
            }),
            false,
        );
        // 3. Lottery danmaku -> filtered
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 1001,
                text: "老板大气".into(),
                user: normal.clone(),
                timestamp_ms: now_ms + 2,
                is_lottery_danmaku: true,
                msg_id: Some("f-lot".into()),
                ..DanmakuMessage::default()
            }),
            false,
        );
        // 4. Song command -> filtered
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 1001,
                text: "点歌 夜曲".into(),
                user: normal.clone(),
                timestamp_ms: now_ms + 3,
                msg_id: Some("f-cmd".into()),
                ..DanmakuMessage::default()
            }),
            true,
        );
        // 5. Normal visible danmaku -> shown
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 1001,
                text: "唱得好好听".into(),
                user: normal.clone(),
                timestamp_ms: now_ms + 4,
                msg_id: Some("f-ok".into()),
                ..DanmakuMessage::default()
            }),
            false,
        );
        // 6. Paid gift ¥1.00 (< ¥5 threshold) -> hidden from display, STILL counted in confirmed_spend!
        let (small_money, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 1,
            unit_price_gold: 1_000,
            total_coin: 1_000,
            ..Default::default()
        });
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1001,
                user: normal.clone(),
                gift_id: 31036,
                gift_name: "小花花".into(),
                action: "投喂".into(),
                num: 1,
                total_coin: 1_000,
                is_paid: true,
                timestamp_ms: now_ms + 5,
                event_id: Some("g-small".into()),
                money: small_money,
                ..GiftEvent::default()
            }),
            false,
        );
        // 7. Paid gift ¥10.00 (>= ¥5 threshold) -> shown AND counted!
        let (big_money, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 1,
            unit_price_gold: 10_000,
            total_coin: 10_000,
            ..Default::default()
        });
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1001,
                user: normal,
                gift_id: 31039,
                gift_name: "花束".into(),
                action: "投喂".into(),
                num: 1,
                total_coin: 10_000,
                is_paid: true,
                timestamp_ms: now_ms + 6,
                event_id: Some("g-big".into()),
                money: big_money,
                ..GiftEvent::default()
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), 2, "only normal danmaku + >=¥5 gift should be displayed");
            assert_eq!(session_stats.danmaku_count, 5);
            assert_eq!(session_stats.paid_gift_count, 2);
            assert_eq!(session_stats.confirmed_spend_milli_cny, 11_000);
        } else {
            panic!("expected Snapshot");
        }

        // clear_display keeps session_stats intact; reset_session_stats zeroes stats independently
        feed.clear_display();
        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert!(items.is_empty());
            assert_eq!(session_stats.confirmed_spend_milli_cny, 11_000);
        }

        feed.inject_mock_kind("danmaku");
        feed.reset_session_stats();
        if let ChatFeedEvent::Snapshot { items, session_stats, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), 1, "reset_session_stats must preserve visible feed");
            assert_eq!(session_stats, ChatSessionStats::default());
        }
    }
}
