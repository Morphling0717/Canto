import type {
  ActiveSuperChat,
  ChatFeedItem,
  ChatRoomRuntimeState,
  DanmakuEmot,
  LiveUser,
  MonetarySummary,
  ResolvedDanmakuConfig,
} from "../../../types";
import {
  buildChatImageProxyUrl,
  formatMilliCny,
  formatMonetaryTag,
} from "../formatMoney";
import type {
  ActivitySummary,
  BlindBoxLedger,
  DanmakuEvent,
  GuardLevel,
  MessageSegment,
  MonetaryInfo,
  PinnedSuperChatItem,
  PlatformRole,
  RoomRuntimeMeta,
  UserIdentityFacts,
} from "./eventContract";
import type { ThemeRuntimeSettings } from "./themeContract";

/**
 * Pure Presentation Adapter (Phase 1):
 * Translates Canto's authoritative Rust `/ws/chat` feed items, active SCs, ticker, room meta,
 * and `ResolvedDanmakuConfig` into the Theme Renderer Platform's semantic ViewModels.
 *
 * HARD INVARIANTS:
 * 1. NEVER performs currency unit conversions (`/ 1000` or `* 100`). All formatted labels come
 *    strictly from Rust integer `milli_cny` via `formatMonetaryTag` / `formatMilliCny`.
 * 2. NEVER flattens orthogonal user roles (`is_anchor` / `is_admin` / `guard_level` / `medal`).
 * 3. NEVER imposes layout, frame, or card assumptions onto the semantic events.
 */

function clampGuardLevel(raw: number | undefined | null): GuardLevel {
  if (raw === 1 || raw === 2 || raw === 3) return raw;
  return 0;
}

function derivePriceLevel(milliCny: number | undefined): 1 | 2 | 3 | 4 | 5 {
  if (milliCny == null || milliCny < 30_000) return 1;
  if (milliCny < 100_000) return 2;
  if (milliCny < 500_000) return 3;
  if (milliCny < 1_000_000) return 4;
  return 5;
}

export function adaptMonetarySummary(money: MonetarySummary): MonetaryInfo {
  const tag = formatMonetaryTag(money);
  const amountMilliCny =
    money.confirmed_spend_milli_cny ??
    money.estimated_spend_milli_cny ??
    money.listed_value_milli_cny ??
    undefined;

  let status: MonetaryInfo["status"];
  if (money.currency_status === "free") {
    status = "free";
  } else if (money.currency_status === "unsupported") {
    status = "unsupported";
  } else if (money.currency_status === "unknown") {
    status = "unknown";
  } else if (money.confidence === "verified" && money.confirmed_spend_milli_cny != null) {
    status = "confirmed";
  } else if (money.estimated_spend_milli_cny != null || money.listed_value_milli_cny != null) {
    status = "estimated";
  } else {
    status = "unknown";
  }

  return {
    status,
    displayText: tag.label,
    amountMilliCny,
    listedValueMilliCny: money.listed_value_milli_cny ?? undefined,
    freeCoin: money.free_coin || undefined,
    priceLevel: status === "free" ? 1 : derivePriceLevel(amountMilliCny),
  };
}

export function adaptLiveUser(
  user: LiveUser | null | undefined,
  serverPort: number,
  fallbackName = "观众",
): UserIdentityFacts {
  if (!user) {
    return {
      name: fallbackName,
      platformRoles: [],
      guardLevel: 0,
      fanMedal: null,
    };
  }

  const platformRoles: PlatformRole[] = [];
  if (user.is_anchor) platformRoles.push("owner");
  if (user.is_admin) platformRoles.push("moderator");

  const proxiedAvatar = buildChatImageProxyUrl(user.avatar_url, serverPort, {
    avatarThumb: true,
  });

  const platform = user.platform === "douyin" ? "douyin" : "bilibili";
  const douyinVip =
    user.douyin_vip === "yearly" || user.douyin_vip === "monthly"
      ? user.douyin_vip
      : null;

  return {
    platform,
    uid: user.uid || undefined,
    name: user.name || fallbackName,
    avatarUrl: proxiedAvatar ?? undefined,
    nameColor: user.name_color || undefined,
    wealthLevel: user.wealth_level || undefined,
    platformRoles,
    // HARD INVARIANT: Douyin viewers NEVER inherit Bilibili guard levels.
    guardLevel: platform === "douyin" ? 0 : clampGuardLevel(user.guard_level),
    douyinVip,
    fanMedal:
      user.medal && user.medal.name.trim().length > 0
        ? {
            name: user.medal.name,
            level: user.medal.level,
            isLighted: user.medal.is_lighted !== false,
            isCurrentRoom: user.medal.is_current_room !== false,
          }
        : null,
  };
}

export function parseRichSegments(
  text: string,
  emots: DanmakuEmot[] | undefined,
  serverPort: number,
  animateBilibiliEmots = true,
): MessageSegment[] {
  if (!Array.isArray(emots) || emots.length === 0 || !text) {
    return [{ type: "text", text }];
  }

  const byToken = new Map<string, DanmakuEmot>();
  for (const em of emots) {
    if (!em.token || (!em.url && !em.animated_url) || byToken.has(em.token)) continue;
    byToken.set(em.token, em);
  }
  if (byToken.size === 0) {
    return [{ type: "text", text }];
  }
  // Sort longest tokens first so shorter prefix tokens never split longer tokens prematurely.
  const escapedTokens = [...byToken.keys()]
    .sort((a, b) => b.length - a.length)
    .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  const re = new RegExp(`(${escapedTokens.join("|")})`, "g");
  const parts = text.split(re);
  const out: MessageSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    const hit = byToken.get(part);
    if (hit) {
      const staticRaw = hit.static_url || hit.url;
      const animRaw = hit.animated_url || (hit.is_dynamic ? hit.url : undefined);
      const preferredRaw = animateBilibiliEmots && animRaw ? animRaw : staticRaw || animRaw;
      const proxied = buildChatImageProxyUrl(preferredRaw, serverPort);
      const fallbackProxied =
        staticRaw && staticRaw !== preferredRaw
          ? buildChatImageProxyUrl(staticRaw, serverPort) ?? undefined
          : undefined;
      if (proxied) {
        out.push({
          type: "emot",
          token: hit.token,
          url: proxied,
          fallbackUrl: fallbackProxied,
          width: hit.width,
          height: hit.height,
          isDynamic: animateBilibiliEmots ? Boolean(animRaw || hit.is_dynamic) : false,
        });
        continue;
      }
    }
    out.push({ type: "text", text: part });
  }
  return out.length > 0 ? out : [{ type: "text", text }];
}

function intColorToHex(color: number | null | undefined): string | undefined {
  if (typeof color !== "number" || !Number.isFinite(color) || color <= 0) return undefined;
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}`;
}

/**
 * Adapt one Rust `ChatFeedItem` into the authoritative 12-kind `DanmakuEvent` union.
 */
export function adaptChatFeedItem(
  item: ChatFeedItem,
  roomGeneration: number,
  serverPort: number,
  animateBilibiliEmots = true,
): DanmakuEvent {
  const user = adaptLiveUser(item.user, serverPort);
  const platform =
    item.platform === "douyin" || item.user?.platform === "douyin"
      ? ("douyin" as const)
      : ("bilibili" as const);
  const base = {
    platform,
    eventId: item.id,
    seq: item.seq,
    roomGeneration,
    timestampMs: item.timestamp_ms,
  };

  switch (item.kind) {
    case "danmaku": {
      const staticStickerRaw = item.sticker?.static_url || item.sticker?.url;
      const animStickerRaw =
        item.sticker?.animated_url || (item.sticker?.is_dynamic ? item.sticker?.url : undefined);
      const rawStickerUrl =
        animateBilibiliEmots && animStickerRaw
          ? animStickerRaw
          : staticStickerRaw || animStickerRaw;
      const stickerUrl = rawStickerUrl
        ? buildChatImageProxyUrl(rawStickerUrl, serverPort)
        : null;
      const stickerFallbackUrl =
        staticStickerRaw && staticStickerRaw !== rawStickerUrl
          ? buildChatImageProxyUrl(staticStickerRaw, serverPort) ?? undefined
          : undefined;
      return {
        ...base,
        kind: "chat",
        user,
        text: item.text,
        segments: parseRichSegments(item.text, item.emots, serverPort, animateBilibiliEmots),
        sticker:
          item.sticker && stickerUrl
              ? {
                  token: item.sticker.token || "[表情]",
                  url: stickerUrl,
                  fallbackUrl: stickerFallbackUrl,
                  label: item.sticker.label || undefined,
                  width: item.sticker.width,
                  height: item.sticker.height,
                  isDynamic: animateBilibiliEmots
                    ? Boolean(animStickerRaw || item.sticker.is_dynamic)
                    : false,
                }
              : null,
        replyTo: item.reply_uname
          ? {
              userName: item.reply_uname,
              userColor: item.reply_uname_color || undefined,
            }
          : null,
        textColor: intColorToHex(item.color),
        sourceCapabilities: {
          hasAvatar: Boolean(user.avatarUrl),
          hasConfirmedPrice: false,
          hasReplyTarget: Boolean(item.reply_uname),
          hasSticker: Boolean(item.sticker && stickerUrl),
        },
      };
    }

    case "gift": {
      const money = adaptMonetarySummary(item.money);
      const staticIconUrl = buildChatImageProxyUrl(item.gift_icon, serverPort) ?? undefined;
      const giftWebpUrl = buildChatImageProxyUrl(item.gift_webp, serverPort) ?? undefined;
      const giftIconUrl = giftWebpUrl ?? staticIconUrl;
      if (item.blind_gift) {
        const bg = item.blind_gift;
        const hasLedger =
          bg.cost_milli_cny != null ||
          bg.unboxed_value_milli_cny != null ||
          bg.net_profit_milli_cny != null;
        const ledger: BlindBoxLedger | null = hasLedger
          ? {
              boxName: bg.original_gift_name || "盲盒",
              paidText: bg.cost_milli_cny != null ? `花 ${formatMilliCny(bg.cost_milli_cny)}` : undefined,
              unboxedValueText:
                bg.unboxed_value_milli_cny != null
                  ? `标价 ${formatMilliCny(bg.unboxed_value_milli_cny)}`
                  : undefined,
              netProfitText:
                bg.net_profit_milli_cny != null
                  ? bg.net_profit_milli_cny > 0
                    ? `赚 ${formatMilliCny(bg.net_profit_milli_cny)}`
                    : bg.net_profit_milli_cny < 0
                      ? `亏 ${formatMilliCny(Math.abs(bg.net_profit_milli_cny))}`
                      : "保本"
                  : undefined,
              isProfitPositive: bg.net_profit_milli_cny != null ? bg.net_profit_milli_cny >= 0 : undefined,
            }
          : null;

        return {
          ...base,
          kind: "blind_box",
          user,
          boxName: bg.original_gift_name || "盲盒",
          revealedGiftName: item.gift_name,
          revealedNum: item.num,
          giftIconUrl,
          giftWebpUrl,
          money,
          ledger,
          sourceCapabilities: {
            hasAvatar: Boolean(user.avatarUrl),
            hasConfirmedPrice: money.status === "confirmed",
            hasBlindLedger: hasLedger,
          },
        };
      }

      return {
        ...base,
        kind: "gift",
        user,
        giftId: item.gift_id,
        giftName: item.gift_name,
        action: item.action || "投喂",
        num: item.num,
        giftIconUrl,
        giftWebpUrl,
        batchComboId: item.batch_combo_id || undefined,
        comboPulseSeq: item.num,
        isComboSettled: Boolean(item.is_combo_settled),
        money,
        sourceCapabilities: {
          hasAvatar: Boolean(user.avatarUrl),
          hasConfirmedPrice: money.status === "confirmed",
        },
      };
    }

    case "super_chat": {
      const money = adaptMonetarySummary(item.money);
      return {
        ...base,
        kind: "super_chat",
        user,
        scId: item.sc_id,
        message: item.message,
        durationSecs: item.duration_secs,
        startTimeMs: item.start_time_ms,
        endTimeMs: item.end_time_ms,
        platformColorHex: item.bg_price_color || item.bg_color || undefined,
        money,
        sourceCapabilities: {
          hasAvatar: Boolean(user.avatarUrl),
          hasConfirmedPrice: money.status === "confirmed",
        },
      };
    }

    case "guard": {
      const money = adaptMonetarySummary(item.money);
      const gl = clampGuardLevel(item.guard_level);
      const guardLevel: 1 | 2 | 3 = gl === 1 || gl === 2 ? gl : 3;
      const guardName =
        item.gift_name || (guardLevel === 1 ? "总督" : guardLevel === 2 ? "提督" : "舰长");
      return {
        ...base,
        kind: "guard",
        user,
        guardLevel,
        guardName,
        num: item.num || 1,
        unit: item.unit || "月",
        toastMessage: item.toast_msg || undefined,
        isAuthoritativeToast: item.is_toast_authoritative,
        money,
        sourceCapabilities: {
          hasAvatar: Boolean(user.avatarUrl),
          hasConfirmedPrice: money.status === "confirmed",
        },
      };
    }

    case "red_pocket": {
      const money = adaptMonetarySummary(item.money);
      return {
        ...base,
        kind: "red_pocket",
        user,
        lotId: item.lot_id,
        phase: item.phase === "new" ? "new" : "start",
        pocketName: item.gift_name || "电池红包",
        count: item.num || 1,
        durationSecs: item.duration_secs || 180,
        money,
        sourceCapabilities: {
          hasAvatar: Boolean(user.avatarUrl),
          hasConfirmedPrice: money.status === "confirmed",
        },
      };
    }

    case "entry_effect":
      return {
        ...base,
        kind: "entry_effect",
        user: item.user ? user : null,
        copyWriting: item.copy_writing,
        privilegeLevel: clampGuardLevel(item.privilege_type),
        sourceCapabilities: {
          hasAvatar: Boolean(user.avatarUrl),
          hasConfirmedPrice: false,
        },
      };

    case "interact": {
      if (item.action === "share") {
        return {
          ...base,
          kind: "share",
          user,
          sourceCapabilities: { hasAvatar: Boolean(user.avatarUrl), hasConfirmedPrice: false },
        };
      }
      if (
        item.action === "follow" ||
        item.action === "special_follow" ||
        item.action === "mutual_follow"
      ) {
        return {
          ...base,
          kind: "follow",
          user,
          followKind:
            item.action === "special_follow"
              ? "special"
              : item.action === "mutual_follow"
                ? "mutual"
                : "normal",
          sourceCapabilities: { hasAvatar: Boolean(user.avatarUrl), hasConfirmedPrice: false },
        };
      }
      return {
        ...base,
        kind: "enter",
        user,
        sourceCapabilities: { hasAvatar: Boolean(user.avatarUrl), hasConfirmedPrice: false },
      };
    }

    case "like":
      return {
        ...base,
        kind: "like",
        user,
        likeText: item.like_text || "为主播点赞了",
        sourceCapabilities: { hasAvatar: Boolean(user.avatarUrl), hasConfirmedPrice: false },
      };

    case "system_notice":
    default: {
      const lvl = item.kind === "system_notice" ? item.level : "info";
      return {
        ...base,
        kind: "system_notice",
        user: null,
        level: lvl === "warning" || lvl === "cutoff" ? lvl : "info",
        message: item.kind === "system_notice" ? item.message : "",
        sourceCapabilities: { hasAvatar: false, hasConfirmedPrice: false },
      };
    }
  }
}

export function adaptPinnedSuperChats(
  activeSuperChats: readonly ActiveSuperChat[],
  serverPort: number,
  nowMs: number,
): PinnedSuperChatItem[] {
  const out: PinnedSuperChatItem[] = [];
  for (const sc of activeSuperChats) {
    const remainingMs = sc.end_time_ms - nowMs;
    if (remainingMs <= 0) continue;
    const totalMs = Math.max(1000, sc.end_time_ms - sc.start_time_ms);
    out.push({
      scId: sc.sc_id,
      eventId: sc.item_id,
      user: adaptLiveUser(sc.user, serverPort),
      message: sc.message,
      money: adaptMonetarySummary(sc.money),
      durationSecs: sc.duration_secs,
      startTimeMs: sc.start_time_ms,
      endTimeMs: sc.end_time_ms,
      remainingSecs: Math.max(1, Math.ceil(remainingMs / 1000)),
      progressRatio: Math.max(0, Math.min(1, remainingMs / totalMs)),
    });
  }
  return out.sort((a, b) => {
    const am = b.money.amountMilliCny ?? 0;
    const bm = a.money.amountMilliCny ?? 0;
    if (am !== bm) return am - bm;
    return b.startTimeMs - a.startTimeMs;
  });
}

export function adaptActivityTicker(
  tickerText: string | null,
  latestTicker: ChatFeedItem | null,
): ActivitySummary | null {
  if (!tickerText) return null;
  const kind: ActivitySummary["kind"] =
    latestTicker?.kind === "like"
      ? "like"
      : latestTicker?.kind === "entry_effect"
        ? "entry_effect"
        : latestTicker?.kind === "interact" && latestTicker.action === "share"
          ? "share"
          : latestTicker?.kind === "interact" &&
              (latestTicker.action === "follow" ||
                latestTicker.action === "special_follow" ||
                latestTicker.action === "mutual_follow")
            ? "follow"
            : "enter";
  return {
    kind,
    latestUserName: latestTicker?.user?.name || "观众",
    text: tickerText,
    updatedAtMs: latestTicker?.timestamp_ms ?? Date.now(),
  };
}

export function adaptRoomRuntimeMeta(
  roomState: ChatRoomRuntimeState | null | undefined,
  usingDemo: boolean,
): RoomRuntimeMeta | null {
  if (usingDemo) {
    return {
      roomId: 10086,
      isLive: true,
      title: "歌匣 · 午夜歌回演出中",
      onlineCount: 1284,
      watchedText: "1.8万人看过",
    };
  }
  const hasAnySignal =
    roomState &&
    (roomState.room_id ||
      roomState.online_rank_count != null ||
      roomState.bilibili_online != null ||
      roomState.douyin_online != null ||
      roomState.online_seat_total != null ||
      (roomState.active_platforms && roomState.active_platforms.length > 0) ||
      roomState.watched_text);
  if (!roomState || !hasAnySignal) {
    return null;
  }
  return {
    roomId: roomState.room_id ?? 0,
    isLive: Boolean(roomState.is_live),
    title: roomState.title || undefined,
    areaName: roomState.area_name || undefined,
    onlineCount: roomState.online_rank_count ?? roomState.online_seat_total ?? undefined,
    watchedText: roomState.watched_text || undefined,
    likeTotal: roomState.like_total ?? undefined,
    activePlatforms:
      roomState.active_platforms && roomState.active_platforms.length > 0
        ? roomState.active_platforms
        : undefined,
    bilibiliOnline: roomState.bilibili_online ?? undefined,
    douyinOnline: roomState.douyin_online ?? undefined,
    onlineSeatTotal: roomState.online_seat_total ?? undefined,
  };
}

export function adaptRuntimeSettings(
  cfg: ResolvedDanmakuConfig,
  isSpout: boolean,
  freezeStatic: boolean,
  coverPalette?: { primary: string; secondary: string } | null,
  stageBox?: { width: number; height: number },
  showPlatformBadge = false,
): ThemeRuntimeSettings {
  return {
    fontScale: cfg.font_scale,
    nameFontScale: cfg.name_font_scale,
    bodyFontScale: cfg.body_font_scale,
    giftFontScale: cfg.gift_font_scale,
    metaFontScale: cfg.meta_font_scale,
    statusFontScale: cfg.status_font_scale,
    fontWeight: cfg.font_weight,
    letterSpacing: cfg.letter_spacing,
    lineHeight: cfg.line_height,
    textOpacity: cfg.text_opacity,
    surfaceOpacity: cfg.panel_bg_opacity,
    cardBgOpacity: cfg.card_bg_opacity,
    frameOpacity: cfg.show_stage_frame ? cfg.frame_opacity : 0,
    showStageFrame: cfg.show_stage_frame,
    showStageHeader: cfg.show_stage_header,
    stageTitle: cfg.stage_title,
    showOrnaments: cfg.show_ornaments,
    ornamentScale: cfg.ornament_scale,
    ambientMotionEnabled: cfg.ambient_motion_enabled,
    ornamentHueSync: cfg.ornament_hue_sync,
    colorMode: cfg.color_mode,
    accentColor: cfg.accent_color,
    accentSecondaryColor: cfg.accent_secondary_color,
    nameColor: cfg.name_color,
    textColor: cfg.text_color,
    metaColor: cfg.meta_color,
    strokeColor: cfg.stroke_color,
    bgColor: cfg.bg_color,
    frameBorderColor: cfg.frame_border_color,
    cardBgColor: cfg.card_bg_color,
    cardBorderColor: cfg.card_border_color,
    giftCardBgColor: cfg.gift_card_bg_color,
    cornerRadius: cfg.corner_radius,
    coverPalette: coverPalette ?? null,
    cardPadding: cfg.card_padding,
    stagePaddingScale: cfg.stage_padding_scale,
    enableStageTilt: cfg.enable_stage_tilt,
    stageTiltDeg: cfg.enable_stage_tilt ? cfg.stage_tilt_deg : 0,
    stageWidthPx: stageBox?.width ?? cfg.overlay_width,
    stageHeightPx: stageBox?.height ?? cfg.overlay_height,
    strokeWidth: cfg.stroke_width,
    textShadowStrength: cfg.text_shadow_strength,
    highlightLatest: cfg.highlight_latest,
    tierStylingEnabled: cfg.tier_styling_enabled,
    respectUserNameColor: cfg.respect_user_name_color,
    bubbleWidthMode: cfg.bubble_width_mode,
    bubbleWidthPct: cfg.bubble_width_pct,
    messageAlign: cfg.message_align,
    messageGapPx: cfg.item_gap,
    avatarSizePx: cfg.avatar_size,
    avatarMode: cfg.avatar_mode,
    motionEnabled: cfg.enable_animations,
    fxQuality: cfg.fx_quality,
    showAvatar: cfg.avatar_mode !== "hidden",
    showMedal: cfg.show_medal,
    showTimestamp: cfg.show_timestamp,
    showOnlineCount: cfg.show_online_count,
    showPlatformBadge,
    currentRoomMedalOnly: cfg.fan_medal_current_room_only,
    freezeDynamicStickers: freezeStatic,
    activeThemeId: cfg.theme,
    variantId: cfg.theme_variant || undefined,
    isSpout,
  };
}
