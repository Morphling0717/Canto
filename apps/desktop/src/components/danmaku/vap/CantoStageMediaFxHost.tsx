import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChatFeedItem,
  DanmakuOfficialFxStyle,
  DanmakuOfficialFxTarget,
  ThemePackCeremonyAnimation,
  ThemePackInfo,
} from "../../../types";
import { resolveThemePackAssetUrl, useExternalThemePack } from "../../theme/externalThemePacks";
import { resolveDanmakuVisualConfig } from "../../theme/cantoThemeSuites";
import { useChatFeedStream } from "../chatFeedStore";
import { buildChatImageProxyUrl, formatMilliCny, formatMonetaryTag } from "../formatMoney";
import type { DanmakuAuditionFxSignal } from "../DanmakuOverlayWidget";
import { CantoVapStagePlayer } from "./CantoVapStagePlayer";
import {
  buildOfficialFxAssetUrls,
  KNOWN_BLIND_BOX_EFFECT_IDS,
  OFFICIAL_GUARD_EFFECT_IDS,
  type StageMediaFxItem,
} from "./vapTypes";

export interface CantoStageMediaFxHostProps {
  styleMode: DanmakuOfficialFxStyle;
  targetMode: DanmakuOfficialFxTarget;
  surface: "danmaku" | "standalone";
  scale: number;
  fxEnabled: boolean;
  floodMode: boolean;
  usingDemo: boolean;
  liveItems: readonly ChatFeedItem[];
  auditionExtras: readonly ChatFeedItem[];
  auditionSignal?: DanmakuAuditionFxSignal | null;
  extPack: ThemePackInfo | null;
  serverPort: number;
  /** Optional silent fallback when an official VAP fails to decode/download */
  onFallbackSpotlight?: (item: ChatFeedItem) => void;
}

const MAX_PENDING_MEDIA_FX = 8;

const DEFAULT_OFFICIAL_AUDITION_CYCLE: readonly {
  eventKind: "guard" | "gift";
  effectId: number;
  guardLevel: 0 | 1 | 2 | 3;
  userName: string;
  giftName: string;
  actionLabel: string;
  amountLabel: string;
}[] = [
  {
    eventKind: "guard",
    effectId: 397,
    guardLevel: 3,
    userName: "午夜星空下的歌匣守护星",
    giftName: "舰长",
    actionLabel: "开通",
    amountLabel: "¥138",
  },
  {
    eventKind: "gift",
    effectId: 643,
    guardLevel: 2,
    userName: "烟火点歌老板",
    giftName: "璀璨烟火",
    actionLabel: "投喂",
    amountLabel: "¥131.4",
  },
  {
    eventKind: "guard",
    effectId: 398,
    guardLevel: 2,
    userName: "月蚀星海",
    giftName: "提督",
    actionLabel: "就任",
    amountLabel: "¥1,998",
  },
  {
    eventKind: "gift",
    effectId: 701,
    guardLevel: 3,
    userName: "疾驰车手",
    giftName: "极速超跑",
    actionLabel: "投喂",
    amountLabel: "¥100",
  },
  {
    eventKind: "guard",
    effectId: 399,
    guardLevel: 1,
    userName: "流光总督大人",
    giftName: "总督",
    actionLabel: "上任",
    amountLabel: "¥19,998",
  },
];

export function hasExternalThemeCustomSpotlight(pack: ThemePackInfo | null): boolean {
  const cer = pack?.ceremony;
  if (!cer) return false;
  return Boolean(
    cer.gift_halo_asset ||
      cer.guard_halo_asset ||
      cer.gift_burst_webp ||
      cer.guard_burst_webp ||
      cer.sc_burst_webp,
  );
}

export function hasExternalThemeCustomAnimations(pack: ThemePackInfo | null): boolean {
  const anims = pack?.ceremony?.animations;
  if (!anims) return false;
  return Boolean(
    anims.guard_captain ||
      anims.guard_admiral ||
      anims.guard_governor ||
      anims.gift_high_value ||
      (anims.gift_map && Object.keys(anims.gift_map).length > 0),
  );
}

function buildFromThemePackAnimation(
  anim: ThemePackCeremonyAnimation,
  base: {
    key: string;
    coalesceKey: string;
    eventKind: "guard" | "gift" | "blind_box";
    userName: string;
    avatarUrl?: string;
    guardLevel: 0 | 1 | 2 | 3;
    giftName: string;
    boxName?: string;
    actionLabel: string;
    num: number;
    unit?: string;
    amountLabel: string;
    priority: number;
    fallbackItem?: ChatFeedItem;
  },
  serverPort: number,
): StageMediaFxItem | null {
  const kind = anim.kind === "webm_alpha" || anim.kind === "image" ? anim.kind : "vap";
  if (kind === "vap") {
    const videoUrl = resolveThemePackAssetUrl(anim.video, serverPort);
    const layoutUrl = resolveThemePackAssetUrl(anim.layout, serverPort);
    if (!videoUrl || !layoutUrl) return null;
    return {
      ...base,
      origin: "theme_custom",
      kind: "vap",
      videoUrl,
      layoutUrl,
      durationMs: anim.duration_ms ?? undefined,
    };
  }
  if (kind === "webm_alpha") {
    const videoUrl = resolveThemePackAssetUrl(anim.video, serverPort);
    if (!videoUrl) return null;
    return {
      ...base,
      origin: "theme_custom",
      kind: "webm_alpha",
      videoUrl,
      durationMs: anim.duration_ms ?? undefined,
    };
  }
  const imageUrl = resolveThemePackAssetUrl(anim.image, serverPort);
  if (!imageUrl) return null;
  return {
    ...base,
    origin: "theme_custom",
    kind: "image",
    imageUrl,
    durationMs: anim.duration_ms ?? 4200,
  };
}

function resolveMediaFxForChatItem(
  item: ChatFeedItem,
  styleMode: DanmakuOfficialFxStyle,
  extPack: ThemePackInfo | null,
  floodMode: boolean,
  serverPort: number,
): StageMediaFxItem | null {
  if (styleMode === "off" || styleMode === "canto_spotlight") return null;

  if (item.kind === "guard") {
    const plat = item.platform === "douyin" || item.user?.platform === "douyin" ? "douyin" : "bilibili";
    const gl: 1 | 2 | 3 =
      item.guard_level === 1 || item.guard_level === 2 ? item.guard_level : 3;
    const roleName = item.gift_name || (gl === 1 ? "总督" : gl === 2 ? "提督" : "舰长");
    const avatar =
      buildChatImageProxyUrl(item.user?.avatar_url, serverPort, { avatarThumb: false }) ??
      undefined;
    const priority = gl === 1 ? 100 : gl === 2 ? 90 : 80;
    const base = {
      key: `mfx-guard-${item.id}`,
      coalesceKey: `${plat}:guard:${item.user?.uid || item.id}:${gl}`,
      eventKind: "guard" as const,
      userName: item.user?.name || "新晋航海家",
      avatarUrl: avatar,
      guardLevel: gl,
      giftName: roleName,
      actionLabel: "荣登",
      num: item.num || 1,
      unit: item.unit || "月",
      amountLabel: formatMonetaryTag(item.money).label,
      priority,
      fallbackItem: item,
    };

    // 1. If `theme_custom`, check creator's custom guard animation first
    if (styleMode === "theme_custom") {
      const anims = extPack?.ceremony?.animations;
      const customAnim =
        gl === 1
          ? anims?.guard_governor
          : gl === 2
            ? anims?.guard_admiral
            : anims?.guard_captain;
      if (customAnim) {
        const built = buildFromThemePackAnimation(customAnim, base, serverPort);
        if (built) return built;
      }
      // If theme pack supplies custom spotlight halo without video, defer to CantoGiftCeremonyStage
      if (hasExternalThemeCustomSpotlight(extPack)) {
        return null;
      }
    }

    // 2. Official Bilibili Guard VAP animation (397 / 398 / 399)
    const eid = OFFICIAL_GUARD_EFFECT_IDS[gl];
    const { videoUrl, layoutUrl } = buildOfficialFxAssetUrls(eid, serverPort);
    return {
      ...base,
      origin: "official",
      kind: "vap",
      effectId: eid,
      videoUrl,
      layoutUrl,
    };
  }

  if (item.kind === "gift") {
    const isFree = item.money.currency_status === "free" && !item.blind_gift;
    if (isFree) return null;

    const spendMilli = Math.max(
      item.money.confirmed_spend_milli_cny ?? 0,
      item.money.estimated_spend_milli_cny ?? 0,
      item.money.listed_value_milli_cny ?? 0,
      item.blind_gift?.unboxed_value_milli_cny ?? 0,
      item.blind_gift?.cost_milli_cny ?? 0,
    );
    // During chat floods (>20 msg/s), reserve full-screen video animations for high-value gifts (>= ¥50)
    if (floodMode && spendMilli < 50_000) return null;

    const plat = item.platform === "douyin" || item.user?.platform === "douyin" ? "douyin" : "bilibili";
    const uid = item.user?.uid || item.user?.name || item.id;
    const coalesceKey = item.batch_combo_id
      ? `${plat}:combo:${item.batch_combo_id}`
      : `${plat}:gift:${uid}:${item.gift_id || item.gift_name}`;
    const avatar =
      buildChatImageProxyUrl(item.user?.avatar_url, serverPort, { avatarThumb: true }) ??
      undefined;
    const gl: 0 | 1 | 2 | 3 =
      plat === "douyin"
        ? 0
        : item.user?.guard_level === 1 ||
            item.user?.guard_level === 2 ||
            item.user?.guard_level === 3
          ? item.user.guard_level
          : 0;
    const amountLabel =
      item.blind_gift?.unboxed_value_milli_cny != null
        ? formatMilliCny(item.blind_gift.unboxed_value_milli_cny)
        : formatMonetaryTag(item.money).label;
    const prizeIconUrl =
      buildChatImageProxyUrl(item.gift_webp || item.gift_icon, serverPort) ?? undefined;

    // Derive blind-box cost / unboxed listed value / net profit strictly from Rust MonetarySummary & BlindGiftInfo
    let blindCostLabel: string | undefined;
    let blindValueLabel: string | undefined;
    let blindProfitLabel: string | undefined;
    let blindProfitPositive: boolean | undefined;
    if (item.blind_gift) {
      const costMilli =
        item.blind_gift.cost_milli_cny ??
        item.money.confirmed_spend_milli_cny ??
        item.money.estimated_spend_milli_cny ??
        null;
      const valMilli =
        item.blind_gift.unboxed_value_milli_cny ??
        item.money.listed_value_milli_cny ??
        null;
      if (costMilli != null && costMilli > 0) {
        blindCostLabel = `花 ${formatMilliCny(costMilli)}`;
      }
      if (valMilli != null && valMilli > 0) {
        blindValueLabel = `价值 ${formatMilliCny(valMilli)}`;
      }
      if (costMilli != null && valMilli != null && costMilli > 0) {
        const profit = valMilli - costMilli;
        blindProfitPositive = profit >= 0;
        blindProfitLabel =
          profit >= 0
            ? `赚 ${formatMilliCny(profit)}`
            : `亏 ${formatMilliCny(Math.abs(profit))}`;
      }
    }

    const base = {
      key: `mfx-gift-${item.id}`,
      coalesceKey,
      eventKind: (item.blind_gift ? "blind_box" : "gift") as "gift" | "blind_box",
      userName: item.user?.name || "打赏老板",
      avatarUrl: avatar,
      guardLevel: gl,
      wealthLevel: item.user?.wealth_level || undefined,
      giftName: item.gift_name,
      boxName: item.blind_gift?.original_gift_name || undefined,
      prizeIconUrl,
      blindCostLabel,
      blindValueLabel,
      blindProfitLabel,
      blindProfitPositive,
      actionLabel: item.blind_gift?.gift_action || item.action || "投喂",
      num: item.num || 1,
      amountLabel,
      priority: spendMilli >= 100_000 ? 65 : 45,
      fallbackItem: item,
    };

    // 1. If `theme_custom`, check creator's custom per-gift or high-value animation first.
    //    Strictly isolate Douyin (`douyin:<gift_id>`) from Bilibili (`bilibili:<gift_id>` / `<gift_id>`)
    //    so colliding numeric gift IDs across platforms never trigger the wrong platform's custom FX.
    if (styleMode === "theme_custom") {
      const anims = extPack?.ceremony?.animations;
      const byGift =
        plat === "douyin"
          ? anims?.gift_map?.[`douyin:${item.gift_id}`]
          : anims?.gift_map?.[`bilibili:${item.gift_id}`] ??
            anims?.gift_map?.[String(item.gift_id)];
      const customAnim =
        byGift ?? (spendMilli >= 25_000 || item.blind_gift ? anims?.gift_high_value : null);
      if (customAnim) {
        const built = buildFromThemePackAnimation(customAnim, base, serverPort);
        if (built) return built;
      }
      if (hasExternalThemeCustomSpotlight(extPack)) {
        return null;
      }
    }

    // 2. Official Bilibili full-screen VAP animation for any gift carrying `official_effect_id`
    const eid = Number(item.official_effect_id || 0);
    const secondaryEid = Number(item.secondary_effect_id || 0);
    if (eid > 0) {
      const { videoUrl, layoutUrl } = buildOfficialFxAssetUrls(eid, serverPort);
      return {
        ...base,
        origin: "official",
        kind: "vap",
        effectId: eid,
        secondaryEffectId: secondaryEid > 0 && secondaryEid !== eid ? secondaryEid : undefined,
        videoUrl,
        layoutUrl,
      };
    }
  }

  return null;
}

export const CantoStageMediaFxHost: React.FC<CantoStageMediaFxHostProps> = ({
  styleMode,
  targetMode,
  surface,
  scale,
  fxEnabled,
  floodMode,
  usingDemo,
  liveItems,
  auditionExtras,
  auditionSignal,
  extPack,
  serverPort,
  onFallbackSpotlight,
}) => {
  const [active, setActive] = useState<StageMediaFxItem | null>(null);
  const queueRef = useRef<StageMediaFxItem[]>([]);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const seededLiveRef = useRef(false);
  const lastAuditionSeqRef = useRef<number>(auditionSignal?.seq ?? 0);
  const auditionCycleRef = useRef<number>(0);

  const surfaceAllowed =
    surface === "standalone" || targetMode !== "standalone_only";

  const advanceQueue = useCallback(() => {
    const next = queueRef.current.shift() ?? null;
    setActive(next);
  }, []);

  const enqueueItem = useCallback(
    (entry: StageMediaFxItem, interruptCurrent = false) => {
      if (interruptCurrent) {
        queueRef.current = [];
        setActive(entry);
        return;
      }
      setActive((current) => {
        if (!current) return entry;
        if (current.coalesceKey === entry.coalesceKey) {
          // Same combo/guard already playing — skip duplicating long video
          return current;
        }
        const existingIdx = queueRef.current.findIndex(
          (q) => q.coalesceKey === entry.coalesceKey,
        );
        if (existingIdx >= 0) {
          queueRef.current[existingIdx] = {
            ...queueRef.current[existingIdx],
            num: Math.max(queueRef.current[existingIdx].num, entry.num),
            amountLabel: entry.amountLabel,
          };
          return current;
        }
        queueRef.current.push(entry);
        queueRef.current.sort((a, b) => b.priority - a.priority);
        if (queueRef.current.length > MAX_PENDING_MEDIA_FX) {
          queueRef.current.length = MAX_PENDING_MEDIA_FX;
        }
        return current;
      });
    },
    [],
  );

  // Clear queue if surface disabled or switched to `off`/`canto_spotlight`
  useEffect(() => {
    if (!fxEnabled || !surfaceAllowed || styleMode === "off" || styleMode === "canto_spotlight") {
      // Allow explicit preview-library clicks to still play in Darkroom, otherwise clear
      if (!active?.key.startsWith("mfx-audition-explicit-")) {
        queueRef.current = [];
        setActive(null);
      }
    }
  }, [fxEnabled, surfaceAllowed, styleMode, active?.key]);

  // Seed initial live snapshot so historical gifts don't replay on page load / reconnect
  useEffect(() => {
    if (usingDemo) {
      seededLiveRef.current = false;
      return;
    }
    if (!seededLiveRef.current) {
      for (const it of liveItems) {
        seenKeysRef.current.add(it.id);
      }
      seededLiveRef.current = true;
      return;
    }
    if (!fxEnabled || !surfaceAllowed) return;
    if (styleMode === "off" || styleMode === "canto_spotlight") return;

    for (const it of liveItems) {
      if (seenKeysRef.current.has(it.id)) continue;
      seenKeysRef.current.add(it.id);
      if (seenKeysRef.current.size > 600) {
        const trimmed = Array.from(seenKeysRef.current).slice(-300);
        seenKeysRef.current = new Set(trimmed);
      }
      const built = resolveMediaFxForChatItem(it, styleMode, extPack, floodMode, serverPort);
      if (built) enqueueItem(built, false);
    }
  }, [
    liveItems,
    usingDemo,
    fxEnabled,
    surfaceAllowed,
    styleMode,
    extPack,
    floodMode,
    serverPort,
    enqueueItem,
  ]);

  // Live arrival audition extras (Darkroom `▶ 演练弹幕入场`)
  useEffect(() => {
    if (!usingDemo || !fxEnabled || !surfaceAllowed) return;
    if (styleMode === "off" || styleMode === "canto_spotlight") return;
    const latest = auditionExtras[auditionExtras.length - 1];
    if (!latest || seenKeysRef.current.has(latest.id)) return;
    seenKeysRef.current.add(latest.id);
    const built = resolveMediaFxForChatItem(latest, styleMode, extPack, false, serverPort);
    if (built) enqueueItem(built, false);
  }, [
    auditionExtras,
    usingDemo,
    fxEnabled,
    surfaceAllowed,
    styleMode,
    extPack,
    serverPort,
    enqueueItem,
  ]);

  // Darkroom explicit audition clicks (`✨ 试放礼物/上舰特效` or Official FX Preview Library items)
  useEffect(() => {
    if (!auditionSignal || auditionSignal.seq <= lastAuditionSeqRef.current) return;
    lastAuditionSeqRef.current = auditionSignal.seq;

    // 1. Explicit preview-library click (`officialEffectId` provided) ALWAYS plays immediately!
    if (auditionSignal.officialEffectId && auditionSignal.officialEffectId > 0) {
      const eid = auditionSignal.officialEffectId;
      const gl: 0 | 1 | 2 | 3 =
        auditionSignal.guardLevel === 1 ||
        auditionSignal.guardLevel === 2 ||
        auditionSignal.guardLevel === 3
          ? auditionSignal.guardLevel
          : eid === 399
            ? 1
            : eid === 398
              ? 2
              : eid === 397
                ? 3
                : auditionSignal.kind === "entry"
                  ? 3
                  : 0;
      const isGuard =
        auditionSignal.kind === "guard" || eid === 397 || eid === 398 || eid === 399;
      const isEntry = auditionSignal.kind === "entry";
      const isSpecial = auditionSignal.kind === "special";
      const isBlindBox =
        auditionSignal.kind === "blind_box" ||
        KNOWN_BLIND_BOX_EFFECT_IDS.has(eid) ||
        Boolean(auditionSignal.giftName?.includes("盲盒"));
      const { videoUrl, layoutUrl } = buildOfficialFxAssetUrls(eid, serverPort);

      // Realistic blind-box audition sample showing transparent prize icon + unboxed name + profit!
      const boxDisplayName = auditionSignal.giftName || `盲盒 #${eid}`;
      const rawCostNum = Number((auditionSignal.amountLabel || "").replace(/[^0-9.]/g, "")) || 15;
      const sampleValNum = Math.round(rawCostNum * 1.88);
      const sampleProfitNum = Math.max(1, sampleValNum - Math.round(rawCostNum));
      const proxiedPrizeIcon = auditionSignal.prizeIconUrl
        ? buildChatImageProxyUrl(auditionSignal.prizeIconUrl, serverPort) ?? undefined
        : "/danmaku-assets/builtin-emots/gift-crystal.svg";

      enqueueItem(
        {
          key: `mfx-audition-explicit-${auditionSignal.seq}-${eid}`,
          coalesceKey: `audition:${auditionSignal.seq}`,
          origin: "official",
          kind: "vap",
          eventKind: isGuard
            ? "guard"
            : isBlindBox
              ? "blind_box"
              : isEntry
                ? "entry"
                : isSpecial
                  ? "special"
                  : "gift",
          effectId: eid,
          videoUrl,
          layoutUrl,
          userName:
            gl === 1
              ? "流光总督大人"
              : gl === 2
                ? "月蚀星海"
                : gl === 3
                  ? "午夜星空下的歌匣守护星"
                  : "打赏老板",
          avatarUrl: "/danmaku-assets/builtin-emots/avatar-guard.svg",
          receiverName: "歌匣主播",
          guardLevel: gl,
          wealthLevel: 35,
          giftName: isBlindBox
            ? "璀璨星钻"
            : auditionSignal.giftName ||
              (gl === 1 ? "总督" : gl === 2 ? "提督" : gl === 3 ? "舰长" : `特效 #${eid}`),
          boxName: isBlindBox ? boxDisplayName : undefined,
          prizeIconUrl: isBlindBox ? proxiedPrizeIcon : undefined,
          blindCostLabel: isBlindBox ? `花 ¥${Math.round(rawCostNum)}` : undefined,
          blindValueLabel: isBlindBox ? `价值 ¥${sampleValNum}` : undefined,
          blindProfitLabel: isBlindBox ? `赚 ¥${sampleProfitNum}` : undefined,
          blindProfitPositive: isBlindBox ? true : undefined,
          actionLabel: isGuard ? "荣登" : isBlindBox ? "爆出" : "投喂",
          num: 1,
          unit: "月",
          amountLabel: auditionSignal.amountLabel || "",
          priority: 100,
        },
        true,
      );
      return;
    }

    // 2. Top-bar `试放礼物/上舰特效` button:
    if (!fxEnabled || styleMode === "off" || styleMode === "canto_spotlight") return;
    // In `theme_custom` mode when pack has custom spotlight without custom video, let CantoGiftCeremonyStage audition it
    if (
      styleMode === "theme_custom" &&
      !hasExternalThemeCustomAnimations(extPack) &&
      hasExternalThemeCustomSpotlight(extPack)
    ) {
      return;
    }

    const idx = auditionCycleRef.current % DEFAULT_OFFICIAL_AUDITION_CYCLE.length;
    auditionCycleRef.current += 1;
    const sample = DEFAULT_OFFICIAL_AUDITION_CYCLE[idx];

    if (styleMode === "theme_custom" && hasExternalThemeCustomAnimations(extPack)) {
      const anims = extPack?.ceremony?.animations;
      const customAnim =
        sample.eventKind === "guard"
          ? sample.guardLevel === 1
            ? anims?.guard_governor
            : sample.guardLevel === 2
              ? anims?.guard_admiral
              : anims?.guard_captain
          : anims?.gift_high_value;
      if (customAnim) {
        const built = buildFromThemePackAnimation(
          customAnim,
          {
            key: `mfx-audition-custom-${auditionSignal.seq}`,
            coalesceKey: `audition:${auditionSignal.seq}`,
            eventKind: sample.eventKind,
            userName: sample.userName,
            avatarUrl: "/danmaku-assets/builtin-emots/avatar-guard.svg",
            guardLevel: sample.guardLevel,
            giftName: sample.giftName,
            actionLabel: sample.actionLabel,
            num: 1,
            unit: "月",
            amountLabel: sample.amountLabel,
            priority: 100,
          },
          serverPort,
        );
        if (built) {
          enqueueItem(built, true);
          return;
        }
      }
    }

    const { videoUrl, layoutUrl } = buildOfficialFxAssetUrls(sample.effectId, serverPort);
    enqueueItem(
      {
        key: `mfx-audition-official-${auditionSignal.seq}-${sample.effectId}`,
        coalesceKey: `audition:${auditionSignal.seq}`,
        origin: "official",
        kind: "vap",
        eventKind: sample.eventKind,
        effectId: sample.effectId,
        videoUrl,
        layoutUrl,
        userName: sample.userName,
        avatarUrl: "/danmaku-assets/builtin-emots/avatar-guard.svg",
        guardLevel: sample.guardLevel,
        giftName: sample.giftName,
        actionLabel: sample.actionLabel,
        num: 1,
        unit: "月",
        amountLabel: sample.amountLabel,
        priority: 100,
      },
      true,
    );
  }, [auditionSignal, fxEnabled, styleMode, extPack, serverPort, enqueueItem]);

  const handleComplete = useCallback(
    (done: StageMediaFxItem) => {
      // If a blind box unboxed a >=¥50 jackpot prize with its own distinct full-screen VAP,
      // play the jackpot prize animation immediately after the blind-box opening animation!
      if (done.secondaryEffectId && done.secondaryEffectId > 0) {
        const { videoUrl, layoutUrl } = buildOfficialFxAssetUrls(
          done.secondaryEffectId,
          serverPort,
        );
        const followUp: StageMediaFxItem = {
          ...done,
          key: `${done.key}-jackpot-${done.secondaryEffectId}`,
          coalesceKey: `${done.coalesceKey}:jackpot`,
          eventKind: "gift",
          effectId: done.secondaryEffectId,
          secondaryEffectId: undefined,
          videoUrl,
          layoutUrl,
          actionLabel: done.boxName ? `${done.boxName}爆出` : "爆出",
        };
        setActive(followUp);
        return;
      }
      advanceQueue();
    },
    [advanceQueue, serverPort],
  );

  const handleError = useCallback(
    (failed: StageMediaFxItem, _reason: string) => {
      advanceQueue();
      if (failed.fallbackItem && onFallbackSpotlight) {
        onFallbackSpotlight(failed.fallbackItem as ChatFeedItem);
      }
    },
    [advanceQueue, onFallbackSpotlight],
  );

  return (
    <CantoVapStagePlayer
      item={active}
      scale={scale}
      onComplete={handleComplete}
      onError={handleError}
    />
  );
};

/**
 * Pure transparent standalone full-screen Gift & Guard FX OBS Browser Source (`/overlay.html?widget=gift_fx`).
 * Connects directly to `/ws/chat` so streamers can mount full-screen 1920x1080 fireworks & Guard onboarding
 * animations independently of a compact corner Danmaku window.
 */
export const GiftFxStandaloneOverlay: React.FC<{ serverPort?: number }> = ({
  serverPort = 29580,
}) => {
  const { state: liveFeed } = useChatFeedStream(true, serverPort);
  const cfg = useMemo(() => resolveDanmakuVisualConfig(liveFeed.config), [liveFeed.config]);
  const extPack = useExternalThemePack(cfg.theme, serverPort);
  const fxEnabled = cfg.enable_animations && cfg.gift_fx_enabled && cfg.fx_intensity > 0.02;

  return (
    <div
      className="relative h-screen w-screen overflow-hidden select-none"
      style={{ background: "transparent", backgroundColor: "rgba(0, 0, 0, 0)" }}
    >
      <CantoStageMediaFxHost
        styleMode={cfg.official_fx_style}
        targetMode={cfg.official_fx_target}
        surface="standalone"
        scale={cfg.official_fx_scale}
        fxEnabled={fxEnabled}
        floodMode={false}
        usingDemo={false}
        liveItems={liveFeed.items}
        auditionExtras={[]}
        extPack={extPack}
        serverPort={serverPort}
      />
    </div>
  );
};
