/**
 * Production Authoritative Event & Identity Contract for Canto Danmaku Theme Renderer Platform (Phase 1).
 *
 * Architectural Invariants:
 * 1. Single authoritative 12-kind `DanmakuEventKind` aligned 1:1 with Rust `ChatFeedItemKind`.
 * 2. Strictly orthogonal identity facts (`platformRoles`, `guardLevel`, `fanMedal`, `wealthLevel`):
 *    NEVER flattened into a mutually exclusive tier enum.
 * 3. 5-state monetary display semantics (`confirmed | estimated | free | unknown | unsupported`):
 *    frontend NEVER performs unit conversions or misrepresents estimated values as confirmed.
 * 4. Pure business semantics — ZERO layout, card, or frame assumptions.
 */

export const AUTHORITATIVE_EVENT_KINDS = [
  "chat",
  "gift",
  "blind_box",
  "super_chat",
  "guard",
  "red_pocket",
  "entry_effect",
  "enter",
  "follow",
  "share",
  "like",
  "system_notice",
] as const;

export type DanmakuEventKind = (typeof AUTHORITATIVE_EVENT_KINDS)[number];

export type PlatformRole = "owner" | "moderator";
export type GuardLevel = 0 | 1 | 2 | 3; // 0=none, 3=舰长, 2=提督, 1=总督
export type LivePlatformId = "bilibili" | "douyin";
export type DouyinVipTier = "monthly" | "yearly";

export interface FanMedalFacts {
  name: string;
  level: number;
  isLighted: boolean;
  isCurrentRoom: boolean;
}

export interface UserIdentityFacts {
  platform?: LivePlatformId;
  uid?: string;
  name: string;
  avatarUrl?: string;
  nameColor?: string;
  wealthLevel?: number;
  platformRoles: readonly PlatformRole[];
  guardLevel: GuardLevel;
  douyinVip?: DouyinVipTier | null;
  fanMedal: FanMedalFacts | null;
}

export type VisualEmphasisHint = "normal" | "fan" | "captain" | "admiral" | "governor";

export function deriveVisualEmphasisHint(
  identity: UserIdentityFacts | null | undefined,
  currentRoomMedalOnly = true,
  tierStylingEnabled = true,
): VisualEmphasisHint {
  if (!identity || !tierStylingEnabled) return "normal";
  if (identity.platform !== "douyin") {
    if (identity.guardLevel === 1) return "governor";
    if (identity.guardLevel === 2) return "admiral";
    if (identity.guardLevel === 3) return "captain";
  }
  if (identity.douyinVip === "yearly") return "admiral";
  if (identity.douyinVip === "monthly") return "captain";
  const m = identity.fanMedal;
  if (m && m.name.trim().length > 0 && m.isLighted && (!currentRoomMedalOnly || m.isCurrentRoom)) {
    return "fan";
  }
  return "normal";
}

export function getGuardTitle(level: GuardLevel): string | null {
  if (level === 1) return "总督";
  if (level === 2) return "提督";
  if (level === 3) return "舰长";
  return null;
}

export function getDouyinVipTitle(vip: DouyinVipTier | null | undefined): string | null {
  if (vip === "yearly") return "V年 会员";
  if (vip === "monthly") return "V 会员";
  return null;
}

export interface IdentityPrivilegeDisplay {
  label: string;
  icon: string;
  kind: "guard" | "douyin_vip";
  tier: "governor" | "admiral" | "captain";
}

/**
 * Resolves the authentic platform-native privilege badge for a viewer.
 * HARD INVARIANT: Douyin viewers NEVER display Bilibili "舰长/提督/总督" labels.
 */
export function getIdentityPrivilegeDisplay(
  user: UserIdentityFacts | null | undefined,
): IdentityPrivilegeDisplay | null {
  if (!user) return null;
  if (user.platform === "douyin") {
    if (user.douyinVip === "yearly") {
      return { label: "V年 会员", icon: "◆", kind: "douyin_vip", tier: "admiral" };
    }
    if (user.douyinVip === "monthly") {
      return { label: "V 会员", icon: "★", kind: "douyin_vip", tier: "captain" };
    }
    return null;
  }
  if (user.guardLevel === 1) {
    return { label: "总督", icon: "♛", kind: "guard", tier: "governor" };
  }
  if (user.guardLevel === 2) {
    return { label: "提督", icon: "✧", kind: "guard", tier: "admiral" };
  }
  if (user.guardLevel === 3) {
    return { label: "舰长", icon: "❖", kind: "guard", tier: "captain" };
  }
  if (user.douyinVip === "yearly") {
    return { label: "V年 会员", icon: "◆", kind: "douyin_vip", tier: "admiral" };
  }
  if (user.douyinVip === "monthly") {
    return { label: "V 会员", icon: "★", kind: "douyin_vip", tier: "captain" };
  }
  return null;
}

export function getPlatformChipLabel(platform: LivePlatformId | undefined): "B站" | "抖音" {
  return platform === "douyin" ? "抖音" : "B站";
}

export type MonetaryDisplayStatus =
  | "confirmed"
  | "estimated"
  | "free"
  | "unknown"
  | "unsupported";

export interface MonetaryInfo {
  status: MonetaryDisplayStatus;
  /** Pre-formatted label strictly from Rust `MonetarySummary` via `formatMoney.ts` */
  displayText: string;
  amountMilliCny?: number;
  listedValueMilliCny?: number;
  freeCoin?: number;
  priceLevel?: 1 | 2 | 3 | 4 | 5;
}

export type MessageSegment =
  | { type: "text"; text: string }
  | {
      type: "emot";
      token: string;
      url: string;
      fallbackUrl?: string;
      width?: number;
      height?: number;
      isDynamic?: boolean;
    };

export interface StickerAsset {
  token: string;
  url: string;
  fallbackUrl?: string;
  label?: string;
  width?: number;
  height?: number;
  isDynamic: boolean;
}

export interface ReplyTarget {
  userName: string;
  userColor?: string;
}

export interface EventSourceCapabilities {
  hasAvatar: boolean;
  hasConfirmedPrice: boolean;
  hasBlindLedger?: boolean;
  hasReplyTarget?: boolean;
  hasSticker?: boolean;
}

export interface DanmakuEventBase {
  platform?: LivePlatformId;
  eventId: string;
  seq: number;
  roomGeneration: number;
  timestampMs: number;
  user: UserIdentityFacts | null;
  sourceCapabilities: EventSourceCapabilities;
}

export interface ChatMessageEvent extends DanmakuEventBase {
  kind: "chat";
  user: UserIdentityFacts;
  text: string;
  segments: readonly MessageSegment[];
  sticker?: StickerAsset | null;
  replyTo?: ReplyTarget | null;
  textColor?: string;
}

export interface GiftItemEvent extends DanmakuEventBase {
  kind: "gift";
  user: UserIdentityFacts;
  giftId: number;
  giftName: string;
  action: string;
  num: number;
  giftIconUrl?: string;
  giftWebpUrl?: string;
  batchComboId?: string;
  comboPulseSeq: number;
  isComboSettled: boolean;
  money: MonetaryInfo;
}

export interface BlindBoxLedger {
  boxName: string;
  paidText?: string;
  unboxedValueText?: string;
  netProfitText?: string;
  isProfitPositive?: boolean;
}

export interface BlindBoxEvent extends DanmakuEventBase {
  kind: "blind_box";
  user: UserIdentityFacts;
  boxName: string;
  revealedGiftName: string;
  revealedNum: number;
  giftIconUrl?: string;
  giftWebpUrl?: string;
  money: MonetaryInfo;
  ledger?: BlindBoxLedger | null;
}

export interface SuperChatEvent extends DanmakuEventBase {
  kind: "super_chat";
  user: UserIdentityFacts;
  scId: number;
  message: string;
  durationSecs: number;
  startTimeMs: number;
  endTimeMs: number;
  platformColorHex?: string;
  money: MonetaryInfo;
}

export interface GuardEvent extends DanmakuEventBase {
  kind: "guard";
  user: UserIdentityFacts;
  guardLevel: 1 | 2 | 3;
  guardName: string;
  num: number;
  unit: string;
  toastMessage?: string;
  isAuthoritativeToast: boolean;
  money: MonetaryInfo;
}

export interface RedPocketEvent extends DanmakuEventBase {
  kind: "red_pocket";
  user: UserIdentityFacts;
  lotId: number;
  phase: "new" | "start";
  pocketName: string;
  count: number;
  durationSecs: number;
  money: MonetaryInfo;
}

export interface EntryEffectEvent extends DanmakuEventBase {
  kind: "entry_effect";
  copyWriting: string;
  privilegeLevel: GuardLevel;
}

export interface EnterRoomEvent extends DanmakuEventBase {
  kind: "enter";
  user: UserIdentityFacts;
}

export interface FollowRoomEvent extends DanmakuEventBase {
  kind: "follow";
  user: UserIdentityFacts;
  followKind: "normal" | "special" | "mutual";
}

export interface ShareRoomEvent extends DanmakuEventBase {
  kind: "share";
  user: UserIdentityFacts;
}

export interface LikeRoomEvent extends DanmakuEventBase {
  kind: "like";
  user: UserIdentityFacts;
  likeText: string;
}

export interface SystemNoticeEvent extends DanmakuEventBase {
  kind: "system_notice";
  level: "info" | "warning" | "cutoff";
  message: string;
}

export type DanmakuEvent =
  | ChatMessageEvent
  | GiftItemEvent
  | BlindBoxEvent
  | SuperChatEvent
  | GuardEvent
  | RedPocketEvent
  | EntryEffectEvent
  | EnterRoomEvent
  | FollowRoomEvent
  | ShareRoomEvent
  | LikeRoomEvent
  | SystemNoticeEvent;

export interface PinnedSuperChatItem {
  scId: number;
  eventId: string;
  user: UserIdentityFacts;
  message: string;
  money: MonetaryInfo;
  durationSecs: number;
  startTimeMs: number;
  endTimeMs: number;
  remainingSecs: number;
  progressRatio: number; // 1 -> 0
}

export interface ActivitySummary {
  kind: "enter" | "follow" | "share" | "like" | "entry_effect";
  latestUserName: string;
  text: string;
  updatedAtMs: number;
}

export interface RoomRuntimeMeta {
  roomId: number;
  isLive: boolean;
  title?: string;
  areaName?: string;
  onlineCount?: number;
  watchedText?: string;
  likeTotal?: number;
  activePlatforms?: readonly LivePlatformId[];
  bilibiliOnline?: number;
  douyinOnline?: number;
  onlineSeatTotal?: number;
}

/**
 * Formats single-platform or honest dual-platform seat-sum online count text.
 * Never claims cross-platform deduplication when both Bilibili and Douyin are connected.
 */
export function formatRoomOnlineLabel(
  roomMeta: RoomRuntimeMeta | null | undefined,
  singleFormatter?: (count: number) => string,
): string | null {
  if (!roomMeta) return null;
  const hasDualPlatform =
    (roomMeta.activePlatforms && roomMeta.activePlatforms.length >= 2) ||
    (roomMeta.bilibiliOnline != null && roomMeta.douyinOnline != null);

  if (hasDualPlatform) {
    const parts: string[] = [];
    if (roomMeta.bilibiliOnline != null) {
      parts.push(`B站 ${roomMeta.bilibiliOnline.toLocaleString()}`);
    }
    if (roomMeta.douyinOnline != null) {
      parts.push(`抖音 ${roomMeta.douyinOnline.toLocaleString()}`);
    }
    const seatTotal =
      roomMeta.onlineSeatTotal ??
      (roomMeta.bilibiliOnline != null && roomMeta.douyinOnline != null
        ? roomMeta.bilibiliOnline + roomMeta.douyinOnline
        : roomMeta.onlineCount);
    if (parts.length >= 2 && seatTotal != null) {
      return `${parts.join(" · ")} · 合计 ${seatTotal.toLocaleString()}`;
    }
    if (parts.length > 0) {
      return parts.join(" · ");
    }
    if (seatTotal != null) {
      return `双平台在线合计 ${seatTotal.toLocaleString()}`;
    }
    return null;
  }

  if (roomMeta.watchedText) return roomMeta.watchedText;
  const count = roomMeta.onlineCount ?? roomMeta.douyinOnline ?? roomMeta.bilibiliOnline;
  if (count != null && count > 0) {
    return singleFormatter ? singleFormatter(count) : `${count.toLocaleString()} 在线`;
  }
  return null;
}

export interface FloodState {
  active: boolean;
  eventsPerSec: number;
}

/**
 * Returns true when a chat message carrying a `sticker` ALSO has real accompanying typed text
 * (mixed inline emots, text alongside `[token]`, spaces/punctuation, or sentence-length text)
 * so renderers show BOTH the sticker and the typed text instead of swallowing typed words.
 */
export function hasAccompanyingTextWithSticker(
  text: string | undefined | null,
  segments: readonly MessageSegment[] | undefined | null,
  sticker: { token?: string | null; label?: string | null } | undefined | null,
): boolean {
  if (!sticker) return true;
  const trimmed = (text ?? "").trim();
  if (!trimmed) return false;
  if (segments?.some((s) => s.type === "emot")) return true;

  const matchesCandidate = (rawCand: string | undefined | null): boolean => {
    const c = (rawCand ?? "").trim();
    if (!c) return false;
    const unwrapped = c.replace(/^upower_/i, "");
    const bare = unwrapped.replace(/^\[|\]$/g, "");
    return (
      trimmed === c ||
      trimmed === unwrapped ||
      trimmed === bare ||
      trimmed === `[${bare}]`
    );
  };

  if (matchesCandidate(sticker.label) || matchesCandidate(sticker.token)) {
    return false;
  }

  // When the backend resolved the sticker's authoritative display label (e.g. `"晚安~"`, `"吃瓜"`),
  // any non-matching text is genuine viewer-typed words (even short 2-5 char unpunctuated replies).
  if (sticker.label && sticker.label.trim().length > 0) {
    return true;
  }

  if (/^\[[^[\]]+\]$/.test(trimmed)) return false;
  if (/\[[^[\]]+\]/.test(trimmed)) {
    const withoutBrackets = trimmed.replace(/\[[^[\]]+\]/g, "").trim();
    if (withoutBrackets.length > 0) return true;
  }
  if (/[\s，。！？、；：（）()~～,.!?;:]/.test(trimmed)) return true;
  if (Array.from(trimmed).length > 10) return true;
  return false;
}
