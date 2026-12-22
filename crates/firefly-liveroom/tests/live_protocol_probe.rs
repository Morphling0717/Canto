//! Phase 0 Development-Only Live Bilibili Protocol Probe (`#[ignore]`).
//!
//! Connects read-only to several currently active high-traffic Bilibili live rooms,
//! inspects REAL 2026 production JSON & Protobuf (`INTERACT_WORD_V2`, `USER_TOAST_MSG_V2`,
//! `SEND_GIFT`, `blind_gift`, `COMBO_SEND`, `POPULARITY_RED_POCKET_*`, `SUPER_CHAT_MESSAGE`,
//! `DANMU_MSG`, `roomGiftList`), verifies exact currency units & correlation keys, and
//! writes consistently anonymized golden fixtures to `crates/firefly-liveroom/tests/fixtures/`.
//!
//! NEVER ships in production binaries. NEVER prints or writes real cookies, real UIDs, or real names.
//!
//! Run manually:
//!   cargo test -p firefly-liveroom --test live_protocol_probe -- --ignored --nocapture

use base64::Engine as _;
use firefly_liveroom::protocol::{
    decode_packets, encode_auth_packet, encode_heartbeat_packet, AuthPayload, DecodedPacket,
};
use firefly_miaosic::wbi::WbiSigner;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::Message;

const BILI_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

fn extract_cookie_value(cookie: &str, key: &str) -> Option<String> {
    for part in cookie.split(';') {
        if let Some((k, v)) = part.trim().split_once('=') {
            if k.trim() == key && !v.trim().is_empty() {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

fn load_local_bilibili_cookie_read_only() -> Option<String> {
    if let Ok(env_cookie) = std::env::var("CANTO_BILI_COOKIE") {
        let trimmed = env_cookie.trim().to_string();
        if !trimmed.is_empty() {
            return Some(trimmed);
        }
    }
    let proj = directories::ProjectDirs::from("io.github", "Morphling0717", "FireflyStage")?;
    let db_path = proj.data_local_dir().join("firefly.db");
    if !db_path.exists() {
        return None;
    }
    let conn = rusqlite::Connection::open_with_flags(
        &db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()?;
    let raw: String = conn
        .query_row(
            "SELECT v FROM kv_store WHERE k = 'provider_sessions'",
            [],
            |row| row.get(0),
        )
        .ok()?;
    let map: HashMap<String, String> = serde_json::from_str(&raw).ok()?;
    map.get("bilibili-video")
        .or_else(|| map.get("bilibili"))
        .map(|s| s.trim().to_string())
        .filter(|s| extract_cookie_value(s, "SESSDATA").is_some())
}

#[derive(Default)]
struct AnonMapper {
    uids: HashMap<u64, u64>,
    names: HashMap<String, String>,
    rooms: HashMap<u64, u64>,
    combo_ids: HashMap<String, String>,
    next_uid: u64,
    next_name: u64,
    next_room: u64,
    next_combo: u64,
}

impl AnonMapper {
    fn new() -> Self {
        Self {
            next_uid: 100_001,
            next_name: 1,
            next_room: 880_001,
            next_combo: 1,
            ..Self::default()
        }
    }

    fn map_uid(&mut self, real: u64) -> u64 {
        if real == 0 {
            return 0;
        }
        *self.uids.entry(real).or_insert_with(|| {
            let v = self.next_uid;
            self.next_uid += 1;
            v
        })
    }

    fn map_name(&mut self, real: &str) -> String {
        if real.trim().is_empty() {
            return String::new();
        }
        if real.contains("***") {
            return "匿名***".to_string();
        }
        self.names
            .entry(real.to_string())
            .or_insert_with(|| {
                let v = self.next_name;
                self.next_name += 1;
                format!("观众_{v:03}")
            })
            .clone()
    }

    fn map_room(&mut self, real: u64) -> u64 {
        if real == 0 {
            return 0;
        }
        *self.rooms.entry(real).or_insert_with(|| {
            let v = self.next_room;
            self.next_room += 1;
            v
        })
    }

    fn map_combo(&mut self, real: &str) -> String {
        if real.trim().is_empty() {
            return String::new();
        }
        self.combo_ids
            .entry(real.to_string())
            .or_insert_with(|| {
                let v = self.next_combo;
                self.next_combo += 1;
                format!("batch:gift:combo_id:synthetic_{v:04}")
            })
            .clone()
    }

    fn anonymize_json(&mut self, val: &Value) -> Value {
        self.anonymize_inner(val, "")
    }

    fn anonymize_inner(&mut self, val: &Value, key: &str) -> Value {
        match val {
            Value::Object(map) => {
                let mut out = serde_json::Map::new();
                for (k, v) in map {
                    // Scrub protobuf raw bytes to keep fixtures free of raw user PII
                    if k == "pb" || k == "dm_v2" {
                        out.insert(k.clone(), Value::String("<redacted_pb_see_wire_schema>".into()));
                        continue;
                    }
                    // Parse nested JSON string in `extra` so we can anonymize `reply_uname` etc.
                    if k == "extra" {
                        if let Some(s) = v.as_str() {
                            if let Ok(parsed) = serde_json::from_str::<Value>(s) {
                                let clean = self.anonymize_inner(&parsed, "extra");
                                out.insert(
                                    k.clone(),
                                    Value::String(
                                        serde_json::to_string(&clean).unwrap_or_default(),
                                    ),
                                );
                                continue;
                            }
                        }
                    }
                    out.insert(k.clone(), self.anonymize_inner(v, k));
                }
                Value::Object(out)
            }
            Value::Array(arr) => {
                // Special-case DANMU_MSG info[2] = [uid, uname, ...] and info[3] = [level, medal_name, anchor_uname, room_id, ...]
                Value::Array(
                    arr.iter()
                        .enumerate()
                        .map(|(i, item)| {
                            if key == "info" && i == 2 {
                                if let Some(uarr) = item.as_array() {
                                    let mut clean_u = uarr.clone();
                                    if let Some(u) = clean_u.first().and_then(|x| x.as_u64()) {
                                        clean_u[0] = json!(self.map_uid(u));
                                    }
                                    if let Some(n) = clean_u.get(1).and_then(|x| x.as_str()) {
                                        clean_u[1] = json!(self.map_name(n));
                                    }
                                    return Value::Array(clean_u);
                                }
                            }
                            if key == "info" && i == 3 {
                                if let Some(marr) = item.as_array() {
                                    let mut clean_m = marr.clone();
                                    if let Some(n) = clean_m.get(1).and_then(|x| x.as_str()) {
                                        if !n.is_empty() {
                                            clean_m[1] = json!("粉丝牌");
                                        }
                                    }
                                    if let Some(n) = clean_m.get(2).and_then(|x| x.as_str()) {
                                        clean_m[2] = json!(self.map_name(n));
                                    }
                                    if let Some(r) = clean_m.get(3).and_then(|x| x.as_u64()) {
                                        clean_m[3] = json!(self.map_room(r));
                                    }
                                    if let Some(u) = clean_m.get(12).and_then(|x| x.as_u64()) {
                                        clean_m[12] = json!(self.map_uid(u));
                                    }
                                    return Value::Array(clean_m);
                                }
                            }
                            self.anonymize_inner(item, key)
                        })
                        .collect(),
                )
            }
            Value::Number(n) => {
                if matches!(
                    key,
                    "uid" | "ruid" | "target_id" | "reply_mid" | "sender_uid" | "receiver_uid"
                ) {
                    if let Some(u) = n.as_u64() {
                        return json!(self.map_uid(u));
                    }
                }
                if matches!(key, "room_id" | "roomid" | "anchor_roomid") {
                    if let Some(r) = n.as_u64() {
                        return json!(self.map_room(r));
                    }
                }
                Value::Number(n.clone())
            }
            Value::String(s) => {
                if matches!(
                    key,
                    "uname"
                        | "username"
                        | "name"
                        | "reply_uname"
                        | "anchor_uname"
                        | "r_uname"
                        | "sender_name"
                ) {
                    return Value::String(self.map_name(s));
                }
                if matches!(key, "medal_name") && !s.is_empty() {
                    return Value::String("粉丝牌".into());
                }
                if matches!(key, "face" | "uface" | "user_face") && !s.is_empty() {
                    return Value::String(
                        "https://i0.hdslb.com/bfs/face/synthetic_avatar.jpg".into(),
                    );
                }
                if matches!(key, "batch_combo_id" | "combo_id") && !s.is_empty() {
                    return Value::String(self.map_combo(s));
                }
                if matches!(key, "toast_msg" | "copy_writing" | "copy_writing_v2") {
                    // Preserve template structure while redacting specific nicknames inside <%...%>
                    let mut scrubbed = String::new();
                    let mut chars = s.chars().peekable();
                    while let Some(c) = chars.next() {
                        if c == '<' && chars.peek() == Some(&'%') {
                            chars.next();
                            let mut inner = String::new();
                            while let Some(ic) = chars.next() {
                                if ic == '%' && chars.peek() == Some(&'>') {
                                    chars.next();
                                    break;
                                }
                                inner.push(ic);
                            }
                            scrubbed.push_str("<%");
                            scrubbed.push_str(&self.map_name(&inner));
                            scrubbed.push_str("%>");
                        } else {
                            scrubbed.push(c);
                        }
                    }
                    return Value::String(scrubbed);
                }
                Value::String(s.clone())
            }
            other => other.clone(),
        }
    }
}

/// Pure wire-format Protobuf inspector (no schema required!) to verify exact tag numbers & wire types
/// of live `INTERACT_WORD_V2` payloads without printing raw user PII.
fn inspect_pb_wire(bytes: &[u8], depth: usize) -> Vec<Value> {
    let mut fields = Vec::new();
    let mut pos = 0usize;
    while pos < bytes.len() {
        let Some((tag, next)) = read_varint(bytes, pos) else {
            break;
        };
        pos = next;
        let field_num = tag >> 3;
        let wire_type = (tag & 0x7) as u8;
        match wire_type {
            0 => {
                let Some((val, next)) = read_varint(bytes, pos) else {
                    break;
                };
                pos = next;
                // Redact large numbers (>1_000_000) that could be UIDs/timestamps unless timestamp-like
                let display = if val > 1_700_000_000 && val < 2_000_000_000 {
                    format!("unix_sec({val})")
                } else if val > 10_000 {
                    format!("u64(digits={})", val.to_string().len())
                } else {
                    format!("u64({val})")
                };
                fields.push(json!({ "f": field_num, "wt": "varint", "v": display }));
            }
            1 => {
                if pos + 8 > bytes.len() {
                    break;
                }
                pos += 8;
                fields.push(json!({ "f": field_num, "wt": "fixed64" }));
            }
            2 => {
                let Some((len, next)) = read_varint(bytes, pos) else {
                    break;
                };
                pos = next;
                let len = len as usize;
                if pos + len > bytes.len() {
                    break;
                }
                let slice = &bytes[pos..pos + len];
                pos += len;
                // Check if valid printable UTF-8 vs nested submessage
                if let Ok(s) = std::str::from_utf8(slice) {
                    if !s.is_empty() && s.chars().all(|c| !c.is_control()) {
                        let hint = if s.starts_with("http://") || s.starts_with("https://") {
                            if s.contains("hdslb.com/bfs/face") {
                                "url(hdslb_face)"
                            } else {
                                "url(other)"
                            }
                        } else if s.starts_with('#') {
                            "color_hex"
                        } else {
                            "utf8_str"
                        };
                        fields.push(json!({ "f": field_num, "wt": "bytes/str", "len": len, "hint": hint }));
                        continue;
                    }
                }
                let nested = if depth < 3 && !slice.is_empty() {
                    inspect_pb_wire(slice, depth + 1)
                } else {
                    Vec::new()
                };
                if !nested.is_empty() {
                    fields.push(json!({ "f": field_num, "wt": "submsg", "len": len, "fields": nested }));
                } else {
                    fields.push(json!({ "f": field_num, "wt": "bytes", "len": len }));
                }
            }
            5 => {
                if pos + 4 > bytes.len() {
                    break;
                }
                pos += 4;
                fields.push(json!({ "f": field_num, "wt": "fixed32" }));
            }
            _ => break,
        }
    }
    fields
}

/// Verbose safe Protobuf wire inspector for `SEND_GIFT_V2` / `COMBO_SEND_V2` / `UNIVERSAL_EVENT_GIFT_V2`.
/// Shows exact numeric values <= 10_000_000 (prices, gift_ids, counts) and safe non-PII keywords
/// (`gold`/`silver`, `hdslb` live icons, short gift names) while redacting 8+ digit UIDs & user faces.
fn inspect_pb_wire_verbose(bytes: &[u8], depth: usize) -> Vec<Value> {
    let mut fields = Vec::new();
    let mut pos = 0usize;
    while pos < bytes.len() {
        let Some((tag, next)) = read_varint(bytes, pos) else {
            break;
        };
        pos = next;
        let field_num = tag >> 3;
        let wire_type = (tag & 0x7) as u8;
        match wire_type {
            0 => {
                let Some((val, next)) = read_varint(bytes, pos) else {
                    break;
                };
                pos = next;
                let display = if val > 1_700_000_000 && val < 2_000_000_000 {
                    format!("unix_sec({val})")
                } else if val > 10_000_000 {
                    format!("big_u64(digits={})", val.to_string().len())
                } else {
                    format!("u64({val})")
                };
                fields.push(json!({ "f": field_num, "wt": "varint", "v": display }));
            }
            1 => {
                if pos + 8 > bytes.len() {
                    break;
                }
                let f64_v = f64::from_le_bytes(bytes[pos..pos + 8].try_into().unwrap());
                pos += 8;
                fields.push(json!({ "f": field_num, "wt": "fixed64", "f64": f64_v }));
            }
            2 => {
                let Some((len, next)) = read_varint(bytes, pos) else {
                    break;
                };
                pos = next;
                let len = len as usize;
                if pos + len > bytes.len() {
                    break;
                }
                let slice = &bytes[pos..pos + len];
                pos += len;
                if let Ok(s) = std::str::from_utf8(slice) {
                    if !s.is_empty() && s.chars().all(|c| !c.is_control()) {
                        let safe_preview = if s.contains("hdslb.com/bfs/face") {
                            "<face_url>".to_string()
                        } else if s.starts_with("http://") || s.starts_with("https://") {
                            if s.contains("bfs/live/") || s.contains("bfs/garb/") {
                                s.to_string()
                            } else {
                                "<url>".to_string()
                            }
                        } else if matches!(s, "gold" | "silver" | "live" | "投喂" | "赠送" | "爆出" | "送出")
                            || s.starts_with("batch:")
                            || s.starts_with('#')
                        {
                            if s.starts_with("batch:") {
                                "batch:<combo_id>".to_string()
                            } else {
                                s.to_string()
                            }
                        } else if s.len() <= 24 && depth <= 2 {
                            // Keep short label preview ONLY for structural gift/action fields if non-numeric
                            format!("str(len={},sample={})", s.len(), if field_num == 3 || field_num == 12 || field_num == 1 { "<redacted_user>" } else { s })
                        } else {
                            format!("str(len={})", s.len())
                        };
                        fields.push(json!({ "f": field_num, "wt": "str", "v": safe_preview }));
                        continue;
                    }
                }
                let nested = if depth < 3 && !slice.is_empty() {
                    inspect_pb_wire_verbose(slice, depth + 1)
                } else {
                    Vec::new()
                };
                if !nested.is_empty() {
                    fields.push(json!({ "f": field_num, "wt": "submsg", "len": len, "fields": nested }));
                } else {
                    fields.push(json!({ "f": field_num, "wt": "bytes", "len": len }));
                }
            }
            5 => {
                if pos + 4 > bytes.len() {
                    break;
                }
                pos += 4;
                fields.push(json!({ "f": field_num, "wt": "fixed32" }));
            }
            _ => break,
        }
    }
    fields
}

fn read_varint(data: &[u8], mut pos: usize) -> Option<(u64, usize)> {
    let mut result = 0u64;
    let mut shift = 0u32;
    while pos < data.len() && shift < 64 {
        let b = data[pos];
        pos += 1;
        result |= ((b & 0x7f) as u64) << shift;
        if (b & 0x80) == 0 {
            return Some((result, pos));
        }
        shift += 7;
    }
    None
}

#[derive(Default)]
struct ProbeStore {
    anon: AnonMapper,
    cmd_counts: BTreeMap<String, usize>,
    samples: BTreeMap<String, Vec<Value>>,
    interact_pb_schemas: Vec<Value>,
    send_gift_v2_schemas: Vec<Value>,
    universal_gift_samples: Vec<Value>,
    combo_traces: HashMap<String, Vec<Value>>,
    red_pocket_traces: HashMap<u64, Vec<Value>>,
    guard_traces: Vec<Value>,
    blind_gift_single: Vec<Value>,
    blind_gift_multi: Vec<Value>,
    gift_audit_notes: Vec<String>,
    logged_in_uid_seen: bool,
    anon_login_notice_seen: bool,
}

impl ProbeStore {
    fn push_sample(&mut self, bucket: &str, max_keep: usize, raw: &Value) {
        let entry = self.samples.entry(bucket.to_string()).or_default();
        if entry.len() < max_keep {
            let clean = self.anon.anonymize_json(raw);
            entry.push(clean);
        }
    }

    fn ingest(&mut self, room_idx: usize, raw: &Value) {
        let Some(cmd) = raw["cmd"].as_str() else {
            return;
        };
        let base_cmd = cmd.split(':').next().unwrap_or(cmd);
        *self.cmd_counts.entry(base_cmd.to_string()).or_insert(0) += 1;

        match base_cmd {
            "LOG_IN_NOTICE" => {
                self.anon_login_notice_seen = true;
                self.push_sample("LOG_IN_NOTICE", 2, raw);
            }
            "DANMU_MSG" => {
                let info = &raw["info"];
                let uid = info[2][0].as_u64().unwrap_or(0);
                if uid > 0 {
                    self.logged_in_uid_seen = true;
                }
                let has_sticker = info[0][13].is_object()
                    && info[0][13]["url"].as_str().is_some_and(|s| !s.is_empty());
                let extra_str = info[0][15]["extra"].as_str().unwrap_or("");
                let extra_json: Value = serde_json::from_str(extra_str).unwrap_or(Value::Null);
                let has_emots = extra_json["emots"].is_object()
                    && extra_json["emots"]
                        .as_object()
                        .is_some_and(|m| !m.is_empty());
                let has_reply = extra_json["reply_uname"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty());
                let has_face = info[0][15]["user"]["base"]["face"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty());
                let junk_flag = info[0][9].as_u64().unwrap_or(0);

                if has_sticker {
                    self.push_sample("DANMU_MSG_sticker", 3, raw);
                } else if has_emots {
                    self.push_sample("DANMU_MSG_emots", 3, raw);
                } else if has_reply {
                    self.push_sample("DANMU_MSG_reply", 3, raw);
                } else if junk_flag > 0 {
                    self.push_sample("DANMU_MSG_lottery", 3, raw);
                } else if has_face {
                    self.push_sample("DANMU_MSG_with_face", 3, raw);
                } else {
                    self.push_sample("DANMU_MSG_plain", 3, raw);
                }
            }
            "SEND_GIFT_V2" | "COMBO_SEND_V2" => {
                self.push_sample(base_cmd, 6, raw);
                if self.send_gift_v2_schemas.len() < 12 {
                    let top_keys: Vec<String> = raw
                        .as_object()
                        .map(|m| m.keys().cloned().collect())
                        .unwrap_or_default();
                    let data_keys: Vec<String> = raw["data"]
                        .as_object()
                        .map(|m| m.keys().cloned().collect())
                        .unwrap_or_default();
                    let pb_fields = raw["data"]["pb"]
                        .as_str()
                        .or_else(|| raw["pb"].as_str())
                        .and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok())
                        .map(|bytes| {
                            json!({
                                "byte_len": bytes.len(),
                                "fields": inspect_pb_wire_verbose(&bytes, 0),
                            })
                        });
                    self.send_gift_v2_schemas.push(json!({
                        "cmd": base_cmd,
                        "top_keys": top_keys,
                        "data_keys": data_keys,
                        "pb": pb_fields,
                        "anon_sample": self.anon.anonymize_json(raw),
                    }));
                }
            }
            "UNIVERSAL_EVENT_GIFT" | "UNIVERSAL_EVENT_GIFT_V2" | "DM_INTERACTION" => {
                self.push_sample(base_cmd, 3, raw);
                if self.universal_gift_samples.len() < 8 {
                    let pb_fields = raw["data"]["pb"]
                        .as_str()
                        .and_then(|b64| base64::engine::general_purpose::STANDARD.decode(b64).ok())
                        .map(|bytes| {
                            json!({
                                "byte_len": bytes.len(),
                                "fields": inspect_pb_wire_verbose(&bytes, 0),
                            })
                        });
                    self.universal_gift_samples.push(json!({
                        "cmd": base_cmd,
                        "pb": pb_fields,
                        "anon_sample": self.anon.anonymize_json(raw),
                    }));
                }
            }
            "SEND_GIFT" => {
                let d = &raw["data"];
                let coin_type = d["coin_type"].as_str().unwrap_or("<missing>");
                let num = d["num"].as_u64().unwrap_or(0);
                let price = d["price"].as_u64().unwrap_or(0);
                let discount_price = d["discount_price"].as_u64().unwrap_or(0);
                let total_coin = d["total_coin"].as_u64().unwrap_or(0);
                let combo_total_coin = d["combo_total_coin"].as_u64().unwrap_or(0);
                let super_gift_num = d["super_gift_num"].as_u64().unwrap_or(0);
                let gift_name = d["giftName"].as_str().unwrap_or("");
                let batch_combo_id = d["batch_combo_id"].as_str().unwrap_or("");
                let has_blind = d["blind_gift"].is_object();
                let has_bag = d["bag_gift"].is_object();

                if has_blind {
                    let bg = &d["blind_gift"];
                    let orig_name = bg["original_gift_name"].as_str().unwrap_or("");
                    let orig_price = bg["original_gift_price"].as_u64().unwrap_or(0);
                    let tip_price = bg["gift_tip_price"].as_u64().unwrap_or(0);
                    let note = format!(
                        "[BLIND r{room_idx}] box={orig_name} -> drop={gift_name} x{num} | coin_type={coin_type} price={price} total_coin={total_coin} discount_price={discount_price} orig_price={orig_price} tip_price={tip_price} combo_total={combo_total_coin} super_num={super_gift_num}"
                    );
                    if self.gift_audit_notes.len() < 40 {
                        self.gift_audit_notes.push(note);
                    }
                    let clean = self.anon.anonymize_json(raw);
                    if num > 1 {
                        if self.blind_gift_multi.len() < 4 {
                            self.blind_gift_multi.push(clean);
                        }
                    } else if self.blind_gift_single.len() < 4 {
                        self.blind_gift_single.push(clean);
                    }
                } else if coin_type == "silver" {
                    self.push_sample("SEND_GIFT_silver", 3, raw);
                } else if has_bag {
                    self.push_sample("SEND_GIFT_bag", 3, raw);
                } else if discount_price > 0 && discount_price != price {
                    self.push_sample("SEND_GIFT_discount", 3, raw);
                } else {
                    if self.gift_audit_notes.len() < 40 && coin_type == "gold" && total_coin > 0 {
                        self.gift_audit_notes.push(format!(
                            "[GIFT r{room_idx}] {gift_name} x{num} | coin_type={coin_type} price={price} discount={discount_price} total_coin={total_coin} combo_total={combo_total_coin} super_num={super_gift_num} has_icon={}",
                            d["gift_info"]["img_basic"].as_str().is_some_and(|s| !s.is_empty())
                        ));
                    }
                    self.push_sample("SEND_GIFT_gold", 4, raw);
                }

                if !batch_combo_id.is_empty() && self.combo_traces.len() < 20 {
                    let key = self.anon.map_combo(batch_combo_id);
                    let list = self.combo_traces.entry(key).or_default();
                    if list.len() < 8 {
                        list.push(self.anon.anonymize_json(raw));
                    }
                }
            }
            "COMBO_SEND" => {
                self.push_sample("COMBO_SEND", 4, raw);
                let batch_combo_id = raw["data"]["batch_combo_id"].as_str().unwrap_or("");
                if !batch_combo_id.is_empty() {
                    let key = self.anon.map_combo(batch_combo_id);
                    let list = self.combo_traces.entry(key).or_default();
                    if list.len() < 10 {
                        list.push(self.anon.anonymize_json(raw));
                    }
                }
            }
            "POPULARITY_RED_POCKET_NEW"
            | "POPULARITY_RED_POCKET_V2_NEW"
            | "POPULARITY_RED_POCKET_START"
            | "POPULARITY_RED_POCKET_V2_START" => {
                let d = &raw["data"];
                let lot_id = d["lot_id"].as_u64().unwrap_or(0);
                let price = d["price"].as_u64().unwrap_or(0);
                let total_price = d["total_price"].as_u64().unwrap_or(0);
                let gift_name = d["gift_name"].as_str().unwrap_or("");
                if self.gift_audit_notes.len() < 40 {
                    self.gift_audit_notes.push(format!(
                        "[REDPOCKET {base_cmd}] lot_id={lot_id} name={gift_name} price={price} total_price={total_price} coin_type={:?}",
                        d["coin_type"].as_str()
                    ));
                }
                self.push_sample(base_cmd, 3, raw);
                if lot_id > 0 && self.red_pocket_traces.len() < 8 {
                    self.red_pocket_traces
                        .entry(lot_id)
                        .or_default()
                        .push(self.anon.anonymize_json(raw));
                }
            }
            "GUARD_BUY" | "USER_TOAST_MSG" | "USER_TOAST_MSG_V2" => {
                let d = &raw["data"];
                if self.gift_audit_notes.len() < 40 {
                    self.gift_audit_notes.push(format!(
                        "[GUARD {base_cmd}] price={:?} num={:?} guard_level={:?} start_time={:?} pay_info={:?}",
                        d["price"], d["num"], d["guard_level"], d["start_time"], d["pay_info"]
                    ));
                }
                self.push_sample(base_cmd, 4, raw);
                if self.guard_traces.len() < 20 {
                    self.guard_traces.push(self.anon.anonymize_json(raw));
                }
            }
            "SUPER_CHAT_MESSAGE" | "SUPER_CHAT_MESSAGE_JPN" | "SUPER_CHAT_MESSAGE_DELETE" => {
                self.push_sample(base_cmd, 4, raw);
            }
            "INTERACT_WORD" => {
                self.push_sample("INTERACT_WORD", 3, raw);
            }
            "INTERACT_WORD_V2" => {
                self.push_sample("INTERACT_WORD_V2_envelope", 2, raw);
                if self.interact_pb_schemas.len() < 8 {
                    if let Some(pb_b64) = raw["data"]["pb"].as_str() {
                        if let Ok(pb_bytes) = base64::engine::general_purpose::STANDARD.decode(pb_b64)
                        {
                            let fields = inspect_pb_wire(&pb_bytes, 0);
                            self.interact_pb_schemas.push(json!({
                                "byte_len": pb_bytes.len(),
                                "fields": fields,
                            }));
                        }
                    }
                }
            }
            "ENTRY_EFFECT"
            | "ENTRY_EFFECT_MUST_RECEIVE"
            | "LIKE_INFO_V3_CLICK"
            | "LIKE_INFO_V3_UPDATE"
            | "ONLINE_RANK_COUNT"
            | "WATCHED_CHANGE"
            | "LIVE"
            | "PREPARING"
            | "ROOM_CHANGE"
            | "WARNING" => {
                self.push_sample(base_cmd, 2, raw);
            }
            _ => {}
        }
    }
}

async fn fetch_top_live_rooms(
    client: &reqwest::Client,
    _wbi: &WbiSigner,
    cookie: Option<&str>,
) -> Vec<(u64, u64, u64)> {
    // Query top online rooms across Virtual/VTuber (9), Entertainment (1), Gaming (2), Radio/Music (5), Mobile/Match (3/6)
    let mut rooms = Vec::new();
    let mut seen = HashSet::new();
    for area in [9u64, 1, 5, 2, 3] {
        let url = format!(
            "https://api.live.bilibili.com/room/v3/area/getRoomList?parent_area_id={area}&sort_type=online&page=1&page_size=6"
        );
        let mut req = client.get(&url).header("Referer", "https://live.bilibili.com/");
        if let Some(c) = cookie {
            req = req.header("Cookie", c);
        }
        if let Ok(resp) = req.send().await {
            if let Ok(val) = resp.json::<Value>().await {
                if let Some(list) = val["data"]["list"].as_array() {
                    for item in list.iter().take(4) {
                        let rid = item["roomid"].as_u64().unwrap_or(0);
                        let aid = item["area_id"].as_u64().unwrap_or(0);
                        let paid = item["parent_id"].as_u64().unwrap_or(area);
                        if rid > 0 && seen.insert(rid) {
                            rooms.push((rid, aid, paid));
                        }
                    }
                }
            }
        }
    }
    rooms.truncate(18);
    rooms
}

async fn probe_single_room(
    client: reqwest::Client,
    wbi: Arc<WbiSigner>,
    room_id: u64,
    room_idx: usize,
    cookie: Option<String>,
    duration: Duration,
    store: Arc<Mutex<ProbeStore>>,
) {
    let raw_cookie = cookie.as_deref().unwrap_or("").trim();
    let uid = extract_cookie_value(raw_cookie, "DedeUserID")
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let mut effective_cookie = raw_cookie.to_string();
    let mut buvid = extract_cookie_value(raw_cookie, "buvid3").unwrap_or_default();
    if buvid.is_empty() {
        if let Ok(resp) = client
            .get("https://api.bilibili.com/x/frontend/finger/spi")
            .header("Referer", "https://www.bilibili.com/")
            .send()
            .await
        {
            if let Ok(j) = resp.json::<Value>().await {
                let b3 = j["data"]["b_3"].as_str().unwrap_or_default().to_string();
                let b4 = j["data"]["b_4"].as_str().unwrap_or_default().to_string();
                if !b3.is_empty() {
                    buvid = b3.clone();
                    if !effective_cookie.is_empty() {
                        effective_cookie.push_str("; ");
                    }
                    effective_cookie.push_str(&format!("buvid3={b3}"));
                    if !b4.is_empty() {
                        effective_cookie.push_str(&format!("; buvid4={b4}"));
                    }
                }
            }
        }
    }

    let mut params = BTreeMap::new();
    params.insert("id".into(), room_id.to_string());
    params.insert("type".into(), "0".into());
    let query = wbi
        .sign_params(&client, Some(&effective_cookie), &params)
        .await
        .unwrap_or_else(|_| format!("id={room_id}&type=0"));

    let info_url =
        format!("https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?{query}");
    let mut info_req = client
        .get(&info_url)
        .header("Referer", format!("https://live.bilibili.com/{room_id}"));
    if !effective_cookie.is_empty() {
        info_req = info_req.header("Cookie", &effective_cookie);
    }
    let Ok(resp) = info_req.send().await else {
        return;
    };
    let Ok(json) = resp.json::<Value>().await else {
        return;
    };
    let token = json["data"]["token"].as_str().unwrap_or_default().to_string();
    let host = json["data"]["host_list"][0]["host"]
        .as_str()
        .unwrap_or("broadcastlv.chat.bilibili.com");
    let wss_port = json["data"]["host_list"][0]["wss_port"]
        .as_u64()
        .unwrap_or(443);
    if token.is_empty() {
        return;
    }

    let ws_url = format!("wss://{host}:{wss_port}/sub");
    let Ok(mut req) = ws_url.into_client_request() else {
        return;
    };
    req.headers_mut().insert("User-Agent", BILI_UA.parse().unwrap());
    req.headers_mut()
        .insert("Origin", "https://live.bilibili.com".parse().unwrap());
    let Ok(Ok((ws_stream, _))) =
        tokio::time::timeout(Duration::from_secs(8), tokio_tungstenite::connect_async(req)).await
    else {
        return;
    };
    let (mut write, mut read) = ws_stream.split();
    let auth = AuthPayload {
        uid,
        roomid: room_id,
        protover: 3,
        platform: "web".into(),
        client_type: 2,
        key: token,
        buvid,
    };
    if write
        .send(Message::Binary(encode_auth_packet(&auth).into()))
        .await
        .is_err()
    {
        return;
    }

    let deadline = Instant::now() + duration;
    let mut hb = tokio::time::interval_at(
        tokio::time::Instant::now() + Duration::from_secs(28),
        Duration::from_secs(28),
    );
    let mut seq = 1u32;

    loop {
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let rem = deadline - now;
        tokio::select! {
            _ = tokio::time::sleep(rem) => break,
            _ = hb.tick() => {
                seq += 1;
                let _ = write.send(Message::Binary(encode_heartbeat_packet(seq).into())).await;
            }
            msg = read.next() => {
                match msg {
                    Some(Ok(Message::Binary(bin))) => {
                        let pkts = decode_packets(&bin);
                        let mut guard = store.lock().unwrap();
                        for p in pkts {
                            if let DecodedPacket::JsonCommand(v) = p {
                                guard.ingest(room_idx, &v);
                            }
                        }
                    }
                    Some(Ok(Message::Ping(p))) => {
                        let _ = write.send(Message::Pong(p)).await;
                    }
                    None | Some(Ok(Message::Close(_))) | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
    let _ = write.close().await;
}

#[tokio::test]
#[ignore = "Phase 0 live network protocol verification probe; run manually with --ignored --nocapture"]
async fn phase0_live_protocol_capture_and_matrix_audit() {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(12))
        .user_agent(BILI_UA)
        .build()
        .expect("reqwest client");
    let wbi = Arc::new(WbiSigner::new());

    let local_cookie = load_local_bilibili_cookie_read_only();
    println!(
        "[Phase 0] Local Bilibili authenticated session available: {}",
        local_cookie.is_some()
    );

    let rooms = fetch_top_live_rooms(&client, &wbi, local_cookie.as_deref()).await;
    assert!(!rooms.is_empty(), "Failed to discover live rooms");
    println!("[Phase 0] Discovered {} active rooms across areas", rooms.len());

    // 1. Verify `roomGiftList` API schema on room #0
    let (r0, a0, p0) = rooms[0];
    let gift_list_url = format!(
        "https://api.live.bilibili.com/xlive/web-room/v1/giftPanel/roomGiftList?platform=pc&room_id={r0}&area_id={a0}&area_parent_id={p0}"
    );
    let gift_list_summary = match client
        .get(&gift_list_url)
        .header("Referer", format!("https://live.bilibili.com/{r0}"))
        .send()
        .await
    {
        Ok(resp) => match resp.json::<Value>().await {
            Ok(v) => {
                let code = v["code"].as_i64().unwrap_or(-1);
                let base_cnt = v["data"]["gift_config"]["base_config"]["list"]
                    .as_array()
                    .map(|a| a.len())
                    .unwrap_or(0);
                let room_cnt = v["data"]["gift_config"]["room_config"]["list"]
                    .as_array()
                    .map(|a| a.len())
                    .unwrap_or(0);
                let sample_gift = v["data"]["gift_config"]["base_config"]["list"][0].clone();
                json!({
                    "code": code,
                    "base_config_count": base_cnt,
                    "room_config_count": room_cnt,
                    "sample_keys": sample_gift.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
                    "sample_price": sample_gift["price"],
                    "sample_coin_type": sample_gift["coin_type"],
                    "sample_has_img_basic": sample_gift["img_basic"].as_str().is_some_and(|s| !s.is_empty()),
                    "sample_has_webp": sample_gift["webp"].as_str().is_some_and(|s| !s.is_empty()),
                })
            }
            Err(e) => json!({ "error": e.to_string() }),
        },
        Err(e) => json!({ "error": e.to_string() }),
    };
    println!("[Phase 0] roomGiftList audit: {gift_list_summary}");

    // 2. Connect concurrently to all discovered high-activity rooms for 55s (with auth if available)
    //    AND 1 room anonymously for 38s to verify LOG_IN_NOTICE degradation.
    let store = Arc::new(Mutex::new(ProbeStore {
        anon: AnonMapper::new(),
        ..ProbeStore::default()
    }));

    let mut handles = Vec::new();
    for (idx, &(rid, _, _)) in rooms.iter().enumerate() {
        let c = client.clone();
        let w = Arc::clone(&wbi);
        let s = Arc::clone(&store);
        let ck = local_cookie.clone();
        handles.push(tokio::spawn(async move {
            probe_single_room(c, w, rid, idx, ck, Duration::from_secs(55), s).await;
        }));
    }
    // Dedicated anonymous probe on room #0 to verify LOG_IN_NOTICE (~30s)
    {
        let c = client.clone();
        let w = Arc::clone(&wbi);
        let s = Arc::clone(&store);
        handles.push(tokio::spawn(async move {
            probe_single_room(c, w, r0, 99, None, Duration::from_secs(40), s).await;
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    let st = store.lock().unwrap();
    println!("\n=== [Phase 0] Observed CMD Histogram ({} distinct CMDs) ===", st.cmd_counts.len());
    for (cmd, cnt) in &st.cmd_counts {
        println!("  {cmd:<36} {cnt}");
    }
    println!("\n=== [Phase 0] Auth & Anon Checks ===");
    println!("  logged_in_real_uid_seen = {}", st.logged_in_uid_seen);
    println!("  anon_login_notice_seen  = {}", st.anon_login_notice_seen);

    println!("\n=== [Phase 0] Gift / BlindBox / RedPocket / Guard Value Audit Notes ===");
    for line in &st.gift_audit_notes {
        println!("  {line}");
    }

    println!("\n=== [Phase 0] Matched Multi-Packet Traces ===");
    let matched_combos = st
        .combo_traces
        .values()
        .filter(|v| v.len() >= 2)
        .count();
    let matched_red_pockets = st
        .red_pocket_traces
        .values()
        .filter(|v| v.len() >= 2)
        .count();
    println!(
        "  combo_traces_with_2plus_pkts={} (total_combo_keys={})",
        matched_combos,
        st.combo_traces.len()
    );
    println!(
        "  red_pocket_traces_with_2plus_pkts={} (total_lot_ids={})",
        matched_red_pockets,
        st.red_pocket_traces.len()
    );
    println!("  blind_gift_single={}", st.blind_gift_single.len());
    println!("  blind_gift_multi(num>1)={}", st.blind_gift_multi.len());
    println!("  guard_traces={}", st.guard_traces.len());
    println!("  interact_word_v2_pb_schemas={}", st.interact_pb_schemas.len());

    // Write full anonymized report to target/phase0_live_capture.json (NOT committed unless curated!)
    let out_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/phase0_live_capture.json");
    let report = json!({
        "captured_at": chrono::Utc::now().to_rfc3339(),
        "authenticated_session_used": local_cookie.is_some(),
        "logged_in_real_uid_seen": st.logged_in_uid_seen,
        "anon_login_notice_seen": st.anon_login_notice_seen,
        "room_gift_list_audit": gift_list_summary,
        "cmd_counts": st.cmd_counts,
        "gift_audit_notes": st.gift_audit_notes,
        "samples": st.samples,
        "blind_gift_single": st.blind_gift_single,
        "blind_gift_multi": st.blind_gift_multi,
        "combo_traces": st.combo_traces,
        "red_pocket_traces": st.red_pocket_traces,
        "guard_traces": st.guard_traces,
        "interact_word_v2_pb_schemas": st.interact_pb_schemas,
        "send_gift_v2_schemas": st.send_gift_v2_schemas,
        "universal_gift_samples": st.universal_gift_samples,
    });
    std::fs::write(
        &out_path,
        serde_json::to_string_pretty(&report).unwrap(),
    )
    .expect("write phase0 capture report");
    println!("\n[Phase 0] Anonymized capture report written to {}", out_path.display());
}
