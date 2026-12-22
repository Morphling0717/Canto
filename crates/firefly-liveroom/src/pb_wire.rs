//! Zero-dependency pure-Rust Protobuf wire-format decoder for 2026 Bilibili live WSS payloads
//! (`INTERACT_WORD_V2`, `SEND_GIFT_V2`, and bounded unknown-PB diagnostic skeletons).
//!
//! Field numbers were verified bit-for-bit against live 2026 production Bilibili packets in Phase 0:
//! - `INTERACT_WORD_V2`: `f1=uid`, `f2=uname`, `f5=msg_type` (1=enter,2=follow,3=share),
//!   `f6=room_id`, `f7=timestamp`, `f9=fans_medal`, `f22=uinfo` (`f2.f2=face`, `f3=medal`, `f4.f1=wealth`).
//! - `SEND_GIFT_V2`: `f1=uid`, `f2=uname`, `f3=face`, `f4=name_color`, `f5=guard_level`,
//!   `f8=medal_info`, `f9=blind_gift` (`f1=config_id`, `f2=orig_id`, `f3=orig_name`, `f5=action`, `f6=orig_price`),
//!   `f10=repeated gift_item` (`f1=gift_id`, `f2=gift_name`, `f3=num`, `f5=price`, `f6=discount_price`,
//!   `f7=total_coin`, `f8=coin_type`, `f9=rnd`, `f10=ts`, `f11=super_gift_num`, `f12=batch_combo_id`,
//!   `f14=unboxed/combo_value`, `f18=action`, `f35=gift_info { f1=img_basic, f2=webp, f5=gif }`),
//!   `f13.f1=wealth_level`, `f15=uinfo`.

use crate::money::{assess_gift_money, RawGiftMoneyInput};
use crate::{FanMedal, GiftEvent, InteractAction, InteractEvent, LiveUser};
use serde::{Deserialize, Serialize};

const MAX_PB_DEPTH: usize = 6;
const MAX_PB_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Copy)]
pub enum WireField<'a> {
    Varint(u64),
    Fixed64(u64),
    Bytes(&'a [u8]),
    Fixed32(u32),
}

/// Safe, non-panicking iterator over Protobuf wire fields. Stops cleanly on truncation/corruption.
pub struct PbCursor<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> PbCursor<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn read_varint(&mut self) -> Option<u64> {
        let mut res = 0u64;
        let mut shift = 0u32;
        while self.pos < self.data.len() && shift < 64 {
            let b = self.data[self.pos];
            self.pos += 1;
            res |= ((b & 0x7f) as u64) << shift;
            if (b & 0x80) == 0 {
                return Some(res);
            }
            shift += 7;
        }
        None
    }

    pub fn next_field(&mut self) -> Option<(u32, WireField<'a>)> {
        if self.pos >= self.data.len() {
            return None;
        }
        let tag = self.read_varint()?;
        let field_num = u32::try_from(tag >> 3).ok()?;
        if field_num == 0 {
            return None;
        }
        let wire_type = (tag & 0x07) as u8;
        match wire_type {
            0 => Some((field_num, WireField::Varint(self.read_varint()?))),
            1 => {
                if self.pos + 8 > self.data.len() {
                    return None;
                }
                let v = u64::from_le_bytes(self.data[self.pos..self.pos + 8].try_into().ok()?);
                self.pos += 8;
                Some((field_num, WireField::Fixed64(v)))
            }
            2 => {
                let len = usize::try_from(self.read_varint()?).ok()?;
                if len > self.data.len().saturating_sub(self.pos) {
                    return None;
                }
                let slice = &self.data[self.pos..self.pos + len];
                self.pos += len;
                Some((field_num, WireField::Bytes(slice)))
            }
            5 => {
                if self.pos + 4 > self.data.len() {
                    return None;
                }
                let v = u32::from_le_bytes(self.data[self.pos..self.pos + 4].try_into().ok()?);
                self.pos += 4;
                Some((field_num, WireField::Fixed32(v)))
            }
            _ => None,
        }
    }
}

fn bytes_to_str(b: &[u8]) -> Option<String> {
    std::str::from_utf8(b).ok().map(|s| s.to_string())
}

fn normalize_https_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("http://") {
        Some(format!("https://{rest}"))
    } else if trimmed.starts_with("https://") {
        Some(trimmed.to_string())
    } else {
        None
    }
}

#[derive(Default)]
struct ParsedUinfo {
    uid: u64,
    name: Option<String>,
    face: Option<String>,
    name_color: Option<String>,
    wealth_level: u8,
    guard_level: u8,
    medal: Option<FanMedal>,
}

fn parse_uinfo_submsg(bytes: &[u8], room_id: u64, anchor_uid: u64) -> ParsedUinfo {
    let mut out = ParsedUinfo::default();
    let mut cur = PbCursor::new(bytes);
    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Varint(v)) => out.uid = v,
            (2, WireField::Bytes(b)) => {
                // base: f1=name, f2=face, f8=name_color_str
                let mut bc = PbCursor::new(b);
                while let Some((bf, bv)) = bc.next_field() {
                    match (bf, bv) {
                        (1, WireField::Bytes(s)) => {
                            if let Some(name) = bytes_to_str(s).filter(|x| !x.is_empty()) {
                                out.name = Some(name);
                            }
                        }
                        (2, WireField::Bytes(s)) => {
                            if let Some(url) = bytes_to_str(s).and_then(|x| normalize_https_url(&x))
                            {
                                out.face = Some(url);
                            }
                        }
                        (8, WireField::Bytes(s)) => {
                            if let Some(c) = bytes_to_str(s).filter(|x| x.starts_with('#')) {
                                out.name_color = Some(c);
                            }
                        }
                        _ => {}
                    }
                }
            }
            (3, WireField::Bytes(b)) => {
                // uinfo.medal: f1=name, f2=level, f9=is_light, f10=ruid, f11=guard_level, f12=id
                let mut mc = PbCursor::new(b);
                let mut m_name = String::new();
                let mut m_level = 0u32;
                let mut m_ruid = None;
                let mut m_light = true;
                let mut m_guard = 0u8;
                while let Some((mf, mv)) = mc.next_field() {
                    match (mf, mv) {
                        (1, WireField::Bytes(s)) => {
                            if let Some(n) = bytes_to_str(s) {
                                m_name = n;
                            }
                        }
                        (2, WireField::Varint(v)) => m_level = v as u32,
                        (9, WireField::Varint(v)) => m_light = v != 0,
                        (10, WireField::Varint(v)) if v > 0 => m_ruid = Some(v),
                        (11, WireField::Varint(v)) => m_guard = v as u8,
                        _ => {}
                    }
                }
                if m_guard > 0 && out.guard_level == 0 {
                    out.guard_level = m_guard;
                }
                if !m_name.is_empty() && m_level > 0 {
                    let is_current_room = anchor_uid > 0 && m_ruid == Some(anchor_uid);
                    out.medal = Some(FanMedal {
                        name: m_name,
                        level: m_level,
                        is_lighted: m_light,
                        is_current_room,
                        room_id: (is_current_room && room_id > 0).then_some(room_id),
                        anchor_uid: m_ruid,
                    });
                }
            }
            (4, WireField::Bytes(b)) => {
                // wealth: f1=level
                let mut wc = PbCursor::new(b);
                while let Some((wf, wv)) = wc.next_field() {
                    if wf == 1 {
                        if let WireField::Varint(v) = wv {
                            out.wealth_level = v.min(255) as u8;
                        }
                    }
                }
            }
            (6, WireField::Bytes(b)) => {
                // guard: f1=level
                let mut gc = PbCursor::new(b);
                while let Some((gf, gv)) = gc.next_field() {
                    if gf == 1 {
                        if let WireField::Varint(v) = gv {
                            out.guard_level = v.min(255) as u8;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Decode `INTERACT_WORD_V2` binary Protobuf (`data.pb`) into a normalized `InteractEvent`.
pub fn decode_interact_word_v2(
    bytes: &[u8],
    fallback_room_id: u64,
    anchor_uid: u64,
) -> Option<InteractEvent> {
    if bytes.is_empty() || bytes.len() > MAX_PB_BYTES {
        return None;
    }
    let mut cur = PbCursor::new(bytes);
    let mut uid = 0u64;
    let mut uname = String::new();
    let mut msg_type = 0u64;
    let mut room_id = fallback_room_id;
    let mut timestamp_secs = 0i64;
    let mut medal: Option<FanMedal> = None;
    let mut uinfo = ParsedUinfo::default();

    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Varint(v)) => uid = v,
            (2, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    uname = s;
                }
            }
            (5, WireField::Varint(v)) => msg_type = v,
            (6, WireField::Varint(v)) if v > 0 => room_id = v,
            (7, WireField::Varint(v)) if v > 0 => timestamp_secs = v as i64,
            (9, WireField::Bytes(b)) => {
                // fans_medal: f1=target_id, f2=medal_level, f3=medal_name, f4=anchor_roomid, f9=is_lighted, f10=guard_level
                let mut mc = PbCursor::new(b);
                let mut target_id = None;
                let mut level = 0u32;
                let mut name = String::new();
                let mut m_room_id = None;
                let mut is_lighted = true;
                while let Some((mf, mv)) = mc.next_field() {
                    match (mf, mv) {
                        (1, WireField::Varint(v)) if v > 0 => target_id = Some(v),
                        (2, WireField::Varint(v)) => level = v as u32,
                        (3, WireField::Bytes(s)) => {
                            if let Some(n) = bytes_to_str(s) {
                                name = n;
                            }
                        }
                        (4, WireField::Varint(v)) if v > 0 => m_room_id = Some(v),
                        (9, WireField::Varint(v)) => is_lighted = v != 0,
                        (10, WireField::Varint(v)) if v > 0 && uinfo.guard_level == 0 => {
                            uinfo.guard_level = v.min(255) as u8;
                        }
                        _ => {}
                    }
                }
                if !name.is_empty() && level > 0 {
                    let is_current_room = (room_id > 0 && m_room_id == Some(room_id))
                        || (anchor_uid > 0 && target_id == Some(anchor_uid));
                    medal = Some(FanMedal {
                        name,
                        level,
                        is_lighted,
                        is_current_room,
                        room_id: m_room_id,
                        anchor_uid: target_id,
                    });
                }
            }
            (22, WireField::Bytes(b)) => {
                uinfo = parse_uinfo_submsg(b, room_id, anchor_uid);
            }
            _ => {}
        }
    }

    if uid == 0 {
        uid = uinfo.uid;
    }
    if uname.is_empty() {
        uname = uinfo.name.unwrap_or_else(|| "观众".into());
    }
    let action = match msg_type {
        1 => InteractAction::Enter,
        2 => InteractAction::Follow,
        3 => InteractAction::Share,
        4 => InteractAction::SpecialFollow,
        5 => InteractAction::MutualFollow,
        _ => return None,
    };
    let is_anchor = anchor_uid > 0 && uid == anchor_uid;
    let ts_ms = if timestamp_secs > 1_000_000_000 {
        timestamp_secs.saturating_mul(1000)
    } else {
        chrono::Utc::now().timestamp_millis()
    };

    Some(InteractEvent {
        room_id,
        user: LiveUser {
            uid: uid.to_string(),
            name: uname,
            is_anchor,
            is_admin: is_anchor,
            guard_level: uinfo.guard_level,
            medal: medal.or(uinfo.medal),
            avatar_url: uinfo.face,
            wealth_level: uinfo.wealth_level,
            name_color: uinfo.name_color,
        },
        action,
        timestamp_ms: ts_ms,
    })
}

#[derive(Default)]
struct PbBlindBox {
    config_id: u64,
    original_gift_id: u64,
    original_gift_name: Option<String>,
    gift_action: Option<String>,
    original_gift_price: Option<u64>,
}

/// Decode `SEND_GIFT_V2` binary Protobuf (`data.pb`) into one or more normalized `GiftEvent`s.
pub fn decode_send_gift_v2(bytes: &[u8], room_id: u64, anchor_uid: u64) -> Vec<GiftEvent> {
    if bytes.is_empty() || bytes.len() > MAX_PB_BYTES {
        return Vec::new();
    }
    let mut cur = PbCursor::new(bytes);
    let mut uid = 0u64;
    let mut uname = String::new();
    let mut face: Option<String> = None;
    let mut name_color: Option<String> = None;
    let mut guard_level = 0u8;
    let mut wealth_level = 0u8;
    let mut medal: Option<FanMedal> = None;
    let mut uinfo = ParsedUinfo::default();
    let mut blind: Option<PbBlindBox> = None;
    let mut gift_slices: Vec<&[u8]> = Vec::new();

    while let Some((f, val)) = cur.next_field() {
        match (f, val) {
            (1, WireField::Varint(v)) => uid = v,
            (2, WireField::Bytes(b)) => {
                if let Some(s) = bytes_to_str(b) {
                    uname = s;
                }
            }
            (3, WireField::Bytes(b)) => {
                face = bytes_to_str(b).and_then(|s| normalize_https_url(&s));
            }
            (4, WireField::Bytes(b)) => {
                name_color = bytes_to_str(b).filter(|s| s.starts_with('#'));
            }
            (5, WireField::Varint(v)) => guard_level = v.min(255) as u8,
            (8, WireField::Bytes(b)) => {
                // medal_info: f1=target_id, f5=medal_level, f6=medal_name, f11=is_lighted, f12=guard_level
                let mut mc = PbCursor::new(b);
                let mut target_id = None;
                let mut level = 0u32;
                let mut name = String::new();
                let mut is_lighted = true;
                let mut m_guard = 0u8;
                while let Some((mf, mv)) = mc.next_field() {
                    match (mf, mv) {
                        (1, WireField::Varint(v)) if v > 0 => target_id = Some(v),
                        (5, WireField::Varint(v)) => level = v as u32,
                        (6, WireField::Bytes(s)) => {
                            if let Some(n) = bytes_to_str(s) {
                                name = n;
                            }
                        }
                        (11, WireField::Varint(v)) => is_lighted = v != 0,
                        (12, WireField::Varint(v)) => m_guard = v.min(255) as u8,
                        _ => {}
                    }
                }
                if m_guard > 0 && guard_level == 0 {
                    guard_level = m_guard;
                }
                if !name.is_empty() && level > 0 {
                    let is_current_room = anchor_uid > 0 && target_id == Some(anchor_uid);
                    medal = Some(FanMedal {
                        name,
                        level,
                        is_lighted,
                        is_current_room,
                        room_id: (is_current_room && room_id > 0).then_some(room_id),
                        anchor_uid: target_id,
                    });
                }
            }
            (9, WireField::Bytes(b)) => {
                // blind_gift: f1=config_id, f2=original_gift_id, f3=original_gift_name, f5=gift_action, f6=original_gift_price
                let mut bc = PbCursor::new(b);
                let mut bb = PbBlindBox::default();
                while let Some((bf, bv)) = bc.next_field() {
                    match (bf, bv) {
                        (1, WireField::Varint(v)) => bb.config_id = v,
                        (2, WireField::Varint(v)) => bb.original_gift_id = v,
                        (3, WireField::Bytes(s)) => {
                            bb.original_gift_name = bytes_to_str(s).filter(|x| !x.is_empty());
                        }
                        (5, WireField::Bytes(s)) => {
                            bb.gift_action = bytes_to_str(s).filter(|x| !x.is_empty());
                        }
                        (6, WireField::Varint(v)) if v > 0 => bb.original_gift_price = Some(v),
                        _ => {}
                    }
                }
                if bb.original_gift_id > 0 || bb.original_gift_price.is_some() {
                    blind = Some(bb);
                }
            }
            (10, WireField::Bytes(b)) => {
                gift_slices.push(b);
            }
            (13, WireField::Bytes(b)) => {
                let mut wc = PbCursor::new(b);
                while let Some((wf, wv)) = wc.next_field() {
                    if wf == 1 {
                        if let WireField::Varint(v) = wv {
                            wealth_level = v.min(255) as u8;
                        }
                    }
                }
            }
            (15, WireField::Bytes(b)) => {
                uinfo = parse_uinfo_submsg(b, room_id, anchor_uid);
            }
            _ => {}
        }
    }

    if uid == 0 {
        uid = uinfo.uid;
    }
    if uname.is_empty() {
        uname = uinfo.name.clone().unwrap_or_else(|| "观众".into());
    }
    let eff_guard = if guard_level > 0 {
        guard_level
    } else {
        uinfo.guard_level
    };
    let eff_wealth = if wealth_level > 0 {
        wealth_level
    } else {
        uinfo.wealth_level
    };
    let user = LiveUser {
        uid: uid.to_string(),
        name: uname,
        is_anchor: anchor_uid > 0 && uid == anchor_uid,
        is_admin: anchor_uid > 0 && uid == anchor_uid,
        guard_level: eff_guard,
        medal: medal.or(uinfo.medal),
        avatar_url: face.or(uinfo.face),
        wealth_level: eff_wealth,
        name_color: name_color.or(uinfo.name_color),
    };

    let mut events = Vec::with_capacity(gift_slices.len());
    for gbytes in gift_slices {
        let mut gc = PbCursor::new(gbytes);
        let mut gift_id = 0u64;
        let mut gift_name = String::new();
        let mut num = 1u32;
        let mut unit_price = 0u64;
        let mut discount_price = 0u64;
        let mut total_coin = 0u64;
        let mut coin_type: Option<String> = None;
        let mut rnd: Option<String> = None;
        let mut ts_secs = 0i64;
        let mut batch_combo_id: Option<String> = None;
        let mut f14_hint = 0u64;
        let mut action = String::from("投喂");
        let mut gift_icon: Option<String> = None;
        let mut gift_webp: Option<String> = None;

        while let Some((gf, gv)) = gc.next_field() {
            match (gf, gv) {
                (1, WireField::Varint(v)) => gift_id = v,
                (2, WireField::Bytes(s)) => {
                    if let Some(n) = bytes_to_str(s) {
                        gift_name = n;
                    }
                }
                (3, WireField::Varint(v)) if v > 0 => num = v.min(u32::MAX as u64) as u32,
                (5, WireField::Varint(v)) => unit_price = v,
                (6, WireField::Varint(v)) => discount_price = v,
                (7, WireField::Varint(v)) => total_coin = v,
                (8, WireField::Bytes(s)) => {
                    coin_type = bytes_to_str(s).filter(|x| !x.is_empty());
                }
                (9, WireField::Bytes(s)) => {
                    rnd = bytes_to_str(s).filter(|x| !x.is_empty());
                }
                (10, WireField::Varint(v)) if v > 0 => ts_secs = v as i64,
                (12, WireField::Bytes(s)) => {
                    batch_combo_id = bytes_to_str(s).filter(|x| !x.is_empty());
                }
                (14, WireField::Varint(v)) => f14_hint = v,
                (18, WireField::Bytes(s)) => {
                    if let Some(a) = bytes_to_str(s).filter(|x| !x.is_empty()) {
                        action = a;
                    }
                }
                (35, WireField::Bytes(info_b)) => {
                    // gift_info: f1=img_basic, f2=webp, f5=gif
                    let mut ic = PbCursor::new(info_b);
                    while let Some((ifd, iv)) = ic.next_field() {
                        match (ifd, iv) {
                            (1, WireField::Bytes(s)) => {
                                gift_icon = bytes_to_str(s).and_then(|u| normalize_https_url(&u));
                            }
                            (2, WireField::Bytes(s)) => {
                                gift_webp = bytes_to_str(s).and_then(|u| normalize_https_url(&u));
                            }
                            _ => {}
                        }
                    }
                }
                _ => {}
            }
        }

        if gift_name.is_empty() && gift_id == 0 {
            continue;
        }
        if gift_name.is_empty() {
            gift_name = format!("礼物 #{gift_id}");
        }

        let (money, blind_info) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: coin_type.as_deref(),
            num,
            unit_price_gold: unit_price,
            discount_price_gold: discount_price,
            total_coin,
            blind_original_unit_price_gold: blind.as_ref().and_then(|b| b.original_gift_price),
            blind_unboxed_hint_gold: (f14_hint > 0).then_some(f14_hint),
            blind_config_id: blind.as_ref().map(|b| b.config_id).unwrap_or(0),
            blind_original_gift_id: blind.as_ref().map(|b| b.original_gift_id).unwrap_or(0),
            blind_original_gift_name: blind.as_ref().and_then(|b| b.original_gift_name.clone()),
            blind_gift_action: blind.as_ref().and_then(|b| b.gift_action.clone()),
        });

        let is_paid = money.currency_status == crate::money::CurrencyStatus::Paid;
        let ts_ms = if ts_secs > 1_000_000_000 {
            ts_secs.saturating_mul(1000)
        } else {
            chrono::Utc::now().timestamp_millis()
        };

        events.push(GiftEvent {
            room_id,
            user: user.clone(),
            gift_id,
            gift_name,
            action,
            num,
            total_coin,
            is_paid,
            timestamp_ms: ts_ms,
            gift_icon: gift_icon.or(gift_webp),
            batch_combo_id,
            event_id: rnd,
            money,
            blind_gift: blind_info,
        });
    }
    events
}

/// Strictly redacted structural skeleton of an unknown Protobuf payload (zero raw value bytes!).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PbFieldSkeleton {
    pub field: u32,
    pub wire: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub byte_len: Option<usize>,
}

/// Inspect an unknown PB blob up to `max_fields` top-level entries without retaining any payload values.
pub fn inspect_unknown_pb_skeleton(
    bytes: &[u8],
    max_fields: usize,
    depth: usize,
) -> Vec<PbFieldSkeleton> {
    if depth >= MAX_PB_DEPTH || bytes.is_empty() || bytes.len() > MAX_PB_BYTES {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut cur = PbCursor::new(bytes);
    while out.len() < max_fields {
        let Some((field, val)) = cur.next_field() else {
            break;
        };
        match val {
            WireField::Varint(_) => out.push(PbFieldSkeleton {
                field,
                wire: "varint".to_string(),
                byte_len: None,
            }),
            WireField::Fixed64(_) => out.push(PbFieldSkeleton {
                field,
                wire: "fixed64".to_string(),
                byte_len: Some(8),
            }),
            WireField::Bytes(b) => out.push(PbFieldSkeleton {
                field,
                wire: "bytes".to_string(),
                byte_len: Some(b.len()),
            }),
            WireField::Fixed32(_) => out.push(PbFieldSkeleton {
                field,
                wire: "fixed32".to_string(),
                byte_len: Some(4),
            }),
        }
    }
    out
}

#[cfg(test)]
pub(crate) mod test_encode {
    pub fn push_varint(buf: &mut Vec<u8>, mut v: u64) {
        loop {
            let mut b = (v & 0x7f) as u8;
            v >>= 7;
            if v != 0 {
                b |= 0x80;
            }
            buf.push(b);
            if v == 0 {
                break;
            }
        }
    }

    pub fn field_varint(buf: &mut Vec<u8>, field: u32, val: u64) {
        push_varint(buf, (field as u64) << 3);
        push_varint(buf, val);
    }

    pub fn field_bytes(buf: &mut Vec<u8>, field: u32, data: &[u8]) {
        push_varint(buf, ((field as u64) << 3) | 2);
        push_varint(buf, data.len() as u64);
        buf.extend_from_slice(data);
    }

    pub fn field_str(buf: &mut Vec<u8>, field: u32, s: &str) {
        field_bytes(buf, field, s.as_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::test_encode::*;
    use super::*;
    use crate::money::{CurrencyStatus, PriceConfidence};

    #[test]
    fn decodes_phase0_verified_interact_word_v2_and_survives_truncation() {
        let mut uinfo_base = Vec::new();
        field_str(&mut uinfo_base, 1, "测试观众A");
        field_str(
            &mut uinfo_base,
            2,
            "http://i0.hdslb.com/bfs/face/synthetic_a.jpg",
        );

        let mut uinfo_wealth = Vec::new();
        field_varint(&mut uinfo_wealth, 1, 12);

        let mut uinfo = Vec::new();
        field_varint(&mut uinfo, 1, 100_001);
        field_bytes(&mut uinfo, 2, &uinfo_base);
        field_bytes(&mut uinfo, 4, &uinfo_wealth);

        let mut medal = Vec::new();
        field_varint(&mut medal, 1, 500_001);
        field_varint(&mut medal, 2, 23);
        field_str(&mut medal, 3, "歌匣粉");
        field_varint(&mut medal, 4, 880_001);
        field_varint(&mut medal, 9, 1);

        let mut root = Vec::new();
        field_varint(&mut root, 1, 100_001);
        field_str(&mut root, 2, "测试观众A");
        field_varint(&mut root, 5, 2); // Follow!
        field_varint(&mut root, 6, 880_001);
        field_varint(&mut root, 7, 1_797_924_233);
        field_bytes(&mut root, 9, &medal);
        field_bytes(&mut root, 22, &uinfo);

        let ev = decode_interact_word_v2(&root, 880_001, 500_001).expect("decode interact v2");
        assert_eq!(ev.action, InteractAction::Follow);
        assert_eq!(ev.user.uid, "100001");
        assert_eq!(ev.user.name, "测试观众A");
        assert_eq!(ev.user.wealth_level, 12);
        assert_eq!(
            ev.user.avatar_url.as_deref(),
            Some("https://i0.hdslb.com/bfs/face/synthetic_a.jpg")
        );
        let m = ev.user.medal.expect("medal");
        assert_eq!(m.name, "歌匣粉");
        assert_eq!(m.level, 23);
        assert!(m.is_current_room);
        assert!(m.is_lighted);

        // Truncated / malformed bytes must NEVER panic
        for cut in 0..root.len() {
            let _ = decode_interact_word_v2(&root[..cut], 880_001, 500_001);
        }
        assert!(decode_interact_word_v2(&[0xff, 0xff, 0xff, 0x07], 880_001, 0).is_none());
    }

    #[test]
    fn decodes_phase0_verified_send_gift_v2_blind_box_and_multi_items() {
        let mut blind = Vec::new();
        field_varint(&mut blind, 1, 205);
        field_varint(&mut blind, 2, 36371);
        field_str(&mut blind, 3, "星光盲盒");
        field_str(&mut blind, 5, "爆出");
        field_varint(&mut blind, 6, 25_000);

        let mut ginfo = Vec::new();
        field_str(
            &mut ginfo,
            1,
            "https://s1.hdslb.com/bfs/live/synthetic_gem.png",
        );

        let mut item = Vec::new();
        field_varint(&mut item, 1, 36382);
        field_str(&mut item, 2, "晶钻");
        field_varint(&mut item, 3, 1);
        field_varint(&mut item, 5, 17_000);
        field_varint(&mut item, 6, 17_000);
        field_varint(&mut item, 7, 25_000);
        field_str(&mut item, 8, "gold");
        field_str(&mut item, 9, "4852725810391627264");
        field_varint(&mut item, 10, 1_797_924_423);
        field_str(&mut item, 12, "batch:gift:combo_id:synthetic_01");
        field_varint(&mut item, 14, 17_000);
        field_str(&mut item, 18, "投喂");
        field_bytes(&mut item, 35, &ginfo);

        let mut root = Vec::new();
        field_varint(&mut root, 1, 100_009);
        field_str(&mut root, 2, "盲盒观众");
        field_str(
            &mut root,
            3,
            "https://i0.hdslb.com/bfs/face/synthetic_9.jpg",
        );
        field_varint(&mut root, 5, 3);
        field_bytes(&mut root, 9, &blind);
        field_bytes(&mut root, 10, &item);

        let gifts = decode_send_gift_v2(&root, 880_001, 500_001);
        assert_eq!(gifts.len(), 1);
        let g = &gifts[0];
        assert_eq!(g.gift_id, 36382);
        assert_eq!(g.gift_name, "晶钻");
        assert_eq!(g.money.currency_status, CurrencyStatus::Paid);
        assert_eq!(g.money.confidence, PriceConfidence::Verified);
        assert_eq!(g.money.confirmed_spend_milli_cny, Some(25_000));
        assert_eq!(g.money.listed_value_milli_cny, Some(17_000));
        let bi = g.blind_gift.as_ref().expect("blind_gift");
        assert_eq!(bi.original_gift_name, "星光盲盒");
        assert_eq!(bi.net_profit_milli_cny, Some(-8_000));
        assert_eq!(
            g.gift_icon.as_deref(),
            Some("https://s1.hdslb.com/bfs/live/synthetic_gem.png")
        );

        // Truncated/garbage inputs never panic
        for cut in 0..root.len() {
            let _ = decode_send_gift_v2(&root[..cut], 880_001, 0);
        }
    }
}
