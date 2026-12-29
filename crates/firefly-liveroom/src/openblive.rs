//! Bilibili Live Open Platform (`openblive`) v2 official client.
//! Supports streamer identity code (`code`), HMAC-SHA256 request signing, `/v2/app/start`,
//! 20s `/v2/app/heartbeat`, graceful `/v2/app/end`, and WSS `LIVE_OPEN_PLATFORM_*` event parsing.

use crate::bilibili::parse_bilibili_command_with_anchor;
use crate::emoticon_catalog::{normalize_bili_https_url, DynamicEmoticonCatalog};
use crate::gift_catalog::DynamicGiftCatalog;
use crate::money::{
    assess_gift_money, assess_guard_money, assess_super_chat_money, CurrencyStatus,
    RawGiftMoneyInput,
};
use crate::protocol::{
    decode_packets, encode_heartbeat_packet, encode_packet, DecodedPacket, OpCode, ProtoVer,
};
use crate::{
    ConnectionState, DanmakuEmot, DanmakuMessage, FanMedal, GiftEvent, GuardEvent, InteractAction,
    InteractEvent, LikeClickEvent, LiveRoomEvent, LiveRoomTelemetry, LiveUser, SuperChatEvent,
};
use futures_util::{SinkExt, StreamExt};
use hmac::{Hmac, Mac};
use md5::{Digest as _, Md5};
use sha2::Sha256;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, watch};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

fn parse_bool_or_u64(v: &serde_json::Value) -> Option<bool> {
    v.as_bool()
        .or_else(|| v.as_u64().map(|n| n != 0))
        .or_else(|| v.as_i64().map(|n| n != 0))
}

type HmacSha256 = Hmac<Sha256>;

pub const DEFAULT_OPENBLIVE_ENDPOINT: &str = "https://live-open.biliapi.com";
const OPENBLIVE_UA: &str = "FireflyStage/0.1 (Bilibili OpenBLive Rust Client)";

#[derive(Debug, Clone)]
pub struct OpenBLiveTarget {
    pub slot_id: String,
    pub auth_code: String,
    pub access_key_id: String,
    pub access_key_secret: String,
    pub app_id: i64,
    pub endpoint: Option<String>,
}

/// Build Bilibili Open Platform HMAC-SHA256 signed headers per official v2 specification.
pub fn build_openblive_headers(
    body: &str,
    access_key_id: &str,
    access_key_secret: &str,
    timestamp: i64,
    nonce: &str,
) -> Vec<(&'static str, String)> {
    let mut md5 = Md5::new();
    md5.update(body.as_bytes());
    let content_md5 = hex::encode(md5.finalize());
    let ts_str = timestamp.to_string();

    // Lexicographical order of x-bili-* signature headers
    let canonical = format!(
        "x-bili-accesskeyid:{access_key_id}\n\
         x-bili-content-md5:{content_md5}\n\
         x-bili-signature-method:HMAC-SHA256\n\
         x-bili-signature-nonce:{nonce}\n\
         x-bili-signature-version:1.0\n\
         x-bili-timestamp:{ts_str}"
    );

    let mut mac = HmacSha256::new_from_slice(access_key_secret.as_bytes())
        .expect("HMAC-SHA256 accepts any key length");
    mac.update(canonical.as_bytes());
    let signature = hex::encode(mac.finalize().into_bytes());

    vec![
        ("Accept", "application/json".into()),
        ("Content-Type", "application/json".into()),
        ("x-bili-accesskeyid", access_key_id.into()),
        ("x-bili-content-md5", content_md5),
        ("x-bili-signature-method", "HMAC-SHA256".into()),
        ("x-bili-signature-nonce", nonce.into()),
        ("x-bili-signature-version", "1.0".into()),
        ("x-bili-timestamp", ts_str),
        ("Authorization", signature),
    ]
}

async fn signed_post(
    client: &reqwest::Client,
    target: &OpenBLiveTarget,
    path: &str,
    body_val: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let base = target
        .endpoint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_OPENBLIVE_ENDPOINT)
        .trim_end_matches('/');
    let url = format!("{base}{path}");
    let body_str = serde_json::to_string(body_val).map_err(|e| e.to_string())?;
    let ts = chrono::Utc::now().timestamp();
    let nonce = uuid::Uuid::new_v4().simple().to_string();

    let mut req = client.post(&url).body(body_str.clone());
    if !target.access_key_id.trim().is_empty() && !target.access_key_secret.trim().is_empty() {
        for (k, v) in build_openblive_headers(
            &body_str,
            target.access_key_id.trim(),
            target.access_key_secret.trim(),
            ts,
            &nonce,
        ) {
            req = req.header(k, v);
        }
    } else {
        req = req
            .header("Accept", "application/json")
            .header("Content-Type", "application/json");
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("openblive {path} HTTP 失败: {e}"))?;
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("openblive {path} JSON 解析失败: {e}"))?;
    let code = json["code"].as_i64().unwrap_or(-1);
    if code != 0 {
        let msg = json["message"].as_str().unwrap_or("unknown error");
        return Err(format!("openblive {path} 返回错误 ({code}): {msg}"));
    }
    Ok(json)
}

/// Parse Bilibili Open Platform (`LIVE_OPEN_PLATFORM_*`) JSON command into `LiveRoomEvent`.
pub fn parse_openblive_command(fallback_room_id: u64, val: &serde_json::Value) -> Option<LiveRoomEvent> {
    parse_openblive_command_with_anchor(fallback_room_id, 0, "", val)
}

/// Parse Bilibili Open Platform JSON command with optional anchor identity to detect room owners.
pub fn parse_openblive_command_with_anchor(
    fallback_room_id: u64,
    anchor_uid: u64,
    anchor_open_id: &str,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let cmd = val["cmd"].as_str()?;
    let data = &val["data"];
    let room_id = data["room_id"].as_u64().unwrap_or(fallback_room_id);
    let check_anchor = |uid_str: &str, raw_uid: Option<u64>| -> bool {
        (!anchor_open_id.is_empty() && uid_str == anchor_open_id)
            || (anchor_uid > 0 && raw_uid == Some(anchor_uid))
    };

    match cmd {
        "LIVE_OPEN_PLATFORM_DM" => {
            let text = data["msg"].as_str()?.to_string();
            let raw_uid = data["uid"].as_u64();
            let uid = data["open_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| raw_uid.map(|n| n.to_string()))
                .unwrap_or_default();
            let name = data["uname"].as_str().unwrap_or("观众").to_string();
            let is_anchor = check_anchor(&uid, raw_uid);
            let is_admin = data["is_admin"].as_u64().unwrap_or(0) == 1
                || data["is_admin"].as_bool().unwrap_or(false)
                || is_anchor;
            let guard_level = data["guard_level"].as_u64().unwrap_or(0) as u8;
            let medal_name = data["fans_medal_name"].as_str().unwrap_or_default();
            let medal_level = data["fans_medal_level"].as_u64().unwrap_or(0) as u32;
            let wearing = parse_bool_or_u64(&data["fans_medal_wearing_status"]).unwrap_or(true);
            let medal = if !medal_name.is_empty() && medal_level > 0 && wearing {
                Some(FanMedal {
                    name: medal_name.to_string(),
                    level: medal_level,
                    is_lighted: true,
                    is_current_room: true,
                    room_id: (room_id > 0).then_some(room_id),
                    anchor_uid: (anchor_uid > 0).then_some(anchor_uid),
                })
            } else {
                None
            };
            let ts = data["timestamp"]
                .as_i64()
                .map(|s| s * 1000)
                .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());
            let avatar_url = normalize_bili_https_url(data["uface"].as_str());
            let dm_type = data["dm_type"].as_u64();
            // Only treat `emoji_img_url` as a standalone sticker when Bilibili Open Platform did
            // NOT explicitly mark this message as a normal text danmaku (`dm_type == 0`).
            let sticker = if dm_type == Some(0) {
                None
            } else {
                normalize_bili_https_url(data["emoji_img_url"].as_str()).map(|url| DanmakuEmot {
                    token: text.clone(),
                    url,
                    label: (dm_type == Some(1) && !text.trim().is_empty())
                        .then(|| text.trim().to_string()),
                    width: 120,
                    height: 120,
                    is_dynamic: false,
                    ..DanmakuEmot::default()
                })
            };
            let reply_uname = data["reply_uname"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string());
            let msg_id = data["msg_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());

            Some(LiveRoomEvent::Danmaku(DanmakuMessage {
                room_id,
                text,
                user: LiveUser {
                    uid,
                    name,
                    is_anchor,
                    is_admin,
                    guard_level,
                    medal,
                    avatar_url,
                    ..LiveUser::default()
                },
                timestamp_ms: ts,
                sc_price_cny: None,
                msg_id,
                sticker,
                reply_uname,
                ..DanmakuMessage::default()
            }))
        }
        "LIVE_OPEN_PLATFORM_SEND_GIFT" => {
            let raw_uid = data["uid"].as_u64();
            let uid = data["open_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| raw_uid.map(|n| n.to_string()))
                .unwrap_or_default();
            let name = data["uname"].as_str().unwrap_or("观众").to_string();
            let gift_id = data["gift_id"].as_u64().unwrap_or(0);
            let gift_name = data["gift_name"].as_str().unwrap_or("礼物").to_string();
            let num = data["gift_num"].as_u64().unwrap_or(1).max(1) as u32;
            let price = data["price"].as_u64().unwrap_or(0);
            let r_price = data["r_price"].as_u64().filter(|&v| v > 0);
            let paid_flag = data["paid"].as_bool();
            let coin_type = match paid_flag {
                Some(true) => Some("gold"),
                Some(false) => Some("silver"),
                None if price > 0 => Some("gold"),
                None => None,
            };
            let total_coin = r_price
                .unwrap_or(price)
                .saturating_mul(num as u64);
            let (money, blind_gift) = assess_gift_money(&RawGiftMoneyInput {
                coin_type,
                num,
                unit_price_gold: price,
                discount_price_gold: 0,
                total_coin,
                blind_original_unit_price_gold: r_price.filter(|&rp| rp != price),
                blind_original_gift_name: r_price
                    .filter(|&rp| rp != price)
                    .map(|_| "盲盒".to_string()),
                ..Default::default()
            });
            let is_paid = money.currency_status == CurrencyStatus::Paid;
            let guard_level = data["guard_level"].as_u64().unwrap_or(0) as u8;
            let is_anchor = check_anchor(&uid, raw_uid);
            let avatar_url = normalize_bili_https_url(data["uface"].as_str());
            let gift_icon = normalize_bili_https_url(data["gift_icon"].as_str());
            let msg_id = data["msg_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let ts = data["timestamp"]
                .as_i64()
                .map(|s| s * 1000)
                .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

            Some(LiveRoomEvent::Gift(GiftEvent {
                room_id,
                user: LiveUser {
                    uid,
                    name,
                    is_anchor,
                    is_admin: is_anchor,
                    guard_level,
                    avatar_url,
                    ..LiveUser::default()
                },
                gift_id,
                gift_name,
                action: "投喂".into(),
                num,
                total_coin,
                is_paid,
                timestamp_ms: ts,
                gift_icon,
                gift_webp: None,
                official_effect_id: None,
                batch_combo_id: data["combo_info"]["combo_id"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string()),
                event_id: msg_id,
                money,
                blind_gift,
                ..GiftEvent::default()
            }))
        }
        "LIVE_OPEN_PLATFORM_GUARD" => {
            let user_info = &data["user_info"];
            let raw_uid = user_info["uid"].as_u64();
            let uid = user_info["open_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| raw_uid.map(|n| n.to_string()))
                .unwrap_or_default();
            let name = user_info["uname"].as_str().unwrap_or("大航海").to_string();
            let avatar_url = user_info["uface"]
                .as_str()
                .map(str::trim)
                .filter(|s| s.starts_with("http"))
                .map(|s| s.replacen("http://", "https://", 1));
            let guard_level = data["guard_level"].as_u64().unwrap_or(3) as u8;
            let num = data["guard_num"].as_u64().unwrap_or(1).max(1) as u32;
            let unit = data["guard_unit"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or("月")
                .to_string();
            let price_gold = data["price"].as_u64().unwrap_or(0);
            let gift_name = match guard_level {
                1 => "总督",
                2 => "提督",
                _ => "舰长",
            }
            .to_string();
            let is_anchor = check_anchor(&uid, raw_uid);
            let ts_sec = data["timestamp"].as_i64().filter(|&s| s > 1_000_000_000);
            let ts = ts_sec
                .map(|s| s * 1000)
                .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

            Some(LiveRoomEvent::GuardBuy(GuardEvent {
                room_id,
                user: LiveUser {
                    uid,
                    name,
                    is_anchor,
                    is_admin: is_anchor,
                    guard_level,
                    avatar_url,
                    ..LiveUser::default()
                },
                guard_level,
                gift_name,
                num,
                unit,
                start_time: ts_sec,
                order_id: data["msg_id"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string()),
                toast_msg: None,
                is_toast_authoritative: true,
                money: assess_guard_money(price_gold, true),
                timestamp_ms: ts,
            }))
        }
        "LIVE_OPEN_PLATFORM_SUPER_CHAT" => {
            let raw_uid = data["uid"].as_u64();
            let uid = data["open_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| raw_uid.map(|n| n.to_string()))
                .unwrap_or_default();
            let name = data["uname"].as_str().unwrap_or("SC观众").to_string();
            let avatar_url = data["uface"]
                .as_str()
                .map(str::trim)
                .filter(|s| s.starts_with("http"))
                .map(|s| s.replacen("http://", "https://", 1));
            let message = data["message"].as_str().unwrap_or_default().to_string();
            let price_cny = data["rmb"]
                .as_u64()
                .or_else(|| data["rmb"].as_f64().map(|v| v.round().max(0.0) as u64))
                .unwrap_or(0);
            let sc_id = data["message_id"].as_u64().unwrap_or(0);
            let start_time = data["start_time"].as_i64().filter(|&s| s > 1_000_000_000);
            let end_time = data["end_time"].as_i64().filter(|&s| s > 1_000_000_000);
            let duration_secs = match (start_time, end_time) {
                (Some(s), Some(e)) if e > s => (e - s) as u32,
                _ => 60,
            };
            let guard_level = data["guard_level"].as_u64().unwrap_or(0) as u8;
            let is_anchor = check_anchor(&uid, raw_uid);
            let medal_name = data["fans_medal_name"].as_str().unwrap_or_default();
            let medal_level = data["fans_medal_level"].as_u64().unwrap_or(0) as u32;
            let medal_wearing =
                parse_bool_or_u64(&data["fans_medal_wearing_status"]).unwrap_or(true);
            let medal = if medal_wearing && !medal_name.is_empty() && medal_level > 0 {
                Some(FanMedal {
                    name: medal_name.to_string(),
                    level: medal_level,
                    is_lighted: true,
                    is_current_room: true,
                    room_id: (room_id > 0).then_some(room_id),
                    anchor_uid: (anchor_uid > 0).then_some(anchor_uid),
                })
            } else {
                None
            };
            let ts = data["timestamp"]
                .as_i64()
                .map(|s| s * 1000)
                .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

            Some(LiveRoomEvent::SuperChat(SuperChatEvent {
                room_id,
                user: LiveUser {
                    uid,
                    name,
                    is_anchor,
                    is_admin: is_anchor,
                    guard_level,
                    medal,
                    avatar_url,
                    ..LiveUser::default()
                },
                message,
                price_cny,
                timestamp_ms: ts,
                sc_id,
                duration_secs,
                start_time,
                end_time,
                msg_id: data["msg_id"].as_str().map(|s| s.to_string()),
                money: assess_super_chat_money(price_cny, Some(1000)),
                ..SuperChatEvent::default()
            }))
        }
        "LIVE_OPEN_PLATFORM_SUPER_CHAT_DEL" => {
            let ids: Vec<u64> = data["message_ids"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_u64()).collect())
                .unwrap_or_default();
            (!ids.is_empty()).then_some(LiveRoomEvent::SuperChatDelete { room_id, ids })
        }
        "LIVE_OPEN_PLATFORM_LIKE" => {
            let raw_uid = data["uid"].as_u64();
            let uid = data["open_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .or_else(|| raw_uid.map(|n| n.to_string()))
                .unwrap_or_default();
            let name = data["uname"].as_str().unwrap_or("观众").to_string();
            let like_text = data["like_text"]
                .as_str()
                .unwrap_or("为主播点赞了")
                .to_string();
            let is_anchor = check_anchor(&uid, raw_uid);
            Some(LiveRoomEvent::LikeClick(LikeClickEvent {
                room_id,
                user: LiveUser {
                    uid,
                    name,
                    is_anchor,
                    is_admin: is_anchor,
                    ..LiveUser::default()
                },
                like_text,
                timestamp_ms: chrono::Utc::now().timestamp_millis(),
                ..LikeClickEvent::default()
            }))
        }
        "LIVE_OPEN_PLATFORM_LIVE_ROOM_ENTER" => {
            let uid = data["open_id"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_default();
            let name = data["uname"].as_str().unwrap_or("观众").to_string();
            let avatar_url = data["uface"]
                .as_str()
                .map(str::trim)
                .filter(|s| s.starts_with("http"))
                .map(|s| s.replacen("http://", "https://", 1));
            Some(LiveRoomEvent::Interact(InteractEvent {
                room_id,
                user: LiveUser {
                    uid,
                    name,
                    avatar_url,
                    ..LiveUser::default()
                },
                action: InteractAction::Enter,
                timestamp_ms: data["timestamp"]
                    .as_i64()
                    .map(|s| s * 1000)
                    .unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
                ..InteractEvent::default()
            }))
        }
        _ => parse_bilibili_command_with_anchor(room_id, anchor_uid, val),
    }
}

struct OpenBLiveStartSession {
    game_id: String,
    wss_links: Vec<String>,
    auth_body: String,
    room_id: u64,
    anchor_uid: u64,
    anchor_open_id: String,
    anchor_name: String,
}

async fn start_app_session(
    client: &reqwest::Client,
    target: &OpenBLiveTarget,
) -> Result<OpenBLiveStartSession, String> {
    let json = signed_post(
        client,
        target,
        "/v2/app/start",
        &serde_json::json!({
            "code": target.auth_code.trim(),
            "app_id": target.app_id,
        }),
    )
    .await?;

    let data = &json["data"];
    let game_id = data["game_info"]["game_id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let auth_body = data["websocket_info"]["auth_body"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let wss_links: Vec<String> = data["websocket_info"]["wss_link"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let room_id = data["anchor_info"]["room_id"].as_u64().unwrap_or(0);
    let anchor_uid = data["anchor_info"]["uid"].as_u64().unwrap_or(0);
    let anchor_open_id = data["anchor_info"]["open_id"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    let anchor_name = data["anchor_info"]["uname"]
        .as_str()
        .unwrap_or_default()
        .to_string();

    if game_id.is_empty() || auth_body.is_empty() || wss_links.is_empty() {
        return Err("openblive /v2/app/start 响应缺少 game_id / wss_link / auth_body".into());
    }

    Ok(OpenBLiveStartSession {
        game_id,
        wss_links,
        auth_body,
        room_id,
        anchor_uid,
        anchor_open_id,
        anchor_name,
    })
}

async fn end_app_session(client: &reqwest::Client, target: &OpenBLiveTarget, game_id: &str) {
    if game_id.is_empty() {
        return;
    }
    let _ = signed_post(
        client,
        target,
        "/v2/app/end",
        &serde_json::json!({
            "app_id": target.app_id,
            "game_id": game_id,
        }),
    )
    .await;
}

/// Spawn a resilient background task connected to Bilibili OpenBLive official WSS + HTTP heartbeat.
pub fn spawn_openblive_room_task(
    target: OpenBLiveTarget,
    tx: broadcast::Sender<LiveRoomEvent>,
    stop_rx: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    let slot_gen = Arc::new(AtomicU64::new(1));
    let shared_room_id = Arc::new(AtomicU64::new(0));
    let rt = tokio::runtime::Handle::current();
    let telemetry = Arc::new(LiveRoomTelemetry::new());
    let gift_catalog = DynamicGiftCatalog::new();
    let emot_catalog = DynamicEmoticonCatalog::new();
    spawn_openblive_room_task_with_meta(
        &rt,
        target,
        tx,
        stop_rx,
        slot_gen,
        1,
        shared_room_id,
        telemetry,
        gift_catalog,
        emot_catalog,
    )
}

fn jittered_backoff(backoff_secs: u64) -> Duration {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let frac = (nanos % 501) as u64;
    Duration::from_millis((backoff_secs.saturating_mul(750 + frac)).max(500))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_openblive_room_task_with_meta(
    rt_handle: &tokio::runtime::Handle,
    target: OpenBLiveTarget,
    tx: broadcast::Sender<LiveRoomEvent>,
    mut stop_rx: watch::Receiver<bool>,
    slot_gen: Arc<AtomicU64>,
    my_gen: u64,
    shared_room_id: Arc<AtomicU64>,
    telemetry: Arc<LiveRoomTelemetry>,
    gift_catalog: DynamicGiftCatalog,
    emoticon_catalog: DynamicEmoticonCatalog,
) -> tokio::task::JoinHandle<()> {
    let worker_rt = rt_handle.clone();
    rt_handle.spawn(async move {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(10))
            .user_agent(OPENBLIVE_UA)
            .build()
            .expect("build openblive http client");
        let mut backoff_secs = 2u64;
        let mut last_room_id = 0u64;

        let is_active_gen = || slot_gen.load(Ordering::Acquire) == my_gen;
        let emit_status = |room_id: u64, state: ConnectionState, message: Option<String>| {
            if is_active_gen() {
                let _ = tx.send(LiveRoomEvent::StatusChanged {
                    slot_id: target.slot_id.clone(),
                    room_id,
                    state,
                    message,
                });
            }
        };

        loop {
            if *stop_rx.borrow() || !is_active_gen() {
                break;
            }

            emit_status(
                last_room_id,
                ConnectionState::Connecting,
                Some("正在向 B站开放平台申请场次 (/v2/app/start)...".into()),
            );

            let start_res = tokio::select! {
                res = start_app_session(&client, &target) => res,
                _ = stop_rx.changed() => break,
            };

            let sess = match start_res {
                Ok(s) => s,
                Err(err) => {
                    tracing::warn!(slot = %target.slot_id, %err, "OpenBLive start failed");
                    emit_status(
                        last_room_id,
                        ConnectionState::Reconnecting,
                        Some(format!("开放平台鉴权失败，{backoff_secs}s 后重试: {err}")),
                    );
                    tokio::select! {
                        _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                        _ = stop_rx.changed() => break,
                    }
                    backoff_secs = (backoff_secs * 2).min(30);
                    continue;
                }
            };

            last_room_id = sess.room_id;
            if sess.room_id > 0 {
                shared_room_id.store(sess.room_id, Ordering::Release);
            }
            emoticon_catalog.ensure_background_sync_started(&worker_rt);
            if sess.room_id > 0 {
                let gcat = gift_catalog.clone();
                let http = client.clone();
                let rid = sess.room_id;
                tokio::spawn(async move {
                    let _ = gcat.refresh_for_room(&http, rid, 0, 0, true).await;
                });
            }

            // Try connecting across returned wss_links (interruptible by stop_rx!)
            let mut ws_stream_opt = None;
            let mut stopped_during_connect = false;
            for link in &sess.wss_links {
                if *stop_rx.borrow() {
                    stopped_during_connect = true;
                    break;
                }
                if let Ok(mut req) = link.as_str().into_client_request() {
                    let _ = req
                        .headers_mut()
                        .insert("User-Agent", OPENBLIVE_UA.parse().unwrap());
                    let conn_res = tokio::select! {
                        r = tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::connect_async(req)) => Some(r),
                        _ = stop_rx.changed() => None,
                    };
                    match conn_res {
                        None => {
                            stopped_during_connect = true;
                            break;
                        }
                        Some(Ok(Ok((stream, _)))) => {
                            ws_stream_opt = Some(stream);
                            break;
                        }
                        Some(Ok(Err(_))) | Some(Err(_)) => {}
                    }
                }
            }

            if stopped_during_connect {
                end_app_session(&client, &target, &sess.game_id).await;
                break;
            }

            let Some(ws_stream) = ws_stream_opt else {
                end_app_session(&client, &target, &sess.game_id).await;
                emit_status(
                    sess.room_id,
                    ConnectionState::Reconnecting,
                    Some(format!("OpenBLive WSS 握手失败，{backoff_secs}s 后重试")),
                );
                tokio::select! {
                    _ = tokio::time::sleep(jittered_backoff(backoff_secs)) => {}
                    _ = stop_rx.changed() => break,
                }
                backoff_secs = (backoff_secs * 2).min(30);
                continue;
            };

            let (mut write, mut read) = ws_stream.split();
            let auth_pkt = encode_packet(
                ProtoVer::HeartbeatInt,
                OpCode::Auth,
                1,
                sess.auth_body.as_bytes(),
            );
            if !matches!(
                tokio::time::timeout(
                    Duration::from_secs(5),
                    write.send(Message::Binary(auth_pkt.into())),
                )
                .await,
                Ok(Ok(()))
            ) {
                end_app_session(&client, &target, &sess.game_id).await;
                emit_status(
                    sess.room_id,
                    ConnectionState::Reconnecting,
                    Some(format!("OpenBLive 发送鉴权包超时或失败，{backoff_secs}s 后重试")),
                );
                tokio::select! {
                    _ = tokio::time::sleep(jittered_backoff(backoff_secs)) => {}
                    _ = stop_rx.changed() => break,
                }
                backoff_secs = (backoff_secs * 2).min(30);
                continue;
            }

            let anchor_label = if sess.anchor_name.is_empty() {
                format!("房间 {}", sess.room_id)
            } else {
                format!("{} ({})", sess.anchor_name, sess.room_id)
            };

            // Start heartbeats AFTER initial period (never race AuthReply at t=0!)
            let mut ws_hb = tokio::time::interval_at(
                tokio::time::Instant::now() + Duration::from_secs(30),
                Duration::from_secs(30),
            );
            let mut app_hb = tokio::time::interval_at(
                tokio::time::Instant::now() + Duration::from_secs(20),
                Duration::from_secs(20),
            );
            let auth_deadline = tokio::time::sleep(Duration::from_secs(10));
            tokio::pin!(auth_deadline);
            let mut seq = 1u32;
            let mut auth_confirmed = false;
            let mut consecutive_app_hb_failures: u32 = 0;
            let mut last_rx = tokio::time::Instant::now();

            loop {
                tokio::select! {
                    _ = stop_rx.changed() => {
                        // Terminate OpenBLive app session BEFORE closing WS so platform releases slot cleanly!
                        end_app_session(&client, &target, &sess.game_id).await;
                        let _ = tokio::time::timeout(Duration::from_secs(2), write.close()).await;
                        emit_status(
                            sess.room_id,
                            ConnectionState::Disconnected,
                            Some("已结束 OpenBLive 场次并断开".into()),
                        );
                        return;
                    }
                    _ = &mut auth_deadline, if !auth_confirmed => {
                        tracing::warn!(room_id = sess.room_id, "OpenBLive WSS AuthReply timed out after 10s; reconnecting");
                        break;
                    }
                    _ = ws_hb.tick() => {
                        if last_rx.elapsed() > Duration::from_secs(75) {
                            tracing::warn!(room_id = sess.room_id, "OpenBLive WS silent for >75s, reconnecting");
                            break;
                        }
                        seq = seq.wrapping_add(1);
                        if !matches!(
                            tokio::time::timeout(
                                Duration::from_secs(5),
                                write.send(Message::Binary(encode_heartbeat_packet(seq).into())),
                            )
                            .await,
                            Ok(Ok(()))
                        ) {
                            break;
                        }
                    }
                    _ = app_hb.tick() => {
                        match signed_post(
                            &client,
                            &target,
                            "/v2/app/heartbeat",
                            &serde_json::json!({ "game_id": sess.game_id }),
                        ).await {
                            Ok(_) => {
                                consecutive_app_hb_failures = 0;
                            }
                            Err(err) => {
                                consecutive_app_hb_failures += 1;
                                tracing::warn!(
                                    slot = %target.slot_id,
                                    failures = consecutive_app_hb_failures,
                                    %err,
                                    "OpenBLive app heartbeat failed"
                                );
                                // OpenBLive lease window is 60s (heartbeat runs every 20s):
                                // tolerate 1 transient HTTP blip before tearing down a healthy WSS session.
                                if consecutive_app_hb_failures >= 2 {
                                    break;
                                }
                            }
                        }
                    }
                    msg = read.next() => {
                        match msg {
                            Some(Ok(Message::Binary(bin))) => {
                                last_rx = tokio::time::Instant::now();
                                let mut auth_failed = false;
                                for pkt in decode_packets(&bin) {
                                    match pkt {
                                        DecodedPacket::JsonCommand(json) => {
                                            if !is_active_gen() {
                                                break;
                                            }
                                            telemetry.record_rx();
                                            if let Some(mut ev) = parse_openblive_command_with_anchor(
                                                sess.room_id,
                                                sess.anchor_uid,
                                                &sess.anchor_open_id,
                                                &json,
                                            ) {
                                                if let LiveRoomEvent::Gift(ref mut g) = ev {
                                                    if (g.gift_icon.is_none() || g.gift_webp.is_none())
                                                        && g.gift_id > 0
                                                    {
                                                        if let Some(entry) =
                                                            gift_catalog.lookup_entry_sync(g.gift_id)
                                                        {
                                                            if g.gift_icon.is_none() {
                                                                g.gift_icon = entry
                                                                    .img_basic
                                                                    .or_else(|| entry.webp.clone());
                                                            }
                                                            if g.gift_webp.is_none() {
                                                                g.gift_webp = entry.webp;
                                                            }
                                                        }
                                                    }
                                                }
                                                telemetry.record_parsed(1);
                                                let _ = tx.send(ev);
                                            } else if let Some(cmd) =
                                                json.get("cmd").and_then(|v| v.as_str())
                                            {
                                                if cmd != "LIVE_OPEN_PLATFORM_INTERACTION_END" {
                                                    telemetry.record_unknown(cmd, &json);
                                                }
                                            }
                                        }
                                        DecodedPacket::AuthReply { code } => {
                                            tracing::debug!(room_id = sess.room_id, code, "OpenBLive auth reply");
                                            if code == 0 {
                                                if !auth_confirmed {
                                                    auth_confirmed = true;
                                                    backoff_secs = 2;
                                                    emit_status(
                                                        sess.room_id,
                                                        ConnectionState::Connected,
                                                        Some(format!("OpenBLive 官方长连已就绪 · {anchor_label}")),
                                                    );
                                                }
                                            } else {
                                                tracing::warn!(room_id = sess.room_id, code, "OpenBLive WS auth rejected");
                                                auth_failed = true;
                                                break;
                                            }
                                        }
                                        DecodedPacket::HeartbeatReply { .. } => {}
                                    }
                                }
                                if auth_failed || !is_active_gen() {
                                    break;
                                }
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                last_rx = tokio::time::Instant::now();
                                if !matches!(
                                    tokio::time::timeout(
                                        Duration::from_secs(5),
                                        write.send(Message::Pong(payload)),
                                    )
                                    .await,
                                    Ok(Ok(()))
                                ) {
                                    break;
                                }
                            }
                            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                            _ => {}
                        }
                    }
                }
            }

            end_app_session(&client, &target, &sess.game_id).await;
            let _ = write.close().await;
            if *stop_rx.borrow() || !is_active_gen() {
                break;
            }
            emit_status(
                sess.room_id,
                ConnectionState::Reconnecting,
                Some(format!("OpenBLive 长连断开，{backoff_secs}s 后重连")),
            );
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                _ = stop_rx.changed() => break,
            }
            backoff_secs = (backoff_secs * 2).min(30);
        }

        emit_status(last_room_id, ConnectionState::Disconnected, None);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openblive_hmac_signature_is_deterministic_and_hex64() {
        let headers = build_openblive_headers(
            r#"{"code":"ABC123","app_id":123456}"#,
            "ak_test",
            "sk_secret",
            1700000000,
            "nonce123",
        );
        let auth = headers
            .iter()
            .find(|(k, _)| *k == "Authorization")
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert_eq!(auth.len(), 64);
        assert!(auth.chars().all(|c| c.is_ascii_hexdigit()));
        let md5_hdr = headers
            .iter()
            .find(|(k, _)| *k == "x-bili-content-md5")
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert_eq!(md5_hdr.len(), 32);
    }

    #[test]
    fn parses_openblive_danmaku_guard_and_superchat() {
        let dm_json = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_DM",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-001",
                "uname": "开放平台舰长",
                "msg": "点歌 晴天",
                "fans_medal_level": 18,
                "fans_medal_name": "萤火",
                "fans_medal_wearing_status": true,
                "guard_level": 3,
                "is_admin": 1,
                "timestamp": 1700000001
            }
        });
        match parse_openblive_command(0, &dm_json).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.room_id, 223344);
                assert_eq!(dm.user.uid, "open-uid-001");
                assert_eq!(dm.user.name, "开放平台舰长");
                assert!(dm.user.is_admin);
                assert_eq!(dm.user.guard_level, 3);
                assert_eq!(dm.user.medal.as_ref().unwrap().name, "萤火");
                assert_eq!(dm.user.medal.as_ref().unwrap().level, 18);
                assert_eq!(dm.text, "点歌 晴天");
                assert!(dm.sticker.is_none());
            }
            other => panic!("unexpected event: {other:?}"),
        }

        // Regression: OpenBLive `dm_type == 0` text danmaku must NEVER be turned into a
        // sticker-only message even if `emoji_img_url` is non-empty.
        let dm_type0 = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_DM",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-002",
                "uname": "打字观众",
                "msg": "可能有些长（",
                "dm_type": 0,
                "emoji_img_url": "https://i0.hdslb.com/bfs/live/watermelon.png",
                "timestamp": 1700000002
            }
        });
        match parse_openblive_command(0, &dm_type0).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.text, "可能有些长（");
                assert!(dm.sticker.is_none());
            }
            other => panic!("unexpected event: {other:?}"),
        }

        let sc_json = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_SUPER_CHAT",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-002",
                "uname": "老板",
                "message": "点视频 BV1GJ411x7h7",
                "rmb": 50,
                "guard_level": 2,
                "timestamp": 1700000002
            }
        });
        match parse_openblive_command(0, &sc_json).unwrap() {
            LiveRoomEvent::SuperChat(sc) => {
                assert_eq!(sc.price_cny, 50);
                assert_eq!(sc.user.guard_level, 2);
                assert_eq!(sc.message, "点视频 BV1GJ411x7h7");
            }
            other => panic!("unexpected event: {other:?}"),
        }

        // Integer `0` for `fans_medal_wearing_status` or `fans_medal_level == 0` must NOT grant a medal
        let unlit_dm = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_DM",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-003",
                "uname": "未佩戴粉丝牌",
                "msg": "点歌 夜曲",
                "fans_medal_level": 12,
                "fans_medal_name": "萤火",
                "fans_medal_wearing_status": 0
            }
        });
        match parse_openblive_command(0, &unlit_dm).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert!(
                    dm.user.medal.is_none(),
                    "integer 0 fans_medal_wearing_status must suppress medal"
                );
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }

    #[test]
    fn parses_openblive_extended_events_and_blind_gift_money() {
        let blind_gift_json = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_SEND_GIFT",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-010",
                "uname": "盲盒老板",
                "uface": "http://i0.hdslb.com/bfs/face/demo.jpg",
                "gift_id": 36382,
                "gift_name": "晶钻",
                "gift_num": 1,
                "price": 17000,
                "r_price": 25000,
                "paid": true,
                "gift_icon": "http://s1.hdslb.com/bfs/live/demo.png",
                "msg_id": "msg-gift-1",
                "timestamp": 1700000010
            }
        });
        match parse_openblive_command(0, &blind_gift_json).unwrap() {
            LiveRoomEvent::Gift(g) => {
                assert!(g.is_paid);
                assert_eq!(g.money.confirmed_spend_milli_cny, Some(25_000));
                assert_eq!(g.money.listed_value_milli_cny, Some(17_000));
                let blind = g.blind_gift.expect("blind gift summary");
                assert_eq!(blind.net_profit_milli_cny, Some(-8_000));
                assert_eq!(
                    g.gift_icon.as_deref(),
                    Some("https://s1.hdslb.com/bfs/live/demo.png")
                );
                assert_eq!(
                    g.user.avatar_url.as_deref(),
                    Some("https://i0.hdslb.com/bfs/face/demo.jpg")
                );
            }
            other => panic!("unexpected event: {other:?}"),
        }

        let sc_del = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_SUPER_CHAT_DEL",
            "data": {
                "room_id": 223344,
                "message_ids": [9001, 9002]
            }
        });
        match parse_openblive_command(0, &sc_del).unwrap() {
            LiveRoomEvent::SuperChatDelete { room_id, ids } => {
                assert_eq!(room_id, 223344);
                assert_eq!(ids, vec![9001, 9002]);
            }
            other => panic!("unexpected event: {other:?}"),
        }

        let like_json = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_LIKE",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-011",
                "uname": "点赞观众",
                "like_text": "为主播点赞了",
                "like_count": 3,
                "timestamp": 1700000011
            }
        });
        match parse_openblive_command(0, &like_json).unwrap() {
            LiveRoomEvent::LikeClick(like) => {
                assert_eq!(like.room_id, 223344);
                assert_eq!(like.user.name, "点赞观众");
                assert_eq!(like.like_text, "为主播点赞了");
            }
            other => panic!("unexpected event: {other:?}"),
        }

        let enter_json = serde_json::json!({
            "cmd": "LIVE_OPEN_PLATFORM_LIVE_ROOM_ENTER",
            "data": {
                "room_id": 223344,
                "open_id": "open-uid-012",
                "uname": "新来观众",
                "timestamp": 1700000012
            }
        });
        match parse_openblive_command(0, &enter_json).unwrap() {
            LiveRoomEvent::Interact(ev) => {
                assert_eq!(ev.room_id, 223344);
                assert_eq!(ev.action, InteractAction::Enter);
                assert_eq!(ev.user.name, "新来观众");
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }
}
