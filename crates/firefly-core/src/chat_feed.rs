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
    assess_douyin_gift_money, assess_gift_money, assess_guard_money, assess_red_pocket_money,
    assess_super_chat_money, BlindGiftInfo, ConnectionState, CurrencyStatus, DanmakuEmot,
    DanmakuMessage, DouyinVipTier, DynamicEmoticonCatalog, DynamicOfficialFxCatalog,
    EntryEffectEvent, FanMedal, GiftComboEvent, GiftEvent, GuardEvent, InteractAction,
    InteractEvent, LikeClickEvent, LivePlatform, LiveRoomEvent, LiveUser, MonetarySummary,
    PriceConfidence, RawGiftMoneyInput, RedPocketEvent, RedPocketPhase, RoomLiveStateEvent,
    RoomStatsEvent, RoomStatusInfo, RoomWarningEvent, SuperChatEvent,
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
pub const DOUYIN_COMBO_QUIET_SETTLE_MS: i64 = 2_500;
const RED_POCKET_TTL_MS: i64 = 600_000;
const GUARD_RECONCILE_TTL_MS: i64 = 10_000;
const DM_DEDUP_TTL_MS: i64 = 30_000;

fn default_true_flag() -> bool {
    true
}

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
        gift_webp: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        official_effect_id: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        secondary_effect_id: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        batch_combo_id: Option<String>,
        money: MonetarySummary,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        blind_gift: Option<BlindGiftInfo>,
        #[serde(default)]
        is_combo_settled: bool,
        /// Idempotent single-shot TTS gate (`false` during mid-combo updates or late duplicate settle).
        #[serde(default = "default_true_flag")]
        tts_announce: bool,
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
    #[serde(default)]
    pub platform: LivePlatform,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub slot_id: String,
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
    /// Bilibili-only confirmed cash spend in milli-CNY (strictly split from Douyin reference valuation).
    #[serde(default)]
    pub bilibili_confirmed_milli_cny: u64,
    /// Total raw Douyin diamonds received across Douyin rooms (raw unit, never coerced to CNY).
    #[serde(default)]
    pub douyin_diamonds_total: u64,
    /// Douyin platform recharge reference estimate in milli-CNY (`douyin_diamond_ref_v1`, NEVER confirmed cash or payout).
    #[serde(default)]
    pub douyin_estimated_ref_milli_cny: u64,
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
    /// Currently mounted/active platforms (e.g. `["bilibili", "douyin"]` during dual-platform streaming).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub active_platforms: Vec<LivePlatform>,
    /// Per-platform online viewer count for Bilibili rooms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bilibili_online: Option<u64>,
    /// Per-platform online viewer count for Douyin rooms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub douyin_online: Option<u64>,
    /// Honest cross-platform online seat sum (`bilibili_online + douyin_online`, never claiming deduplication).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub online_seat_total: Option<u64>,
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
    platform: LivePlatform,
    slot_id: String,
    room_id: u64,
    user: LiveUser,
    gift_id: u64,
    gift_name: String,
    action: String,
    gift_icon: Option<String>,
    gift_webp: Option<String>,
    official_effect_id: Option<u64>,
    total_num: u32,
    /// Cumulative accounted count for Douyin streaming combos (`delta = current.saturating_sub(last_accounted_count)`).
    last_accounted_count: u32,
    money: MonetarySummary,
    accounted_confirmed: u64,
    accounted_estimated: u64,
    accounted_free_coin: u64,
    accounted_douyin_diamonds: u64,
    settled_by_combo_send: bool,
    /// Idempotent single-shot TTS lock ensuring `repeat_end` and 2.5s quiet settle never double-announce.
    tts_announced: bool,
    seen_event_ids: HashSet<String>,
    last_updated_ms: i64,
}

#[derive(Debug, Clone, Default)]
struct SlotRuntimeStats {
    platform: LivePlatform,
    room_id: u64,
    online_rank_count: Option<u64>,
    watched_count: Option<u64>,
    watched_text: Option<String>,
    like_total: Option<u64>,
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
    slot_stats: HashMap<String, SlotRuntimeStats>,
    mounted_slot_rooms: HashMap<String, (LivePlatform, Option<u64>)>,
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
            slot_stats: HashMap::new(),
            mounted_slot_rooms: HashMap::new(),
            room_state: ChatRoomRuntimeState::default(),
            session_stats: ChatSessionStats::default(),
        }
    }

    /// Recompute per-platform online counts, honest cross-platform seat sum, and active platform list
    /// strictly from per-slot stats so Bilibili & Douyin counts never alternate or overwrite each other.
    fn recompute_room_state_aggregates(&mut self) -> bool {
        let prev = self.room_state.clone();

        let mut platforms: Vec<LivePlatform> = Vec::new();
        for &(plat, _) in self.mounted_slot_rooms.values() {
            if !platforms.contains(&plat) {
                platforms.push(plat);
            }
        }
        for s in self.slot_stats.values() {
            if !platforms.contains(&s.platform) {
                platforms.push(s.platform);
            }
        }
        platforms.sort_by_key(|p| match p {
            LivePlatform::Bilibili => 0u8,
            LivePlatform::Douyin => 1u8,
        });

        let mut bili_sum: u64 = 0;
        let mut has_bili = false;
        let mut dy_sum: u64 = 0;
        let mut has_dy = false;
        let mut watched_sum: u64 = 0;
        let mut has_watched = false;
        let mut like_sum: u64 = 0;
        let mut has_like = false;
        let mut latest_watched_text: Option<String> = None;

        for s in self.slot_stats.values() {
            if let Some(online) = s.online_rank_count {
                match s.platform {
                    LivePlatform::Bilibili => {
                        bili_sum = bili_sum.saturating_add(online);
                        has_bili = true;
                    }
                    LivePlatform::Douyin => {
                        dy_sum = dy_sum.saturating_add(online);
                        has_dy = true;
                    }
                }
            }
            if let Some(w) = s.watched_count {
                watched_sum = watched_sum.saturating_add(w);
                has_watched = true;
            }
            if let Some(l) = s.like_total {
                like_sum = like_sum.saturating_add(l);
                has_like = true;
            }
            if let Some(ref wt) = s.watched_text {
                latest_watched_text = Some(wt.clone());
            }
        }

        let bili_opt = has_bili.then_some(bili_sum);
        let dy_opt = has_dy.then_some(dy_sum);
        let seat_total = if has_bili || has_dy {
            Some(bili_sum.saturating_add(dy_sum))
        } else {
            None
        };

        self.room_state.active_platforms = platforms;
        self.room_state.bilibili_online = bili_opt;
        self.room_state.douyin_online = dy_opt;
        self.room_state.online_seat_total = seat_total;
        if seat_total.is_some() {
            self.room_state.online_rank_count = seat_total;
        }
        if has_watched {
            self.room_state.watched_count = Some(watched_sum);
        }
        if has_like {
            self.room_state.like_total = Some(like_sum);
        }
        if latest_watched_text.is_some() {
            self.room_state.watched_text = latest_watched_text;
        }
        self.room_state != prev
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

    fn add_money_to_stats(&mut self, platform: LivePlatform, money: &MonetarySummary) {
        if money.currency_status == CurrencyStatus::Paid
            && money.confidence == PriceConfidence::Verified
        {
            if let Some(c) = money.confirmed_spend_milli_cny {
                self.session_stats.confirmed_spend_milli_cny = self
                    .session_stats
                    .confirmed_spend_milli_cny
                    .saturating_add(c);
                if platform == LivePlatform::Bilibili {
                    self.session_stats.bilibili_confirmed_milli_cny = self
                        .session_stats
                        .bilibili_confirmed_milli_cny
                        .saturating_add(c);
                }
            }
        } else if let Some(e) = money.estimated_spend_milli_cny {
            self.session_stats.estimated_spend_milli_cny = self
                .session_stats
                .estimated_spend_milli_cny
                .saturating_add(e);
            if platform == LivePlatform::Douyin {
                self.session_stats.douyin_estimated_ref_milli_cny = self
                    .session_stats
                    .douyin_estimated_ref_milli_cny
                    .saturating_add(e);
            }
        }
        if platform == LivePlatform::Douyin
            && money.raw_unit.as_deref() == Some("diamond")
        {
            if let Some(d) = money.raw_amount {
                self.session_stats.douyin_diamonds_total = self
                    .session_stats
                    .douyin_diamonds_total
                    .saturating_add(d);
            }
        }
        if money.currency_status == CurrencyStatus::Free && money.free_coin > 0 {
            self.session_stats.free_coin_total = self
                .session_stats
                .free_coin_total
                .saturating_add(money.free_coin);
        }
    }

    fn adjust_stats_spend(
        &mut self,
        platform: LivePlatform,
        old_confirmed: u64,
        new_confirmed: u64,
        old_est: u64,
        new_est: u64,
    ) {
        self.session_stats.confirmed_spend_milli_cny = self
            .session_stats
            .confirmed_spend_milli_cny
            .saturating_sub(old_confirmed)
            .saturating_add(new_confirmed);
        if platform == LivePlatform::Bilibili {
            self.session_stats.bilibili_confirmed_milli_cny = self
                .session_stats
                .bilibili_confirmed_milli_cny
                .saturating_sub(old_confirmed)
                .saturating_add(new_confirmed);
        }
        self.session_stats.estimated_spend_milli_cny = self
            .session_stats
            .estimated_spend_milli_cny
            .saturating_sub(old_est)
            .saturating_add(new_est);
        if platform == LivePlatform::Douyin {
            self.session_stats.douyin_estimated_ref_milli_cny = self
                .session_stats
                .douyin_estimated_ref_milli_cny
                .saturating_sub(old_est)
                .saturating_add(new_est);
        }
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
    emoticon_catalog: DynamicEmoticonCatalog,
    official_fx_catalog: DynamicOfficialFxCatalog,
    custom_emotes: crate::custom_emotes::CustomEmotesStore,
    rt_handle: Option<tokio::runtime::Handle>,
    total_ingested: AtomicU64,
    total_dropped_filtered: AtomicU64,
    ws_slow_client_disconnects: AtomicU64,
    ws_lagged_resyncs: AtomicU64,
    mock_counter: AtomicU64,
}

impl LiveChatFeed {
    pub fn new(config: DanmakuAssistantConfig) -> Self {
        Self::with_catalogs(
            config,
            DynamicEmoticonCatalog::new(),
            DynamicOfficialFxCatalog::new_in_memory(),
            None,
        )
    }

    pub fn with_emoticon_catalog(
        config: DanmakuAssistantConfig,
        emoticon_catalog: DynamicEmoticonCatalog,
        rt_handle: Option<tokio::runtime::Handle>,
    ) -> Self {
        Self::with_catalogs(
            config,
            emoticon_catalog,
            DynamicOfficialFxCatalog::new_in_memory(),
            rt_handle,
        )
    }

    pub fn with_catalogs(
        config: DanmakuAssistantConfig,
        emoticon_catalog: DynamicEmoticonCatalog,
        official_fx_catalog: DynamicOfficialFxCatalog,
        rt_handle: Option<tokio::runtime::Handle>,
    ) -> Self {
        Self::with_catalogs_and_custom_emotes(
            config,
            emoticon_catalog,
            official_fx_catalog,
            crate::custom_emotes::CustomEmotesStore::default(),
            rt_handle,
        )
    }

    pub fn with_catalogs_and_custom_emotes(
        config: DanmakuAssistantConfig,
        emoticon_catalog: DynamicEmoticonCatalog,
        official_fx_catalog: DynamicOfficialFxCatalog,
        custom_emotes: crate::custom_emotes::CustomEmotesStore,
        rt_handle: Option<tokio::runtime::Handle>,
    ) -> Self {
        let (tx, _) = broadcast::channel(CHAT_BROADCAST_CAP);
        Self {
            inner: RwLock::new(ChatFeedInner::new(config)),
            tx,
            emoticon_catalog,
            official_fx_catalog,
            custom_emotes,
            rt_handle,
            total_ingested: AtomicU64::new(0),
            total_dropped_filtered: AtomicU64::new(0),
            ws_slow_client_disconnects: AtomicU64::new(0),
            ws_lagged_resyncs: AtomicU64::new(0),
            mock_counter: AtomicU64::new(1),
        }
    }

    pub fn emoticon_catalog(&self) -> &DynamicEmoticonCatalog {
        &self.emoticon_catalog
    }

    /// Retroactively upgrade already-displayed cached `Danmaku` items in-place whenever new
    /// animated Bilibili packages finish syncing or `{data_dir}/custom-emotes/` is refreshed.
    /// Broadcasts an authoritative `Snapshot` event if at least one item changed.
    pub fn re_enrich_cached_items(&self) -> usize {
        let (upgraded, snapshot_opt) = {
            let mut inner = self.inner.write();
            let animate = inner.config.animate_bilibili_emots;
            let mut upgraded = 0usize;
            for item in &mut inner.items {
                if let ChatFeedItemKind::Danmaku {
                    ref text,
                    ref mut emots,
                    ref mut sticker,
                    ..
                } = item.payload
                {
                    let prev_emots = emots.clone();
                    let prev_sticker = sticker.clone();
                    let mut tmp = DanmakuMessage {
                        room_id: item.room_id,
                        text: text.clone(),
                        emots: prev_emots.clone(),
                        sticker: prev_sticker.clone(),
                        ..DanmakuMessage::default()
                    };
                    let _ = self.emoticon_catalog.enrich_danmaku(&mut tmp, animate);
                    let _ = self.custom_emotes.apply_to_danmaku(&mut tmp, animate);
                    if tmp.emots != prev_emots || tmp.sticker != prev_sticker {
                        *emots = tmp.emots;
                        *sticker = tmp.sticker;
                        upgraded += 1;
                    }
                }
            }
            let snap = if upgraded > 0 {
                Some(inner.build_snapshot_event())
            } else {
                None
            };
            (upgraded, snap)
        };
        if let Some(snap) = snapshot_opt {
            let _ = self.tx.send(snap);
        }
        upgraded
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

    /// T10: Called whenever the primary live room switches in pure single-room mode (e.g. room A -> room B).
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
            inner.slot_stats.clear();
            inner.mounted_slot_rooms.clear();
            inner.session_stats = ChatSessionStats::default();
            inner.room_state = ChatRoomRuntimeState {
                room_id: new_room_id,
                ..ChatRoomRuntimeState::default()
            };
            inner.build_snapshot_event()
        };
        let _ = self.tx.send(snap);
    }

    /// Multi-platform coexistence slot synchronization (V2.1 Phase 3):
    /// - Adding a Douyin room alongside Bilibili (or vice versa) NEVER wipes messages or stats.
    /// - Single-side disconnect/reconnect preserves the other platform's feed, SCs, combos, and stats
    ///   while pruning only the disconnected slot's online contribution.
    /// - Preserves T10 full wipe ONLY on pure single-room replacement (1 old room -> 1 completely new room).
    pub fn sync_active_slots(&self, statuses: &[RoomStatusInfo]) {
        let outbound = {
            let mut inner = self.inner.write();
            let active_now: Vec<&RoomStatusInfo> = statuses
                .iter()
                .filter(|s| s.state != ConnectionState::Disconnected)
                .collect();

            let prev_rooms: HashSet<(LivePlatform, u64)> = inner
                .mounted_slot_rooms
                .values()
                .filter_map(|&(p, r)| r.map(|id| (p, id)))
                .collect();
            let next_rooms: HashSet<(LivePlatform, u64)> = active_now
                .iter()
                .filter_map(|s| s.room_id.map(|id| (s.platform, id)))
                .collect();

            // Pure single-room replacement (e.g. Bilibili room A -> Bilibili room B, no coexistence):
            // Keep T10 clean room wipe invariant!
            let is_single_room_replacement = prev_rooms.len() == 1
                && next_rooms.len() == 1
                && prev_rooms.is_disjoint(&next_rooms)
                && statuses.len() <= 1;

            if is_single_room_replacement {
                let new_rid = active_now.first().and_then(|s| s.room_id);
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
                inner.slot_stats.clear();
                inner.session_stats = ChatSessionStats::default();
                inner.room_state = ChatRoomRuntimeState {
                    room_id: new_rid,
                    ..ChatRoomRuntimeState::default()
                };
                inner.mounted_slot_rooms.clear();
                for s in &active_now {
                    inner
                        .mounted_slot_rooms
                        .insert(s.id.clone(), (s.platform, s.room_id));
                }
                inner.recompute_room_state_aggregates();
                Some(inner.build_snapshot_event())
            } else {
                // Multi-platform coexistence / single-side reconnect / adding second room: ZERO wipe!
                let live_ids: HashSet<String> = active_now.iter().map(|s| s.id.clone()).collect();
                inner.mounted_slot_rooms.clear();
                for s in &active_now {
                    inner
                        .mounted_slot_rooms
                        .insert(s.id.clone(), (s.platform, s.room_id));
                }
                // Drop online count stats ONLY for slots that are now Disconnected or removed
                inner.slot_stats.retain(|sid, _| {
                    sid == "primary" && live_ids.is_empty() || live_ids.contains(sid)
                });
                if let Some(first_rid) = active_now.iter().find_map(|s| s.room_id) {
                    if inner.room_state.room_id.is_none() {
                        inner.room_state.room_id = Some(first_rid);
                    }
                }
                if inner.recompute_room_state_aggregates() {
                    let seq = inner.next_seq();
                    Some(ChatFeedEvent::StatsUpdated {
                        room_generation: inner.room_generation,
                        seq,
                        room_state: Box::new(inner.room_state.clone()),
                        session_stats: inner.session_stats.clone(),
                    })
                } else {
                    None
                }
            }
        };
        if let Some(ev) = outbound {
            let _ = self.tx.send(ev);
        }
    }

    /// Quiet-window (2.5s) idempotent settler for Douyin streaming combos that never received an
    /// explicit `repeat_end == true` packet. Guarantees `tts_announce == true` fires AT MOST ONCE.
    pub fn flush_settled_douyin_combos(&self, now_ms: i64) -> usize {
        let events: Vec<ChatFeedEvent> = {
            let mut inner = self.inner.write();
            let ready_keys: Vec<String> = inner
                .active_combos
                .iter()
                .filter(|(_, c)| {
                    c.platform == LivePlatform::Douyin
                        && !c.tts_announced
                        && now_ms.saturating_sub(c.last_updated_ms) >= DOUYIN_COMBO_QUIET_SETTLE_MS
                })
                .map(|(k, _)| k.clone())
                .collect();

            let mut out = Vec::with_capacity(ready_keys.len());
            for key in ready_keys {
                let updated = if let Some(c) = inner.active_combos.get_mut(&key) {
                    c.tts_announced = true;
                    c.settled_by_combo_send = true;
                    c.clone()
                } else {
                    continue;
                };
                if !should_display_gift(&inner, &updated.money, &updated.user) {
                    continue;
                }
                let seq = inner.next_seq();
                let item = ChatFeedItem {
                    id: updated.item_id,
                    seq,
                    platform: updated.platform,
                    slot_id: updated.slot_id,
                    room_id: updated.room_id,
                    timestamp_ms: now_ms,
                    user: Some(updated.user),
                    payload: ChatFeedItemKind::Gift {
                        gift_id: updated.gift_id,
                        gift_name: updated.gift_name,
                        action: updated.action,
                        num: updated.total_num,
                        gift_icon: updated.gift_icon,
                        gift_webp: updated.gift_webp,
                        official_effect_id: updated.official_effect_id,
                        secondary_effect_id: None,
                        batch_combo_id: Some(key),
                        money: updated.money,
                        blind_gift: None,
                        is_combo_settled: true,
                        tts_announce: true,
                    },
                };
                inner.upsert_display_item(item.clone());
                out.push(ChatFeedEvent::Upsert {
                    room_generation: inner.room_generation,
                    seq,
                    item: Box::new(item),
                    session_stats: inner.session_stats.clone(),
                });
            }
            out
        };
        let count = events.len();
        for ev in events {
            let _ = self.tx.send(ev);
        }
        count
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
                LiveRoomEvent::LoginNotice {
                    slot_id,
                    room_id,
                    message,
                } => {
                    let platform = if message.contains("抖音") {
                        LivePlatform::Douyin
                    } else {
                        inner
                            .mounted_slot_rooms
                            .get(slot_id)
                            .map(|(p, _)| *p)
                            .unwrap_or(LivePlatform::Bilibili)
                    };
                    let seq = inner.next_seq();
                    let item = ChatFeedItem {
                        id: format!("sys-{seq}"),
                        seq,
                        platform,
                        slot_id: slot_id.clone(),
                        room_id: *room_id,
                        timestamp_ms: now_ms,
                        user: None,
                        payload: ChatFeedItemKind::SystemNotice {
                            level: "warning".into(),
                            message: if platform == LivePlatform::Douyin {
                                message.clone()
                            } else {
                                format!("未登录脱敏提醒：{message}")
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

        let mut dm_enriched = dm.clone();
        let animate = inner.config.animate_bilibili_emots;
        if dm_enriched.platform == LivePlatform::Bilibili {
            let missing_prefixes = self
                .emoticon_catalog
                .enrich_danmaku(&mut dm_enriched, animate);
            let custom_matched = self
                .custom_emotes
                .apply_to_danmaku(&mut dm_enriched, animate);
            if !custom_matched && !missing_prefixes.is_empty() {
                if let Some(ref rt) = self.rt_handle {
                    self.emoticon_catalog
                        .spawn_missing_prefixes_lookup(rt, missing_prefixes);
                }
            }
        } else {
            // Custom local emotes still apply cleanly to Douyin rooms too
            let _ = self
                .custom_emotes
                .apply_to_danmaku(&mut dm_enriched, animate);
        }

        let seq = inner.next_seq();
        let id_prefix = match dm_enriched.platform {
            LivePlatform::Bilibili => "dm",
            LivePlatform::Douyin => "dy-dm",
        };
        let item = ChatFeedItem {
            id: dm_enriched
                .msg_id
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|m| format!("{id_prefix}-{m}"))
                .unwrap_or_else(|| format!("seq-{seq}")),
            seq,
            platform: dm_enriched.platform,
            slot_id: dm_enriched.slot_id.clone(),
            room_id: dm_enriched.room_id,
            timestamp_ms: if dm_enriched.timestamp_ms > 0 {
                dm_enriched.timestamp_ms
            } else {
                now_ms
            },
            user: Some(dm_enriched.user),
            payload: ChatFeedItemKind::Danmaku {
                text: dm_enriched.text,
                emots: dm_enriched.emots,
                sticker: dm_enriched.sticker,
                reply_uname: dm_enriched.reply_uname,
                reply_uname_color: dm_enriched.reply_uname_color,
                color: dm_enriched.color,
                is_lottery_danmaku: dm_enriched.is_lottery_danmaku,
                msg_id: dm_enriched.msg_id,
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
        // Reconnect event_id (`rnd` / OpenBLive `msg_id` / Douyin `trace_id` or `msg_id`) dedup
        // Note: For Douyin cumulative combos (`batch_combo_id` present), individual frames may share
        // or carry distinct msg_ids; combo reconciliation uses `last_accounted_count` below.
        let is_douyin_combo = g.platform == LivePlatform::Douyin
            && g.is_combo_gift
            && g.batch_combo_id.as_deref().is_some_and(|s| !s.is_empty());
        if !is_douyin_combo {
            if let Some(ref eid) = g.event_id {
                if !eid.is_empty() {
                    let dedup_key = if g.platform == LivePlatform::Douyin {
                        format!("dy:{eid}")
                    } else {
                        eid.clone()
                    };
                    if inner.recent_gift_event_set.contains(&dedup_key) {
                        return None;
                    }
                    inner.recent_gift_event_set.insert(dedup_key.clone());
                    inner.recent_gift_event_ids.push_back((dedup_key, now_ms));
                }
            }
        }

        let is_free = g.money.currency_status == CurrencyStatus::Free;
        let is_paid = g.money.currency_status == CurrencyStatus::Paid;

        // Resolve official Bilibili VAP full-screen effect_id ONLY for Bilibili gifts
        // (Douyin gifts intentionally use Canto built-in / theme pack large effects, never mismatched Bilibili effect_ids!).
        let (resolved_effect_id, resolved_secondary_effect_id) =
            if g.platform != LivePlatform::Bilibili {
                (None, None)
            } else if let Some(ref bg) = g.blind_gift {
                let (box_eid, prize_eid) = self
                    .official_fx_catalog
                    .resolve_blind_box_effects_sync(bg.original_gift_id, g.gift_id);
                let primary = box_eid.or_else(|| g.official_effect_id.filter(|&id| id > 0));
                let prize_val_milli = bg
                    .unboxed_value_milli_cny
                    .or(g.money.listed_value_milli_cny)
                    .unwrap_or(0);
                let secondary = if prize_val_milli >= 50_000 {
                    prize_eid.filter(|&peid| Some(peid) != primary)
                } else {
                    None
                };
                if box_eid.is_none() && bg.original_gift_id > 0 {
                    if let Some(ref rt) = self.rt_handle {
                        self.official_fx_catalog.spawn_on_demand_gift_detail(
                            rt,
                            bg.original_gift_id,
                            g.room_id,
                        );
                    }
                }
                (primary, secondary)
            } else {
                let primary = g
                    .official_effect_id
                    .filter(|&id| id > 0)
                    .or_else(|| self.official_fx_catalog.resolve_gift_effect_id_sync(g.gift_id));
                if primary.is_none() && is_paid && g.gift_id > 0 {
                    let spend = g
                        .money
                        .confirmed_spend_milli_cny
                        .or(g.money.estimated_spend_milli_cny)
                        .or(g.money.listed_value_milli_cny)
                        .unwrap_or(0);
                    if spend >= 10_000 {
                        if let Some(ref rt) = self.rt_handle {
                            self.official_fx_catalog
                                .spawn_on_demand_gift_detail(rt, g.gift_id, g.room_id);
                        }
                    }
                }
                (primary, None)
            };
        let resolved_gift_meta = (g.platform == LivePlatform::Bilibili
            && (g.gift_icon.is_none() || g.gift_webp.is_none()))
            .then(|| self.official_fx_catalog.lookup_gift_meta_sync(g.gift_id))
            .flatten();
        let resolved_gift_webp = g
            .gift_webp
            .clone()
            .or_else(|| resolved_gift_meta.as_ref().and_then(|m| m.webp.clone()))
            .or_else(|| resolved_gift_meta.as_ref().and_then(|m| m.gif.clone()));
        let resolved_gift_icon = g
            .gift_icon
            .clone()
            .or_else(|| resolved_gift_meta.as_ref().and_then(|m| m.img_basic.clone()))
            .or_else(|| resolved_gift_webp.clone());

        // V2.1 Phase 3: Douyin cumulative streaming combo reconciliation via `last_accounted_count`
        // (`delta = current.saturating_sub(last_accounted_count)`) + idempotent `tts_announced` lock!
        if is_douyin_combo {
            let combo_id = g.batch_combo_id.as_deref().unwrap_or_default();
            let frame_diamonds = if g.money.raw_unit.as_deref() == Some("diamond") {
                g.money.raw_amount.unwrap_or(0)
            } else {
                0
            };
            let frame_est = g.money.estimated_spend_milli_cny.unwrap_or(0);

            if let Some(existing) = inner.active_combos.get_mut(combo_id) {
                let delta_count = g.num.saturating_sub(existing.last_accounted_count);
                let mut should_emit_tts = false;
                let mut did_change = false;

                if delta_count > 0 {
                    let old_est = existing.accounted_estimated;
                    let new_est = frame_est.max(old_est);
                    let old_diamonds = existing.accounted_douyin_diamonds;
                    let new_diamonds = frame_diamonds.max(old_diamonds);
                    let delta_diamonds = new_diamonds.saturating_sub(old_diamonds);

                    existing.last_accounted_count = g.num;
                    existing.total_num = g.num;
                    existing.money = g.money.clone();
                    existing.accounted_estimated = new_est;
                    existing.accounted_douyin_diamonds = new_diamonds;
                    existing.last_updated_ms = now_ms;
                    if existing.gift_icon.is_none() && resolved_gift_icon.is_some() {
                        existing.gift_icon = resolved_gift_icon.clone();
                    }
                    did_change = true;

                    // Update stats strictly by delta (never `1+2+...+10=55`!)
                    let updated_clone = existing.clone();
                    inner.adjust_stats_spend(LivePlatform::Douyin, 0, 0, old_est, new_est);
                    if delta_diamonds > 0 {
                        inner.session_stats.douyin_diamonds_total = inner
                            .session_stats
                            .douyin_diamonds_total
                            .saturating_add(delta_diamonds);
                    }
                    let _ = updated_clone;
                }

                // Re-acquire mut ref for idempotent settlement lock
                let updated = {
                    let existing = inner.active_combos.get_mut(combo_id).unwrap();
                    if g.is_combo_end {
                        existing.settled_by_combo_send = true;
                        existing.last_updated_ms = now_ms;
                        if !existing.tts_announced {
                            existing.tts_announced = true;
                            should_emit_tts = true;
                            did_change = true;
                        }
                    }
                    existing.clone()
                };

                if !did_change {
                    // Pure out-of-order / duplicate replay -> zero stat mutation & zero UI churn!
                    return None;
                }
                if !should_display_gift(inner, &updated.money, &updated.user) {
                    self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
                    return None;
                }

                let seq = inner.next_seq();
                let item = ChatFeedItem {
                    id: updated.item_id,
                    seq,
                    platform: LivePlatform::Douyin,
                    slot_id: updated.slot_id,
                    room_id: updated.room_id,
                    timestamp_ms: now_ms,
                    user: Some(updated.user),
                    payload: ChatFeedItemKind::Gift {
                        gift_id: updated.gift_id,
                        gift_name: updated.gift_name,
                        action: updated.action,
                        num: updated.total_num,
                        gift_icon: updated.gift_icon,
                        gift_webp: updated.gift_webp,
                        official_effect_id: None,
                        secondary_effect_id: None,
                        batch_combo_id: Some(combo_id.to_string()),
                        money: updated.money,
                        blind_gift: None,
                        is_combo_settled: updated.settled_by_combo_send,
                        tts_announce: should_emit_tts,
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

            // First packet of a new Douyin cumulative combo
            let item_id = format!("combo-{combo_id}");
            let tts_now = g.is_combo_end;
            inner.active_combos.insert(
                combo_id.to_string(),
                ActiveComboState {
                    item_id: item_id.clone(),
                    platform: LivePlatform::Douyin,
                    slot_id: g.slot_id.clone(),
                    room_id: g.room_id,
                    user: g.user.clone(),
                    gift_id: g.gift_id,
                    gift_name: g.gift_name.clone(),
                    action: g.action.clone(),
                    gift_icon: resolved_gift_icon.clone(),
                    gift_webp: resolved_gift_webp.clone(),
                    official_effect_id: None,
                    total_num: g.num,
                    last_accounted_count: g.num,
                    money: g.money.clone(),
                    accounted_confirmed: 0,
                    accounted_estimated: frame_est,
                    accounted_free_coin: if is_free { g.money.free_coin } else { 0 },
                    accounted_douyin_diamonds: frame_diamonds,
                    settled_by_combo_send: g.is_combo_end,
                    tts_announced: tts_now,
                    seen_event_ids: HashSet::new(),
                    last_updated_ms: now_ms,
                },
            );
            record_gift_count_and_money(inner, LivePlatform::Douyin, &g.money, None);

            if !should_display_gift(inner, &g.money, &g.user) {
                self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
                return None;
            }

            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: item_id,
                seq,
                platform: LivePlatform::Douyin,
                slot_id: g.slot_id.clone(),
                room_id: g.room_id,
                timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
                user: Some(g.user.clone()),
                payload: ChatFeedItemKind::Gift {
                    gift_id: g.gift_id,
                    gift_name: g.gift_name.clone(),
                    action: g.action.clone(),
                    num: g.num,
                    gift_icon: resolved_gift_icon,
                    gift_webp: resolved_gift_webp,
                    official_effect_id: None,
                    secondary_effect_id: None,
                    batch_combo_id: Some(combo_id.to_string()),
                    money: g.money.clone(),
                    blind_gift: None,
                    is_combo_settled: g.is_combo_end,
                    tts_announce: tts_now,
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

        // T05: Bilibili non-blind gifts with a `batch_combo_id` reconcile incrementally in `active_combos`.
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
                existing.last_accounted_count = existing.total_num;
                existing.last_updated_ms = now_ms;
                if existing.gift_icon.is_none() && resolved_gift_icon.is_some() {
                    existing.gift_icon = resolved_gift_icon.clone();
                }
                if existing.gift_webp.is_none() && resolved_gift_webp.is_some() {
                    existing.gift_webp = resolved_gift_webp.clone();
                }
                if existing.official_effect_id.is_none() && resolved_effect_id.is_some() {
                    existing.official_effect_id = resolved_effect_id;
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
                inner.add_money_to_stats(g.platform, &g.money);

                if !should_display_gift(inner, &updated_clone.money, &updated_clone.user) {
                    self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
                    return None;
                }

                let seq = inner.next_seq();
                let item = ChatFeedItem {
                    id: updated_clone.item_id,
                    seq,
                    platform: updated_clone.platform,
                    slot_id: updated_clone.slot_id,
                    room_id: updated_clone.room_id,
                    timestamp_ms: now_ms,
                    user: Some(updated_clone.user),
                    payload: ChatFeedItemKind::Gift {
                        gift_id: updated_clone.gift_id,
                        gift_name: updated_clone.gift_name,
                        action: updated_clone.action,
                        num: updated_clone.total_num,
                        gift_icon: updated_clone.gift_icon,
                        gift_webp: updated_clone.gift_webp,
                        official_effect_id: updated_clone.official_effect_id,
                        secondary_effect_id: None,
                        batch_combo_id: Some(combo_id.to_string()),
                        money: updated_clone.money,
                        blind_gift: None,
                        is_combo_settled: false,
                        tts_announce: false,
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

            // First packet of a new Bilibili combo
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
                    platform: g.platform,
                    slot_id: g.slot_id.clone(),
                    room_id: g.room_id,
                    user: g.user.clone(),
                    gift_id: g.gift_id,
                    gift_name: g.gift_name.clone(),
                    action: g.action.clone(),
                    gift_icon: resolved_gift_icon.clone(),
                    gift_webp: resolved_gift_webp.clone(),
                    official_effect_id: resolved_effect_id,
                    total_num: g.num,
                    last_accounted_count: g.num,
                    money: g.money.clone(),
                    accounted_confirmed: add_confirmed,
                    accounted_estimated: add_estimated,
                    accounted_free_coin: add_free,
                    accounted_douyin_diamonds: 0,
                    settled_by_combo_send: false,
                    tts_announced: false,
                    seen_event_ids: seen_ids,
                    last_updated_ms: now_ms,
                },
            );
            record_gift_count_and_money(inner, g.platform, &g.money, None);

            if !should_display_gift(inner, &g.money, &g.user) {
                self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
                return None;
            }

            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: item_id,
                seq,
                platform: g.platform,
                slot_id: g.slot_id.clone(),
                room_id: g.room_id,
                timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
                user: Some(g.user.clone()),
                payload: ChatFeedItemKind::Gift {
                    gift_id: g.gift_id,
                    gift_name: g.gift_name.clone(),
                    action: g.action.clone(),
                    num: g.num,
                    gift_icon: resolved_gift_icon.clone(),
                    gift_webp: resolved_gift_webp.clone(),
                    official_effect_id: resolved_effect_id,
                    secondary_effect_id: None,
                    batch_combo_id: Some(combo_id.to_string()),
                    money: g.money.clone(),
                    blind_gift: None,
                    is_combo_settled: false,
                    tts_announce: false,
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
        record_gift_count_and_money(inner, g.platform, &g.money, g.blind_gift.as_ref());

        if !should_display_gift(inner, &g.money, &g.user) {
            self.total_dropped_filtered.fetch_add(1, Ordering::Relaxed);
            return None;
        }

        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: format!("gift-{seq}"),
            seq,
            platform: g.platform,
            slot_id: g.slot_id.clone(),
            room_id: g.room_id,
            timestamp_ms: if g.timestamp_ms > 0 { g.timestamp_ms } else { now_ms },
            user: Some(g.user.clone()),
            payload: ChatFeedItemKind::Gift {
                gift_id: g.gift_id,
                gift_name: g.gift_name.clone(),
                action: g.action.clone(),
                num: g.num,
                gift_icon: resolved_gift_icon,
                gift_webp: resolved_gift_webp,
                official_effect_id: resolved_effect_id,
                secondary_effect_id: resolved_secondary_effect_id,
                batch_combo_id: g.batch_combo_id.clone(),
                money: g.money.clone(),
                blind_gift: g.blind_gift.clone(),
                is_combo_settled: false,
                tts_announce: true,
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
        let resolved_effect_id = c
            .official_effect_id
            .filter(|&id| id > 0)
            .or_else(|| self.official_fx_catalog.resolve_gift_effect_id_sync(c.gift_id));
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
            existing.last_accounted_count = existing.total_num;
            existing.money = c.money.clone();
            existing.accounted_confirmed = target_confirmed;
            existing.accounted_estimated = target_estimated;
            existing.settled_by_combo_send = true;
            let emit_tts = !existing.tts_announced;
            existing.tts_announced = true;
            existing.last_updated_ms = now_ms;
            if existing.gift_icon.is_none() && c.gift_icon.is_some() {
                existing.gift_icon = c.gift_icon.clone();
            }
            if existing.gift_webp.is_none() && c.gift_webp.is_some() {
                existing.gift_webp = c.gift_webp.clone();
            }
            if existing.official_effect_id.is_none() && resolved_effect_id.is_some() {
                existing.official_effect_id = resolved_effect_id;
            }
            let updated = existing.clone();
            // Authoritative delta calibration — NEVER double counts! (T05)
            inner.adjust_stats_spend(
                updated.platform,
                old_c,
                target_confirmed,
                old_e,
                target_estimated,
            );

            if !should_display_gift(inner, &updated.money, &updated.user) {
                return None;
            }
            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: updated.item_id,
                seq,
                platform: updated.platform,
                slot_id: updated.slot_id,
                room_id: updated.room_id,
                timestamp_ms: now_ms,
                user: Some(updated.user),
                payload: ChatFeedItemKind::Gift {
                    gift_id: updated.gift_id,
                    gift_name: updated.gift_name,
                    action: updated.action,
                    num: updated.total_num,
                    gift_icon: updated.gift_icon,
                    gift_webp: updated.gift_webp,
                    official_effect_id: updated.official_effect_id,
                    secondary_effect_id: None,
                    batch_combo_id: Some(c.batch_combo_id.clone()),
                    money: updated.money,
                    blind_gift: None,
                    is_combo_settled: true,
                    tts_announce: emit_tts,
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
                platform: c.user.platform,
                slot_id: String::new(),
                room_id: c.room_id,
                user: c.user.clone(),
                gift_id: c.gift_id,
                gift_name: c.gift_name.clone(),
                action: c.action.clone(),
                gift_icon: c.gift_icon.clone(),
                gift_webp: c.gift_webp.clone(),
                official_effect_id: resolved_effect_id,
                total_num: c.combo_num,
                last_accounted_count: c.combo_num,
                money: c.money.clone(),
                accounted_confirmed: target_confirmed,
                accounted_estimated: target_estimated,
                accounted_free_coin: if c.money.currency_status == CurrencyStatus::Free {
                    c.money.free_coin
                } else {
                    0
                },
                accounted_douyin_diamonds: 0,
                settled_by_combo_send: true,
                tts_announced: true,
                seen_event_ids: HashSet::new(),
                last_updated_ms: now_ms,
            },
        );
        record_gift_count_and_money(inner, c.user.platform, &c.money, None);

        if !should_display_gift(inner, &c.money, &c.user) {
            return None;
        }
        let seq = inner.next_seq();
        let item = ChatFeedItem {
            id: item_id,
            seq,
            platform: c.user.platform,
            slot_id: String::new(),
            room_id: c.room_id,
            timestamp_ms: if c.timestamp_ms > 0 { c.timestamp_ms } else { now_ms },
            user: Some(c.user.clone()),
            payload: ChatFeedItemKind::Gift {
                gift_id: c.gift_id,
                gift_name: c.gift_name.clone(),
                action: c.action.clone(),
                num: c.combo_num,
                gift_icon: c.gift_icon.clone(),
                gift_webp: c.gift_webp.clone(),
                official_effect_id: resolved_effect_id,
                secondary_effect_id: None,
                batch_combo_id: Some(c.batch_combo_id.clone()),
                money: c.money.clone(),
                blind_gift: None,
                is_combo_settled: true,
                tts_announce: true,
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
        inner.add_money_to_stats(sc.user.platform, &sc.money);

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
            platform: sc.user.platform,
            slot_id: String::new(),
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
            inner.adjust_stats_spend(
                g.user.platform,
                old_c,
                new_confirmed,
                old_e,
                new_estimated,
            );

            if !inner.config.show_guard || inner.is_user_blocked(&g.user) {
                return None;
            }
            let seq = inner.next_seq();
            let item = ChatFeedItem {
                id: item_id,
                seq,
                platform: g.user.platform,
                slot_id: String::new(),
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
        inner.add_money_to_stats(g.user.platform, &g.money);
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
            platform: g.user.platform,
            slot_id: String::new(),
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
                    inner.adjust_stats_spend(rp.user.platform, oc, nc, oe, ne);
                }

                if !inner.config.show_red_pocket || inner.is_user_blocked(&updated.user) {
                    return None;
                }
                let seq = inner.next_seq();
                let item = ChatFeedItem {
                    id: updated.item_id,
                    seq,
                    platform: rp.user.platform,
                    slot_id: String::new(),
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
        inner.add_money_to_stats(rp.user.platform, &rp.money);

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
            platform: rp.user.platform,
            slot_id: String::new(),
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
                DanmakuEnterMode::GuardOnly
                    if !ev.user.is_guard() && ev.user.douyin_vip.is_none() =>
                {
                    return None;
                }
                DanmakuEnterMode::Ticker => {
                    let seq = inner.next_seq();
                    let item = ChatFeedItem {
                        id: format!("ticker-{seq}"),
                        seq,
                        platform: ev.platform,
                        slot_id: ev.slot_id.clone(),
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
            platform: ev.platform,
            slot_id: ev.slot_id.clone(),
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
            platform: LivePlatform::Bilibili,
            slot_id: String::new(),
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
            platform: like.platform,
            slot_id: like.slot_id.clone(),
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
        let slot_key = if !st.slot_id.trim().is_empty() {
            st.slot_id.clone()
        } else {
            format!("{:?}:{}", st.platform, st.room_id)
        };
        let entry = inner.slot_stats.entry(slot_key).or_insert_with(|| SlotRuntimeStats {
            platform: st.platform,
            room_id: st.room_id,
            ..SlotRuntimeStats::default()
        });
        entry.platform = st.platform;
        if st.room_id > 0 {
            entry.room_id = st.room_id;
        }
        if let Some(v) = st.online_rank_count {
            if entry.online_rank_count != Some(v) {
                entry.online_rank_count = Some(v);
                changed = true;
            }
        }
        if let Some(v) = st.watched_count {
            if entry.watched_count != Some(v) {
                entry.watched_count = Some(v);
                changed = true;
            }
        }
        if let Some(ref t) = st.watched_text {
            if entry.watched_text.as_deref() != Some(t.as_str()) {
                entry.watched_text = Some(t.clone());
                changed = true;
            }
        }
        if let Some(v) = st.like_total {
            if entry.like_total != Some(v) {
                entry.like_total = Some(v);
                changed = true;
            }
        }
        if inner.recompute_room_state_aggregates() {
            changed = true;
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
                platform: ls.platform,
                slot_id: ls.slot_id.clone(),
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
            platform: LivePlatform::Bilibili,
            slot_id: String::new(),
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
                                url: "/danmaku-assets/builtin-emots/cheer.svg".into(),
                                width: 48,
                                height: 48,
                                is_dynamic: false,
                                ..DanmakuEmot::default()
                            },
                            DanmakuEmot {
                                token: "[大笑]".into(),
                                url: "/danmaku-assets/builtin-emots/laugh.svg".into(),
                                width: 48,
                                height: 48,
                                is_dynamic: false,
                                ..DanmakuEmot::default()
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
                            url: "/danmaku-assets/builtin-emots/sticker-star.svg".into(),
                            width: 128,
                            height: 128,
                            is_dynamic: false,
                            ..DanmakuEmot::default()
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
                        gift_icon: Some("/danmaku-assets/builtin-emots/gift-flower.svg".into()),
                        gift_webp: Some("/danmaku-assets/builtin-emots/gift-flower.svg".into()),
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
                        gift_icon: Some("/danmaku-assets/builtin-emots/gift-crystal.svg".into()),
                        gift_webp: Some("/danmaku-assets/builtin-emots/gift-crystal.svg".into()),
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
                        gift_icon: Some("/danmaku-assets/builtin-emots/gift-lantern.svg".into()),
                        gift_webp: Some("/danmaku-assets/builtin-emots/gift-lantern.svg".into()),
                        official_effect_id: None,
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
                        ..InteractEvent::default()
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
                        ..InteractEvent::default()
                    }),
                    false,
                );
            }
            "douyin_danmaku" => {
                self.ingest_event(
                    &LiveRoomEvent::Danmaku(DanmakuMessage {
                        platform: LivePlatform::Douyin,
                        slot_id: "mock-dy".into(),
                        room_id: 95692948866,
                        text: format!("抖音观众来打卡！这首好好听 #{idx}"),
                        user: LiveUser {
                            platform: LivePlatform::Douyin,
                            uid: format!("dy_mock_{idx}"),
                            name: "星光抖友".into(),
                            guard_level: 0,
                            douyin_vip: Some(DouyinVipTier::Yearly),
                            medal: Some(FanMedal::current_room("音符灯牌", 16)),
                            wealth_level: 32,
                            ..LiveUser::default()
                        },
                        timestamp_ms: now_ms,
                        msg_id: Some(format!("mock-dy-dm-{idx}")),
                        ..DanmakuMessage::default()
                    }),
                    false,
                );
            }
            "douyin_vip" => {
                self.ingest_event(
                    &LiveRoomEvent::Danmaku(DanmakuMessage {
                        platform: LivePlatform::Douyin,
                        slot_id: "mock-dy".into(),
                        room_id: 95692948866,
                        text: "点歌 夜曲".into(),
                        user: LiveUser {
                            platform: LivePlatform::Douyin,
                            uid: format!("dy_vip_{idx}"),
                            name: "抖音月费会员".into(),
                            guard_level: 0,
                            douyin_vip: Some(DouyinVipTier::Monthly),
                            medal: Some(FanMedal::current_room("歌匣灯牌", 11)),
                            wealth_level: 21,
                            ..LiveUser::default()
                        },
                        timestamp_ms: now_ms,
                        msg_id: Some(format!("mock-dy-vip-{idx}")),
                        ..DanmakuMessage::default()
                    }),
                    false,
                );
            }
            "douyin_gift_combo" => {
                let user = LiveUser {
                    platform: LivePlatform::Douyin,
                    uid: format!("dy_gift_{idx}"),
                    name: "抖音打赏老板".into(),
                    guard_level: 0,
                    douyin_vip: Some(DouyinVipTier::Yearly),
                    medal: Some(FanMedal::current_room("音符灯牌", 20)),
                    wealth_level: 45,
                    ..LiveUser::default()
                };
                let combo_key = format!("dy:mock-dy:dy_gift_{idx}:2001:{idx}");
                for (n, is_end) in [(1u32, false), (5u32, false), (10u32, true)] {
                    let money = assess_douyin_gift_money(Some(300), n as u64, false);
                    self.ingest_event(
                        &LiveRoomEvent::Gift(GiftEvent {
                            platform: LivePlatform::Douyin,
                            slot_id: "mock-dy".into(),
                            room_id: 95692948866,
                            user: user.clone(),
                            gift_id: 2001,
                            gift_name: "抖音一号".into(),
                            action: "送出".into(),
                            num: n,
                            total_coin: 300 * n as u64,
                            is_paid: true,
                            timestamp_ms: now_ms + (n as i64) * 80,
                            gift_icon: Some("/danmaku-assets/builtin-emots/gift-crystal.svg".into()),
                            batch_combo_id: Some(combo_key.clone()),
                            is_combo_gift: true,
                            is_combo_end: is_end,
                            event_id: Some(format!("mock-dy-g-{idx}-{n}")),
                            money,
                            ..GiftEvent::default()
                        }),
                        false,
                    );
                }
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
    platform: LivePlatform,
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
    inner.add_money_to_stats(platform, money);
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
                gift_webp: None,
                official_effect_id: None,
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

    #[test]
    fn blind_box_gift_resolves_box_opening_effect_and_high_value_jackpot_secondary() {
        use firefly_liveroom::{OfficialFxRecord, OfficialGiftMeta};

        let fx_cat = DynamicOfficialFxCatalog::new_in_memory();
        fx_cat.upsert_effects_and_gifts_sync(
            &[
                OfficialFxRecord {
                    effect_id: 715,
                    effect_type: 1,
                    mp4_url: "https://i0.hdslb.com/bfs/live/715.mp4".into(),
                    json_url: "https://i0.hdslb.com/bfs/live/715.json".into(),
                    bind_gift_ids: vec![32251],
                    md5: String::new(),
                    file_size: 190_000,
                },
                OfficialFxRecord {
                    effect_id: 701,
                    effect_type: 1,
                    mp4_url: "https://i0.hdslb.com/bfs/live/701.mp4".into(),
                    json_url: "https://i0.hdslb.com/bfs/live/701.json".into(),
                    bind_gift_ids: vec![32092],
                    md5: String::new(),
                    file_size: 295_000,
                },
            ],
            &[
                OfficialGiftMeta {
                    gift_id: 32251,
                    name: "心动盲盒".into(),
                    price_gold: 15_000,
                    coin_type: "gold".into(),
                    effect_id: Some(715),
                    img_basic: Some("https://i0.hdslb.com/bfs/live/box.png".into()),
                    webp: None,
                    gif: None,
                },
                OfficialGiftMeta {
                    gift_id: 32092,
                    name: "极速超跑".into(),
                    price_gold: 100_000,
                    coin_type: "gold".into(),
                    effect_id: Some(701),
                    img_basic: Some("https://i0.hdslb.com/bfs/live/car.png".into()),
                    webp: Some("https://i0.hdslb.com/bfs/live/car.webp".into()),
                    gif: None,
                },
                OfficialGiftMeta {
                    gift_id: 31036,
                    name: "小花花".into(),
                    price_gold: 100,
                    coin_type: "gold".into(),
                    effect_id: None,
                    img_basic: Some("https://i0.hdslb.com/bfs/live/flower.png".into()),
                    webp: Some("https://i0.hdslb.com/bfs/live/flower.webp".into()),
                    gif: None,
                },
            ],
        );

        let feed = LiveChatFeed::with_catalogs(
            DanmakuAssistantConfig::default(),
            DynamicEmoticonCatalog::new(),
            fx_cat,
            None,
        );
        let user = LiveUser {
            uid: "777".into(),
            name: "欧皇观众".into(),
            ..LiveUser::default()
        };

        // Case 1: Blind box 32251 unboxes ordinary prize 31036 (no own effect) -> primary=715, secondary=None, prize webp resolved!
        let (m1, bg1) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 1,
            unit_price_gold: 100,
            total_coin: 15_000,
            blind_original_unit_price_gold: Some(15_000),
            blind_unboxed_hint_gold: Some(10_000),
            blind_original_gift_id: 32251,
            blind_original_gift_name: Some("心动盲盒".into()),
            blind_gift_action: Some("爆出".into()),
            ..Default::default()
        });
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1,
                user: user.clone(),
                gift_id: 31036,
                gift_name: "小花花".into(),
                action: "爆出".into(),
                num: 1,
                total_coin: 15_000,
                is_paid: true,
                timestamp_ms: 1_700_000_000_000,
                event_id: Some("bb-1".into()),
                money: m1,
                blind_gift: bg1,
                ..GiftEvent::default()
            }),
            false,
        );

        // Case 2: Blind box 32251 unboxes ¥100 jackpot 32092 (#701) -> primary=715, secondary=701!
        let (m2, bg2) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 1,
            unit_price_gold: 100_000,
            total_coin: 15_000,
            blind_original_unit_price_gold: Some(15_000),
            blind_unboxed_hint_gold: Some(100_000),
            blind_original_gift_id: 32251,
            blind_original_gift_name: Some("心动盲盒".into()),
            blind_gift_action: Some("爆出".into()),
            ..Default::default()
        });
        feed.ingest_event(
            &LiveRoomEvent::Gift(GiftEvent {
                room_id: 1,
                user,
                gift_id: 32092,
                gift_name: "极速超跑".into(),
                action: "爆出".into(),
                num: 1,
                total_coin: 15_000,
                is_paid: true,
                timestamp_ms: 1_700_000_001_000,
                event_id: Some("bb-2".into()),
                money: m2,
                blind_gift: bg2,
                ..GiftEvent::default()
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot { items, .. } = feed.snapshot_event() {
            assert_eq!(items.len(), 2, "both blind-box draws should be in display feed");
            match &items[0].payload {
                ChatFeedItemKind::Gift {
                    official_effect_id,
                    secondary_effect_id,
                    gift_webp,
                    ..
                } => {
                    assert_eq!(*official_effect_id, Some(715));
                    assert_eq!(*secondary_effect_id, None);
                    assert_eq!(
                        gift_webp.as_deref(),
                        Some("https://i0.hdslb.com/bfs/live/flower.webp")
                    );
                }
                _ => panic!("expected first Gift payload"),
            }
            match &items[1].payload {
                ChatFeedItemKind::Gift {
                    official_effect_id,
                    secondary_effect_id,
                    ..
                } => {
                    assert_eq!(*official_effect_id, Some(715));
                    assert_eq!(*secondary_effect_id, Some(701));
                }
                _ => panic!("expected second Gift payload"),
            }
        } else {
            panic!("expected Snapshot");
        }
    }

    #[test]
    fn re_enrich_cached_items_retroactively_upgrades_static_yezhou_sticker_and_broadcasts_snapshot()
    {
        let cat = DynamicEmoticonCatalog::new();
        let feed = LiveChatFeed::with_emoticon_catalog(
            DanmakuAssistantConfig::default(),
            cat.clone(),
            None,
        );
        let mut rx = feed.subscribe();

        // 1. Live packet arrives BEFORE background sync finishes -> ingested as static `.png`
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id: 1900561793,
                text: "[夜奏未终动态表情包_摘面具]".into(),
                user: LiveUser {
                    uid: "100".into(),
                    name: "即八幽默黑".into(),
                    ..LiveUser::default()
                },
                timestamp_ms: 1_798_100_000_000,
                msg_id: Some("dm-yezhou-1".into()),
                sticker: Some(DanmakuEmot {
                    token: "upower_[夜奏未终动态表情包_摘面具]".into(),
                    url: "https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png".into(),
                    width: 20,
                    height: 20,
                    is_dynamic: false,
                    ..DanmakuEmot::default()
                }),
                ..DanmakuMessage::default()
            }),
            false,
        );
        // Drain initial Append event
        let _ = rx.try_recv();

        // 2. Background reverse crawl finishes loading pkg 8058
        cat.ingest_entries(vec![(
            None,
            firefly_liveroom::EmotCatalogEntry {
                token: "[夜奏未终动态表情包_摘面具]".into(),
                alias: "摘面具".into(),
                static_url: "https://i0.hdslb.com/bfs/emote/e2ebe7015a12b831da99b55f7ff762ae0fc81eb7.png".into(),
                anim_url: Some("https://i0.hdslb.com/bfs/emote/c23fc1a44a0144f082fe8ca306883b9f7309072e.webp".into()),
                width: 120,
                height: 120,
                is_large_sticker: true,
            },
        )]);

        // 3. Watcher triggers `re_enrich_cached_items()` -> upgrades item in-place & broadcasts Snapshot!
        let upgraded = feed.re_enrich_cached_items();
        assert_eq!(upgraded, 1);

        let ev = rx.try_recv().expect("expected retroactive Snapshot broadcast");
        match ev {
            ChatFeedEvent::Snapshot { items, .. } => {
                assert_eq!(items.len(), 1);
                match &items[0].payload {
                    ChatFeedItemKind::Danmaku { sticker, emots, .. } => {
                        assert!(emots.is_empty());
                        let st = sticker.as_ref().expect("upgraded sticker");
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
                    }
                    _ => panic!("expected Danmaku payload"),
                }
            }
            other => panic!("expected Snapshot event, got {other:?}"),
        }
    }

    #[test]
    fn phase3_dual_platform_coexistence_preserves_feed_and_aggregates_per_platform_online() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        let bili_slot = RoomStatusInfo {
            id: "slot-bili".into(),
            label: "B站主房".into(),
            kind: "bilibili_direct".into(),
            platform: LivePlatform::Bilibili,
            room_id: Some(1001),
            display_room_id: Some("1001".into()),
            state: ConnectionState::Connected,
            message: None,
        };
        let dy_slot = RoomStatusInfo {
            id: "slot-dy".into(),
            label: "抖音主房".into(),
            kind: "douyin_webview".into(),
            platform: LivePlatform::Douyin,
            room_id: Some(95692948866),
            display_room_id: Some("95692948866".into()),
            state: ConnectionState::Connected,
            message: None,
        };

        // 1. Mount Bilibili first, send a message + online count
        feed.sync_active_slots(std::slice::from_ref(&bili_slot));
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                platform: LivePlatform::Bilibili,
                slot_id: "slot-bili".into(),
                room_id: 1001,
                text: "B站观众你好".into(),
                user: test_user("10001", "B站观众"),
                msg_id: Some("b-1".into()),
                ..DanmakuMessage::default()
            }),
            false,
        );
        feed.ingest_event(
            &LiveRoomEvent::RoomStats(RoomStatsEvent {
                platform: LivePlatform::Bilibili,
                slot_id: "slot-bili".into(),
                room_id: 1001,
                online_rank_count: Some(200),
                watched_count: Some(1000),
                watched_text: None,
                like_total: Some(50),
            }),
            false,
        );

        // 2. Mount Douyin concurrently -> MUST NOT wipe Bilibili messages!
        feed.sync_active_slots(&[bili_slot.clone(), dy_slot.clone()]);
        feed.ingest_event(
            &LiveRoomEvent::Danmaku(DanmakuMessage {
                platform: LivePlatform::Douyin,
                slot_id: "slot-dy".into(),
                room_id: 95692948866,
                text: "抖音观众来啦".into(),
                user: LiveUser {
                    platform: LivePlatform::Douyin,
                    uid: "dy_888".into(),
                    name: "抖音观众".into(),
                    guard_level: 0,
                    douyin_vip: Some(DouyinVipTier::Yearly),
                    ..LiveUser::default()
                },
                msg_id: Some("d-1".into()),
                ..DanmakuMessage::default()
            }),
            false,
        );
        feed.ingest_event(
            &LiveRoomEvent::RoomStats(RoomStatsEvent {
                platform: LivePlatform::Douyin,
                slot_id: "slot-dy".into(),
                room_id: 95692948866,
                online_rank_count: Some(7300),
                watched_count: Some(50000),
                watched_text: None,
                like_total: Some(12000),
            }),
            false,
        );

        if let ChatFeedEvent::Snapshot {
            items,
            room_state,
            session_stats,
            ..
        } = feed.snapshot_event()
        {
            assert_eq!(items.len(), 2, "both Bilibili and Douyin messages must coexist");
            assert_eq!(session_stats.danmaku_count, 2);
            assert_eq!(
                room_state.active_platforms,
                vec![LivePlatform::Bilibili, LivePlatform::Douyin]
            );
            assert_eq!(room_state.bilibili_online, Some(200));
            assert_eq!(room_state.douyin_online, Some(7300));
            assert_eq!(room_state.online_seat_total, Some(7500));
            assert_eq!(room_state.online_rank_count, Some(7500));
        } else {
            panic!("expected Snapshot");
        }

        // 3. Single-side disconnect on Bilibili -> Douyin feed & stats stay 100% intact!
        let mut bili_disc = bili_slot;
        bili_disc.state = ConnectionState::Disconnected;
        feed.sync_active_slots(&[bili_disc, dy_slot]);
        if let ChatFeedEvent::Snapshot {
            items,
            room_state,
            session_stats,
            ..
        } = feed.snapshot_event()
        {
            assert_eq!(items.len(), 2, "single-side disconnect must never wipe feed");
            assert_eq!(session_stats.danmaku_count, 2);
            assert_eq!(room_state.bilibili_online, None);
            assert_eq!(room_state.douyin_online, Some(7300));
            assert_eq!(room_state.online_seat_total, Some(7300));
        } else {
            panic!("expected Snapshot");
        }
    }

    #[test]
    fn phase3_douyin_combo_uses_last_accounted_count_delta_and_idempotent_single_tts() {
        let feed = LiveChatFeed::new(DanmakuAssistantConfig::default());
        let mut rx = feed.subscribe();
        let dy_user = LiveUser {
            platform: LivePlatform::Douyin,
            uid: "dy_boss".into(),
            name: "抖音老板".into(),
            guard_level: 0,
            douyin_vip: Some(DouyinVipTier::Monthly),
            ..LiveUser::default()
        };
        let combo_id = "dy:slot-dy:dy_boss:501:9001".to_string();
        let t0 = chrono::Utc::now().timestamp_millis();

        let mk_gift = |num: u32, is_end: bool, ts: i64| {
            LiveRoomEvent::Gift(GiftEvent {
                platform: LivePlatform::Douyin,
                slot_id: "slot-dy".into(),
                room_id: 95692948866,
                user: dy_user.clone(),
                gift_id: 501,
                gift_name: "嘉年华".into(),
                action: "送出".into(),
                num,
                total_coin: 100 * num as u64,
                is_paid: true,
                timestamp_ms: ts,
                batch_combo_id: Some(combo_id.clone()),
                is_combo_gift: true,
                is_combo_end: is_end,
                event_id: Some(format!("ev-{num}-{is_end}")),
                money: assess_douyin_gift_money(Some(100), num as u64, false),
                ..GiftEvent::default()
            })
        };

        // Streaming cumulative sequence including an out-of-order replay `2` after `3`:
        feed.ingest_event(&mk_gift(1, false, t0), false);
        feed.ingest_event(&mk_gift(3, false, t0 + 100), false);
        feed.ingest_event(&mk_gift(2, false, t0 + 150), false); // out-of-order -> ignored!
        feed.ingest_event(&mk_gift(10, false, t0 + 300), false);

        // Before quiet settle: exact 10 * 100 = 1000 diamonds (NEVER 1+3+2+10 = 16!), 0 confirmed cash!
        if let ChatFeedEvent::Snapshot { session_stats, .. } = feed.snapshot_event() {
            assert_eq!(session_stats.douyin_diamonds_total, 1000);
            assert_eq!(session_stats.douyin_estimated_ref_milli_cny, 100_000);
            assert_eq!(session_stats.confirmed_spend_milli_cny, 0);
            assert_eq!(session_stats.bilibili_confirmed_milli_cny, 0);
        } else {
            panic!("expected Snapshot");
        }

        // Quiet 2.5s sweep settles combo and triggers TTS ONCE
        let settled = feed.flush_settled_douyin_combos(t0 + 4_000);
        assert_eq!(settled, 1);

        // Late `repeat_end == true` arrives AFTER quiet settle -> MUST NOT trigger a second TTS!
        feed.ingest_event(&mk_gift(10, true, t0 + 4_200), false);
        // Second sweep also emits 0
        assert_eq!(feed.flush_settled_douyin_combos(t0 + 8_000), 0);

        let mut tts_announce_count = 0usize;
        while let Ok(ev) = rx.try_recv() {
            match ev {
                ChatFeedEvent::Append { item, .. } | ChatFeedEvent::Upsert { item, .. } => {
                    if let ChatFeedItemKind::Gift { tts_announce, .. } = item.payload {
                        if tts_announce {
                            tts_announce_count += 1;
                        }
                    }
                }
                _ => {}
            }
        }
        assert_eq!(
            tts_announce_count, 1,
            "idempotent tts_announced lock must fire TTS exactly once even when quiet settle and repeat_end both occur"
        );
    }
}
