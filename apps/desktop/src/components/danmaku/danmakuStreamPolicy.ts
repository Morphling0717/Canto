import type {
  ChatFeedItem,
  DanmakuEnterMode,
  ResolvedDanmakuConfig,
} from "../../types";

/**
 * Matches standard Canto song/video/skip/volume/pitch danmaku commands for reactive hiding.
 * Accepts whitespace or ASCII/fullwidth colon separators (`点歌 晴天`, `点歌：晴天`) to match
 * Rust `diange.rs::split_command_head`, and NEVER matches `#1` / `#666` viewer cheer messages.
 */
const SONG_COMMAND_RE =
  /^(?:点歌|点播|点视频|点播视频|点专辑|点播专辑|点[wqkmbl]歌|点kg歌|点au歌|点伴奏|切歌|下一首|取消点歌|撤回点歌|音量调大|音量调小|大声点|小声点|音量\s*\d+|升调|降调|变调|升\d+调|降\d+调|升\d*key|降\d*key|原调|重置音调|回原调)(?:[\s:：]|$)/i;

export function isSongCommandText(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return false;
  return SONG_COMMAND_RE.test(trimmed);
}

export function isHighValueChatFeedItem(item: ChatFeedItem): boolean {
  switch (item.kind) {
    case "super_chat":
    case "guard":
    case "red_pocket":
    case "entry_effect":
      return true;
    case "gift":
      return Boolean(item.blind_gift) || item.money.currency_status !== "free";
    default:
      return false;
  }
}

function getEffectiveGiftSpendMilliCny(item: Extract<ChatFeedItem, { kind: "gift" }>): number | null {
  return (
    item.money.confirmed_spend_milli_cny ??
    item.money.estimated_spend_milli_cny ??
    item.money.listed_value_milli_cny ??
    item.blind_gift?.cost_milli_cny ??
    null
  );
}

/**
 * Reactive frontend filter enforcing ALL user filter toggles immediately on both live buffered
 * items and Darkroom demo items (including `min_gift_milli_cny`, `hide_song_commands`, and
 * `enter_mode`).
 */
export function filterDanmakuFeedItems(
  items: readonly ChatFeedItem[],
  cfg: Pick<
    ResolvedDanmakuConfig,
    | "show_gifts"
    | "show_free_gifts"
    | "show_super_chat"
    | "show_guard"
    | "show_red_pocket"
    | "show_like"
    | "enter_mode"
    | "hide_song_commands"
    | "min_gift_milli_cny"
  >,
): ChatFeedItem[] {
  return items.filter((item) => {
    if (item.kind === "danmaku") {
      if (cfg.hide_song_commands && isSongCommandText(item.text)) return false;
      return true;
    }
    if (item.kind === "gift") {
      if (!cfg.show_gifts) return false;
      const isFree = item.money.currency_status === "free" && !item.blind_gift;
      if (isFree) return cfg.show_free_gifts;
      if (cfg.min_gift_milli_cny > 0) {
        const spend = getEffectiveGiftSpendMilliCny(item);
        if (spend !== null && spend < cfg.min_gift_milli_cny) return false;
      }
      return true;
    }
    if (item.kind === "super_chat") return cfg.show_super_chat;
    if (item.kind === "guard") return cfg.show_guard;
    if (item.kind === "red_pocket") return cfg.show_red_pocket;
    if (item.kind === "like") return cfg.show_like;
    if (item.kind === "interact") {
      if (cfg.enter_mode === "off" || cfg.enter_mode === "ticker") return false;
      if (item.action === "enter" && cfg.enter_mode === "guard_only") {
        return (item.user?.guard_level ?? 0) > 0;
      }
      return true;
    }
    if (item.kind === "entry_effect") {
      return cfg.enter_mode !== "off";
    }
    return true;
  });
}

/**
 * V2.3 Priority-Protected Bounded Stream Window:
 * When the stream exceeds `maxItems`, oldest normal chat / free gifts / low-priority interactions
 * are evicted FIRST so active paid monuments (SC / Guard / Blind-Box / RedPocket / Paid Gift /
 * Guard EntryEffect) are NOT pushed off-screen in 2 seconds by chat spam.
 *
 * Reserves at most `ceil(maxItems * 0.5)` slots for protected high-value items while preserving
 * strict chronological order of surviving items.
 */
export function selectPriorityBoundedItems<T extends ChatFeedItem>(
  items: readonly T[],
  maxItems: number,
): T[] {
  const limit = Math.max(1, maxItems);
  if (items.length <= limit) return items.slice();

  const maxProtected = Math.max(1, Math.ceil(limit * 0.5));
  const protectedIndices = new Set<number>();

  // Walk newest -> oldest to protect the most recent high-value monuments up to `maxProtected`
  for (let i = items.length - 1; i >= 0 && protectedIndices.size < maxProtected; i--) {
    if (isHighValueChatFeedItem(items[i])) {
      protectedIndices.add(i);
    }
  }

  // Fill remaining slots from newest -> oldest with non-protected items
  const chosen = new Set<number>(protectedIndices);
  for (let i = items.length - 1; i >= 0 && chosen.size < limit; i--) {
    if (!chosen.has(i)) {
      chosen.add(i);
    }
  }

  // Emit in original chronological order
  const result: T[] = [];
  for (let i = 0; i < items.length; i++) {
    if (chosen.has(i)) result.push(items[i]);
  }
  return result;
}

export interface ActivityBurstBucket {
  kind: "enter" | "like" | "follow" | "share" | "entry_effect";
  latestUserName: string;
  latestText: string;
  count: number;
  windowStartMs: number;
  updatedAtMs: number;
}

/**
 * Short-window (4s) burst aggregator for room welcome & interaction ticker pills:
 * - Strictly enforces `enter_mode` (`off` hides all; `guard_only` admits ONLY guard enters &
 *   `entry_effect`; `ticker` & `all` admit all enters & interactions).
 * - Aggregates rapid bursts of same-kind normal interactions (e.g. `进房路人 等 6 人进入了直播间`)
 *   while immediately surfacing privilege `entry_effect` banners cleanly.
 */
export function doesTickerMatchEnterMode(
  item: ChatFeedItem | null | undefined,
  enterMode: DanmakuEnterMode,
): boolean {
  if (enterMode === "off" || !item) return false;
  if (item.kind === "entry_effect") return true;
  if (enterMode === "guard_only") {
    return (item.user?.guard_level ?? 0) > 0;
  }
  return true;
}

export function formatTickerItemText(item: ChatFeedItem): {
  kind: ActivityBurstBucket["kind"];
  userName: string;
  text: string;
} | null {
  if (item.kind === "entry_effect") {
    return {
      kind: "entry_effect",
      userName: item.user?.name || "贵宾",
      text: item.copy_writing.replace(/<%|%>/g, ""),
    };
  }
  if (item.kind === "interact") {
    const name = item.user?.name || "观众";
    if (item.action === "share") {
      return { kind: "share", userName: name, text: `${name} 分享了直播间` };
    }
    if (
      item.action === "follow" ||
      item.action === "special_follow" ||
      item.action === "mutual_follow"
    ) {
      return { kind: "follow", userName: name, text: `${name} 关注了主播` };
    }
    return { kind: "enter", userName: name, text: `${name} 进入了直播间` };
  }
  if (item.kind === "like") {
    const name = item.user?.name || "观众";
    return {
      kind: "like",
      userName: name,
      text: `♥ ${name} ${item.like_text || "为主播点赞了"}`,
    };
  }
  return null;
}

export function mergeActivityBurst(
  prev: ActivityBurstBucket | null,
  item: ChatFeedItem,
  nowMs: number,
  windowMs = 4000,
): ActivityBurstBucket | null {
  const formatted = formatTickerItemText(item);
  if (!formatted) return prev;
  if (formatted.kind === "entry_effect") {
    return {
      kind: "entry_effect",
      latestUserName: formatted.userName,
      latestText: formatted.text,
      count: 1,
      windowStartMs: nowMs,
      updatedAtMs: nowMs,
    };
  }
  if (
    prev &&
    prev.kind === formatted.kind &&
    nowMs - prev.windowStartMs <= windowMs
  ) {
    const nextCount = prev.count + 1;
    const suffix =
      formatted.kind === "enter"
        ? `等 ${nextCount} 人进入了直播间`
        : formatted.kind === "like"
          ? `等 ${nextCount} 人为主播点赞`
          : formatted.kind === "follow"
            ? `等 ${nextCount} 人关注了主播`
            : `等 ${nextCount} 人分享了直播间`;
    const prefix = formatted.kind === "like" ? "♥ " : "";
    return {
      kind: formatted.kind,
      latestUserName: formatted.userName,
      latestText: `${prefix}${formatted.userName} ${suffix}`,
      count: nextCount,
      windowStartMs: prev.windowStartMs,
      updatedAtMs: nowMs,
    };
  }
  return {
    kind: formatted.kind,
    latestUserName: formatted.userName,
    latestText: formatted.text,
    count: 1,
    windowStartMs: nowMs,
    updatedAtMs: nowMs,
  };
}
