//! Loopback-safe external Douyin WebSocket relay (`Dycast Desktop` / `DyHub` JSON compatible)
//! plus redacted `.jsonl` recorder and deterministic replayer.

use super::url_parser::{redact_ws_url_tokens, validate_douyin_relay_ws_url};
use super::{normalize_douyin_https_url, DouyinRoomIdentity, DOUYIN_DECODER_VERSION};
use crate::money::assess_douyin_gift_money;
use crate::{
    ConnectionState, DanmakuMessage, DouyinVipTier, FanMedal, GiftEvent, InteractAction,
    InteractEvent, LikeClickEvent, LivePlatform, LiveRoomEvent, LiveRoomTelemetry, LiveUser,
    RoomStatsEvent,
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{broadcast, watch};
use tokio::task::JoinHandle;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

pub const MAX_RELAY_FRAME_BYTES: usize = 512 * 1024; // 512 KiB

/// Single redacted JSONL record line (never contains cookies, session tokens, or auth headers).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DouyinJsonlRecord {
    pub decoder_version: String,
    pub recorded_at_ms: i64,
    pub web_rid: String,
    pub slot_id: String,
    pub raw_method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_msg_id: Option<String>,
    pub event: LiveRoomEvent,
}

/// Thread-safe append-only `.jsonl` recorder for deterministic offline replay & regression testing.
pub struct DouyinJsonlRecorder {
    path: PathBuf,
    writer: Mutex<BufWriter<File>>,
    count: AtomicU64,
}

impl DouyinJsonlRecorder {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, String> {
        let p = path.as_ref().to_path_buf();
        if let Some(parent) = p.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建录制目录失败: {e}"))?;
        }
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&p)
            .map_err(|e| format!("打开录制文件失败: {e}"))?;
        Ok(Self {
            path: p,
            writer: Mutex::new(BufWriter::new(file)),
            count: AtomicU64::new(0),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn recorded_count(&self) -> u64 {
        self.count.load(Ordering::Relaxed)
    }

    pub fn append(
        &self,
        web_rid: &str,
        slot_id: &str,
        raw_method: &str,
        source_msg_id: Option<String>,
        event: &LiveRoomEvent,
    ) {
        let rec = DouyinJsonlRecord {
            decoder_version: DOUYIN_DECODER_VERSION.into(),
            recorded_at_ms: chrono::Utc::now().timestamp_millis(),
            web_rid: web_rid.to_string(),
            slot_id: slot_id.to_string(),
            raw_method: raw_method.to_string(),
            source_msg_id,
            event: event.clone(),
        };
        if let Ok(line) = serde_json::to_string(&rec) {
            if let Ok(mut w) = self.writer.lock() {
                if writeln!(w, "{line}").is_ok() {
                    let _ = w.flush();
                    self.count.fetch_add(1, Ordering::Relaxed);
                }
            }
        }
    }
}

/// Load all valid records from a `.jsonl` recording deterministically.
pub fn load_jsonl_records(path: impl AsRef<Path>) -> Result<Vec<DouyinJsonlRecord>, String> {
    let file = File::open(path.as_ref()).map_err(|e| format!("打开回放文件失败: {e}"))?;
    let reader = BufReader::new(file);
    let mut out = Vec::new();
    for line in reader.lines() {
        let Ok(l) = line else {
            continue;
        };
        let trimmed = l.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(rec) = serde_json::from_str::<DouyinJsonlRecord>(trimmed) {
            out.push(rec);
        }
    }
    Ok(out)
}

/// Replay a recorded `.jsonl` file into `tx`.
/// - `speed <= 0.0`: instant deterministic replay (ideal for tests & CI).
/// - `speed > 0.0`: respects original inter-event deltas divided by `speed` (capped at 5s per gap).
pub async fn replay_jsonl_file(
    path: impl AsRef<Path>,
    tx: &broadcast::Sender<LiveRoomEvent>,
    speed: f64,
) -> Result<usize, String> {
    let records = load_jsonl_records(path)?;
    let mut prev_ts: Option<i64> = None;
    let mut sent = 0usize;
    for rec in records {
        if speed > 0.0 {
            if let Some(prev) = prev_ts {
                let delta_ms = (rec.recorded_at_ms - prev).clamp(0, 5_000);
                let sleep_ms = ((delta_ms as f64) / speed).round() as u64;
                if sleep_ms > 0 {
                    tokio::time::sleep(Duration::from_millis(sleep_ms)).await;
                }
            }
        }
        prev_ts = Some(rec.recorded_at_ms);
        let _ = tx.send(rec.event);
        sent += 1;
    }
    Ok(sent)
}

/// Parse a JSON text message emitted by external local relays (`Dycast Desktop` or `DyHub`).
pub fn parse_external_relay_json_line(
    text: &str,
    identity: &DouyinRoomIdentity,
    slot_id: &str,
) -> Vec<LiveRoomEvent> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else {
        return Vec::new();
    };
    let room_code = identity.slot_room_code;
    let now_ms = v["ts"]
        .as_i64()
        .or_else(|| v["timestamp"].as_i64())
        .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
    let msg_id = v["id"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| v["id"].as_u64().map(|n| n.to_string()));

    // Format A: DyHub unified `DanmakuEvent` (`type`: "chat" | "gift" | "member" | "like" | "follow" | "room")
    if let Some(ev_type) = v["type"].as_str() {
        let user = parse_relay_user(&v["user"]);
        let data = &v["data"];
        match ev_type {
            "chat" => {
                let content = data["content"].as_str().unwrap_or_default().to_string();
                if content.is_empty() {
                    return Vec::new();
                }
                return vec![LiveRoomEvent::Danmaku(DanmakuMessage {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    text: content,
                    user,
                    timestamp_ms: now_ms,
                    msg_id,
                    ..DanmakuMessage::default()
                })];
            }
            "gift" => {
                let gift_id = data["giftId"]
                    .as_str()
                    .and_then(|s| s.parse().ok())
                    .or_else(|| data["giftId"].as_u64())
                    .unwrap_or(0);
                let gift_name = data["giftName"].as_str().unwrap_or("抖音礼物").to_string();
                let diamond = data["diamondCount"].as_u64().filter(|&d| d > 0);
                let combo_cnt = data["comboCount"]
                    .as_u64()
                    .or_else(|| data["repeatCount"].as_u64())
                    .unwrap_or(1)
                    .max(1)
                    .min(u32::MAX as u64) as u32;
                let repeat_end = data["repeatEnd"].as_bool().unwrap_or(false);
                let is_combo = data["combo"].as_bool().unwrap_or(false);
                let group_id = data["groupId"]
                    .as_str()
                    .filter(|s| !s.is_empty() && *s != "0")
                    .map(|s| s.to_string());
                let batch_combo_id = group_id
                    .filter(|_| is_combo)
                    .map(|gid| format!("dy:{}:{}:{}:{}", slot_id, user.uid, gift_id, gid));
                let money = assess_douyin_gift_money(diamond, combo_cnt as u64, false);
                return vec![LiveRoomEvent::Gift(GiftEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    gift_id,
                    gift_name,
                    action: "送出".into(),
                    num: combo_cnt,
                    total_coin: diamond.unwrap_or(0).saturating_mul(combo_cnt as u64),
                    is_paid: money.currency_status == crate::CurrencyStatus::Paid,
                    timestamp_ms: now_ms,
                    gift_icon: data["giftIcon"].as_str().map(normalize_douyin_https_url),
                    gift_webp: None,
                    official_effect_id: None,
                    batch_combo_id,
                    is_combo_gift: is_combo,
                    is_combo_end: repeat_end,
                    event_id: data["traceId"].as_str().map(|s| s.to_string()).or(msg_id),
                    money,
                    blind_gift: None,
                })];
            }
            "member" => {
                return vec![LiveRoomEvent::Interact(InteractEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    action: InteractAction::Enter,
                    timestamp_ms: now_ms,
                })];
            }
            "like" => {
                let c = data["count"].as_u64().unwrap_or(1);
                let mut out = vec![LiveRoomEvent::LikeClick(LikeClickEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    like_text: if c > 1 {
                        format!("为主播点赞 ×{c}")
                    } else {
                        "为主播点赞".into()
                    },
                    timestamp_ms: now_ms,
                })];
                if let Some(tot) = data["total"].as_u64().filter(|&n| n > 0) {
                    out.push(LiveRoomEvent::RoomStats(RoomStatsEvent {
                        platform: LivePlatform::Douyin,
                        slot_id: slot_id.to_string(),
                        room_id: room_code,
                        like_total: Some(tot),
                        ..RoomStatsEvent::default()
                    }));
                }
                return out;
            }
            "follow" => {
                return vec![LiveRoomEvent::Interact(InteractEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    action: InteractAction::Follow,
                    timestamp_ms: now_ms,
                })];
            }
            "room" => {
                return vec![LiveRoomEvent::RoomStats(RoomStatsEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    online_rank_count: data["total"].as_u64(),
                    watched_count: data["totalUser"].as_u64(),
                    watched_text: None,
                    like_total: None,
                })];
            }
            _ => {}
        }
    }

    // Format B: Dycast Desktop (`method`: "WebcastChatMessage" | "WebcastGiftMessage" | ...)
    if let Some(method) = v["method"].as_str() {
        let user = parse_relay_user(&v["user"]);
        match method {
            "WebcastChatMessage" | "WebcastEmojiChatMessage" => {
                let content = v["content"].as_str().unwrap_or_default().to_string();
                if content.is_empty() {
                    return Vec::new();
                }
                return vec![LiveRoomEvent::Danmaku(DanmakuMessage {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    text: content,
                    user,
                    timestamp_ms: now_ms,
                    msg_id,
                    ..DanmakuMessage::default()
                })];
            }
            "WebcastGiftMessage" => {
                let g = &v["gift"];
                let gift_id = g["id"]
                    .as_str()
                    .and_then(|s| s.parse().ok())
                    .or_else(|| g["id"].as_u64())
                    .unwrap_or(0);
                let gift_name = g["name"].as_str().unwrap_or("抖音礼物").to_string();
                let diamond = g["price"].as_u64().filter(|&d| d > 0);
                let count = g["count"]
                    .as_u64()
                    .or_else(|| g["count"].as_str().and_then(|s| s.parse().ok()))
                    .unwrap_or(1)
                    .max(1)
                    .min(u32::MAX as u64) as u32;
                let repeat_end = g["repeatEnd"].as_u64().unwrap_or(0) != 0
                    || g["repeatEnd"].as_bool().unwrap_or(false);
                let money = assess_douyin_gift_money(diamond, count as u64, false);
                return vec![LiveRoomEvent::Gift(GiftEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    gift_id,
                    gift_name,
                    action: "送出".into(),
                    num: count,
                    total_coin: diamond.unwrap_or(0).saturating_mul(count as u64),
                    is_paid: money.currency_status == crate::CurrencyStatus::Paid,
                    timestamp_ms: now_ms,
                    gift_icon: g["icon"].as_str().map(normalize_douyin_https_url),
                    gift_webp: None,
                    official_effect_id: None,
                    batch_combo_id: None,
                    is_combo_gift: false,
                    is_combo_end: repeat_end,
                    event_id: msg_id,
                    money,
                    blind_gift: None,
                })];
            }
            "WebcastMemberMessage" => {
                return vec![LiveRoomEvent::Interact(InteractEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    action: InteractAction::Enter,
                    timestamp_ms: now_ms,
                })];
            }
            "WebcastRoomUserSeqMessage" | "WebcastRoomStatsMessage" => {
                let online = v["room"]["audienceCount"]
                    .as_u64()
                    .or_else(|| v["room"]["audienceCount"].as_str().and_then(|s| s.parse().ok()));
                if online.is_some() {
                    return vec![LiveRoomEvent::RoomStats(RoomStatsEvent {
                        platform: LivePlatform::Douyin,
                        slot_id: slot_id.to_string(),
                        room_id: room_code,
                        online_rank_count: online,
                        ..RoomStatsEvent::default()
                    })];
                }
            }
            _ => {}
        }
    }

    Vec::new()
}

fn parse_relay_user(u: &serde_json::Value) -> LiveUser {
    let uid = u["id"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| u["id"].as_u64().map(|n| n.to_string()))
        .unwrap_or_else(|| "0".into());
    let name = u["nickname"]
        .as_str()
        .or_else(|| u["name"].as_str())
        .unwrap_or("抖音观众")
        .to_string();
    let avatar_url = u["avatar"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(normalize_douyin_https_url);
    let wealth_level = u["payLevel"].as_u64().unwrap_or(0).min(u8::MAX as u64) as u8;
    let medal = u["fansClub"].as_object().and_then(|fc| {
        let mname = fc.get("name")?.as_str()?.trim().to_string();
        let mlevel = fc.get("level")?.as_u64().unwrap_or(0) as u32;
        if mname.is_empty() || mlevel == 0 {
            return None;
        }
        let status = fc.get("status").and_then(|s| s.as_u64()).unwrap_or(1);
        Some(FanMedal {
            name: mname,
            level: mlevel,
            is_lighted: status != 2,
            is_current_room: true,
            room_id: None,
            anchor_uid: None,
        })
    });
    let mut douyin_vip = None;
    let mut is_admin = false;
    if let Some(badges) = u["badges"].as_array() {
        for b in badges.iter().filter_map(|x| x.as_str()) {
            if b == "V年" {
                douyin_vip = Some(DouyinVipTier::Yearly);
            } else if b == "V" && douyin_vip.is_none() {
                douyin_vip = Some(DouyinVipTier::Monthly);
            } else if b == "房管" || b == "管理员" {
                is_admin = true;
            }
        }
    }
    LiveUser {
        platform: LivePlatform::Douyin,
        uid,
        name,
        is_anchor: false,
        is_admin,
        guard_level: 0,
        douyin_vip,
        medal,
        avatar_url,
        wealth_level,
        name_color: None,
    }
}

pub struct DouyinRelayTarget {
    pub slot_id: String,
    pub ws_url: String,
    pub allow_lan: bool,
    pub identity: DouyinRoomIdentity,
}

/// Spawn a loopback-enforced external Douyin WebSocket relay client (`Dycast Desktop` / `DyHub`).
#[allow(clippy::too_many_arguments)]
pub fn spawn_douyin_relay_task(
    rt: &tokio::runtime::Handle,
    target: DouyinRelayTarget,
    tx: broadcast::Sender<LiveRoomEvent>,
    mut stop_rx: watch::Receiver<bool>,
    slot_gen: Arc<AtomicU64>,
    my_gen: u64,
    shared_room_id: Arc<AtomicU64>,
    telemetry: Arc<LiveRoomTelemetry>,
) -> JoinHandle<()> {
    rt.spawn(async move {
        let is_current = |rx: &watch::Receiver<bool>| {
            slot_gen.load(Ordering::Acquire) == my_gen && !*rx.borrow()
        };
        let room_code = target.identity.slot_room_code;
        shared_room_id.store(room_code, Ordering::Release);

        let validated = match validate_douyin_relay_ws_url(&target.ws_url, target.allow_lan) {
            Ok(u) => u,
            Err(reason) => {
                if is_current(&stop_rx) {
                    let _ = tx.send(LiveRoomEvent::StatusChanged {
                        slot_id: target.slot_id.clone(),
                        room_id: room_code,
                        state: ConnectionState::Disconnected,
                        message: Some(reason),
                    });
                }
                return;
            }
        };

        let safe_url_display = redact_ws_url_tokens(validated.as_str());
        let mut backoff_secs = 2u64;

        loop {
            if !is_current(&stop_rx) {
                break;
            }
            let _ = tx.send(LiveRoomEvent::StatusChanged {
                slot_id: target.slot_id.clone(),
                room_id: room_code,
                state: ConnectionState::Connecting,
                message: Some(format!("正在连接本地转发 {safe_url_display}...")),
            });

            match connect_async(validated.as_str()).await {
                Ok((ws_stream, _)) => {
                    backoff_secs = 2;
                    if is_current(&stop_rx) {
                        let _ = tx.send(LiveRoomEvent::StatusChanged {
                            slot_id: target.slot_id.clone(),
                            room_id: room_code,
                            state: ConnectionState::Connected,
                            message: Some(format!("已接入抖音转发 ({safe_url_display})")),
                        });
                    }
                    let (_write, mut read) = ws_stream.split();
                    loop {
                        tokio::select! {
                            _ = stop_rx.changed() => {
                                return;
                            }
                            frame = read.next() => {
                                if !is_current(&stop_rx) {
                                    return;
                                }
                                match frame {
                                    Some(Ok(Message::Text(txt))) => {
                                        if txt.len() > MAX_RELAY_FRAME_BYTES {
                                            tracing::warn!(len = txt.len(), "Dropping oversized DouyinRelay text frame (>512 KiB)");
                                            continue;
                                        }
                                        telemetry.record_rx();
                                        let events = parse_external_relay_json_line(
                                            &txt,
                                            &target.identity,
                                            &target.slot_id,
                                        );
                                        telemetry.record_parsed(events.len() as u64);
                                        for ev in events {
                                            let _ = tx.send(ev);
                                        }
                                    }
                                    Some(Ok(Message::Close(_))) | None => break,
                                    Some(Err(e)) => {
                                        tracing::warn!(error = %e, url = %safe_url_display, "DouyinRelay WS stream error");
                                        break;
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }
                }
                Err(e) => {
                    tracing::warn!(error = %e, url = %safe_url_display, "DouyinRelay connect failed");
                }
            }

            if !is_current(&stop_rx) {
                break;
            }
            let _ = tx.send(LiveRoomEvent::StatusChanged {
                slot_id: target.slot_id.clone(),
                room_id: room_code,
                state: ConnectionState::Reconnecting,
                message: Some(format!("转发连接已断开，{backoff_secs} 秒后重连...")),
            });
            tokio::select! {
                _ = stop_rx.changed() => break,
                _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
            }
            backoff_secs = (backoff_secs * 2).min(30);
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn jsonl_record_and_deterministic_replay_roundtrip() {
        let tmp = std::env::temp_dir().join(format!(
            "canto_douyin_replay_{}.jsonl",
            uuid::Uuid::new_v4().simple()
        ));
        let ident = DouyinRoomIdentity::from_web_rid("88481234567", "88481234567");

        // Parse both DyHub and Dycast Desktop JSON payloads
        let dyhub_chat = r#"{"id":"7722836990437429001","type":"chat","platform":"douyin","ts":1798114371000,"user":{"id":"9001","nickname":"阿星","payLevel":18,"badges":["V年"],"fansClub":{"name":"萤火团","level":9,"status":1}},"data":{"content":"点歌 晴天"}}"#;
        let dycast_gift = r#"{"id":"7722836990437429002","method":"WebcastGiftMessage","timestamp":1798114372000,"user":{"id":"9002","name":"小雨"},"gift":{"id":"463","name":"小心心","price":1,"count":10,"repeatEnd":1}}"#;

        let evs1 = parse_external_relay_json_line(dyhub_chat, &ident, "dy_relay");
        let evs2 = parse_external_relay_json_line(dycast_gift, &ident, "dy_relay");
        assert_eq!(evs1.len(), 1);
        assert_eq!(evs2.len(), 1);

        {
            let rec = DouyinJsonlRecorder::open(&tmp).unwrap();
            rec.append("88481234567", "dy_relay", "WebcastChatMessage", Some("7722836990437429001".into()), &evs1[0]);
            rec.append("88481234567", "dy_relay", "WebcastGiftMessage", Some("7722836990437429002".into()), &evs2[0]);
            assert_eq!(rec.recorded_count(), 2);
        }

        let (tx, mut rx) = broadcast::channel(16);
        let replayed = replay_jsonl_file(&tmp, &tx, 0.0).await.unwrap();
        assert_eq!(replayed, 2);

        match rx.recv().await.unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.platform, LivePlatform::Douyin);
                assert_eq!(dm.text, "点歌 晴天");
                assert_eq!(dm.user.douyin_vip, Some(DouyinVipTier::Yearly));
                assert_eq!(dm.user.guard_level, 0);
            }
            other => panic!("expected Danmaku, got {other:?}"),
        }
        match rx.recv().await.unwrap() {
            LiveRoomEvent::Gift(g) => {
                assert_eq!(g.gift_name, "小心心");
                assert_eq!(g.num, 10);
                assert_eq!(g.money.raw_amount, Some(10));
                assert_eq!(g.money.confirmed_spend_milli_cny, None);
                assert_eq!(g.money.estimated_spend_milli_cny, Some(1_000));
            }
            other => panic!("expected Gift, got {other:?}"),
        }

        let _ = std::fs::remove_file(&tmp);
    }
}
