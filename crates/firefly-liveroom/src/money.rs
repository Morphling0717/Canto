//! Single Source of Truth for live-room monetary accounting (`milli_cny`: `1_000 == ¥1.00 CNY`).
//!
//! Hard invariants:
//! - Frontend / overlay / desktop / Spout / remote clients MUST NEVER perform `/ 1000` or `* 100`
//!   unit conversions themselves; they only format `MonetarySummary` produced here.
//! - Compile-time newtypes (`GoldCoins`, `Batteries`, `Yuan`) prevent unit mix-ups.
//! - Missing or unrecognized `coin_type` NEVER degrades into `CurrencyStatus::Free`.
//! - Audience spend (`confirmed_spend_milli_cny`) is strictly separated from catalog/unboxed
//!   listed value (`listed_value_milli_cny`), and NEVER misrepresented as streamer net payout.

use serde::{Deserialize, Serialize};

/// Bilibili gold coins (`金瓜子`): `1_000` gold coins == `¥1.00 CNY` (`1` gold coin == `1` milli-CNY).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GoldCoins(pub u64);

/// Bilibili batteries (`电池`): `10` batteries == `¥1.00 CNY` (`1` battery == `100` milli-CNY).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Batteries(pub u64);

/// Chinese Yuan (`元`): `1` CNY == `1_000` milli-CNY.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Yuan(pub u64);

/// Douyin raw diamonds (`钻石 / 抖币`).
///
/// Represents raw platform diamond units ONLY — NEVER streamer cash payout.
/// Any CNY reference figure derived from `DouyinDiamonds` MUST be recorded as
/// `PriceConfidence::Estimated` (`estimated_spend_milli_cny`), never `confirmed_spend_milli_cny`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DouyinDiamonds(pub u64);

/// Versioned reference pricing rule identifier for Douyin web standard recharge tier (`10 钻 ≈ ¥1.00`).
pub const DOUYIN_DIAMOND_REF_RULE: &str = "douyin_diamond_ref_v1";

impl DouyinDiamonds {
    /// Reference display valuation in milli-CNY under standard web tier (`1 钻 ≈ 100 milli-CNY`).
    #[inline]
    pub const fn reference_milli_cny(self) -> u64 {
        self.0.saturating_mul(100)
    }
}

impl GoldCoins {
    #[inline]
    pub const fn to_milli_cny(self) -> u64 {
        self.0
    }
}

impl Batteries {
    #[inline]
    pub const fn to_milli_cny(self) -> u64 {
        self.0.saturating_mul(100)
    }
}

impl Yuan {
    #[inline]
    pub const fn to_milli_cny(self) -> u64 {
        self.0.saturating_mul(1_000)
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CurrencyStatus {
    /// Verified paid currency with a confirmed conversion formula.
    Paid,
    /// Verified free currency (silver coins / free event item).
    Free,
    /// Missing currency field or insufficient evidence — MUST NOT be treated as Free.
    #[default]
    Unknown,
    /// Recognized non-empty currency string without a verified conversion rule.
    Unsupported,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PriceConfidence {
    Verified,
    Estimated,
    #[default]
    Unknown,
}

/// Audience-side monetary summary (NOT streamer post-split income).
/// All CNY amounts are exact integer milli-CNY (`1_000 == ¥1.00`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct MonetarySummary {
    /// Confirmed audience spend in milli-CNY (`Some` ONLY when `Paid` + `Verified`).
    #[serde(default)]
    pub confirmed_spend_milli_cny: Option<u64>,
    /// Estimated audience spend when evidence is partial or multi-field cross-check flags mismatch.
    #[serde(default)]
    pub estimated_spend_milli_cny: Option<u64>,
    /// Catalog or unboxed item listed value in milli-CNY (kept strictly separate from spend).
    #[serde(default)]
    pub listed_value_milli_cny: Option<u64>,
    /// Free/silver coin count when `currency_status == Free` (never added to CNY totals).
    #[serde(default)]
    pub free_coin: u64,
    #[serde(default)]
    pub currency_status: CurrencyStatus,
    #[serde(default)]
    pub confidence: PriceConfidence,
    /// Optional raw platform currency unit (e.g. `"diamond"` for Douyin gifts).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_unit: Option<String>,
    /// Optional raw platform unit quantity (e.g. total Douyin diamonds before any reference estimate).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_amount: Option<u64>,
    /// Optional versioned reference pricing rule identifier when a display estimate was computed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pricing_rule: Option<String>,
}

impl MonetarySummary {
    pub fn unknown() -> Self {
        Self::default()
    }

    pub fn free(free_coin: u64) -> Self {
        Self {
            confirmed_spend_milli_cny: None,
            estimated_spend_milli_cny: None,
            listed_value_milli_cny: None,
            free_coin,
            currency_status: CurrencyStatus::Free,
            confidence: PriceConfidence::Verified,
            raw_unit: None,
            raw_amount: None,
            pricing_rule: None,
        }
    }

    pub fn unsupported() -> Self {
        Self {
            confirmed_spend_milli_cny: None,
            estimated_spend_milli_cny: None,
            listed_value_milli_cny: None,
            free_coin: 0,
            currency_status: CurrencyStatus::Unsupported,
            confidence: PriceConfidence::Unknown,
            raw_unit: None,
            raw_amount: None,
            pricing_rule: None,
        }
    }

    /// Best displayable paid spend in milli-CNY (prefers confirmed, falls back to estimated).
    pub fn display_spend_milli_cny(&self) -> Option<u64> {
        self.confirmed_spend_milli_cny
            .or(self.estimated_spend_milli_cny)
    }
}

/// Detailed blind-box breakdown verified against 2026 live `SEND_GIFT_V2` (`f9` + `f10`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct BlindGiftInfo {
    #[serde(default)]
    pub config_id: u64,
    #[serde(default)]
    pub original_gift_id: u64,
    #[serde(default)]
    pub original_gift_name: String,
    #[serde(default)]
    pub gift_action: String,
    /// Audience spend on the blind box(es) in milli-CNY.
    #[serde(default)]
    pub cost_milli_cny: Option<u64>,
    /// Listed value of the unboxed drop item(s) in milli-CNY.
    #[serde(default)]
    pub unboxed_value_milli_cny: Option<u64>,
    /// `unboxed_value_milli_cny - cost_milli_cny` (positive = lucky gain, negative = loss).
    #[serde(default)]
    pub net_profit_milli_cny: Option<i64>,
}

/// Raw inputs extracted from `SEND_GIFT` (JSON) or `SEND_GIFT_V2` (Protobuf) or `OpenBLive`.
#[derive(Debug, Clone, Default)]
pub struct RawGiftMoneyInput<'a> {
    pub coin_type: Option<&'a str>,
    pub num: u32,
    /// Unit listed price of the gift (or unboxed gift for blind boxes), in gold coins.
    pub unit_price_gold: u64,
    /// Discounted unit price (when present and > 0), in gold coins.
    pub discount_price_gold: u64,
    /// Total coin value reported by the packet, in gold coins (for blind boxes, verified live as box spend).
    pub total_coin: u64,
    /// Optional blind box original unit price (gold coins) from `blind_gift.original_gift_price` / `f9.f6`.
    pub blind_original_unit_price_gold: Option<u64>,
    /// Optional blind box unboxed tip price (gold coins) from `blind_gift.gift_tip_price` / `f10.f14`.
    pub blind_unboxed_hint_gold: Option<u64>,
    pub blind_config_id: u64,
    pub blind_original_gift_id: u64,
    pub blind_original_gift_name: Option<String>,
    pub blind_gift_action: Option<String>,
}

/// Evaluate gift monetary summary + optional blind-box breakdown with strict 4-state currency rules.
pub fn assess_gift_money(input: &RawGiftMoneyInput<'_>) -> (MonetarySummary, Option<BlindGiftInfo>) {
    let num = input.num.max(1) as u64;
    let normalized_coin = input
        .coin_type
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    match normalized_coin.as_deref() {
        None => {
            // T01: Missing coin_type MUST be Unknown, NEVER silently treated as Free.
            (MonetarySummary::unknown(), None)
        }
        Some("silver") | Some("free") => {
            let free_val = if input.total_coin > 0 {
                input.total_coin
            } else {
                input.unit_price_gold.saturating_mul(num)
            };
            (MonetarySummary::free(free_val), None)
        }
        Some("gold") => assess_gold_gift(input, num),
        Some(other) => {
            // T02: Unrecognized currency string -> Unsupported + warn, never silently counted as Paid or Free.
            tracing::warn!(
                coin_type = other,
                total_coin = input.total_coin,
                unit_price = input.unit_price_gold,
                "Unsupported Bilibili gift coin_type encountered; excluding from confirmed spend"
            );
            (MonetarySummary::unsupported(), None)
        }
    }
}

fn assess_gold_gift(
    input: &RawGiftMoneyInput<'_>,
    num: u64,
) -> (MonetarySummary, Option<BlindGiftInfo>) {
    let is_blind = input.blind_original_unit_price_gold.is_some()
        || input
            .blind_original_gift_name
            .as_deref()
            .is_some_and(|s| !s.is_empty());

    if is_blind {
        let orig_unit = input.blind_original_unit_price_gold.unwrap_or(0);
        let expected_box_cost = GoldCoins(orig_unit.saturating_mul(num)).to_milli_cny();
        let reported_total = GoldCoins(input.total_coin).to_milli_cny();
        let unboxed_unit = if input.unit_price_gold > 0 {
            input.unit_price_gold
        } else {
            input.blind_unboxed_hint_gold.unwrap_or(0)
        };
        let unboxed_total = GoldCoins(unboxed_unit.saturating_mul(num)).to_milli_cny();

        // Phase 0 live-verified identity on SEND_GIFT_V2 #9 (`num == 1`):
        //   `f9.f6 (original_gift_price) == f10.f7 (total_coin) == 25000` (audience spend)
        //   `f10.f5 (price) == f10.f14 == 17000` (unboxed item listed value)
        // Because `num > 1` (multi-draw blind box) was NOT observed live in Phase 0, per V3.1 Row 5
        // we strictly keep `num > 1` as `Estimated` (never inflating `confirmed_spend_milli_cny`)
        // until verified on a real live multi-draw packet.
        let (confirmed_spend, estimated_spend, confidence) = if num == 1
            && reported_total > 0
            && expected_box_cost > 0
            && reported_total == expected_box_cost
        {
            (Some(reported_total), None, PriceConfidence::Verified)
        } else if num == 1 && expected_box_cost > 0 && reported_total == 0 {
            (None, Some(expected_box_cost), PriceConfidence::Estimated)
        } else if reported_total > 0 {
            if num == 1 {
                tracing::warn!(
                    num,
                    reported_total,
                    expected_box_cost,
                    unboxed_total,
                    "Single blind-gift spend fields did not match exact orig_unit; marking Estimated"
                );
            }
            (None, Some(reported_total), PriceConfidence::Estimated)
        } else if expected_box_cost > 0 {
            (None, Some(expected_box_cost), PriceConfidence::Estimated)
        } else {
            (None, None, PriceConfidence::Unknown)
        };

        let effective_cost = confirmed_spend.or(estimated_spend);
        let listed_opt = (unboxed_total > 0).then_some(unboxed_total);
        let net_profit = match (effective_cost, listed_opt) {
            (Some(cost), Some(val)) => Some(val as i64 - cost as i64),
            _ => None,
        };

        let summary = MonetarySummary {
            confirmed_spend_milli_cny: confirmed_spend,
            estimated_spend_milli_cny: estimated_spend,
            listed_value_milli_cny: listed_opt,
            free_coin: 0,
            currency_status: CurrencyStatus::Paid,
            confidence,
            ..MonetarySummary::default()
        };
        let blind = BlindGiftInfo {
            config_id: input.blind_config_id,
            original_gift_id: input.blind_original_gift_id,
            original_gift_name: input
                .blind_original_gift_name
                .clone()
                .unwrap_or_else(|| "盲盒".into()),
            gift_action: input
                .blind_gift_action
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "爆出".into()),
            cost_milli_cny: effective_cost,
            unboxed_value_milli_cny: listed_opt,
            net_profit_milli_cny: net_profit,
        };
        return (summary, Some(blind));
    }

    // Standard paid gold gift
    let listed_total = GoldCoins(input.unit_price_gold.saturating_mul(num)).to_milli_cny();
    let effective_unit = if input.discount_price_gold > 0 {
        input.discount_price_gold
    } else {
        input.unit_price_gold
    };
    let expected_spend = GoldCoins(effective_unit.saturating_mul(num)).to_milli_cny();
    let reported_total = GoldCoins(input.total_coin).to_milli_cny();

    let (confirmed_spend, estimated_spend, confidence) = if reported_total > 0 {
        // Sanity cross-check: if both `expected_spend` and `reported_total` are present and diverge
        // by >10x (not explainable by normal discounts), flag Estimated + warn instead of blind trust.
        if expected_spend > 0
            && (reported_total > expected_spend.saturating_mul(10)
                || expected_spend > reported_total.saturating_mul(10))
        {
            tracing::warn!(
                num,
                reported_total,
                expected_spend,
                unit_price = input.unit_price_gold,
                discount_price = input.discount_price_gold,
                "Gift total_coin diverged >10x from unit_price * num; marking Estimated"
            );
            (None, Some(reported_total), PriceConfidence::Estimated)
        } else {
            (Some(reported_total), None, PriceConfidence::Verified)
        }
    } else if expected_spend > 0 {
        (Some(expected_spend), None, PriceConfidence::Verified)
    } else {
        (None, None, PriceConfidence::Unknown)
    };

    let summary = MonetarySummary {
        confirmed_spend_milli_cny: confirmed_spend,
        estimated_spend_milli_cny: estimated_spend,
        listed_value_milli_cny: (listed_total > 0).then_some(listed_total),
        free_coin: 0,
        currency_status: CurrencyStatus::Paid,
        confidence,
        ..MonetarySummary::default()
    };
    (summary, None)
}

/// Evaluate Douyin gift monetary summary from raw `diamond_count` and item quantity.
///
/// Hard invariants (V2.1):
/// - Always preserves raw diamond units (`raw_unit = "diamond"`, `raw_amount = total_diamonds`).
/// - Standard web reference valuation (`10 钻 ≈ ¥1.00`, rule `douyin_diamond_ref_v1`) is ALWAYS
///   marked `PriceConfidence::Estimated` (`estimated_spend_milli_cny`), NEVER `confirmed_spend_milli_cny`,
///   and NEVER misrepresented as streamer net payout.
/// - Missing `diamond_unit` MUST return `CurrencyStatus::Unknown`, never silently `Free`.
pub fn assess_douyin_gift_money(
    diamond_unit: Option<u64>,
    count: u64,
    is_explicit_free: bool,
) -> MonetarySummary {
    let qty = count.max(1);
    match diamond_unit {
        Some(unit) if unit > 0 => {
            let total_diamonds = unit.saturating_mul(qty);
            let ref_milli = DouyinDiamonds(total_diamonds).reference_milli_cny();
            MonetarySummary {
                confirmed_spend_milli_cny: None,
                estimated_spend_milli_cny: Some(ref_milli),
                listed_value_milli_cny: Some(ref_milli),
                free_coin: 0,
                currency_status: CurrencyStatus::Paid,
                confidence: PriceConfidence::Estimated,
                raw_unit: Some("diamond".into()),
                raw_amount: Some(total_diamonds),
                pricing_rule: Some(DOUYIN_DIAMOND_REF_RULE.into()),
            }
        }
        Some(0) if is_explicit_free => MonetarySummary {
            raw_unit: Some("diamond".into()),
            raw_amount: Some(0),
            ..MonetarySummary::free(0)
        },
        _ => MonetarySummary::unknown(),
    }
}

/// Evaluate SuperChat monetary value (Phase 0 live-verified: `price` is CNY Yuan, `rate` is `1000`).
pub fn assess_super_chat_money(price_cny: u64, rate: Option<u64>) -> MonetarySummary {
    if price_cny == 0 {
        return MonetarySummary::unknown();
    }
    let milli = match rate {
        Some(1000) | None => Yuan(price_cny).to_milli_cny(),
        Some(other) if other > 0 => {
            tracing::warn!(
                price_cny,
                rate = other,
                "Unexpected SuperChat rate != 1000; marking Estimated"
            );
            return MonetarySummary {
                confirmed_spend_milli_cny: None,
                estimated_spend_milli_cny: Some(price_cny.saturating_mul(other)),
                listed_value_milli_cny: Some(price_cny.saturating_mul(other)),
                free_coin: 0,
                currency_status: CurrencyStatus::Paid,
                confidence: PriceConfidence::Estimated,
                ..MonetarySummary::default()
            };
        }
        _ => Yuan(price_cny).to_milli_cny(),
    };
    MonetarySummary {
        confirmed_spend_milli_cny: Some(milli),
        estimated_spend_milli_cny: None,
        listed_value_milli_cny: Some(milli),
        free_coin: 0,
        currency_status: CurrencyStatus::Paid,
        confidence: PriceConfidence::Verified,
        ..MonetarySummary::default()
    }
}

/// Evaluate Guard buy/renewal monetary value (Bilibili `GUARD_BUY` / `USER_TOAST_MSG` prices are gold coins).
pub fn assess_guard_money(price_gold_coins: u64, is_actual_toast_price: bool) -> MonetarySummary {
    if price_gold_coins == 0 {
        return MonetarySummary::unknown();
    }
    let milli = GoldCoins(price_gold_coins).to_milli_cny();
    if is_actual_toast_price {
        MonetarySummary {
            confirmed_spend_milli_cny: Some(milli),
            estimated_spend_milli_cny: None,
            listed_value_milli_cny: Some(milli),
            free_coin: 0,
            currency_status: CurrencyStatus::Paid,
            confidence: PriceConfidence::Verified,
            ..MonetarySummary::default()
        }
    } else {
        // `GUARD_BUY.data.price` can reflect list price (e.g. ¥198) even on discounted ¥138 renewals;
        // mark listed value accurately and keep spend as Estimated until `USER_TOAST_MSG` confirms it.
        MonetarySummary {
            confirmed_spend_milli_cny: None,
            estimated_spend_milli_cny: Some(milli),
            listed_value_milli_cny: Some(milli),
            free_coin: 0,
            currency_status: CurrencyStatus::Paid,
            confidence: PriceConfidence::Estimated,
            ..MonetarySummary::default()
        }
    }
}

/// Evaluate Popularity Red Pocket monetary value.
/// Phase 0 did not capture a live `POPULARITY_RED_POCKET_*` packet, so per V3.1 gate we NEVER
/// promote unverified red-pocket unit assumptions to `confirmed_spend_milli_cny`: we keep
/// `estimated_spend_milli_cny` (using documented battery->milli_cny `* 100` conversion when
/// `price > 0`) and `PriceConfidence::Estimated` until live-verified.
pub fn assess_red_pocket_money(
    raw_price: u64,
    total_price: Option<u64>,
    coin_type: Option<&str>,
) -> MonetarySummary {
    let ct = coin_type
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    if matches!(ct.as_deref(), Some("silver") | Some("free")) {
        return MonetarySummary::free(total_price.unwrap_or(raw_price));
    }
    if let Some(other) = ct.as_deref() {
        if other != "gold" {
            return MonetarySummary::unsupported();
        }
    }
    let base = total_price.filter(|&v| v > 0).unwrap_or(raw_price);
    if base == 0 {
        return MonetarySummary::unknown();
    }
    // Documented `POPULARITY_RED_POCKET_NEW` price unit is batteries (10 batteries = ¥1 -> * 100 milli-CNY).
    let est = Batteries(base).to_milli_cny();
    MonetarySummary {
        confirmed_spend_milli_cny: None,
        estimated_spend_milli_cny: Some(est),
        listed_value_milli_cny: Some(est),
        free_coin: 0,
        currency_status: CurrencyStatus::Paid,
        confidence: PriceConfidence::Estimated,
        ..MonetarySummary::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn t01_missing_coin_type_is_unknown_never_free() {
        let (m, blind) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: None,
            num: 1,
            unit_price_gold: 100,
            total_coin: 100,
            ..Default::default()
        });
        assert!(blind.is_none());
        assert_eq!(m.currency_status, CurrencyStatus::Unknown);
        assert_eq!(m.confidence, PriceConfidence::Unknown);
        assert_eq!(m.confirmed_spend_milli_cny, None);
        assert_eq!(m.free_coin, 0);
    }

    #[test]
    fn t02_unsupported_coin_type_never_counts_as_paid_or_free() {
        let (m, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("diamond_v9"),
            num: 2,
            unit_price_gold: 500,
            total_coin: 1000,
            ..Default::default()
        });
        assert_eq!(m.currency_status, CurrencyStatus::Unsupported);
        assert_eq!(m.confirmed_spend_milli_cny, None);
        assert_eq!(m.free_coin, 0);
    }

    #[test]
    fn silver_gift_is_free_with_zero_paid_spend() {
        let (m, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("silver"),
            num: 5,
            unit_price_gold: 100,
            total_coin: 500,
            ..Default::default()
        });
        assert_eq!(m.currency_status, CurrencyStatus::Free);
        assert_eq!(m.confirmed_spend_milli_cny, None);
        assert_eq!(m.free_coin, 500);
    }

    #[test]
    fn phase0_verified_gold_multi_and_blind_box_math() {
        // Phase 0 #8: 小花花 x10 -> unit=100, total=1000 (¥1.00)
        let (flower, blind0) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 10,
            unit_price_gold: 100,
            discount_price_gold: 100,
            total_coin: 1000,
            ..Default::default()
        });
        assert!(blind0.is_none());
        assert_eq!(flower.currency_status, CurrencyStatus::Paid);
        assert_eq!(flower.confidence, PriceConfidence::Verified);
        assert_eq!(flower.confirmed_spend_milli_cny, Some(1_000));
        assert_eq!(flower.listed_value_milli_cny, Some(1_000));

        // Phase 0 #9: Blind box (¥25 cost -> 晶钻 ¥17 listed drop, net -¥8)
        let (blind_m, blind_info) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 1,
            unit_price_gold: 17_000,
            discount_price_gold: 17_000,
            total_coin: 25_000,
            blind_original_unit_price_gold: Some(25_000),
            blind_unboxed_hint_gold: Some(17_000),
            blind_config_id: 205,
            blind_original_gift_id: 36371,
            blind_original_gift_name: Some("星光盲盒".into()),
            blind_gift_action: Some("爆出".into()),
        });
        assert_eq!(blind_m.currency_status, CurrencyStatus::Paid);
        assert_eq!(blind_m.confidence, PriceConfidence::Verified);
        assert_eq!(blind_m.confirmed_spend_milli_cny, Some(25_000));
        assert_eq!(blind_m.listed_value_milli_cny, Some(17_000));
        let bi = blind_info.expect("blind info");
        assert_eq!(bi.cost_milli_cny, Some(25_000));
        assert_eq!(bi.unboxed_value_milli_cny, Some(17_000));
        assert_eq!(bi.net_profit_milli_cny, Some(-8_000));
    }

    #[test]
    fn t06_multi_draw_blind_box_stays_estimated_until_live_verified() {
        // Unverified multi-draw (`num > 1`): stays Estimated (never inflates confirmed_spend!)
        // while still cleanly separating spend, listed value, and net profit.
        let (m_ok, b_ok) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 3,
            unit_price_gold: 30_000,
            total_coin: 75_000,
            blind_original_unit_price_gold: Some(25_000),
            blind_original_gift_name: Some("星光盲盒".into()),
            ..Default::default()
        });
        assert_eq!(m_ok.confidence, PriceConfidence::Estimated);
        assert_eq!(m_ok.confirmed_spend_milli_cny, None);
        assert_eq!(m_ok.estimated_spend_milli_cny, Some(75_000));
        assert_eq!(m_ok.listed_value_milli_cny, Some(90_000));
        assert_eq!(b_ok.unwrap().net_profit_milli_cny, Some(15_000));

        // Ambiguous multi-draw where total_coin != orig * num -> also Estimated
        let (m_est, _) = assess_gift_money(&RawGiftMoneyInput {
            coin_type: Some("gold"),
            num: 3,
            unit_price_gold: 30_000,
            total_coin: 90_000,
            blind_original_unit_price_gold: Some(25_000),
            blind_original_gift_name: Some("星光盲盒".into()),
            ..Default::default()
        });
        assert_eq!(m_est.confidence, PriceConfidence::Estimated);
        assert_eq!(m_est.confirmed_spend_milli_cny, None);
        assert_eq!(m_est.estimated_spend_milli_cny, Some(90_000));
    }

    #[test]
    fn super_chat_guard_and_red_pocket_units_are_isolated() {
        let sc = assess_super_chat_money(30, Some(1000));
        assert_eq!(sc.confirmed_spend_milli_cny, Some(30_000));
        assert_eq!(sc.confidence, PriceConfidence::Verified);

        let guard_buy = assess_guard_money(198_000, false);
        assert_eq!(guard_buy.confirmed_spend_milli_cny, None);
        assert_eq!(guard_buy.estimated_spend_milli_cny, Some(198_000));

        let guard_toast = assess_guard_money(138_000, true);
        assert_eq!(guard_toast.confirmed_spend_milli_cny, Some(138_000));
        assert_eq!(guard_toast.confidence, PriceConfidence::Verified);

        // Red pocket: 500 batteries -> estimated 50,000 milli-CNY (¥50.00), NOT confirmed until live-verified
        let rp = assess_red_pocket_money(500, None, Some("gold"));
        assert_eq!(rp.confirmed_spend_milli_cny, None);
        assert_eq!(rp.estimated_spend_milli_cny, Some(50_000));
        assert_eq!(rp.confidence, PriceConfidence::Estimated);
    }

    #[test]
    fn douyin_diamonds_preserve_raw_units_and_stay_estimated_never_confirmed() {
        // 3000 diamonds x 1 -> raw_amount=3000, estimated_spend=300_000 (约 ¥300), confirmed=None!
        let paid = assess_douyin_gift_money(Some(3000), 1, false);
        assert_eq!(paid.currency_status, CurrencyStatus::Paid);
        assert_eq!(paid.confidence, PriceConfidence::Estimated);
        assert_eq!(paid.confirmed_spend_milli_cny, None);
        assert_eq!(paid.estimated_spend_milli_cny, Some(300_000));
        assert_eq!(paid.raw_unit.as_deref(), Some("diamond"));
        assert_eq!(paid.raw_amount, Some(3000));
        assert_eq!(paid.pricing_rule.as_deref(), Some(DOUYIN_DIAMOND_REF_RULE));

        // 1 diamond (小心心) x 10 combo -> 10 diamonds -> 1_000 milli-CNY (约 ¥1.00)
        let hearts = assess_douyin_gift_money(Some(1), 10, false);
        assert_eq!(hearts.raw_amount, Some(10));
        assert_eq!(hearts.estimated_spend_milli_cny, Some(1_000));
        assert_eq!(hearts.confirmed_spend_milli_cny, None);

        // Missing diamond_unit MUST be Unknown, never Free
        let missing = assess_douyin_gift_money(None, 2, false);
        assert_eq!(missing.currency_status, CurrencyStatus::Unknown);
        assert_eq!(missing.confirmed_spend_milli_cny, None);

        // 0 diamond without explicit free flag MUST stay Unknown (could be missing catalog metadata)
        let ambiguous_zero = assess_douyin_gift_money(Some(0), 1, false);
        assert_eq!(ambiguous_zero.currency_status, CurrencyStatus::Unknown);

        // Explicit 0-diamond free item -> Free
        let free = assess_douyin_gift_money(Some(0), 1, true);
        assert_eq!(free.currency_status, CurrencyStatus::Free);
    }
}
