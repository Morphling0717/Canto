//! Clean-room zero-dependency Rust Protobuf wire decoder for Douyin Webcast frames.
//!
//! Layered pipeline (V2.1 §2.1):
//! `CDP Network.webSocketFrameReceived`
//!   -> check `opcode == 2` (binary) vs `opcode == 1` (text)
//!   -> Base64 decode (ONLY for binary frames)
//!   -> `PushFrame` Protobuf wire decode (capped at 1 MiB)
//!   -> bounded Gzip inflate when `headers["compress_type"] == "gzip"` (capped at 4 MiB)
//!   -> `Response` Protobuf wire decode
//!   -> per-method `Webcast*Message` decode -> `LiveRoomEvent`

use super::{normalize_douyin_https_url, DouyinGiftCatalog, DouyinGiftCatalogEntry, DouyinRoomIdentity};
use crate::money::assess_douyin_gift_money;
use crate::pb_wire::{PbCursor, WireField};
use crate::{
    DanmakuEmot, DanmakuMessage, DouyinVipTier, FanMedal, GiftEvent, InteractAction, InteractEvent,
    LikeClickEvent, LivePlatform, LiveRoomEvent, LiveRoomTelemetry, LiveUser, RoomLiveStateEvent,
    RoomStatsEvent,
};
use base64::Engine;
use flate2::read::GzDecoder;
use std::io::Read;

pub const MAX_PUSH_FRAME_BYTES: usize = 1024 * 1024; // 1 MiB
pub const MAX_DECOMPRESSED_RESPONSE_BYTES: usize = 4 * 1024 * 1024; // 4 MiB

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DouyinDecodeError {
    FrameTooLarge(usize),
    InvalidBase64(String),
    MalformedPushFrame,
    GzipDecompressFailed(String),
    DecompressedTooLarge,
    MalformedResponse,
}

#[derive(Debug, Clone, Default)]
pub struct DecodedDouyinMessageItem {
    pub raw_method: String,
    pub source_msg_id: String,
    pub internal_room_id: Option<String>,
    pub events: Vec<LiveRoomEvent>,
}

#[derive(Debug, Clone, Default)]
pub struct DecodedDouyinFrame {
    pub is_text_frame: bool,
    pub payload_type: String,
    pub log_id: u64,
    pub need_ack: bool,
    pub discovered_internal_room_id: Option<String>,
    pub items: Vec<DecodedDouyinMessageItem>,
    pub unknown_methods: Vec<String>,
}

/// Decode a CDP `Network.webSocketFrameReceived` event strictly checking `opcode` first (V2.1 §2.1).
/// - `opcode == 2`: Base64-decodes binary payload and runs the layered PushFrame -> Gzip -> Response decoder.
/// - `opcode == 1`: Returns cleanly as a text frame without attempting Base64 decoding.
/// - Other opcodes (ping/pong/close): Ignored cleanly.
pub fn decode_cdp_ws_frame(
    opcode: u8,
    payload_data: &str,
    identity: &DouyinRoomIdentity,
    slot_id: &str,
    gifts: &DouyinGiftCatalog,
    telemetry: &LiveRoomTelemetry,
) -> Result<DecodedDouyinFrame, DouyinDecodeError> {
    if opcode == 1 {
        return Ok(DecodedDouyinFrame {
            is_text_frame: true,
            ..DecodedDouyinFrame::default()
        });
    }
    if opcode != 2 || payload_data.is_empty() {
        return Ok(DecodedDouyinFrame::default());
    }
    if payload_data.len() > (MAX_PUSH_FRAME_BYTES * 4) / 3 + 16 {
        telemetry.record_douyin_push_frame_err();
        return Err(DouyinDecodeError::FrameTooLarge(payload_data.len()));
    }
    let raw = base64::engine::general_purpose::STANDARD
        .decode(payload_data.as_bytes())
        .map_err(|e| {
            telemetry.record_douyin_push_frame_err();
            DouyinDecodeError::InvalidBase64(e.to_string())
        })?;
    decode_push_frame_bytes(&raw, identity, slot_id, gifts, telemetry)
}

/// Decode raw binary `PushFrame` bytes into normalized `LiveRoomEvent`s plus diagnostic metadata.
pub fn decode_push_frame_bytes(
    raw: &[u8],
    identity: &DouyinRoomIdentity,
    slot_id: &str,
    gifts: &DouyinGiftCatalog,
    telemetry: &LiveRoomTelemetry,
) -> Result<DecodedDouyinFrame, DouyinDecodeError> {
    if raw.is_empty() {
        return Ok(DecodedDouyinFrame::default());
    }
    if raw.len() > MAX_PUSH_FRAME_BYTES {
        telemetry.record_douyin_push_frame_err();
        return Err(DouyinDecodeError::FrameTooLarge(raw.len()));
    }
    telemetry.record_rx();

    let mut log_id = 0u64;
    let mut payload_type = String::new();
    let mut payload_bytes: Option<&[u8]> = None;
    let mut is_gzip = false;
    let mut saw_any_field = false;

    let mut cur = PbCursor::new(raw);
    while let Some((f, val)) = cur.next_field() {
        saw_any_field = true;
        match (f, val) {
            (2, WireField::Varint(v)) => log_id = v,
            (5, WireField::Bytes(hb)) => {
                let (k, v) = parse_header_kv(hb);
                if k == "compress_type" && v == "gzip" {
                    is_gzip = true;
                }
            }
            (7, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    payload_type = s;
                }
            }
            (8, WireField::Bytes(b)) => payload_bytes = Some(b),
            _ => {}
        }
    }

    if !saw_any_field {
        telemetry.record_douyin_push_frame_err();
        return Err(DouyinDecodeError::MalformedPushFrame);
    }

    let mut out = DecodedDouyinFrame {
        is_text_frame: false,
        payload_type: payload_type.clone(),
        log_id,
        ..DecodedDouyinFrame::default()
    };

    if payload_type != "msg" && payload_type != "push" {
        return Ok(out);
    }
    let Some(payload) = payload_bytes else {
        return Ok(out);
    };
    if payload.is_empty() {
        return Ok(out);
    }

    let owned_decompressed: Vec<u8>;
    let response_buf: &[u8] = if is_gzip {
        owned_decompressed = inflate_gzip_bounded(payload).inspect_err(|_| {
            telemetry.record_douyin_gzip_err();
        })?;
        &owned_decompressed
    } else {
        payload
    };

    let mut saw_resp_field = false;
    let mut rcur = PbCursor::new(response_buf);
    while let Some((f, val)) = rcur.next_field() {
        saw_resp_field = true;
        match (f, val) {
            (1, WireField::Bytes(msg_bytes)) => {
                let (method, msg_payload, msg_id_num) = parse_response_message_wrapper(msg_bytes);
                if method.is_empty() {
                    continue;
                }
                let fallback_msg_id = if msg_id_num > 0 {
                    msg_id_num.to_string()
                } else {
                    String::new()
                };
                if let Some(item) = decode_webcast_message(
                    &method,
                    msg_payload,
                    &fallback_msg_id,
                    identity,
                    slot_id,
                    gifts,
                ) {
                    if out.discovered_internal_room_id.is_none() {
                        out.discovered_internal_room_id = item.internal_room_id.clone();
                    }
                    telemetry.record_parsed(item.events.len() as u64);
                    out.items.push(item);
                } else {
                    // Avoid `:` because `UnknownCmdRadar` splits Bilibili sub-command suffixes at `:`
                    let unknown_tag = format!("douyin_{method}");
                    telemetry.record_unknown(
                        &unknown_tag,
                        &serde_json::json!({
                            "platform": "douyin",
                            "method": method,
                            "payload_bytes": msg_payload.len(),
                        }),
                    );
                    out.unknown_methods.push(method);
                }
            }
            (9, WireField::Varint(v)) => out.need_ack = v != 0,
            _ => {}
        }
    }

    if !saw_resp_field && !response_buf.is_empty() {
        telemetry.record_douyin_response_err();
        return Err(DouyinDecodeError::MalformedResponse);
    }

    Ok(out)
}

fn inflate_gzip_bounded(compressed: &[u8]) -> Result<Vec<u8>, DouyinDecodeError> {
    let decoder = GzDecoder::new(compressed);
    let mut limited = decoder.take((MAX_DECOMPRESSED_RESPONSE_BYTES + 1) as u64);
    let mut out = Vec::new();
    limited
        .read_to_end(&mut out)
        .map_err(|e| DouyinDecodeError::GzipDecompressFailed(e.to_string()))?;
    if out.len() > MAX_DECOMPRESSED_RESPONSE_BYTES {
        return Err(DouyinDecodeError::DecompressedTooLarge);
    }
    Ok(out)
}

fn bytes_to_str(b: &[u8]) -> Option<String> {
    std::str::from_utf8(b).ok().map(|s| s.to_string())
}

fn parse_header_kv(bytes: &[u8]) -> (String, String) {
    let mut k = String::new();
    let mut v = String::new();
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    k = s;
                }
            }
            (2, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    v = s;
                }
            }
            _ => {}
        }
    }
    (k, v)
}

fn parse_response_message_wrapper(bytes: &[u8]) -> (String, &[u8], u64) {
    let mut method = String::new();
    let mut payload: &[u8] = &[];
    let mut msg_id = 0u64;
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    method = s;
                }
            }
            (2, WireField::Bytes(b)) => payload = b,
            (3, WireField::Varint(v)) => msg_id = v,
            _ => {}
        }
    }
    (method, payload, msg_id)
}

#[derive(Default)]
struct ParsedCommon {
    msg_id: String,
    internal_room_id: Option<String>,
    timestamp_ms: i64,
}

fn normalize_douyin_ts_ms(raw: u64) -> i64 {
    if raw == 0 {
        return chrono::Utc::now().timestamp_millis();
    }
    let val = if raw < 1_000_000_000_000 {
        raw.saturating_mul(1000)
    } else {
        raw
    };
    i64::try_from(val).unwrap_or_else(|_| chrono::Utc::now().timestamp_millis())
}

fn parse_common(bytes: &[u8]) -> ParsedCommon {
    let mut out = ParsedCommon::default();
    let mut raw_ts = 0u64;
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (2, WireField::Varint(v)) if v > 0 => out.msg_id = v.to_string(),
            (3, WireField::Varint(v)) if v > 0 => out.internal_room_id = Some(v.to_string()),
            (4, WireField::Varint(v)) => raw_ts = v,
            _ => {}
        }
    }
    out.timestamp_ms = normalize_douyin_ts_ms(raw_ts);
    out
}

#[derive(Default)]
struct ParsedImage {
    url: Option<String>,
    uri: String,
    width: u32,
    height: u32,
    image_type: i32,
    name: String,
    content_level: u32,
    alt_text: String,
    is_animated: bool,
}

fn parse_image(bytes: &[u8]) -> ParsedImage {
    let mut out = ParsedImage::default();
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Bytes(b)) => {
                if out.url.is_none() {
                    if let Some(s) = bytes_to_str(b) {
                        if s.starts_with("http://") || s.starts_with("https://") {
                            out.url = Some(normalize_douyin_https_url(&s));
                        }
                    }
                }
            }
            (2, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    out.uri = s;
                }
            }
            (3, WireField::Varint(v)) => out.height = v.min(u32::MAX as u64) as u32,
            (4, WireField::Varint(v)) => out.width = v.min(u32::MAX as u64) as u32,
            (6, WireField::Varint(v)) => out.image_type = v as i32,
            (8, WireField::Bytes(cb)) => {
                let mut ccur = PbCursor::new(cb);
                while let Some((cf, cval)) = ccur.next_field() {
                    match (cf, cval) {
                        (1, WireField::Bytes(nb)) => {
                            if let Some(s) = bytes_to_str(nb) {
                                out.name = s;
                            }
                        }
                        (3, WireField::Varint(lv)) => {
                            out.content_level = lv.min(u32::MAX as u64) as u32;
                        }
                        (4, WireField::Bytes(ab)) => {
                            if let Some(s) = bytes_to_str(ab) {
                                out.alt_text = s;
                            }
                        }
                        _ => {}
                    }
                }
            }
            (9, WireField::Varint(v)) => out.is_animated = v != 0,
            _ => {}
        }
    }
    out
}

fn parse_fans_club(bytes: &[u8]) -> Option<FanMedal> {
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        if f == 1 {
            if let WireField::Bytes(data_bytes) = val {
                let mut name = String::new();
                let mut level = 0u32;
                let mut status = 0u64;
                let mut anchor_uid = None;
                let mut dcur = PbCursor::new(data_bytes);
                while let Some((df, dval)) = dcur.next_field() {
                    match (df, dval) {
                        (1, WireField::Bytes(b)) => {
                            if let Some(s) = bytes_to_str(b) {
                                name = s;
                            }
                        }
                        (2, WireField::Varint(v)) => level = v.min(u32::MAX as u64) as u32,
                        (3, WireField::Varint(v)) => status = v,
                        (6, WireField::Varint(v)) if v > 0 => anchor_uid = Some(v),
                        _ => {}
                    }
                }
                if !name.trim().is_empty() && level > 0 {
                    // Douyin `userFansClubStatus`: 1 = active/lighted, 2 = greyed/unlighted
                    let is_lighted = status != 2;
                    return Some(FanMedal {
                        name: name.trim().to_string(),
                        level,
                        is_lighted,
                        is_current_room: true,
                        room_id: None,
                        anchor_uid,
                    });
                }
            }
        }
    }
    None
}

fn parse_pay_grade_level(bytes: &[u8]) -> u8 {
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        if f == 6 {
            if let WireField::Varint(v) = val {
                return v.min(u8::MAX as u64) as u8;
            }
        }
    }
    0
}

fn parse_douyin_user(bytes: &[u8]) -> LiveUser {
    let mut id_num = 0u64;
    let mut id_str = String::new();
    let mut nickname = String::new();
    let mut avatar_thumb: Option<String> = None;
    let mut avatar_med: Option<String> = None;
    let mut avatar_large: Option<String> = None;
    let mut wealth_level = 0u8;
    let mut medal: Option<FanMedal> = None;
    let mut douyin_vip: Option<DouyinVipTier> = None;
    let mut is_admin = false;
    let mut is_anchor = false;

    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Varint(v)) => id_num = v,
            (3, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    nickname = s;
                }
            }
            (9, WireField::Bytes(b)) => avatar_thumb = parse_image(b).url,
            (10, WireField::Bytes(b)) => avatar_med = parse_image(b).url,
            (11, WireField::Bytes(b)) => avatar_large = parse_image(b).url,
            (21, WireField::Bytes(b))
            | (61, WireField::Bytes(b))
            | (64, WireField::Bytes(b)) => {
                let img = parse_image(b);
                let url_ref = img.url.as_deref().unwrap_or(img.uri.as_str());
                // `imageType == 59` or `/subscribe_` URL marks Douyin Live Room VIP (`V` / `V年`)
                if img.image_type == 59 || url_ref.contains("/subscribe_") {
                    let tier = if url_ref.contains("yearly") {
                        DouyinVipTier::Yearly
                    } else {
                        DouyinVipTier::Monthly
                    };
                    // Yearly supersedes Monthly if both appear
                    if douyin_vip != Some(DouyinVipTier::Yearly) {
                        douyin_vip = Some(tier);
                    }
                }
                // `imageType == 7` marks Douyin FansClub medal badge (`content.name` + `content.level`)
                if medal.is_none()
                    && img.image_type == 7
                    && !img.name.trim().is_empty()
                    && img.content_level > 0
                {
                    let is_lighted = !url_ref.contains("grey")
                        && !url_ref.contains("gray")
                        && !url_ref.contains("unlight");
                    medal = Some(FanMedal {
                        name: img.name.trim().to_string(),
                        level: img.content_level,
                        is_lighted,
                        is_current_room: true,
                        room_id: None,
                        anchor_uid: None,
                    });
                }
                let alt = img.alt_text.trim();
                if alt == "房管" || alt == "管理员" || img.image_type == 4 {
                    is_admin = true;
                }
                if alt == "主播" {
                    is_anchor = true;
                    is_admin = true;
                }
            }
            (23, WireField::Bytes(b)) => wealth_level = parse_pay_grade_level(b),
            (24, WireField::Bytes(b)) | (46, WireField::Bytes(b)) => {
                if medal.is_none() {
                    medal = parse_fans_club(b);
                }
            }
            (1029, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    if !s.trim().is_empty() {
                        id_str = s.trim().to_string();
                    }
                }
            }
            _ => {}
        }
    }

    let uid = if !id_str.is_empty() {
        id_str
    } else if id_num > 0 {
        id_num.to_string()
    } else {
        "0".into()
    };

    LiveUser {
        platform: LivePlatform::Douyin,
        uid,
        name: if nickname.trim().is_empty() {
            "抖音观众".into()
        } else {
            nickname
        },
        is_anchor,
        is_admin,
        // Hard invariant: Douyin viewers NEVER impersonate Bilibili guard_level!
        guard_level: 0,
        douyin_vip,
        medal,
        avatar_url: avatar_thumb.or(avatar_med).or(avatar_large),
        wealth_level,
        name_color: None,
    }
}

#[derive(Default)]
struct ParsedRtf {
    text_rendered: String,
    emots: Vec<DanmakuEmot>,
    reply_uname: Option<String>,
    first_sticker: Option<DanmakuEmot>,
}

fn apply_douyin_rtf_pattern(pattern: &str, pieces: &[String]) -> String {
    let mut out = String::with_capacity(pattern.len() + 32);
    let mut rest = pattern;
    while let Some(open_idx) = rest.find('{') {
        out.push_str(&rest[..open_idx]);
        let after_open = &rest[open_idx + 1..];
        if let Some(close_rel) = after_open.find('}') {
            let spec = &after_open[..close_rel];
            let idx_part = spec.split(':').next().unwrap_or(spec).trim();
            if let Ok(piece_idx) = idx_part.parse::<usize>() {
                if let Some(rep) = pieces.get(piece_idx) {
                    out.push_str(rep);
                }
                rest = &after_open[close_rel + 1..];
                continue;
            }
        }
        out.push('{');
        rest = after_open;
    }
    out.push_str(rest);
    out
}

fn strip_brackets_and_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth = 0usize;
    for ch in s.chars() {
        if ch == '[' {
            depth += 1;
        } else if ch == ']' && depth > 0 {
            depth -= 1;
        } else if depth == 0 && !ch.is_whitespace() {
            out.push(ch);
        }
    }
    out
}

fn parse_rtf_text(bytes: &[u8]) -> ParsedRtf {
    let mut out = ParsedRtf::default();
    let mut cur = PbCursor::new(bytes);
    let mut emote_idx = 0usize;
    let mut default_pattern: Option<String> = None;
    let mut piece_strings: Vec<String> = Vec::new();

    while let Some((f, val)) = cur.next_field() {
        if f == 2 {
            if let WireField::Bytes(b) = val {
                default_pattern = bytes_to_str(b);
            }
            continue;
        }
        if f != 4 {
            continue;
        }
        let WireField::Bytes(piece_bytes) = val else {
            continue;
        };
        let mut pcur = PbCursor::new(piece_bytes);
        let mut str_val: Option<String> = None;
        let mut mention_name: Option<String> = None;
        let mut img_opt: Option<ParsedImage> = None;

        while let Some((pf, pval)) = pcur.next_field() {
            match (pf, pval) {
                (11, WireField::Bytes(b)) => str_val = bytes_to_str(b),
                (21, WireField::Bytes(ub)) => {
                    let mut ucur = PbCursor::new(ub);
                    while let Some((uf, uval)) = ucur.next_field() {
                        if uf == 1 {
                            if let WireField::Bytes(uinner) = uval {
                                let u = parse_douyin_user(uinner);
                                if !u.name.is_empty() {
                                    mention_name = Some(u.name);
                                }
                            }
                        }
                    }
                }
                (25, WireField::Bytes(ib)) => {
                    let mut icur = PbCursor::new(ib);
                    while let Some((ifn, ival)) = icur.next_field() {
                        if ifn == 1 {
                            if let WireField::Bytes(iinner) = ival {
                                img_opt = Some(parse_image(iinner));
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        if let Some(img) = img_opt {
            if let Some(url) = img.url {
                emote_idx += 1;
                let raw_name = if !img.name.trim().is_empty() {
                    img.name.trim().to_string()
                } else if !img.alt_text.trim().is_empty() {
                    img.alt_text.trim().to_string()
                } else {
                    format!("dy_emote_{emote_idx}")
                };
                let token = if raw_name.starts_with('[') && raw_name.ends_with(']') {
                    raw_name
                } else {
                    format!("[{raw_name}]")
                };
                let emot = DanmakuEmot {
                    token: token.clone(),
                    url: url.clone(),
                    animated_url: img.is_animated.then_some(url.clone()),
                    static_url: Some(url),
                    label: Some(token.clone()),
                    width: img.width,
                    height: img.height,
                    is_dynamic: img.is_animated,
                };
                if out.first_sticker.is_none() {
                    out.first_sticker = Some(emot.clone());
                }
                piece_strings.push(token);
                out.emots.push(emot);
                continue;
            }
        }
        if let Some(uname) = mention_name {
            if out.reply_uname.is_none() {
                out.reply_uname = Some(uname.clone());
            }
            piece_strings.push(format!("@{uname} "));
            continue;
        }
        piece_strings.push(str_val.unwrap_or_default());
    }

    if let Some(pat) = default_pattern
        .as_deref()
        .filter(|p| p.contains('{') && p.contains('}'))
    {
        let mut rendered = apply_douyin_rtf_pattern(pat, &piece_strings);
        for em in &out.emots {
            if !rendered.contains(&em.token) {
                rendered.push_str(&em.token);
            }
        }
        out.text_rendered = rendered;
    } else {
        out.text_rendered = piece_strings.concat();
    }
    out
}

#[derive(Default)]
struct ParsedGiftStruct {
    id: u64,
    name: String,
    diamond_count: u64,
    combo: bool,
    icon_url: Option<String>,
    image_url: Option<String>,
}

fn parse_gift_struct(bytes: &[u8]) -> ParsedGiftStruct {
    let mut out = ParsedGiftStruct::default();
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Bytes(b)) => out.image_url = parse_image(b).url,
            (5, WireField::Varint(v)) => out.id = v,
            (10, WireField::Varint(v)) => out.combo = v != 0,
            (12, WireField::Varint(v)) => out.diamond_count = v,
            (16, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    out.name = s;
                }
            }
            (21, WireField::Bytes(b)) => out.icon_url = parse_image(b).url,
            _ => {}
        }
    }
    out
}

fn decode_webcast_message(
    method: &str,
    payload: &[u8],
    fallback_msg_id: &str,
    identity: &DouyinRoomIdentity,
    slot_id: &str,
    gifts: &DouyinGiftCatalog,
) -> Option<DecodedDouyinMessageItem> {
    let room_code = identity.slot_room_code;
    match method {
        "WebcastChatMessage" => {
            let mut common = ParsedCommon::default();
            let mut user = LiveUser {
                platform: LivePlatform::Douyin,
                ..LiveUser::default()
            };
            let mut content = String::new();
            let mut rtf_v1: Option<ParsedRtf> = None;
            let mut rtf_v2: Option<ParsedRtf> = None;

            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Bytes(b)) => user = parse_douyin_user(b),
                    (3, WireField::Bytes(b)) => {
                        if let Some(s) = bytes_to_str(b) {
                            content = s;
                        }
                    }
                    (40, WireField::Bytes(b)) => rtf_v1 = Some(parse_rtf_text(b)),
                    (41, WireField::Bytes(b)) => rtf_v2 = Some(parse_rtf_text(b)),
                    _ => {}
                }
            }
            let rtf = rtf_v2.or(rtf_v1);
            let (final_text, emots, reply_uname) = match rtf {
                Some(r) if !r.emots.is_empty() => {
                    let content_trimmed = content.trim();
                    let content_has_all_tokens = !content_trimmed.is_empty()
                        && r.emots.iter().all(|e| content.contains(&e.token));
                    let txt = if content_has_all_tokens {
                        content
                    } else if r.text_rendered.trim().is_empty() {
                        let mut merged = content;
                        for em in &r.emots {
                            if !merged.contains(&em.token) {
                                merged.push_str(&em.token);
                            }
                        }
                        merged
                    } else {
                        // Zero-Loss guard: if `content (f3)` has typed words that `r.text_rendered`
                        // missed (e.g. RTF `pieces` only carried emoji slots without literal text),
                        // preserve `content` and append any missing synthesized emote tokens!
                        let content_plain = strip_brackets_and_ws(&content);
                        let rendered_plain = strip_brackets_and_ws(&r.text_rendered);
                        if !content_plain.is_empty() && !rendered_plain.contains(&content_plain) {
                            let mut merged = content;
                            for em in &r.emots {
                                if !merged.contains(&em.token) {
                                    merged.push_str(&em.token);
                                }
                            }
                            merged
                        } else {
                            r.text_rendered
                        }
                    };
                    (txt, r.emots, r.reply_uname)
                }
                Some(r) => (
                    if content.trim().is_empty() {
                        r.text_rendered
                    } else {
                        content
                    },
                    Vec::new(),
                    r.reply_uname,
                ),
                None => (content, Vec::new(), None),
            };
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            let dm = DanmakuMessage {
                platform: LivePlatform::Douyin,
                slot_id: slot_id.to_string(),
                room_id: room_code,
                text: final_text,
                user,
                timestamp_ms: if common.timestamp_ms > 0 {
                    common.timestamp_ms
                } else {
                    chrono::Utc::now().timestamp_millis()
                },
                msg_id: (!msg_id.is_empty()).then_some(msg_id.clone()),
                emots,
                reply_uname,
                ..DanmakuMessage::default()
            };
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events: vec![LiveRoomEvent::Danmaku(dm)],
            })
        }
        "WebcastEmojiChatMessage" => {
            let mut common = ParsedCommon::default();
            let mut user = LiveUser {
                platform: LivePlatform::Douyin,
                ..LiveUser::default()
            };
            let mut emoji_rtf: Option<ParsedRtf> = None;
            let mut default_content = String::new();

            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Bytes(b)) => user = parse_douyin_user(b),
                    (4, WireField::Bytes(b)) => emoji_rtf = Some(parse_rtf_text(b)),
                    (5, WireField::Bytes(b)) => {
                        if let Some(s) = bytes_to_str(b) {
                            default_content = s;
                        }
                    }
                    _ => {}
                }
            }
            let sticker = emoji_rtf.as_ref().and_then(|r| r.first_sticker.clone());
            let rtf_text = emoji_rtf
                .as_ref()
                .map(|r| r.text_rendered.trim())
                .unwrap_or_default();
            let fallback_txt = if !default_content.trim().is_empty() {
                default_content
            } else if !rtf_text.is_empty() {
                rtf_text.to_string()
            } else {
                sticker
                    .as_ref()
                    .map(|s| s.token.clone())
                    .unwrap_or_else(|| "[会员表情]".into())
            };
            let extra_emots = emoji_rtf
                .as_ref()
                .filter(|r| r.emots.len() > 1)
                .map(|r| r.emots.clone())
                .unwrap_or_default();
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            let dm = DanmakuMessage {
                platform: LivePlatform::Douyin,
                slot_id: slot_id.to_string(),
                room_id: room_code,
                text: fallback_txt,
                user,
                timestamp_ms: if common.timestamp_ms > 0 {
                    common.timestamp_ms
                } else {
                    chrono::Utc::now().timestamp_millis()
                },
                msg_id: (!msg_id.is_empty()).then_some(msg_id.clone()),
                emots: extra_emots,
                sticker,
                ..DanmakuMessage::default()
            };
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events: vec![LiveRoomEvent::Danmaku(dm)],
            })
        }
        "WebcastGiftMessage" => {
            let mut common = ParsedCommon::default();
            let mut gift_id = 0u64;
            let mut group_count = 0u64;
            let mut repeat_count = 0u64;
            let mut combo_count = 0u64;
            let mut repeat_end = false;
            let mut group_id = 0u64;
            let mut trace_id = String::new();
            let mut user = LiveUser {
                platform: LivePlatform::Douyin,
                ..LiveUser::default()
            };
            let mut gift_struct = ParsedGiftStruct::default();

            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Varint(v)) => gift_id = v,
                    (4, WireField::Varint(v)) => group_count = v,
                    (5, WireField::Varint(v)) => repeat_count = v,
                    (6, WireField::Varint(v)) => combo_count = v,
                    (7, WireField::Bytes(b)) => user = parse_douyin_user(b),
                    (9, WireField::Varint(v)) => repeat_end = v != 0,
                    (11, WireField::Varint(v)) => group_id = v,
                    (15, WireField::Bytes(b)) => gift_struct = parse_gift_struct(b),
                    (35, WireField::Bytes(b)) => {
                        if let Some(s) = bytes_to_str(b) {
                            trace_id = s;
                        }
                    }
                    _ => {}
                }
            }

            let resolved_gift_id = if gift_id > 0 { gift_id } else { gift_struct.id };
            // Learn into dynamic gift catalog whenever inline GiftStruct carries metadata
            if resolved_gift_id > 0 && (!gift_struct.name.is_empty() || gift_struct.diamond_count > 0)
            {
                gifts.upsert(DouyinGiftCatalogEntry {
                    gift_id: resolved_gift_id,
                    name: gift_struct.name.clone(),
                    diamond_count: gift_struct.diamond_count,
                    combo: gift_struct.combo,
                    icon_url: gift_struct
                        .icon_url
                        .clone()
                        .or_else(|| gift_struct.image_url.clone()),
                });
            }
            let cached = gifts.lookup(resolved_gift_id);
            let gift_name = if !gift_struct.name.is_empty() {
                gift_struct.name
            } else if let Some(ref c) = cached {
                if !c.name.is_empty() {
                    c.name.clone()
                } else {
                    format!("抖音礼物 #{resolved_gift_id}")
                }
            } else {
                format!("抖音礼物 #{resolved_gift_id}")
            };

            let gift_icon = gift_struct
                .icon_url
                .or(gift_struct.image_url)
                .or_else(|| cached.as_ref().and_then(|c| c.icon_url.clone()));

            let unit_diamond = if gift_struct.diamond_count > 0 {
                Some(gift_struct.diamond_count)
            } else {
                cached.as_ref().filter(|c| c.diamond_count > 0).map(|c| c.diamond_count)
            };
            let is_combo_gift = gift_struct.combo
                || cached.as_ref().is_some_and(|c| c.combo)
                || (group_id > 0 && combo_count > 0);
            let effective_count = combo_count
                .max(repeat_count)
                .max(group_count)
                .max(1)
                .min(u32::MAX as u64) as u32;

            let money = assess_douyin_gift_money(unit_diamond, effective_count as u64, false);
            let is_paid = money.currency_status == crate::CurrencyStatus::Paid;

            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            let event_id = if !trace_id.is_empty() {
                Some(trace_id)
            } else if !msg_id.is_empty() {
                Some(msg_id.clone())
            } else {
                None
            };
            // String-encoded 64-bit group_id preserves full precision across JSON/JS boundaries
            let batch_combo_id = if is_combo_gift && group_id > 0 {
                Some(format!(
                    "dy:{}:{}:{}:{}",
                    slot_id, user.uid, resolved_gift_id, group_id
                ))
            } else {
                None
            };

            let ev = GiftEvent {
                platform: LivePlatform::Douyin,
                slot_id: slot_id.to_string(),
                room_id: room_code,
                user,
                gift_id: resolved_gift_id,
                gift_name,
                action: "送出".into(),
                num: effective_count,
                total_coin: unit_diamond
                    .unwrap_or(0)
                    .saturating_mul(effective_count as u64),
                is_paid,
                timestamp_ms: if common.timestamp_ms > 0 {
                    common.timestamp_ms
                } else {
                    chrono::Utc::now().timestamp_millis()
                },
                gift_icon,
                gift_webp: None,
                official_effect_id: None,
                batch_combo_id,
                is_combo_gift,
                is_combo_end: repeat_end,
                event_id,
                money,
                blind_gift: None,
            };
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events: vec![LiveRoomEvent::Gift(ev)],
            })
        }
        "WebcastMemberMessage" => {
            let mut common = ParsedCommon::default();
            let mut user = LiveUser {
                platform: LivePlatform::Douyin,
                ..LiveUser::default()
            };
            let mut member_count = 0u64;
            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Bytes(b)) => user = parse_douyin_user(b),
                    (3, WireField::Varint(v)) => member_count = v,
                    _ => {}
                }
            }
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            let mut events = vec![LiveRoomEvent::Interact(InteractEvent {
                platform: LivePlatform::Douyin,
                slot_id: slot_id.to_string(),
                room_id: room_code,
                user,
                action: InteractAction::Enter,
                timestamp_ms: if common.timestamp_ms > 0 {
                    common.timestamp_ms
                } else {
                    chrono::Utc::now().timestamp_millis()
                },
            })];
            if member_count > 0 {
                events.push(LiveRoomEvent::RoomStats(RoomStatsEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    online_rank_count: Some(member_count),
                    watched_count: None,
                    watched_text: None,
                    like_total: None,
                }));
            }
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events,
            })
        }
        "WebcastLikeMessage" => {
            let mut common = ParsedCommon::default();
            let mut count = 1u64;
            let mut total = 0u64;
            let mut user = LiveUser {
                platform: LivePlatform::Douyin,
                ..LiveUser::default()
            };
            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Varint(v)) if v > 0 => count = v,
                    (3, WireField::Varint(v)) => total = v,
                    (5, WireField::Bytes(b)) => user = parse_douyin_user(b),
                    _ => {}
                }
            }
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            let mut events = vec![LiveRoomEvent::LikeClick(LikeClickEvent {
                platform: LivePlatform::Douyin,
                slot_id: slot_id.to_string(),
                room_id: room_code,
                user,
                like_text: if count > 1 {
                    format!("为主播点赞 ×{count}")
                } else {
                    "为主播点赞".into()
                },
                timestamp_ms: if common.timestamp_ms > 0 {
                    common.timestamp_ms
                } else {
                    chrono::Utc::now().timestamp_millis()
                },
            })];
            if total > 0 {
                events.push(LiveRoomEvent::RoomStats(RoomStatsEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    online_rank_count: None,
                    watched_count: None,
                    watched_text: None,
                    like_total: Some(total),
                }));
            }
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events,
            })
        }
        "WebcastSocialMessage" => {
            let mut common = ParsedCommon::default();
            let mut user = LiveUser {
                platform: LivePlatform::Douyin,
                ..LiveUser::default()
            };
            let mut action_code = 1u64;
            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Bytes(b)) => user = parse_douyin_user(b),
                    (4, WireField::Varint(v)) => action_code = v,
                    _ => {}
                }
            }
            let action = match action_code {
                3 => InteractAction::Share,
                _ => InteractAction::Follow,
            };
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events: vec![LiveRoomEvent::Interact(InteractEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    user,
                    action,
                    timestamp_ms: if common.timestamp_ms > 0 {
                        common.timestamp_ms
                    } else {
                        chrono::Utc::now().timestamp_millis()
                    },
                })],
            })
        }
        "WebcastRoomUserSeqMessage" => {
            let mut common = ParsedCommon::default();
            let mut online = None;
            let mut watched = None;
            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (3, WireField::Varint(v)) => online = Some(v),
                    (7, WireField::Varint(v)) => watched = Some(v),
                    _ => {}
                }
            }
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events: vec![LiveRoomEvent::RoomStats(RoomStatsEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    online_rank_count: online,
                    watched_count: watched,
                    watched_text: None,
                    like_total: None,
                })],
            })
        }
        "WebcastControlMessage" => {
            let mut common = ParsedCommon::default();
            let mut status = 0u64;
            let mut cur = PbCursor::new(payload);
            while let Some((f, val)) = cur.next_field() {
                match (f, val) {
                    (1, WireField::Bytes(b)) => common = parse_common(b),
                    (2, WireField::Varint(v)) => status = v,
                    _ => {}
                }
            }
            let is_live = status == 1 || status == 2;
            let msg_id = if !common.msg_id.is_empty() {
                common.msg_id
            } else {
                fallback_msg_id.to_string()
            };
            Some(DecodedDouyinMessageItem {
                raw_method: method.into(),
                source_msg_id: msg_id,
                internal_room_id: common.internal_room_id,
                events: vec![LiveRoomEvent::RoomLiveState(RoomLiveStateEvent {
                    platform: LivePlatform::Douyin,
                    slot_id: slot_id.to_string(),
                    room_id: room_code,
                    is_live,
                    title: None,
                    area_name: None,
                })],
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;

    fn pb_varint(out: &mut Vec<u8>, mut v: u64) {
        loop {
            let mut byte = (v & 0x7f) as u8;
            v >>= 7;
            if v != 0 {
                byte |= 0x80;
            }
            out.push(byte);
            if v == 0 {
                break;
            }
        }
    }

    fn pb_field_varint(out: &mut Vec<u8>, field: u32, v: u64) {
        pb_varint(out, (field as u64) << 3);
        pb_varint(out, v);
    }

    fn pb_field_bytes(out: &mut Vec<u8>, field: u32, bytes: &[u8]) {
        pb_varint(out, ((field as u64) << 3) | 2);
        pb_varint(out, bytes.len() as u64);
        out.extend_from_slice(bytes);
    }

    fn wrap_push_frame(messages: &[(&str, &[u8], u64)], gzip: bool) -> Vec<u8> {
        let mut resp = Vec::new();
        for (method, body, mid) in messages {
            let mut m = Vec::new();
            pb_field_bytes(&mut m, 1, method.as_bytes());
            pb_field_bytes(&mut m, 2, body);
            pb_field_varint(&mut m, 3, *mid);
            pb_field_bytes(&mut resp, 1, &m);
        }
        pb_field_varint(&mut resp, 9, 1); // need_ack = true

        let payload = if gzip {
            let mut enc = GzEncoder::new(Vec::new(), Compression::default());
            enc.write_all(&resp).unwrap();
            enc.finish().unwrap()
        } else {
            resp
        };

        let mut pf = Vec::new();
        pb_field_varint(&mut pf, 2, 998877); // logId
        if gzip {
            let mut hdr = Vec::new();
            pb_field_bytes(&mut hdr, 1, b"compress_type");
            pb_field_bytes(&mut hdr, 2, b"gzip");
            pb_field_bytes(&mut pf, 5, &hdr);
        }
        pb_field_bytes(&mut pf, 7, b"msg");
        pb_field_bytes(&mut pf, 8, &payload);
        pf
    }

    fn build_sample_user() -> Vec<u8> {
        let mut u = Vec::new();
        pb_field_varint(&mut u, 1, 7722836990437428002u64);
        pb_field_bytes(&mut u, 3, "星尘歌迷".as_bytes());
        pb_field_bytes(&mut u, 1029, b"7722836990437428002");

        // Avatar
        let mut av = Vec::new();
        pb_field_bytes(&mut av, 1, b"http://p3-webcast.douyinpic.com/avatar_100.webp");
        pb_field_bytes(&mut u, 9, &av);

        // Yearly VIP badge (field 61, imageType=59, yearly)
        let mut vip = Vec::new();
        pb_field_bytes(&mut vip, 1, b"https://p11-webcast.douyinpic.com/subscribe_new_yearly.png");
        pb_field_varint(&mut vip, 6, 59);
        pb_field_bytes(&mut u, 61, &vip);

        // PayGrade level 28
        let mut pg = Vec::new();
        pb_field_varint(&mut pg, 6, 28);
        pb_field_bytes(&mut u, 23, &pg);

        // FansClub lighted level 12
        let mut fcd = Vec::new();
        pb_field_bytes(&mut fcd, 1, "萤火团".as_bytes());
        pb_field_varint(&mut fcd, 2, 12);
        pb_field_varint(&mut fcd, 3, 1);
        let mut fc = Vec::new();
        pb_field_bytes(&mut fc, 1, &fcd);
        pb_field_bytes(&mut u, 24, &fc);
        u
    }

    #[test]
    fn decodes_gzip_push_frame_chat_rtf_emoji_gift_member_like_and_stats() {
        let user_pb = build_sample_user();
        let mut common_pb = Vec::new();
        pb_field_varint(&mut common_pb, 2, 7722836990437429999u64);
        pb_field_varint(&mut common_pb, 3, 7722836990437428002u64);
        pb_field_varint(&mut common_pb, 4, 1798114371);

        // 1. WebcastChatMessage with rtfContentV2 (text + emote)
        let mut chat = Vec::new();
        pb_field_bytes(&mut chat, 1, &common_pb);
        pb_field_bytes(&mut chat, 2, &user_pb);
        pb_field_bytes(&mut chat, 3, "点歌 夜に駆ける".as_bytes());
        let mut p1 = Vec::new();
        pb_field_bytes(&mut p1, 11, "点歌 夜に駆ける ".as_bytes());
        let mut em_img = Vec::new();
        pb_field_bytes(&mut em_img, 1, b"https://p11-webcast.douyinpic.com/emote_star.webp");
        pb_field_varint(&mut em_img, 3, 64);
        pb_field_varint(&mut em_img, 4, 64);
        let mut em_content = Vec::new();
        pb_field_bytes(&mut em_content, 1, "星星眼".as_bytes());
        pb_field_bytes(&mut em_img, 8, &em_content);
        pb_field_varint(&mut em_img, 9, 1); // isAnimated
        let mut p2_img_wrap = Vec::new();
        pb_field_bytes(&mut p2_img_wrap, 1, &em_img);
        let mut p2 = Vec::new();
        pb_field_bytes(&mut p2, 25, &p2_img_wrap);
        let mut rtf = Vec::new();
        pb_field_bytes(&mut rtf, 4, &p1);
        pb_field_bytes(&mut rtf, 4, &p2);
        pb_field_bytes(&mut chat, 41, &rtf);

        // 2. WebcastGiftMessage (combo 5x 小心心, 1 diamond each)
        let mut gs = Vec::new();
        pb_field_varint(&mut gs, 5, 463);
        pb_field_varint(&mut gs, 10, 1); // combo=true
        pb_field_varint(&mut gs, 12, 1); // diamond_count=1
        pb_field_bytes(&mut gs, 16, "小心心".as_bytes());
        let mut g_icon = Vec::new();
        pb_field_bytes(&mut g_icon, 1, b"https://p11-webcast.douyinpic.com/heart.png");
        pb_field_bytes(&mut gs, 21, &g_icon);
        let mut gift = Vec::new();
        pb_field_bytes(&mut gift, 1, &common_pb);
        pb_field_varint(&mut gift, 2, 463);
        pb_field_varint(&mut gift, 6, 5); // comboCount=5
        pb_field_bytes(&mut gift, 7, &user_pb);
        pb_field_varint(&mut gift, 9, 1); // repeatEnd=1
        pb_field_varint(&mut gift, 11, 888999777666555444u64); // 64-bit groupId
        pb_field_bytes(&mut gift, 15, &gs);

        // 3. WebcastRoomUserSeqMessage
        let mut seq = Vec::new();
        pb_field_bytes(&mut seq, 1, &common_pb);
        pb_field_varint(&mut seq, 3, 420);
        pb_field_varint(&mut seq, 7, 12800);

        // 4. Unknown method -> radar
        let frame = wrap_push_frame(
            &[
                ("WebcastChatMessage", &chat, 7722836990437429999u64),
                ("WebcastGiftMessage", &gift, 7722836990437430001u64),
                ("WebcastRoomUserSeqMessage", &seq, 7722836990437430002u64),
                ("WebcastFutureActivityMessage", b"\x08\x01", 100),
            ],
            true,
        );
        let b64 = base64::engine::general_purpose::STANDARD.encode(&frame);
        let ident = DouyinRoomIdentity::from_web_rid("88481234567", "88481234567");
        let catalog = DouyinGiftCatalog::new();
        let tele = LiveRoomTelemetry::new();

        // Opcode 1 (text) MUST NOT attempt base64 decode
        let txt_res = decode_cdp_ws_frame(1, "{\"hello\":1}", &ident, "dy_1", &catalog, &tele).unwrap();
        assert!(txt_res.is_text_frame);
        assert!(txt_res.items.is_empty());

        // Opcode 2 (binary) decodes full layered frame
        let res = decode_cdp_ws_frame(2, &b64, &ident, "dy_1", &catalog, &tele).unwrap();
        assert!(res.need_ack);
        assert_eq!(res.discovered_internal_room_id.as_deref(), Some("7722836990437428002"));
        assert_eq!(res.items.len(), 3);
        assert_eq!(res.unknown_methods, vec!["WebcastFutureActivityMessage"]);

        // Inspect decoded chat
        match &res.items[0].events[0] {
            LiveRoomEvent::Danmaku(dm) => {
                assert_eq!(dm.platform, LivePlatform::Douyin);
                assert_eq!(dm.user.uid, "7722836990437428002");
                assert_eq!(dm.user.guard_level, 0);
                assert_eq!(dm.user.douyin_vip, Some(DouyinVipTier::Yearly));
                assert_eq!(dm.user.wealth_level, 28);
                assert_eq!(dm.user.medal.as_ref().unwrap().name, "萤火团");
                assert_eq!(dm.emots.len(), 1);
                assert_eq!(dm.emots[0].token, "[星星眼]");
                assert!(dm.emots[0].is_dynamic);
                assert_eq!(dm.msg_id.as_deref(), Some("7722836990437429999"));
            }
            other => panic!("expected Danmaku, got {other:?}"),
        }

        // Inspect decoded gift
        match &res.items[1].events[0] {
            LiveRoomEvent::Gift(g) => {
                assert_eq!(g.platform, LivePlatform::Douyin);
                assert_eq!(g.gift_name, "小心心");
                assert_eq!(g.num, 5);
                assert!(g.is_combo_gift);
                assert!(g.is_combo_end);
                assert_eq!(g.money.raw_unit.as_deref(), Some("diamond"));
                assert_eq!(g.money.raw_amount, Some(5));
                assert_eq!(g.money.confirmed_spend_milli_cny, None);
                assert_eq!(g.money.estimated_spend_milli_cny, Some(500));
                assert_eq!(
                    g.batch_combo_id.as_deref(),
                    Some("dy:dy_1:7722836990437428002:463:888999777666555444")
                );
            }
            other => panic!("expected Gift, got {other:?}"),
        }

        // Catalog learned inline gift automatically
        assert_eq!(catalog.lookup(463).unwrap().name, "小心心");

        // Regression: Douyin `WebcastChatMessage` whose `rtf_content` puts literal words in
        // `default_pattern (f2)` (or `content (f3)`) and ONLY puts the emoji piece in `pieces (f4)`
        // MUST NEVER lose the viewer's typed text!
        let mut img_pb = Vec::new();
        pb_field_bytes(&mut img_pb, 1, b"https://p3-webcast.douyinpic.com/img/webcast/heart.webp");
        let mut img_piece_inner = Vec::new();
        pb_field_bytes(&mut img_piece_inner, 1, &img_pb);
        let mut piece0 = Vec::new();
        pb_field_bytes(&mut piece0, 25, &img_piece_inner);

        let mut rtf_template = Vec::new();
        pb_field_bytes(&mut rtf_template, 2, "早上好 {0:image} 好听".as_bytes());
        pb_field_bytes(&mut rtf_template, 4, &piece0);

        let mut chat_pb = Vec::new();
        pb_field_bytes(&mut chat_pb, 3, "早上好 好听".as_bytes());
        pb_field_bytes(&mut chat_pb, 40, &rtf_template);

        let decoded_tpl = decode_webcast_message(
            "WebcastChatMessage",
            &chat_pb,
            "msg-tpl-1",
            &ident,
            "dy_1",
            &catalog,
        )
        .unwrap();
        match &decoded_tpl.events[0] {
            LiveRoomEvent::Danmaku(dm) => {
                assert!(dm.text.contains("早上好") && dm.text.contains("好听"), "got: {}", dm.text);
                assert_eq!(dm.emots.len(), 1);
                assert!(dm.text.contains(&dm.emots[0].token));
            }
            other => panic!("expected Danmaku, got {other:?}"),
        }

        // Also test when `default_pattern (f2)` is absent and `pieces` only has the emoji while
        // `content (f3)` holds the full typed text!
        let mut rtf_no_pat = Vec::new();
        pb_field_bytes(&mut rtf_no_pat, 4, &piece0);
        let mut chat_pb2 = Vec::new();
        pb_field_bytes(&mut chat_pb2, 3, "主播晚上好".as_bytes());
        pb_field_bytes(&mut chat_pb2, 40, &rtf_no_pat);
        let decoded_nopat = decode_webcast_message(
            "WebcastChatMessage",
            &chat_pb2,
            "msg-tpl-2",
            &ident,
            "dy_1",
            &catalog,
        )
        .unwrap();
        match &decoded_nopat.events[0] {
            LiveRoomEvent::Danmaku(dm) => {
                assert!(dm.text.starts_with("主播晚上好"), "got: {}", dm.text);
                assert_eq!(dm.emots.len(), 1);
                assert!(dm.text.contains(&dm.emots[0].token));
            }
            other => panic!("expected Danmaku, got {other:?}"),
        }
    }

    #[test]
    fn rejects_gzip_decompression_bomb_cleanly() {
        // Compress 5 MiB of zeros (> 4 MiB hard cap) into tiny gzip payload
        let huge = vec![0u8; 5 * 1024 * 1024];
        let mut enc = GzEncoder::new(Vec::new(), Compression::best());
        enc.write_all(&huge).unwrap();
        let compressed = enc.finish().unwrap();

        let mut pf = Vec::new();
        let mut hdr = Vec::new();
        pb_field_bytes(&mut hdr, 1, b"compress_type");
        pb_field_bytes(&mut hdr, 2, b"gzip");
        pb_field_bytes(&mut pf, 5, &hdr);
        pb_field_bytes(&mut pf, 7, b"msg");
        pb_field_bytes(&mut pf, 8, &compressed);

        let ident = DouyinRoomIdentity::from_web_rid("123456", "123456");
        let err = decode_push_frame_bytes(
            &pf,
            &ident,
            "dy_bomb",
            &DouyinGiftCatalog::new(),
            &LiveRoomTelemetry::new(),
        )
        .unwrap_err();
        assert_eq!(err, DouyinDecodeError::DecompressedTooLarge);
    }
}
