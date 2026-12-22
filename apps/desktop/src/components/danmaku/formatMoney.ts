import type { BlindGiftInfo, MonetarySummary } from "../../types";

/**
 * Single-truth currency formatter for Canto Danmaku Assistant.
 *
 * HARD INVARIANT (V3.1):
 * The frontend NEVER converts raw Bilibili gold/battery units! All CNY values arrive
 * pre-verified from Rust `firefly-liveroom::money` as integer `milli_cny` (`1_000 === ¥1.00`).
 */
export function formatMilliCny(milliCny: number): string {
  const neg = milliCny < 0;
  const abs = Math.abs(Math.trunc(milliCny));
  const yuan = Math.floor(abs / 1000);
  const milliRem = abs % 1000;
  const sign = neg ? "-" : "";
  if (milliRem === 0) {
    return `${sign}¥${yuan}`;
  }
  const cents = Math.floor(milliRem / 10);
  const subCent = milliRem % 10;
  if (subCent === 0) {
    const frac = cents % 10 === 0 ? String(cents / 10) : String(cents).padStart(2, "0");
    return `${sign}¥${yuan}.${frac}`;
  }
  return `${sign}¥${yuan}.${String(milliRem).padStart(3, "0")}`;
}

export interface FormattedMoneyTag {
  label: string;
  tone: "paid" | "estimated" | "free" | "unknown";
  tooltip: string;
}

/**
 * Format a `MonetarySummary` strictly preserving the 4-state currency contract:
 * - `Paid` + `Verified` -> `¥XX.XX` (confirmed audience spend)
 * - `Paid` + `Estimated` -> `约 ¥XX.XX` (unverified / list-price estimate, never conflated with confirmed!)
 * - `Free` -> `免费` (never added to CNY totals)
 * - `Unknown` / `Unsupported` -> `未知币种` / `未支持币种` (never silently labeled Free!)
 */
export function formatMonetaryTag(money: MonetarySummary): FormattedMoneyTag {
  switch (money.currency_status) {
    case "paid": {
      if (money.confidence === "verified" && money.confirmed_spend_milli_cny != null) {
        return {
          label: formatMilliCny(money.confirmed_spend_milli_cny),
          tone: "paid",
          tooltip: "已核验观众侧支出（非主播分成后实际收益）",
        };
      }
      if (money.estimated_spend_milli_cny != null) {
        return {
          label: `约 ${formatMilliCny(money.estimated_spend_milli_cny)}`,
          tone: "estimated",
          tooltip: "估算观众侧金额（该事件单位或折后价尚未实包核验，不计入已确认总额）",
        };
      }
      if (money.listed_value_milli_cny != null) {
        return {
          label: `标价 ${formatMilliCny(money.listed_value_milli_cny)}`,
          tone: "estimated",
          tooltip: "礼物目录标价（非实付）",
        };
      }
      return {
        label: "付费礼物",
        tone: "unknown",
        tooltip: "金额字段缺失",
      };
    }
    case "free":
      return {
        label: "免费",
        tone: "free",
        tooltip: money.free_coin > 0 ? `免费/银瓜子礼物（${money.free_coin} 银瓜子）` : "免费礼物",
      };
    case "unsupported":
      return {
        label: "新币种",
        tone: "unknown",
        tooltip: "检测到未支持的新币种，已安全隔离，不计入已确认金额",
      };
    case "unknown":
    default:
      return {
        label: "未知币种",
        tone: "unknown",
        tooltip: "币种字段缺失，按安全原则不默认归为免费也不计入已确认金额",
      };
  }
}

export function formatBlindBoxDetail(blind: BlindGiftInfo): string {
  const parts: string[] = [];
  if (blind.cost_milli_cny != null) {
    parts.push(`花 ${formatMilliCny(blind.cost_milli_cny)}`);
  }
  if (blind.unboxed_value_milli_cny != null) {
    parts.push(`标价 ${formatMilliCny(blind.unboxed_value_milli_cny)}`);
  }
  if (blind.net_profit_milli_cny != null) {
    const p = blind.net_profit_milli_cny;
    if (p > 0) {
      parts.push(`赚 ${formatMilliCny(p)}`);
    } else if (p < 0) {
      parts.push(`亏 ${formatMilliCny(Math.abs(p))}`);
    } else {
      parts.push("保本");
    }
  }
  return parts.join(" · ");
}

/**
 * Build a safe `/proxy/image?url=...` URL with optional `@64w_64h_1c.webp` Bilibili CDN thumbnail
 * suffix so viewer avatars hit the 256-slot small-image cache bucket cleanly without CORS errors.
 */
export function buildChatImageProxyUrl(
  rawUrl: string | null | undefined,
  serverPort: number,
  options?: { avatarThumb?: boolean },
): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed || (!trimmed.startsWith("https://") && !trimmed.startsWith("http://"))) {
    return null;
  }
  let target = trimmed.startsWith("http://") ? `https://${trimmed.slice(7)}` : trimmed;
  if (
    options?.avatarThumb &&
    target.includes("hdslb.com") &&
    !target.includes("@") &&
    !target.includes("?")
  ) {
    target = `${target}@64w_64h_1c.webp`;
  }
  const base =
    typeof window !== "undefined" &&
    window.location.protocol.startsWith("http") &&
    window.location.host &&
    !window.location.host.endsWith("tauri.localhost") &&
    !window.location.host.endsWith("localhost:1420")
      ? window.location.origin
      : `http://127.0.0.1:${serverPort || 29580}`;
  return `${base}/proxy/image?url=${encodeURIComponent(target)}`;
}
