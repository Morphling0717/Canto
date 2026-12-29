use crate::emoticon_catalog::{normalize_bili_https_url, DynamicEmoticonCatalog};
use crate::gift_catalog::DynamicGiftCatalog;
use crate::money::{
    assess_gift_money, assess_guard_money, assess_red_pocket_money, assess_super_chat_money,
    CurrencyStatus, RawGiftMoneyInput,
};
use crate::pb_wire::{decode_interact_word_v2, decode_send_gift_v2};
use crate::protocol::{
    decode_packets, encode_auth_packet, encode_heartbeat_packet, AuthPayload, DecodedPacket,
};
use crate::{
    ConnectionState, DanmakuEmot, DanmakuMessage, EntryEffectEvent, FanMedal, GiftComboEvent,
    GiftEvent, GuardEvent, InteractAction, InteractEvent, LikeClickEvent, LiveRoomEvent,
    LiveRoomTelemetry, LiveUser, RedPocketEvent, RedPocketPhase, RoomLiveStateEvent,
    RoomStatsEvent, RoomWarningEvent, SuperChatEvent,
};
use base64::Engine as _;
use firefly_miaosic::wbi::WbiSigner;
use futures_util::{SinkExt, StreamExt};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, watch};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

const BILI_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Clone)]
pub struct BilibiliRoomTarget {
    pub slot_id: String,
    pub room_id: u64,
    pub cookie: Option<String>,
}

struct DanmuServerInfo {
    real_room_id: u64,
    anchor_uid: u64,
    area_id: u64,
    parent_area_id: u64,
    uid: u64,
    is_logged_in: bool,
    buvid: String,
    token: String,
    ws_urls: Vec<String>,
}

fn normalize_https_url(raw: Option<&str>) -> Option<String> {
    normalize_bili_https_url(raw)
}

fn extract_cookie_value(cookie: &str, key: &str) -> Option<String> {
    for part in cookie.split(';') {
        if let Some((k, v)) = part.trim().split_once('=') {
            if k.trim() == key {
                let val = v.trim();
                if !val.is_empty() {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

fn merge_buvid_into_cookie(cookie: &str, b3: &str, b4: &str) -> String {
    let mut parts: Vec<String> = cookie
        .split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    if !b3.is_empty() && extract_cookie_value(cookie, "buvid3").is_none() {
        parts.push(format!("buvid3={b3}"));
    }
    if !b4.is_empty() && extract_cookie_value(cookie, "buvid4").is_none() {
        parts.push(format!("buvid4={b4}"));
    }
    parts.join("; ")
}

async fn fetch_spi_buvid(client: &reqwest::Client) -> Option<(String, String)> {
    let resp = client
        .get("https://api.bilibili.com/x/frontend/finger/spi")
        .header("Referer", "https://www.bilibili.com/")
        .send()
        .await
        .ok()?;
    let json: serde_json::Value = resp.json().await.ok()?;
    let b3 = json["data"]["b_3"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();
    let b4 = json["data"]["b_4"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_string();
    if b3.is_empty() {
        None
    } else {
        Some((b3, b4))
    }
}

async fn resolve_danmu_server(
    client: &reqwest::Client,
    wbi: &WbiSigner,
    target: &BilibiliRoomTarget,
) -> Result<DanmuServerInfo, String> {
    let raw_cookie = target.cookie.as_deref().unwrap_or("").trim();
    let uid = extract_cookie_value(raw_cookie, "DedeUserID")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let has_sessdata = extract_cookie_value(raw_cookie, "SESSDATA").is_some();
    let is_logged_in = uid > 0 && has_sessdata;

    let (effective_cookie, buvid) = match extract_cookie_value(raw_cookie, "buvid3") {
        Some(existing) => (raw_cookie.to_string(), existing),
        None => match fetch_spi_buvid(client).await {
            Some((b3, b4)) => {
                let merged = merge_buvid_into_cookie(raw_cookie, &b3, &b4);
                (merged, b3)
            }
            None => {
                tracing::warn!(
                    room_id = target.room_id,
                    "Failed to fetch buvid3 from finger/spi"
                );
                (raw_cookie.to_string(), String::new())
            }
        },
    };

    // 1. Resolve real room_id, anchor_uid, area_id & parent_area_id via room_init + get_info
    let room_init_url = format!(
        "https://api.live.bilibili.com/room/v1/Room/room_init?id={}",
        target.room_id
    );
    let mut init_req = client
        .get(&room_init_url)
        .header("Referer", "https://live.bilibili.com/");
    if !effective_cookie.is_empty() {
        init_req = init_req.header("Cookie", &effective_cookie);
    }
    let init_json: serde_json::Value = init_req
        .send()
        .await
        .map_err(|e| format!("room_init failed: {e}"))?
        .json()
        .await
        .map_err(|e| format!("room_init json failed: {e}"))?;

    if let Some(code) = init_json["code"].as_i64() {
        if code != 0 {
            let msg = init_json["message"]
                .as_str()
                .or_else(|| init_json["msg"].as_str())
                .unwrap_or("房间不存在或接口异常");
            return Err(format!("room_init 返回错误 ({code}): {msg}"));
        }
    }

    let real_room_id = init_json["data"]["room_id"]
        .as_u64()
        .unwrap_or(target.room_id);
    let anchor_uid = init_json["data"]["uid"].as_u64().unwrap_or(0);

    // Best-effort area lookup for roomGiftList seasonal area gifts (never blocks connect on error)
    let (mut area_id, mut parent_area_id) = (0u64, 0u64);
    if let Ok(resp) = client
        .get(format!(
            "https://api.live.bilibili.com/room/v1/Room/get_info?room_id={real_room_id}"
        ))
        .header("Referer", "https://live.bilibili.com/")
        .timeout(Duration::from_secs(4))
        .send()
        .await
    {
        if let Ok(j) = resp.json::<serde_json::Value>().await {
            area_id = j["data"]["area_id"].as_u64().unwrap_or(0);
            parent_area_id = j["data"]["parent_area_id"].as_u64().unwrap_or(0);
        }
    }

    // 2. Fetch danmu host & token via WBI-signed getDanmuInfo
    let mut params = BTreeMap::new();
    params.insert("id".into(), real_room_id.to_string());
    params.insert("type".into(), "0".into());

    let query = wbi
        .sign_params(client, Some(&effective_cookie), &params)
        .await
        .unwrap_or_else(|_| format!("id={real_room_id}&type=0"));

    let info_url =
        format!("https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?{query}");
    let mut info_req = client
        .get(&info_url)
        .header("Referer", format!("https://live.bilibili.com/{real_room_id}"));
    if !effective_cookie.is_empty() {
        info_req = info_req.header("Cookie", &effective_cookie);
    }

    let resp = info_req
        .send()
        .await
        .map_err(|e| format!("getDanmuInfo 请求失败: {e}"))?;
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("getDanmuInfo JSON 解析失败: {e}"))?;

    let info_code = json["code"].as_i64().unwrap_or(-1);
    if info_code != 0 {
        let msg = json["message"].as_str().unwrap_or("风控拦截或接口错误");
        tracing::warn!(room_id = real_room_id, code = info_code, %msg, "getDanmuInfo returned non-zero code");
        return Err(format!("getDanmuInfo 返回错误 ({info_code}): {msg}"));
    }

    let token = json["data"]["token"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    if token.is_empty() {
        return Err("getDanmuInfo 未返回鉴权 token".into());
    }

    let mut ws_urls = Vec::new();
    if let Some(hosts) = json["data"]["host_list"].as_array() {
        for h in hosts {
            let host = h["host"].as_str().unwrap_or_default();
            let wss_port = h["wss_port"].as_u64().unwrap_or(443);
            if !host.is_empty() {
                ws_urls.push(format!("wss://{host}:{wss_port}/sub"));
            }
        }
    }

    if ws_urls.is_empty() {
        ws_urls.push("wss://broadcastlv.chat.bilibili.com:443/sub".into());
    }

    tracing::info!(
        room_id = real_room_id,
        anchor_uid,
        area_id,
        parent_area_id,
        uid,
        is_logged_in,
        has_buvid = !buvid.is_empty(),
        hosts = ws_urls.len(),
        "Resolved Bilibili danmu server"
    );

    Ok(DanmuServerInfo {
        real_room_id,
        anchor_uid,
        area_id,
        parent_area_id,
        uid,
        is_logged_in,
        buvid,
        token,
        ws_urls,
    })
}

fn parse_bool_or_u64(v: &serde_json::Value) -> Option<bool> {
    v.as_bool()
        .or_else(|| v.as_u64().map(|n| n != 0))
        .or_else(|| v.as_i64().map(|n| n != 0))
}

fn parse_medal_object(
    m: &serde_json::Value,
    room_id: u64,
    anchor_uid: u64,
) -> Option<FanMedal> {
    let medal_name = m["medal_name"]
        .as_str()
        .or_else(|| m["name"].as_str())
        .unwrap_or_default();
    let medal_level = m["medal_level"]
        .as_u64()
        .or_else(|| m["level"].as_u64())
        .unwrap_or(0) as u32;
    if medal_name.is_empty() || medal_level == 0 {
        return None;
    }
    let medal_room_id = m["anchor_roomid"]
        .as_u64()
        .or_else(|| m["room_id"].as_u64())
        .filter(|&n| n > 0);
    let medal_anchor_uid = m["target_id"]
        .as_u64()
        .or_else(|| m["ruid"].as_u64())
        .filter(|&n| n > 0);
    let is_lighted = parse_bool_or_u64(&m["is_lighted"])
        .or_else(|| parse_bool_or_u64(&m["is_light"]))
        .unwrap_or(true);
    let is_current_room = (room_id > 0 && medal_room_id == Some(room_id))
        || (anchor_uid > 0 && medal_anchor_uid == Some(anchor_uid));
    Some(FanMedal {
        name: medal_name.to_string(),
        level: medal_level,
        is_lighted,
        is_current_room,
        room_id: medal_room_id,
        anchor_uid: medal_anchor_uid,
    })
}

fn parse_u64_flexible(v: &serde_json::Value) -> Option<u64> {
    v.as_u64()
        .or_else(|| v.as_i64().filter(|&n| n >= 0).map(|n| n as u64))
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
}

/// Parse Bilibili JSON command into the first structured `LiveRoomEvent` (legacy single-event helper).
pub fn parse_bilibili_command(room_id: u64, val: &serde_json::Value) -> Option<LiveRoomEvent> {
    parse_bilibili_command_events_with_anchor(room_id, 0, val)
        .into_iter()
        .next()
}

/// Parse Bilibili JSON command with optional `anchor_uid` (legacy single-event helper).
pub fn parse_bilibili_command_with_anchor(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    parse_bilibili_command_events_with_anchor(room_id, anchor_uid, val)
        .into_iter()
        .next()
}

/// Parse a Bilibili WSS command (JSON or Base64 PB inside JSON) into zero, one, or multiple
/// normalized `LiveRoomEvent`s (e.g., `SEND_GIFT_V2` may contain repeated gift items).
///
/// Returns `(events, recognized_cmd)` where `recognized_cmd == false` triggers `UnknownCmdRadar`.
pub fn parse_bilibili_command_with_recognition(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> (Vec<LiveRoomEvent>, bool) {
    let Some(cmd) = val["cmd"].as_str() else {
        return (Vec::new(), false);
    };
    let base_cmd = cmd.split(':').next().unwrap_or(cmd);

    match base_cmd {
        "LOG_IN_NOTICE" => {
            let msg = val["data"]["notice_msg"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("为保护用户隐私，未登录无法查看他人昵称")
                .to_string();
            (
                vec![LiveRoomEvent::LoginNotice {
                    slot_id: String::new(),
                    room_id,
                    message: msg,
                }],
                true,
            )
        }
        "DANMU_MSG" => (
            parse_danmu_msg(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "SEND_GIFT_V2" => {
            let events = val["data"]["pb"]
                .as_str()
                .or_else(|| val["pb"].as_str())
                .and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok())
                .map(|bytes| {
                    decode_send_gift_v2(&bytes, room_id, anchor_uid)
                        .into_iter()
                        .map(LiveRoomEvent::Gift)
                        .collect()
                })
                .unwrap_or_default();
            (events, true)
        }
        "SEND_GIFT" => (
            parse_send_gift_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "COMBO_SEND" => (
            parse_combo_send_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "POPULARITY_RED_POCKET_NEW"
        | "POPULARITY_RED_POCKET_V2_NEW"
        | "POPULARITY_RED_POCKET_START"
        | "POPULARITY_RED_POCKET_V2_START" => {
            let phase = if base_cmd.ends_with("_START") {
                RedPocketPhase::Start
            } else {
                RedPocketPhase::New
            };
            (
                parse_red_pocket_json(room_id, anchor_uid, phase, val)
                    .into_iter()
                    .collect(),
                true,
            )
        }
        "GUARD_BUY" => (
            parse_guard_buy_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "USER_TOAST_MSG" | "USER_TOAST_MSG_V2" => (
            parse_user_toast_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "SUPER_CHAT_MESSAGE" | "SUPER_CHAT_MESSAGE_JPN" => (
            parse_super_chat_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "SUPER_CHAT_MESSAGE_DELETE" => {
            let ids: Vec<u64> = val["data"]["ids"]
                .as_array()
                .map(|arr| arr.iter().filter_map(parse_u64_flexible).collect())
                .unwrap_or_default();
            let evs = if ids.is_empty() {
                Vec::new()
            } else {
                vec![LiveRoomEvent::SuperChatDelete { room_id, ids }]
            };
            (evs, true)
        }
        "INTERACT_WORD_V2" => {
            let ev = val["data"]["pb"]
                .as_str()
                .and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok())
                .and_then(|bytes| decode_interact_word_v2(&bytes, room_id, anchor_uid))
                .map(LiveRoomEvent::Interact);
            (ev.into_iter().collect(), true)
        }
        "INTERACT_WORD" => (
            parse_interact_word_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "ENTRY_EFFECT" | "ENTRY_EFFECT_MUST_RECEIVE" => (
            parse_entry_effect_json(room_id, val).into_iter().collect(),
            true,
        ),
        "LIKE_INFO_V3_CLICK" => (
            parse_like_click_json(room_id, anchor_uid, val)
                .into_iter()
                .collect(),
            true,
        ),
        "LIKE_INFO_V3_UPDATE" => {
            let click_count = val["data"]["click_count"].as_u64();
            let evs = click_count
                .map(|n| {
                    vec![LiveRoomEvent::RoomStats(RoomStatsEvent {
                        room_id,
                        like_total: Some(n),
                        ..RoomStatsEvent::default()
                    })]
                })
                .unwrap_or_default();
            (evs, true)
        }
        "ONLINE_RANK_COUNT" => {
            let count = val["data"]["online_count"]
                .as_u64()
                .or_else(|| val["data"]["count"].as_u64());
            let evs = count
                .map(|n| {
                    vec![LiveRoomEvent::RoomStats(RoomStatsEvent {
                        room_id,
                        online_rank_count: Some(n),
                        ..RoomStatsEvent::default()
                    })]
                })
                .unwrap_or_default();
            (evs, true)
        }
        "WATCHED_CHANGE" => {
            let num = val["data"]["num"].as_u64();
            let text = val["data"]["text_large"]
                .as_str()
                .or_else(|| val["data"]["text_small"].as_str())
                .map(|s| s.to_string());
            let evs = if num.is_some() || text.is_some() {
                vec![LiveRoomEvent::RoomStats(RoomStatsEvent {
                    room_id,
                    watched_count: num,
                    watched_text: text,
                    ..RoomStatsEvent::default()
                })]
            } else {
                Vec::new()
            };
            (evs, true)
        }
        "LIVE" => (
            vec![LiveRoomEvent::RoomLiveState(RoomLiveStateEvent {
                room_id,
                is_live: true,
                title: None,
                area_name: None,
                ..RoomLiveStateEvent::default()
            })],
            true,
        ),
        "PREPARING" => (
            vec![LiveRoomEvent::RoomLiveState(RoomLiveStateEvent {
                room_id,
                is_live: false,
                title: None,
                area_name: None,
                ..RoomLiveStateEvent::default()
            })],
            true,
        ),
        "ROOM_CHANGE" => {
            let title = val["data"]["title"].as_str().map(|s| s.to_string());
            let area_name = val["data"]["area_name"].as_str().map(|s| s.to_string());
            let evs = if title.is_some() || area_name.is_some() {
                vec![LiveRoomEvent::RoomLiveState(RoomLiveStateEvent {
                    room_id,
                    is_live: true,
                    title,
                    area_name,
                    ..RoomLiveStateEvent::default()
                })]
            } else {
                Vec::new()
            };
            (evs, true)
        }
        "WARNING" | "CUT_OFF" => {
            let msg = val["msg"]
                .as_str()
                .or_else(|| val["data"]["msg"].as_str())
                .unwrap_or("收到平台直播间提示")
                .to_string();
            (
                vec![LiveRoomEvent::RoomWarning(RoomWarningEvent {
                    room_id,
                    message: msg,
                    is_cutoff: base_cmd == "CUT_OFF",
                    timestamp_ms: chrono::Utc::now().timestamp_millis(),
                })],
                true,
            )
        }
        // Known high-volume non-chat Bilibili housekeeping CMDs intentionally ignored without polluting UnknownCmdRadar
        "ONLINE_RANK_V2"
        | "ONLINE_RANK_V3"
        | "ONLINE_RANK_TOP3"
        | "STOP_LIVE_ROOM_LIST"
        | "WIDGET_BANNER"
        | "WIDGET_WISH_INFO"
        | "WIDGET_WISH_INFO_V2"
        | "HOT_RANK_CHANGED"
        | "HOT_RANK_CHANGED_V2"
        | "POPULAR_RANK_CHANGED"
        | "RANK_CHANGED_V2"
        | "ROOM_REAL_TIME_MESSAGE_UPDATE"
        | "HOT_ROOM_NOTIFY"
        | "DM_INTERACTION"
        | "DANMU_AGGREGATION"
        | "PK_INFO"
        | "PK_BATTLE_PROCESS"
        | "PK_BATTLE_PROCESS_NEW"
        | "PK_BATTLE_PUNISH_END"
        | "NOTICE_MSG"
        | "COMMON_NOTICE_DANMAKU" => (Vec::new(), true),
        _ => (Vec::new(), false),
    }
}

pub fn parse_bilibili_command_events_with_anchor(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Vec<LiveRoomEvent> {
    parse_bilibili_command_with_recognition(room_id, anchor_uid, val).0
}

fn parse_danmu_msg(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let info = val["info"].as_array()?;
    let user_arr = info.get(2)?.as_array()?;
    let meta_arr = info.first().and_then(|v| v.as_array());
    let slot15 = meta_arr.and_then(|arr| arr.get(15));
    let extra_user = slot15.and_then(|v| v.get("user"));

    let extra_json: serde_json::Value = slot15
        .and_then(|v| v.get("extra"))
        .and_then(|v| {
            v.as_str()
                .and_then(|s| serde_json::from_str(s).ok())
                .or_else(|| v.is_object().then(|| v.clone()))
        })
        .unwrap_or(serde_json::Value::Null);

    let raw_text = info.get(1).and_then(|v| v.as_str()).unwrap_or_default();
    let text = if !raw_text.trim().is_empty() {
        raw_text.to_string()
    } else if let Some(extra_content) = extra_json["content"].as_str().filter(|s| !s.trim().is_empty()) {
        extra_content.to_string()
    } else {
        info.get(1)?.as_str()?.to_string()
    };

    let uid_num = user_arr
        .first()
        .and_then(parse_u64_flexible)
        .filter(|&n| n > 0)
        .or_else(|| {
            extra_user
                .and_then(|u| u.get("uid"))
                .and_then(parse_u64_flexible)
        })
        .unwrap_or(0);
    let uid = uid_num.to_string();

    let name = user_arr
        .get(1)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            extra_user
                .and_then(|u| u.get("base"))
                .and_then(|b| b.get("name"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("匿名观众")
        .to_string();

    let is_room_mod = user_arr.get(2).and_then(|v| v.as_u64()).unwrap_or(0) == 1;
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    let is_admin = is_room_mod || is_anchor;

    let extra_medal = extra_user.and_then(|u| u.get("medal"));
    let medal = info
        .get(3)
        .and_then(|v| v.as_array())
        .and_then(|arr| {
            if arr.len() >= 2 {
                let level = arr[0].as_u64().unwrap_or(0) as u32;
                let medal_name = arr[1].as_str().unwrap_or_default().to_string();
                if !medal_name.is_empty() {
                    let medal_room_id = arr
                        .get(3)
                        .and_then(|v| v.as_u64())
                        .filter(|&n| n > 0)
                        .or_else(|| {
                            extra_medal
                                .and_then(|m| m.get("room_id"))
                                .and_then(|v| v.as_u64())
                                .filter(|&n| n > 0)
                        });
                    let medal_anchor_uid = arr
                        .get(12)
                        .and_then(|v| v.as_u64())
                        .filter(|&n| n > 0)
                        .or_else(|| {
                            extra_medal
                                .and_then(|m| m.get("ruid"))
                                .and_then(|v| v.as_u64())
                                .filter(|&n| n > 0)
                        });
                    let is_lighted = arr
                        .get(11)
                        .and_then(parse_bool_or_u64)
                        .or_else(|| {
                            extra_medal
                                .and_then(|m| m.get("is_light"))
                                .and_then(parse_bool_or_u64)
                        })
                        .unwrap_or(true);
                    let is_current_room = (room_id > 0 && medal_room_id == Some(room_id))
                        || (anchor_uid > 0 && medal_anchor_uid == Some(anchor_uid));
                    Some(FanMedal {
                        name: medal_name,
                        level,
                        is_lighted,
                        is_current_room,
                        room_id: medal_room_id,
                        anchor_uid: medal_anchor_uid,
                    })
                } else {
                    None
                }
            } else {
                None
            }
        })
        .or_else(|| extra_medal.and_then(|m| parse_medal_object(m, room_id, anchor_uid)));

    let guard_level = info
        .get(7)
        .and_then(|v| v.as_u64())
        .filter(|&g| g > 0)
        .or_else(|| {
            extra_user
                .and_then(|u| u.get("guard"))
                .and_then(|g| g.get("level"))
                .and_then(|v| v.as_u64())
        })
        .or_else(|| {
            extra_medal
                .and_then(|m| m.get("guard_level"))
                .and_then(|v| v.as_u64())
        })
        .unwrap_or(0) as u8;

    let avatar_url = extra_user
        .and_then(|u| u.get("base"))
        .and_then(|b| b.get("face"))
        .and_then(|v| normalize_https_url(v.as_str()));

    let name_color = extra_user
        .and_then(|u| u.get("base"))
        .and_then(|b| b.get("name_color_str"))
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with('#'))
        .map(|s| s.to_string());

    let wealth_level = extra_user
        .and_then(|u| u.get("wealth"))
        .and_then(|w| w.get("level"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        .min(255) as u8;

    let msg_id = extra_json["id_str"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let color = extra_json["color"]
        .as_u64()
        .or_else(|| meta_arr.and_then(|a| a.get(3)).and_then(|v| v.as_u64()))
        .map(|c| c as u32);

    let dm_type = extra_json["dm_type"]
        .as_u64()
        .or_else(|| meta_arr.and_then(|a| a.get(12)).and_then(|v| v.as_u64()));

    // Inline emoticons (`extra.emots`)
    let mut emots = Vec::new();
    if let Some(emot_map) = extra_json["emots"].as_object() {
        for (token, ev) in emot_map {
            if let Some(url) = normalize_https_url(ev["url"].as_str()) {
                let matched_token = if text.contains(token.as_str()) {
                    token.as_str()
                } else {
                    ev["emoji"].as_str().unwrap_or(token.as_str())
                };
                emots.push(DanmakuEmot {
                    token: matched_token.to_string(),
                    url,
                    width: ev["width"].as_u64().unwrap_or(24) as u32,
                    height: ev["height"].as_u64().unwrap_or(24) as u32,
                    is_dynamic: parse_bool_or_u64(&ev["is_dynamic"]).unwrap_or(false),
                    ..DanmakuEmot::default()
                });
            }
        }
    }

    // Room / general / Garb / UPOWER sticker (`info[0][13]` as Object OR stringified JSON).
    // CRITICAL: When Bilibili explicitly marks `dm_type == 0` (normal typed text danmaku), NEVER
    // hijack the message as a standalone `sticker` that hides typed words! If `info[0][13]` still
    // carries a URL whose token actually appears inside `text`, convert it into an inline `emot`.
    let parsed_slot13 = meta_arr.and_then(|a| a.get(13)).and_then(|raw_v| {
        let parsed_str_obj;
        let v = if raw_v.is_object() {
            raw_v
        } else {
            let trimmed = raw_v.as_str()?.trim();
            if trimmed.starts_with('{') && trimmed != "{}" {
                parsed_str_obj = serde_json::from_str::<serde_json::Value>(trimmed).ok()?;
                &parsed_str_obj
            } else {
                return None;
            }
        };

        let url = normalize_https_url(v["url"].as_str())
            .or_else(|| normalize_https_url(v["img_url"].as_str()));
        let unique = v["emoticon_unique"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let emoji_label = v["emoji"]
            .as_str()
            .or_else(|| v["descript"].as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let width = v["width"].as_u64().unwrap_or(120) as u32;
        let height = v["height"].as_u64().unwrap_or(120) as u32;
        let is_dynamic = parse_bool_or_u64(&v["is_dynamic"]).unwrap_or(false);

        if dm_type == Some(0) {
            if let Some(u) = url {
                // Strictly require bracketed `[...]` token matching on `dm_type == 0` text
                // messages so ordinary prose like `"我是吃瓜群众"` is NEVER split by unbracketed `"吃瓜"`.
                let candidate_tok = emoji_label
                    .and_then(|lbl| {
                        let bracketed = if lbl.starts_with('[') && lbl.ends_with(']') {
                            lbl.to_string()
                        } else {
                            format!("[{lbl}]")
                        };
                        text.contains(&bracketed).then_some(bracketed)
                    })
                    .or_else(|| {
                        unique.and_then(|uq| {
                            (uq.starts_with('[') && uq.ends_with(']') && text.contains(uq))
                                .then(|| uq.to_string())
                        })
                    });
                if let Some(tok) = candidate_tok {
                    if !emots.iter().any(|e| e.token == tok) {
                        emots.push(DanmakuEmot {
                            token: tok,
                            url: u,
                            width,
                            height,
                            is_dynamic,
                            ..DanmakuEmot::default()
                        });
                    }
                }
            }
            return None;
        }

        let authoritative_label = emoji_label
            .map(str::to_string)
            .or_else(|| {
                (dm_type == Some(1) && emots.is_empty() && !text.trim().is_empty())
                    .then(|| text.trim().to_string())
            });

        match (url, unique) {
            (Some(u), uq) => Some(DanmakuEmot {
                token: uq.unwrap_or(text.as_str()).to_string(),
                url: u,
                label: authoritative_label,
                width,
                height,
                is_dynamic,
                ..DanmakuEmot::default()
            }),
            (None, Some(uq)) => Some(DanmakuEmot {
                token: uq.to_string(),
                url: String::new(),
                label: authoritative_label,
                width,
                height,
                is_dynamic,
                ..DanmakuEmot::default()
            }),
            (None, None) => None,
        }
    });
    let sticker = parsed_slot13;

    let reply_uname = extra_json["reply_uname"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string());
    let reply_uname_color = extra_json["reply_uname_color"]
        .as_str()
        .filter(|s| s.starts_with('#'))
        .map(|s| s.to_string());

    // Bilibili marks lottery / red-pocket / rhythm-storm auto-sent commands via `info[0][9] > 0`
    let is_lottery_danmaku = meta_arr
        .and_then(|a| a.get(9))
        .and_then(|v| v.as_u64())
        .unwrap_or(0)
        > 0;

    let ts_ms = meta_arr
        .and_then(|a| a.get(4))
        .and_then(|v| v.as_i64())
        .filter(|&ms| ms > 1_000_000_000_000)
        .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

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
            wealth_level,
            name_color,
            ..LiveUser::default()
        },
        timestamp_ms: ts_ms,
        sc_price_cny: None,
        msg_id,
        emots,
        sticker,
        reply_uname,
        reply_uname_color,
        color,
        is_lottery_danmaku,
        ..DanmakuMessage::default()
    }))
}

fn parse_send_gift_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let uid_num = parse_u64_flexible(&data["uid"]).unwrap_or(0);
    let uid = uid_num.to_string();
    let name = data["uname"].as_str().unwrap_or("观众").to_string();
    let gift_id = parse_u64_flexible(&data["giftId"])
        .or_else(|| parse_u64_flexible(&data["gift_id"]))
        .unwrap_or(0);
    let gift_name = data["giftName"]
        .as_str()
        .or_else(|| data["gift_name"].as_str())
        .unwrap_or("礼物")
        .to_string();
    let action = data["action"].as_str().unwrap_or("投喂").to_string();
    let num = parse_u64_flexible(&data["num"]).unwrap_or(1).max(1) as u32;
    let unit_price = parse_u64_flexible(&data["price"]).unwrap_or(0);
    let discount_price = parse_u64_flexible(&data["discount_price"]).unwrap_or(0);
    let total_coin = parse_u64_flexible(&data["total_coin"]).unwrap_or(0);
    let coin_type = data["coin_type"].as_str();
    let guard_level = data["guard_level"].as_u64().unwrap_or(0) as u8;
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    let medal = parse_medal_object(&data["medal_info"], room_id, anchor_uid);
    let avatar_url = normalize_https_url(data["face"].as_str());
    let name_color = data["name_color"]
        .as_str()
        .filter(|s| s.starts_with('#'))
        .map(|s| s.to_string());
    let wealth_level = data["wealth_level"].as_u64().unwrap_or(0).min(255) as u8;
    let gift_webp = normalize_https_url(data["gift_info"]["webp"].as_str())
        .or_else(|| normalize_https_url(data["webp"].as_str()));
    let gift_icon = normalize_https_url(data["gift_info"]["img_basic"].as_str())
        .or_else(|| normalize_https_url(data["img_basic"].as_str()))
        .or_else(|| gift_webp.clone());
    let batch_combo_id = data["batch_combo_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let event_id = data["rnd"]
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| data["rnd"].as_u64().map(|n| n.to_string()));

    let blind_obj = data["blind_gift"].is_object().then_some(&data["blind_gift"]);
    let (money, blind_gift) = assess_gift_money(&RawGiftMoneyInput {
        coin_type,
        num,
        unit_price_gold: unit_price,
        discount_price_gold: discount_price,
        total_coin,
        blind_original_unit_price_gold: blind_obj
            .and_then(|b| parse_u64_flexible(&b["original_gift_price"]))
            .filter(|&v| v > 0),
        blind_unboxed_hint_gold: blind_obj
            .and_then(|b| parse_u64_flexible(&b["gift_tip_price"]))
            .filter(|&v| v > 0),
        blind_config_id: blind_obj
            .and_then(|b| parse_u64_flexible(&b["blind_gift_config_id"]))
            .unwrap_or(0),
        blind_original_gift_id: blind_obj
            .and_then(|b| parse_u64_flexible(&b["original_gift_id"]))
            .unwrap_or(0),
        blind_original_gift_name: blind_obj
            .and_then(|b| b["original_gift_name"].as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string()),
        blind_gift_action: blind_obj
            .and_then(|b| b["gift_action"].as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string()),
    });

    let is_paid = money.currency_status == CurrencyStatus::Paid;
    let ts_ms = data["timestamp"]
        .as_i64()
        .filter(|&s| s > 1_000_000_000)
        .map(|s| s.saturating_mul(1000))
        .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

    Some(LiveRoomEvent::Gift(GiftEvent {
        room_id,
        user: LiveUser {
            uid,
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level,
            medal,
            avatar_url,
            wealth_level,
            name_color,
            ..LiveUser::default()
        },
        gift_id,
        gift_name,
        action,
        num,
        total_coin,
        is_paid,
        timestamp_ms: ts_ms,
        gift_icon,
        gift_webp,
        official_effect_id: None,
        batch_combo_id,
        event_id,
        money,
        blind_gift,
        ..GiftEvent::default()
    }))
}

fn parse_combo_send_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let batch_combo_id = data["batch_combo_id"]
        .as_str()
        .or_else(|| data["combo_id"].as_str())
        .filter(|s| !s.is_empty())?
        .to_string();
    let uid_num = parse_u64_flexible(&data["uid"]).unwrap_or(0);
    let name = data["uname"].as_str().unwrap_or("观众").to_string();
    let gift_id = parse_u64_flexible(&data["gift_id"]).unwrap_or(0);
    let gift_name = data["gift_name"].as_str().unwrap_or("礼物").to_string();
    let action = data["action"].as_str().unwrap_or("投喂").to_string();
    let combo_num = parse_u64_flexible(&data["combo_num"])
        .or_else(|| parse_u64_flexible(&data["total_num"]))
        .unwrap_or(1)
        .max(1) as u32;
    let total_coin = parse_u64_flexible(&data["combo_total_coin"]).unwrap_or(0);
    let coin_type = data["coin_type"].as_str();
    let (money, _) = assess_gift_money(&RawGiftMoneyInput {
        coin_type,
        num: combo_num,
        unit_price_gold: 0,
        discount_price_gold: 0,
        total_coin,
        ..Default::default()
    });
    let medal = parse_medal_object(&data["medal_info"], room_id, anchor_uid);
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;

    Some(LiveRoomEvent::GiftCombo(GiftComboEvent {
        room_id,
        user: LiveUser {
            uid: uid_num.to_string(),
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level: data["medal_info"]["guard_level"].as_u64().unwrap_or(0) as u8,
            medal,
            ..LiveUser::default()
        },
        gift_id,
        gift_name,
        action,
        combo_num,
        batch_combo_id,
        total_coin,
        gift_icon: None,
        gift_webp: None,
        official_effect_id: None,
        money,
        timestamp_ms: chrono::Utc::now().timestamp_millis(),
    }))
}

fn parse_red_pocket_json(
    room_id: u64,
    anchor_uid: u64,
    phase: RedPocketPhase,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let lot_id = parse_u64_flexible(&data["lot_id"]).unwrap_or(0);
    let uid_num = parse_u64_flexible(&data["uid"])
        .or_else(|| parse_u64_flexible(&data["sender_uid"]))
        .unwrap_or(0);
    let name = data["uname"]
        .as_str()
        .or_else(|| data["sender_name"].as_str())
        .unwrap_or("观众")
        .to_string();
    let gift_name = data["gift_name"]
        .as_str()
        .unwrap_or("人气红包")
        .to_string();
    let num = parse_u64_flexible(&data["num"]).unwrap_or(1).max(1) as u32;
    let raw_price = parse_u64_flexible(&data["price"]).unwrap_or(0);
    let total_price = parse_u64_flexible(&data["total_price"]);
    let duration_secs = parse_u64_flexible(&data["last_time"])
        .or_else(|| {
            let s = data["start_time"].as_i64()?;
            let e = data["end_time"].as_i64()?;
            (e > s).then_some((e - s) as u64)
        })
        .unwrap_or(0) as u32;
    let money = assess_red_pocket_money(raw_price, total_price, data["coin_type"].as_str());
    let avatar_url = normalize_https_url(data["face"].as_str())
        .or_else(|| normalize_https_url(data["sender_face"].as_str()));
    let medal = parse_medal_object(&data["medal_info"], room_id, anchor_uid);
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;

    Some(LiveRoomEvent::RedPocket(RedPocketEvent {
        room_id,
        lot_id,
        phase,
        user: LiveUser {
            uid: uid_num.to_string(),
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level: data["medal_info"]["guard_level"].as_u64().unwrap_or(0) as u8,
            medal,
            avatar_url,
            ..LiveUser::default()
        },
        gift_name,
        num,
        duration_secs,
        money,
        timestamp_ms: chrono::Utc::now().timestamp_millis(),
    }))
}

fn parse_guard_buy_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let uid_num = parse_u64_flexible(&data["uid"]).unwrap_or(0);
    let name = data["username"].as_str().unwrap_or("大航海").to_string();
    let guard_level = data["guard_level"].as_u64().unwrap_or(3) as u8;
    let gift_name = data["gift_name"]
        .as_str()
        .unwrap_or(match guard_level {
            1 => "总督",
            2 => "提督",
            _ => "舰长",
        })
        .to_string();
    let num = parse_u64_flexible(&data["num"]).unwrap_or(1).max(1) as u32;
    let price_gold = parse_u64_flexible(&data["price"]).unwrap_or(0);
    let start_time = data["start_time"].as_i64().filter(|&t| t > 1_000_000_000);
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    let money = assess_guard_money(price_gold, false);

    Some(LiveRoomEvent::GuardBuy(GuardEvent {
        room_id,
        user: LiveUser {
            uid: uid_num.to_string(),
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level,
            ..LiveUser::default()
        },
        guard_level,
        gift_name,
        num,
        unit: "月".into(),
        start_time,
        order_id: None,
        toast_msg: None,
        is_toast_authoritative: false,
        money,
        timestamp_ms: start_time
            .map(|s| s * 1000)
            .unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
    }))
}

fn parse_user_toast_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    // Supports BOTH legacy `USER_TOAST_MSG` flat fields and `USER_TOAST_MSG_V2` nested
    // (`sender_uinfo` / `guard_info` / `pay_info` / `toast_msg`).
    let sender = &data["sender_uinfo"];
    let guard_info = &data["guard_info"];
    let pay_info = &data["pay_info"];

    let uid_num = parse_u64_flexible(&data["uid"])
        .or_else(|| parse_u64_flexible(&sender["uid"]))
        .unwrap_or(0);
    let name = data["username"]
        .as_str()
        .or_else(|| sender["base"]["name"].as_str())
        .unwrap_or("大航海")
        .to_string();
    let guard_level = data["guard_level"]
        .as_u64()
        .or_else(|| guard_info["guard_level"].as_u64())
        .unwrap_or(3) as u8;
    let gift_name = data["role_name"]
        .as_str()
        .or_else(|| guard_info["role_name"].as_str())
        .unwrap_or(match guard_level {
            1 => "总督",
            2 => "提督",
            _ => "舰长",
        })
        .to_string();
    let num = parse_u64_flexible(&data["num"])
        .or_else(|| parse_u64_flexible(&pay_info["num"]))
        .unwrap_or(1)
        .max(1) as u32;
    let unit = data["unit"]
        .as_str()
        .or_else(|| pay_info["unit"].as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("月")
        .to_string();
    let price_gold = parse_u64_flexible(&data["price"])
        .or_else(|| parse_u64_flexible(&pay_info["price"]))
        .unwrap_or(0);
    let start_time = data["start_time"]
        .as_i64()
        .or_else(|| guard_info["start_time"].as_i64())
        .or_else(|| pay_info["start_time"].as_i64())
        .filter(|&t| t > 1_000_000_000);
    let order_id = data["payflow_id"]
        .as_str()
        .or_else(|| pay_info["payflow_id"].as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let toast_msg = data["toast_msg"]
        .as_str()
        .or_else(|| data["option"]["toast_msg"].as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let avatar_url = normalize_https_url(sender["base"]["face"].as_str());
    let medal = parse_medal_object(&sender["medal"], room_id, anchor_uid);
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    let money = assess_guard_money(price_gold, true);

    Some(LiveRoomEvent::GuardBuy(GuardEvent {
        room_id,
        user: LiveUser {
            uid: uid_num.to_string(),
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level,
            medal,
            avatar_url,
            ..LiveUser::default()
        },
        guard_level,
        gift_name,
        num,
        unit,
        start_time,
        order_id,
        toast_msg,
        is_toast_authoritative: true,
        money,
        timestamp_ms: start_time
            .map(|s| s * 1000)
            .unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
    }))
}

fn parse_super_chat_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let uid_num = parse_u64_flexible(&data["uid"]).unwrap_or(0);
    let uid = data["uid"]
        .as_u64()
        .map(|n| n.to_string())
        .or_else(|| data["uid"].as_str().map(|s| s.to_string()))
        .unwrap_or_else(|| "0".to_string());
    let name = data["user_info"]["uname"]
        .as_str()
        .or_else(|| data["uinfo"]["base"]["name"].as_str())
        .unwrap_or("SC观众")
        .to_string();
    let message = data["message"].as_str().unwrap_or_default().to_string();
    let price_cny = data["price"]
        .as_u64()
        .or_else(|| data["price"].as_f64().map(|v| v.round().max(0.0) as u64))
        .unwrap_or(0);
    let rate = data["rate"].as_u64();
    let sc_id = parse_u64_flexible(&data["id"]).unwrap_or(0);
    let duration_secs = parse_u64_flexible(&data["time"]).unwrap_or(60) as u32;
    let start_time = data["start_time"].as_i64().filter(|&t| t > 1_000_000_000);
    let end_time = data["end_time"].as_i64().filter(|&t| t > 1_000_000_000);
    let guard_level = data["user_info"]["guard_level"]
        .as_u64()
        .or_else(|| data["medal_info"]["guard_level"].as_u64())
        .or_else(|| data["uinfo"]["guard"]["level"].as_u64())
        .unwrap_or(0) as u8;
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    let is_admin = data["user_info"]["manager"].as_u64().unwrap_or(0) == 1 || is_anchor;
    let medal = parse_medal_object(&data["medal_info"], room_id, anchor_uid)
        .or_else(|| parse_medal_object(&data["uinfo"]["medal"], room_id, anchor_uid));
    let avatar_url = normalize_https_url(data["user_info"]["face"].as_str())
        .or_else(|| normalize_https_url(data["uinfo"]["base"]["face"].as_str()));
    let name_color = data["user_info"]["name_color"]
        .as_str()
        .or_else(|| data["uinfo"]["base"]["name_color_str"].as_str())
        .filter(|s| s.starts_with('#'))
        .map(|s| s.to_string());
    let bg_color = data["background_color"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let bg_bottom_color = data["background_bottom_color"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let bg_price_color = data["background_price_color"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let msg_id = val["msg_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let money = assess_super_chat_money(price_cny, rate);

    Some(LiveRoomEvent::SuperChat(SuperChatEvent {
        room_id,
        user: LiveUser {
            uid,
            name,
            is_anchor,
            is_admin,
            guard_level,
            medal,
            avatar_url,
            wealth_level: 0,
            name_color,
            ..LiveUser::default()
        },
        message,
        price_cny,
        timestamp_ms: start_time
            .map(|s| s * 1000)
            .unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
        sc_id,
        duration_secs,
        start_time,
        end_time,
        bg_color,
        bg_bottom_color,
        bg_price_color,
        msg_id,
        money,
    }))
}

fn parse_interact_word_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let msg_type = data["msg_type"].as_u64().unwrap_or(0);
    let action = match msg_type {
        1 => InteractAction::Enter,
        2 => InteractAction::Follow,
        3 => InteractAction::Share,
        4 => InteractAction::SpecialFollow,
        5 => InteractAction::MutualFollow,
        _ => return None,
    };
    let uid_num = parse_u64_flexible(&data["uid"]).unwrap_or(0);
    let name = data["uname"].as_str().unwrap_or("观众").to_string();
    let medal = parse_medal_object(&data["fans_medal"], room_id, anchor_uid);
    let guard_level = data["fans_medal"]["guard_level"].as_u64().unwrap_or(0) as u8;
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    let ts_ms = data["timestamp"]
        .as_i64()
        .filter(|&s| s > 1_000_000_000)
        .map(|s| s * 1000)
        .unwrap_or_else(|| chrono::Utc::now().timestamp_millis());

    Some(LiveRoomEvent::Interact(InteractEvent {
        room_id,
        user: LiveUser {
            uid: uid_num.to_string(),
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level,
            medal,
            ..LiveUser::default()
        },
        action,
        timestamp_ms: ts_ms,
        ..InteractEvent::default()
    }))
}

fn parse_entry_effect_json(room_id: u64, val: &serde_json::Value) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let copy_writing = data["copy_writing"]
        .as_str()
        .or_else(|| data["copy_writing_v2"].as_str())
        .filter(|s| !s.trim().is_empty())?
        .replace("<%", "")
        .replace("%>", "");
    let uid = parse_u64_flexible(&data["uid"])
        .map(|n| n.to_string())
        .unwrap_or_else(|| "0".into());
    let avatar_url = normalize_https_url(data["face"].as_str());
    let privilege_type = data["privilege_type"].as_u64().unwrap_or(0).min(255) as u8;
    Some(LiveRoomEvent::EntryEffect(EntryEffectEvent {
        room_id,
        uid,
        copy_writing,
        avatar_url,
        privilege_type,
        timestamp_ms: chrono::Utc::now().timestamp_millis(),
    }))
}

fn parse_like_click_json(
    room_id: u64,
    anchor_uid: u64,
    val: &serde_json::Value,
) -> Option<LiveRoomEvent> {
    let data = &val["data"];
    let uid_num = parse_u64_flexible(&data["uid"]).unwrap_or(0);
    let name = data["uname"].as_str().unwrap_or("观众").to_string();
    let like_text = data["like_text"]
        .as_str()
        .unwrap_or("为主播点赞了")
        .to_string();
    let medal = parse_medal_object(&data["fans_medal"], room_id, anchor_uid);
    let guard_level = data["fans_medal"]["guard_level"].as_u64().unwrap_or(0) as u8;
    let is_anchor = anchor_uid > 0 && uid_num == anchor_uid;
    Some(LiveRoomEvent::LikeClick(LikeClickEvent {
        room_id,
        user: LiveUser {
            uid: uid_num.to_string(),
            name,
            is_anchor,
            is_admin: is_anchor,
            guard_level,
            medal,
            ..LiveUser::default()
        },
        like_text,
        timestamp_ms: chrono::Utc::now().timestamp_millis(),
        ..LikeClickEvent::default()
    }))
}

/// Spawn a resilient background task connecting to Bilibili live danmaku WSS with exponential backoff.
pub fn spawn_bilibili_room_task(
    target: BilibiliRoomTarget,
    tx: broadcast::Sender<LiveRoomEvent>,
    stop_rx: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    let slot_gen = Arc::new(AtomicU64::new(1));
    let shared_room_id = Arc::new(AtomicU64::new(target.room_id));
    let rt = tokio::runtime::Handle::current();
    let telemetry = Arc::new(LiveRoomTelemetry::new());
    let catalog = DynamicGiftCatalog::new();
    let emot_catalog = DynamicEmoticonCatalog::new();
    spawn_bilibili_room_task_with_meta(
        &rt,
        target,
        tx,
        stop_rx,
        slot_gen,
        1,
        shared_room_id,
        telemetry,
        catalog,
        emot_catalog,
    )
}

fn jittered_backoff(backoff_secs: u64) -> Duration {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let frac = (nanos % 501) as u64;
    let ms = (backoff_secs.saturating_mul(750 + frac)).max(500);
    Duration::from_millis(ms)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_bilibili_room_task_with_meta(
    rt_handle: &tokio::runtime::Handle,
    target: BilibiliRoomTarget,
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
            .user_agent(BILI_UA)
            .build()
            .expect("build liveroom http client");
        let wbi = Arc::new(WbiSigner::new());
        let mut backoff_secs = 2u64;
        let mut host_attempt = 0usize;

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
                target.room_id,
                ConnectionState::Connecting,
                Some("正在获取直播间弹幕服务器...".into()),
            );

            let resolve_res = tokio::select! {
                res = resolve_danmu_server(&client, &wbi, &target) => res,
                _ = stop_rx.changed() => break,
            };

            let info = match resolve_res {
                Ok(i) => i,
                Err(err) => {
                    tracing::warn!(room_id = target.room_id, %err, "Failed to resolve danmu server");
                    emit_status(
                        target.room_id,
                        ConnectionState::Reconnecting,
                        Some(format!("连接失败，{backoff_secs}s 后重试: {err}")),
                    );
                    tokio::select! {
                        _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                        _ = stop_rx.changed() => break,
                    }
                    backoff_secs = (backoff_secs * 2).min(30);
                    continue;
                }
            };
            shared_room_id.store(info.real_room_id, Ordering::Release);

            // Spawn non-blocking dynamic room+area gift catalog & room/global emoticon catalog preload
            emoticon_catalog.ensure_background_sync_started(&worker_rt);
            {
                let cat = gift_catalog.clone();
                let ecat = emoticon_catalog.clone();
                let http = client.clone();
                let rid = info.real_room_id;
                let aid = info.area_id;
                let paid = info.parent_area_id;
                let ck = target.cookie.clone();
                tokio::spawn(async move {
                    let loaded = cat.refresh_for_room(&http, rid, aid, paid, true).await;
                    let room_emots = ecat
                        .refresh_room_emoticons(&http, rid, ck.as_deref(), true)
                        .await;
                    if loaded > 0 || room_emots > 0 {
                        tracing::debug!(
                            room_id = rid,
                            area_id = aid,
                            loaded_gifts = loaded,
                            room_emots,
                            "Preloaded dynamic Bilibili gift & room emoticon catalogs"
                        );
                    }
                });
            }

            let ws_url = info.ws_urls[host_attempt % info.ws_urls.len()].clone();
            host_attempt = host_attempt.wrapping_add(1);
            let mut req = match ws_url.as_str().into_client_request() {
                Ok(r) => r,
                Err(e) => {
                    tracing::warn!(%ws_url, %e, "Invalid WS URL in host_list; retrying next host");
                    tokio::select! {
                        _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                        _ = stop_rx.changed() => break,
                    }
                    backoff_secs = (backoff_secs * 2).min(30);
                    continue;
                }
            };
            req.headers_mut()
                .insert("User-Agent", BILI_UA.parse().unwrap());
            req.headers_mut()
                .insert("Origin", "https://live.bilibili.com".parse().unwrap());

            let conn_res = tokio::select! {
                res = tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::connect_async(req)) => Some(res),
                _ = stop_rx.changed() => None,
            };
            let Some(ws_res) = conn_res else {
                break;
            };
            let ws_stream = match ws_res {
                Ok(Ok((stream, _))) => stream,
                Ok(Err(err)) => {
                    tracing::warn!(room_id = info.real_room_id, %ws_url, %err, "WebSocket handshake failed");
                    emit_status(
                        target.room_id,
                        ConnectionState::Reconnecting,
                        Some(format!("WSS 握手失败，{backoff_secs}s 后切换节点重试")),
                    );
                    tokio::select! {
                        _ = tokio::time::sleep(jittered_backoff(backoff_secs)) => {}
                        _ = stop_rx.changed() => break,
                    }
                    backoff_secs = (backoff_secs * 2).min(30);
                    continue;
                }
                Err(_) => {
                    tracing::warn!(room_id = info.real_room_id, %ws_url, "WebSocket connect timed out after 10s");
                    emit_status(
                        target.room_id,
                        ConnectionState::Reconnecting,
                        Some(format!("WSS 连接超时，{backoff_secs}s 后切换节点重试")),
                    );
                    tokio::select! {
                        _ = tokio::time::sleep(jittered_backoff(backoff_secs)) => {}
                        _ = stop_rx.changed() => break,
                    }
                    backoff_secs = (backoff_secs * 2).min(30);
                    continue;
                }
            };

            let (mut write, mut read) = ws_stream.split();
            let auth = AuthPayload {
                uid: info.uid,
                roomid: info.real_room_id,
                protover: 3,
                platform: "web".into(),
                client_type: 2,
                key: info.token,
                buvid: info.buvid,
            };

            if !matches!(
                tokio::time::timeout(
                    Duration::from_secs(5),
                    write.send(Message::Binary(encode_auth_packet(&auth).into())),
                )
                .await,
                Ok(Ok(()))
            ) {
                tracing::warn!("Failed or timed out sending auth packet");
                emit_status(
                    info.real_room_id,
                    ConnectionState::Reconnecting,
                    Some(format!("发送鉴权包超时或失败，{backoff_secs}s 后重试")),
                );
                tokio::select! {
                    _ = tokio::time::sleep(jittered_backoff(backoff_secs)) => {}
                    _ = stop_rx.changed() => break,
                }
                backoff_secs = (backoff_secs * 2).min(30);
                continue;
            }

            let connected_msg = if info.is_logged_in {
                format!("已连接直播间 {}（已登录·完整弹幕）", info.real_room_id)
            } else {
                format!(
                    "已连接直播间 {}（未登录·30秒后昵称脱敏，建议扫码登录B站）",
                    info.real_room_id
                )
            };

            let mut hb_interval = tokio::time::interval_at(
                tokio::time::Instant::now() + Duration::from_secs(30),
                Duration::from_secs(30),
            );
            let auth_deadline = tokio::time::sleep(Duration::from_secs(10));
            tokio::pin!(auth_deadline);
            let mut seq = 1u32;
            let mut auth_confirmed = false;
            let mut login_notice_emitted = false;
            let mut last_rx = tokio::time::Instant::now();

            loop {
                tokio::select! {
                    _ = stop_rx.changed() => {
                        let _ = tokio::time::timeout(Duration::from_secs(2), write.close()).await;
                        emit_status(
                            target.room_id,
                            ConnectionState::Disconnected,
                            Some("已手动断开连接".into()),
                        );
                        return;
                    }
                    _ = &mut auth_deadline, if !auth_confirmed => {
                        tracing::warn!(room_id = info.real_room_id, %ws_url, "Bilibili WSS AuthReply timed out after 10s; switching host");
                        break;
                    }
                    _ = hb_interval.tick() => {
                        if last_rx.elapsed() > Duration::from_secs(75) {
                            tracing::warn!(room_id = info.real_room_id, "WebSocket silent for >75s, reconnecting");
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
                    msg = read.next() => {
                        match msg {
                            Some(Ok(Message::Binary(bin))) => {
                                last_rx = tokio::time::Instant::now();
                                telemetry.record_rx();
                                let mut auth_failed = false;
                                for pkt in decode_packets(&bin) {
                                    match pkt {
                                        DecodedPacket::JsonCommand(json) => {
                                            if !is_active_gen() {
                                                break;
                                            }
                                            let (events, recognized) = parse_bilibili_command_with_recognition(
                                                info.real_room_id,
                                                info.anchor_uid,
                                                &json,
                                            );
                                            if !recognized {
                                                if let Some(cmd) = json["cmd"].as_str() {
                                                    telemetry.record_unknown(cmd, &json);
                                                }
                                                continue;
                                            }
                                            if !events.is_empty() {
                                                telemetry.record_parsed(events.len() as u64);
                                            }
                                            for mut ev in events {
                                                // Enrich missing gift icon / animated webp from dynamic room catalog
                                                match &mut ev {
                                                    LiveRoomEvent::Gift(g) if g.gift_id > 0 => {
                                                        if let Some(entry) = gift_catalog.lookup_entry_sync(g.gift_id) {
                                                            if g.gift_icon.is_none() {
                                                                g.gift_icon = entry.img_basic.or_else(|| entry.webp.clone());
                                                            }
                                                            if g.gift_webp.is_none() {
                                                                g.gift_webp = entry.webp;
                                                            }
                                                            if g.official_effect_id.is_none() {
                                                                g.official_effect_id = entry.effect_id;
                                                            }
                                                        } else if g.gift_icon.is_none() {
                                                            let cat = gift_catalog.clone();
                                                            let http = client.clone();
                                                            let rid = info.real_room_id;
                                                            let aid = info.area_id;
                                                            let paid = info.parent_area_id;
                                                            tokio::spawn(async move {
                                                                let _ = cat.refresh_for_room(&http, rid, aid, paid, false).await;
                                                            });
                                                        }
                                                    }
                                                    LiveRoomEvent::GiftCombo(c) if c.gift_id > 0 => {
                                                        if let Some(entry) = gift_catalog.lookup_entry_sync(c.gift_id) {
                                                            if c.gift_icon.is_none() {
                                                                c.gift_icon = entry.img_basic.or_else(|| entry.webp.clone());
                                                            }
                                                            if c.gift_webp.is_none() {
                                                                c.gift_webp = entry.webp;
                                                            }
                                                            if c.official_effect_id.is_none() {
                                                                c.official_effect_id = entry.effect_id;
                                                            }
                                                        }
                                                    }
                                                    _ => {}
                                                }

                                                match ev {
                                                    LiveRoomEvent::LoginNotice { room_id, message, .. } => {
                                                        if !login_notice_emitted {
                                                            login_notice_emitted = true;
                                                            tracing::warn!(room_id, %message, "Bilibili LOG_IN_NOTICE received");
                                                            let _ = tx.send(LiveRoomEvent::LoginNotice {
                                                                slot_id: target.slot_id.clone(),
                                                                room_id,
                                                                message,
                                                            });
                                                            emit_status(
                                                                info.real_room_id,
                                                                ConnectionState::Connected,
                                                                Some(format!(
                                                                    "已连接直播间 {}（未登录·昵称/UID已脱敏，建议扫码登录B站）",
                                                                    info.real_room_id
                                                                )),
                                                            );
                                                        }
                                                    }
                                                    other => {
                                                        let _ = tx.send(other);
                                                    }
                                                }
                                            }
                                        }
                                        DecodedPacket::AuthReply { code } => {
                                            if code == 0 {
                                                if !auth_confirmed {
                                                    auth_confirmed = true;
                                                    backoff_secs = 2;
                                                    tracing::info!(room_id = info.real_room_id, %ws_url, is_logged_in = info.is_logged_in, "Bilibili WSS auth succeeded");
                                                    emit_status(
                                                        info.real_room_id,
                                                        ConnectionState::Connected,
                                                        Some(connected_msg.clone()),
                                                    );
                                                }
                                            } else {
                                                tracing::warn!(room_id = info.real_room_id, code, "Bilibili WSS auth rejected");
                                                emit_status(
                                                    info.real_room_id,
                                                    ConnectionState::Reconnecting,
                                                    Some(format!("直播间鉴权失败 (code={code})，正在重试")),
                                                );
                                                auth_failed = true;
                                                break;
                                            }
                                        }
                                        DecodedPacket::HeartbeatReply { popularity } => {
                                            tracing::trace!(room_id = info.real_room_id, popularity, "Heartbeat reply");
                                        }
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
                            Some(Ok(Message::Close(_))) | None => {
                                break;
                            }
                            Some(Err(err)) => {
                                tracing::warn!(%err, "WebSocket stream error");
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }

            if *stop_rx.borrow() || !is_active_gen() {
                break;
            }
            emit_status(
                target.room_id,
                ConnectionState::Reconnecting,
                Some(format!("连接断开，{backoff_secs}s 后自动重连")),
            );
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {}
                _ = stop_rx.changed() => break,
            }
            backoff_secs = (backoff_secs * 2).min(30);
        }

        emit_status(target.room_id, ConnectionState::Disconnected, None);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::money::PriceConfidence;
    use crate::pb_wire::test_encode::*;

    #[test]
    fn parses_danmaku_guard_and_medal() {
        let sample = serde_json::json!({
            "cmd": "DANMU_MSG",
            "info": [
                [],
                "点视频 BV1GJ411x7h7",
                [998877, "舰长小明", 1, 0, 0, 10000, 1, ""],
                [21, "萤火", "主播", 666],
                [],
                [],
                0,
                3
            ]
        });
        let ev = parse_bilibili_command(666, &sample).unwrap();
        match ev {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.text, "点视频 BV1GJ411x7h7");
                assert_eq!(dm.user.uid, "998877");
                assert_eq!(dm.user.name, "舰长小明");
                assert!(dm.user.is_admin);
                assert_eq!(dm.user.guard_level, 3);
                assert_eq!(dm.user.medal.as_ref().unwrap().name, "萤火");
                assert_eq!(dm.user.medal.as_ref().unwrap().level, 21);
            }
            _ => panic!("expected danmaku"),
        }
    }

    #[test]
    fn parses_rich_2026_danmaku_emots_sticker_reply_avatar_and_lottery() {
        let extra = serde_json::json!({
            "id_str": "dm-2026-001",
            "color": 14893055,
            "reply_uname": "被回复观众",
            "reply_uname_color": "#FB7299",
            "emots": {
                "[大笑]": {
                    "emoji": "[大笑]",
                    "url": "http://i0.hdslb.com/bfs/live/laugh.png",
                    "width": 20,
                    "height": 20
                }
            }
        });
        let sample = serde_json::json!({
            "cmd": "DANMU_MSG",
            "info": [
                [
                    0, 1, 25, 14893055, 1797924250000i64, 0, 0, "", 0, 1, 0, "", 1,
                    {
                        "url": "http://i0.hdslb.com/bfs/garb/sticker.png",
                        "width": 162,
                        "height": 162,
                        "is_dynamic": 1
                    },
                    0,
                    {
                        "extra": extra.to_string(),
                        "user": {
                            "base": {
                                "name": "富文本观众",
                                "face": "http://i0.hdslb.com/bfs/face/synthetic.jpg",
                                "name_color_str": "#00D1F1"
                            },
                            "wealth": { "level": 23 }
                        }
                    }
                ],
                "太好听了[大笑]",
                [100004, "富文本观众", 0, 0, 0, 10000, 1, ""],
                [], [], [], 0, 0
            ]
        });
        match parse_bilibili_command_with_anchor(880001, 500001, &sample).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.msg_id.as_deref(), Some("dm-2026-001"));
                assert_eq!(
                    dm.user.avatar_url.as_deref(),
                    Some("https://i0.hdslb.com/bfs/face/synthetic.jpg")
                );
                assert_eq!(dm.user.wealth_level, 23);
                assert_eq!(dm.user.name_color.as_deref(), Some("#00D1F1"));
                assert_eq!(dm.reply_uname.as_deref(), Some("被回复观众"));
                assert!(dm.is_lottery_danmaku);
                assert_eq!(dm.emots.len(), 1);
                assert_eq!(dm.emots[0].url, "https://i0.hdslb.com/bfs/live/laugh.png");
                let st = dm.sticker.expect("sticker");
                assert!(st.is_dynamic);
                assert_eq!(st.url, "https://i0.hdslb.com/bfs/garb/sticker.png");
            }
            other => panic!("unexpected: {other:?}"),
        }

        // Regression: `dm_type == 0` text danmaku MUST NEVER be hijacked into a sticker-only
        // message even if `info[0][13]` carries an emoticon object, and empty `info[1]` recovers
        // typed text from `extra.content`.
        let text_extra = serde_json::json!({
            "dm_type": 0,
            "content": "[吃瓜] 这段发言可能有些长（"
        });
        let dm_type0_sample = serde_json::json!({
            "cmd": "DANMU_MSG",
            "info": [
                [
                    0, 1, 25, 16777215, 1797924251000i64, 0, 0, "", 0, 0, 0, "", 0,
                    {
                        "emoticon_unique": "room_1900561793_1",
                        "emoji": "吃瓜",
                        "url": "http://i0.hdslb.com/bfs/live/watermelon.png",
                        "width": 162,
                        "height": 162,
                        "is_dynamic": 0
                    },
                    0,
                    { "extra": text_extra.to_string() }
                ],
                "",
                [100005, "M1A2_abrams_sep", 1, 0, 0, 10000, 1, ""],
                [39, "蝶谛", "主播", 1900561793], [], [], 0, 3
            ]
        });
        match parse_bilibili_command_with_anchor(1900561793, 500001, &dm_type0_sample).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.text, "[吃瓜] 这段发言可能有些长（");
                assert!(dm.sticker.is_none(), "dm_type=0 typed text must never become sticker-only");
                assert_eq!(dm.emots.len(), 1);
                assert_eq!(dm.emots[0].token, "[吃瓜]");
                assert_eq!(dm.emots[0].url, "https://i0.hdslb.com/bfs/live/watermelon.png");
            }
            other => panic!("unexpected: {other:?}"),
        }

        // Regression: unbracketed prose like `"我是吃瓜群众"` on `dm_type == 0` MUST NEVER be
        // split by an unbracketed `emoji: "吃瓜"` in `info[0][13]`.
        let prose_sample = serde_json::json!({
            "cmd": "DANMU_MSG",
            "info": [
                [
                    0, 1, 25, 16777215, 1797924252000i64, 0, 0, "", 0, 0, 0, "", 0,
                    {
                        "emoticon_unique": "room_1900561793_1",
                        "emoji": "吃瓜",
                        "url": "http://i0.hdslb.com/bfs/live/watermelon.png",
                        "width": 162,
                        "height": 162,
                        "is_dynamic": 0
                    },
                    0,
                    { "extra": serde_json::json!({ "dm_type": 0 }).to_string() }
                ],
                "我是吃瓜群众",
                [100005, "路人观众", 0, 0, 0, 10000, 1, ""],
                [], [], [], 0, 0
            ]
        });
        match parse_bilibili_command_with_anchor(1900561793, 500001, &prose_sample).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.text, "我是吃瓜群众");
                assert!(dm.sticker.is_none());
                assert!(dm.emots.is_empty(), "unbracketed prose substring must never become inline emot");
            }
            other => panic!("unexpected: {other:?}"),
        }
    }

    #[test]
    fn parses_send_gift_v2_envelope_superchat_rate_and_delete_and_toast_v2() {
        // 1. SEND_GIFT_V2 Base64 PB envelope
        let mut item = Vec::new();
        field_varint(&mut item, 1, 34144);
        field_str(&mut item, 2, "盛典门票");
        field_varint(&mut item, 3, 2);
        field_varint(&mut item, 5, 100);
        field_varint(&mut item, 6, 100);
        field_varint(&mut item, 7, 200);
        field_str(&mut item, 8, "gold");
        field_str(&mut item, 9, "rnd-001");
        let mut root = Vec::new();
        field_varint(&mut root, 1, 100020);
        field_str(&mut root, 2, "活动礼物观众");
        field_bytes(&mut root, 10, &item);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&root);
        let gift_v2 = serde_json::json!({ "cmd": "SEND_GIFT_V2", "data": { "pb": b64 } });
        let (evs, rec) = parse_bilibili_command_with_recognition(880001, 500001, &gift_v2);
        assert!(rec);
        assert_eq!(evs.len(), 1);
        match &evs[0] {
            LiveRoomEvent::Gift(g) => {
                assert_eq!(g.gift_id, 34144);
                assert_eq!(g.gift_name, "盛典门票");
                assert_eq!(g.money.confirmed_spend_milli_cny, Some(200));
            }
            other => panic!("expected gift, got {other:?}"),
        }

        // 2. SUPER_CHAT_MESSAGE with rate=1000 & SUPER_CHAT_MESSAGE_DELETE
        let sc_json = serde_json::json!({
            "cmd": "SUPER_CHAT_MESSAGE",
            "msg_id": "sc-msg-1",
            "data": {
                "id": 21158391,
                "uid": 100014,
                "price": 30,
                "rate": 1000,
                "time": 60,
                "start_time": 1797924250,
                "end_time": 1797924310,
                "message": "点歌 晴天",
                "background_bottom_color": "#2A60B2",
                "user_info": { "uname": "老板", "face": "https://i0.hdslb.com/bfs/face/s.jpg" }
            }
        });
        match parse_bilibili_command(880001, &sc_json).unwrap() {
            LiveRoomEvent::SuperChat(sc) => {
                assert_eq!(sc.sc_id, 21158391);
                assert_eq!(sc.duration_secs, 60);
                assert_eq!(sc.money.confirmed_spend_milli_cny, Some(30_000));
                assert_eq!(sc.money.confidence, PriceConfidence::Verified);
            }
            other => panic!("expected SC, got {other:?}"),
        }

        let sc_del = serde_json::json!({
            "cmd": "SUPER_CHAT_MESSAGE_DELETE",
            "data": { "ids": [21158391] }
        });
        match parse_bilibili_command(880001, &sc_del).unwrap() {
            LiveRoomEvent::SuperChatDelete { ids, .. } => assert_eq!(ids, vec![21158391]),
            other => panic!("expected SC delete, got {other:?}"),
        }

        // 3. USER_TOAST_MSG_V2 discounted renewal ¥138
        let toast_v2 = serde_json::json!({
            "cmd": "USER_TOAST_MSG_V2",
            "data": {
                "sender_uinfo": { "uid": 100050, "base": { "name": "续费舰长" } },
                "guard_info": { "guard_level": 3, "role_name": "舰长", "start_time": 1797924300 },
                "pay_info": { "num": 1, "unit": "月", "price": 138000 },
                "option": { "toast_msg": "<%续费舰长%> 续费了舰长" }
            }
        });
        match parse_bilibili_command(880001, &toast_v2).unwrap() {
            LiveRoomEvent::GuardBuy(g) => {
                assert!(g.is_toast_authoritative);
                assert_eq!(g.start_time, Some(1797924300));
                assert_eq!(g.money.confirmed_spend_milli_cny, Some(138_000));
            }
            other => panic!("expected guard, got {other:?}"),
        }

        // 4. Unknown CMD returns recognized=false so radar captures it cleanly
        let unk = serde_json::json!({ "cmd": "FUTURE_NEW_EVENT_2027", "data": { "x": 1 } });
        let (uevs, urec) = parse_bilibili_command_with_recognition(880001, 0, &unk);
        assert!(uevs.is_empty());
        assert!(!urec);
    }

    #[test]
    fn recognizes_room_owner_as_admin_and_parses_login_notice() {
        let owner_dm = serde_json::json!({
            "cmd": "DANMU_MSG:4:0:2:2:2:0",
            "info": [
                [],
                "切歌",
                [406986743, "主播本人", 0, 0, 0, 10000, 1, ""],
                [], [], [], 0, 0
            ]
        });
        match parse_bilibili_command_with_anchor(22747736, 406986743, &owner_dm).unwrap() {
            LiveRoomEvent::Danmaku(dm) => {
                assert!(dm.user.is_anchor);
                assert!(dm.user.is_admin);
                assert_eq!(dm.user.uid, "406986743");
            }
            other => panic!("expected danmaku, got {other:?}"),
        }

        let notice = serde_json::json!({
            "cmd": "LOG_IN_NOTICE",
            "data": { "notice_msg": "为保护用户隐私，未登录无法查看他人昵称" }
        });
        match parse_bilibili_command(22747736, &notice).unwrap() {
            LiveRoomEvent::LoginNotice { room_id, message, .. } => {
                assert_eq!(room_id, 22747736);
                assert!(message.contains("未登录"));
            }
            other => panic!("expected LoginNotice, got {other:?}"),
        }

        let merged = merge_buvid_into_cookie("SESSDATA=abc; DedeUserID=123", "B3VAL", "B4VAL");
        assert!(merged.contains("buvid3=B3VAL"));
        assert!(merged.contains("buvid4=B4VAL"));
        let already = merge_buvid_into_cookie("buvid3=OLD; SESSDATA=abc", "NEW", "");
        assert_eq!(extract_cookie_value(&already, "buvid3").as_deref(), Some("OLD"));
    }
}
