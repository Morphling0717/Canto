//! Phase 0 / Phase 1A Golden Regression Suite (T01, T02, T06, T11 + all 12 Phase 0 matrix rows).
//!
//! Uses 100% synthetic, PII-free fixtures matching the 2026 live Bilibili wire layouts verified
//! in Phase 0.

use firefly_liveroom::bilibili::parse_bilibili_command_events_with_anchor;
use firefly_liveroom::{CurrencyStatus, LiveRoomEvent, PriceConfidence, RedPocketPhase, UnknownCmdRadar};
use serde_json::Value;

const GOLDEN_JSON: &str = include_str!("fixtures/phase0_golden_2026.json");

fn load_fixture_by_category(cat: &str) -> (u64, u64, Value) {
    let root: Value = serde_json::from_str(GOLDEN_JSON).expect("valid golden json");
    let rows = root["coverage_matrix"].as_array().expect("matrix array");
    let row = rows
        .iter()
        .find(|r| r["category"].as_str() == Some(cat))
        .unwrap_or_else(|| panic!("missing golden fixture category {cat}"));
    (
        row["room_id"].as_u64().unwrap(),
        row["anchor_uid"].as_u64().unwrap(),
        row["payload"].clone(),
    )
}

#[test]
fn golden_matrix_danmu_plain_emots_reply_sticker_lottery() {
    let (room_id, anchor_uid, payload) = load_fixture_by_category("DANMU_MSG_PLAIN");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    assert_eq!(evs.len(), 1);
    match &evs[0] {
        LiveRoomEvent::Danmaku(dm) => {
            assert_eq!(dm.user.uid, "100001");
            assert_eq!(dm.user.name, "合成观众A");
            assert_eq!(dm.user.guard_level, 3);
            assert_eq!(dm.user.wealth_level, 24);
            assert_eq!(dm.msg_id.as_deref(), Some("dm-golden-001"));
            assert_eq!(dm.text, "点歌 晴天");
            assert!(!dm.is_lottery_danmaku);
            let medal = dm.user.medal.as_ref().expect("medal");
            assert!(medal.is_current_room);
            assert!(medal.is_lighted);
            assert_eq!(medal.level, 18);
        }
        other => panic!("expected Danmaku, got {other:?}"),
    }

    let (room_id, anchor_uid, payload) = load_fixture_by_category("DANMU_MSG_RICH_EMOTS_REPLY");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::Danmaku(dm) => {
            assert!(dm.user.is_admin);
            assert_eq!(dm.reply_uname.as_deref(), Some("合成观众A"));
            assert_eq!(dm.emots.len(), 1);
            assert_eq!(dm.emots[0].token, "[大笑]");
        }
        other => panic!("expected Danmaku, got {other:?}"),
    }

    let (room_id, anchor_uid, payload) = load_fixture_by_category("DANMU_MSG_STICKER_AND_LOTTERY");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::Danmaku(dm) => {
            assert!(dm.is_lottery_danmaku);
            let st = dm.sticker.as_ref().expect("big sticker");
            assert!(st.url.starts_with("https://"));
            assert!(st.is_dynamic);
        }
        other => panic!("expected Danmaku, got {other:?}"),
    }
}

#[test]
fn golden_matrix_gifts_t01_t02_t06_and_combo() {
    // Paid gold gift
    let (room_id, anchor_uid, payload) = load_fixture_by_category("SEND_GIFT_LEGACY_GOLD");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::Gift(g) => {
            assert!(g.is_paid);
            assert_eq!(g.money.currency_status, CurrencyStatus::Paid);
            assert_eq!(g.money.confidence, PriceConfidence::Verified);
            assert_eq!(g.money.confirmed_spend_milli_cny, Some(200));
            assert_eq!(
                g.gift_icon.as_deref(),
                Some("https://example.invalid/bfs/live/ticket.png")
            );
        }
        other => panic!("expected Gift, got {other:?}"),
    }

    // Free silver gift
    let (room_id, anchor_uid, payload) = load_fixture_by_category("SEND_GIFT_SILVER_FREE");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::Gift(g) => {
            assert!(!g.is_paid);
            assert_eq!(g.money.currency_status, CurrencyStatus::Free);
            assert_eq!(g.money.confirmed_spend_milli_cny, None);
            assert_eq!(g.money.free_coin, 500);
        }
        other => panic!("expected Gift, got {other:?}"),
    }

    // T06: Unverified multi-draw blind box stays conservative (Estimated, never inflates Confirmed)
    let (room_id, anchor_uid, payload) = load_fixture_by_category("SEND_GIFT_BLIND_MULTI_UNVERIFIED");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::Gift(g) => {
            assert_eq!(g.money.currency_status, CurrencyStatus::Paid);
            assert_eq!(g.money.confidence, PriceConfidence::Estimated);
            assert_eq!(g.money.confirmed_spend_milli_cny, None);
            assert_eq!(g.money.estimated_spend_milli_cny, Some(75_000));
            assert_eq!(g.money.listed_value_milli_cny, Some(51_000));
            let blind = g.blind_gift.as_ref().expect("blind info");
            assert_eq!(blind.net_profit_milli_cny, Some(-24_000));
        }
        other => panic!("expected Gift, got {other:?}"),
    }

    // T01: Missing coin_type MUST be Unknown (never Free!)
    let t01 = serde_json::json!({
        "cmd": "SEND_GIFT",
        "data": { "uid": 100010, "uname": "未知币种", "giftId": 99, "giftName": "活动礼", "num": 1, "price": 500, "total_coin": 500 }
    });
    match &parse_bilibili_command_events_with_anchor(223344, 900001, &t01)[0] {
        LiveRoomEvent::Gift(g) => {
            assert_eq!(g.money.currency_status, CurrencyStatus::Unknown);
            assert_eq!(g.money.confirmed_spend_milli_cny, None);
            assert!(!g.is_paid);
        }
        other => panic!("expected Gift, got {other:?}"),
    }

    // T02: Unsupported new currency string
    let t02 = serde_json::json!({
        "cmd": "SEND_GIFT",
        "data": { "uid": 100011, "uname": "新币种", "giftId": 100, "giftName": "钻石礼", "num": 1, "price": 500, "total_coin": 500, "coin_type": "crystal_2027" }
    });
    match &parse_bilibili_command_events_with_anchor(223344, 900001, &t02)[0] {
        LiveRoomEvent::Gift(g) => {
            assert_eq!(g.money.currency_status, CurrencyStatus::Unsupported);
            assert_eq!(g.money.confirmed_spend_milli_cny, None);
            assert!(!g.is_paid);
        }
        other => panic!("expected Gift, got {other:?}"),
    }

    // COMBO_SEND
    let (room_id, anchor_uid, payload) = load_fixture_by_category("COMBO_SEND");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::GiftCombo(c) => {
            assert_eq!(c.batch_combo_id, "combo-gold-001");
            assert_eq!(c.combo_num, 10);
            assert_eq!(c.money.confirmed_spend_milli_cny, Some(1_000));
        }
        other => panic!("expected GiftCombo, got {other:?}"),
    }
}

#[test]
fn golden_matrix_red_pocket_guard_sc_entry_and_stats() {
    // Red pocket (unverified unit -> Estimated / never confirmed_spend)
    let (room_id, anchor_uid, payload) = load_fixture_by_category("POPULARITY_RED_POCKET_NEW");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::RedPocket(rp) => {
            assert_eq!(rp.lot_id, 777001);
            assert_eq!(rp.phase, RedPocketPhase::New);
            assert_eq!(rp.money.confirmed_spend_milli_cny, None);
        }
        other => panic!("expected RedPocket, got {other:?}"),
    }

    // GUARD_BUY vs USER_TOAST_MSG_V2
    let (room_id, anchor_uid, payload) = load_fixture_by_category("GUARD_BUY");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::GuardBuy(g) => {
            assert!(!g.is_toast_authoritative);
            assert_eq!(g.start_time, Some(1797924387));
            assert_eq!(g.money.confidence, PriceConfidence::Estimated);
            assert_eq!(g.money.confirmed_spend_milli_cny, None);
        }
        other => panic!("expected GuardBuy, got {other:?}"),
    }

    let (room_id, anchor_uid, payload) = load_fixture_by_category("USER_TOAST_MSG_V2");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::GuardBuy(g) => {
            assert!(g.is_toast_authoritative);
            assert_eq!(g.order_id.as_deref(), Some("toast-order-001"));
            assert_eq!(g.start_time, Some(1797924387));
            assert_eq!(g.money.confidence, PriceConfidence::Verified);
            assert_eq!(g.money.confirmed_spend_milli_cny, Some(138_000));
        }
        other => panic!("expected GuardBuy, got {other:?}"),
    }

    // SC + SC delete
    let (room_id, anchor_uid, payload) = load_fixture_by_category("SUPER_CHAT_MESSAGE_AND_DELETE");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::SuperChat(sc) => {
            assert_eq!(sc.sc_id, 990001);
            assert_eq!(sc.price_cny, 50);
            assert_eq!(sc.money.confirmed_spend_milli_cny, Some(50_000));
            assert_eq!(sc.duration_secs, 120);
        }
        other => panic!("expected SuperChat, got {other:?}"),
    }

    let (room_id, anchor_uid, payload) = load_fixture_by_category("SUPER_CHAT_MESSAGE_DELETE");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::SuperChatDelete { ids, .. } => assert_eq!(ids, &vec![990001]),
        other => panic!("expected SuperChatDelete, got {other:?}"),
    }

    // Entry effect & room stats
    let (room_id, anchor_uid, payload) = load_fixture_by_category("ENTRY_EFFECT");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::EntryEffect(ee) => {
            assert_eq!(ee.uid, "100008");
            assert_eq!(ee.privilege_type, 3);
            assert!(ee.copy_writing.contains("合成舰长"));
        }
        other => panic!("expected EntryEffect, got {other:?}"),
    }

    let (room_id, anchor_uid, payload) = load_fixture_by_category("LIKE_AND_STATS");
    let evs = parse_bilibili_command_events_with_anchor(room_id, anchor_uid, &payload);
    match &evs[0] {
        LiveRoomEvent::RoomStats(st) => {
            assert_eq!(st.watched_count, Some(4321));
            assert_eq!(st.watched_text.as_deref(), Some("4321人看过"));
        }
        other => panic!("expected RoomStats, got {other:?}"),
    }
}

#[test]
fn t11_unknown_cmd_radar_hard_bounds_and_redaction() {
    let mut radar = UnknownCmdRadar::new();
    let mut huge_obj = serde_json::Map::new();
    for i in 0..1000 {
        huge_obj.insert(format!("field_{i:04}"), Value::String(format!("secret_value_{i}")));
    }
    let mut deep = Value::String("deep_secret_leaf".into());
    for lvl in 0..20 {
        deep = serde_json::json!({ format!("lvl_{lvl}"): deep });
    }
    huge_obj.insert("deep_nested".into(), deep);

    assert!(radar.record("FUTURE_BILI_EVENT_2027", &Value::Object(huge_obj)));
    let snap = radar.snapshot();
    assert_eq!(snap.len(), 1);
    let serialized = serde_json::to_string(&snap).unwrap();
    assert!(serialized.len() <= 64 * 1024);
    assert!(
        !serialized.contains("secret_value_"),
        "radar MUST NEVER store raw user values"
    );
    assert!(
        !serialized.contains("deep_secret_leaf"),
        "radar MUST truncate and redact deep values"
    );
    let keys = snap[0].json_skeleton.as_object().unwrap();
    assert!(keys.len() <= 33); // max 32 keys + optional __truncated_keys marker
}
