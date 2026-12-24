import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChatFeedItem,
  DanmakuCeremonyFxMode,
  ThemePackInfo,
} from "../../../../types";
import type { CantoSurfaceTokens } from "../../../theme/cantoThemeSuites";
import { resolveThemePackAssetUrl } from "../../../theme/externalThemePacks";
import { buildChatImageProxyUrl, formatMilliCny, formatMonetaryTag } from "../../formatMoney";
import type { DanmakuAuditionFxSignal } from "../../DanmakuOverlayWidget";

export interface CeremonyQueueItem {
  key: string;
  coalesceKey: string;
  kind: "gift" | "blind_box" | "guard" | "super_chat";
  userName: string;
  avatarUrl?: string;
  guardLevel: 0 | 1 | 2 | 3;
  giftName: string;
  boxName?: string;
  actionLabel: string;
  num: number;
  amountLabel: string;
  artworkUrl?: string;
  isGrand: boolean;
  pulseSeq: number;
}

export interface CantoGiftCeremonyStageProps {
  mode: DanmakuCeremonyFxMode;
  fxEnabled: boolean;
  floodMode: boolean;
  usingDemo: boolean;
  liveItems: readonly ChatFeedItem[];
  /** Authoritative room generation (`0` before first WS snapshot, `>= 1` once hydrated) */
  liveRoomGeneration?: number;
  /** Optional feed sequence watermark so in-place combo `upsert` escalations (e.g. Douyin cumulative combos) trigger/coalesce smoothly */
  liveLastSeq?: number;
  auditionExtras: readonly ChatFeedItem[];
  auditionSignal?: DanmakuAuditionFxSignal | null;
  tokens: CantoSurfaceTokens;
  extPack: ThemePackInfo | null;
  serverPort: number;
  freezeStatic: boolean;
  compactStage?: boolean;
  onEmitCenterBurst?: (opts: { isGrand: boolean; originY: number }) => void;
}

const CEREMONY_KEYFRAMES = `
@keyframes cantoCeremonyEnter {
  0% { opacity: 0; transform: translate(-50%, 14px) scale(0.76); }
  58% { opacity: 1; transform: translate(-50%, -3px) scale(1.03); }
  100% { opacity: 1; transform: translate(-50%, 0) scale(1); }
}
@keyframes cantoCeremonyExit {
  0% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -12px) scale(0.9); }
}
@keyframes cantoCeremonySpinSlow {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes cantoCeremonySpinReverse {
  from { transform: rotate(360deg); }
  to { transform: rotate(0deg); }
}
@keyframes cantoCeremonyFloat {
  0%, 100% { transform: translateY(1.5px) scale(1); }
  50% { transform: translateY(-4.5px) scale(1.035); }
}
@keyframes cantoCeremonyComboPop {
  0% { transform: scale(1.38); }
  60% { transform: scale(0.94); }
  100% { transform: scale(1); }
}
`;

function getEffectiveSpendMilli(item: Extract<ChatFeedItem, { kind: "gift" }>): number {
  return Math.max(
    item.money.confirmed_spend_milli_cny ?? 0,
    item.money.estimated_spend_milli_cny ?? 0,
    item.money.listed_value_milli_cny ?? 0,
    item.blind_gift?.unboxed_value_milli_cny ?? 0,
    item.blind_gift?.cost_milli_cny ?? 0,
  );
}

export function buildCeremonyFromFeedItem(
  item: ChatFeedItem,
  mode: DanmakuCeremonyFxMode,
  floodMode: boolean,
  serverPort: number,
  freezeStatic: boolean,
): CeremonyQueueItem | null {
  if (mode === "off") return null;

  if (item.kind === "guard") {
    const gl: 1 | 2 | 3 =
      item.guard_level === 1 || item.guard_level === 2 ? item.guard_level : 3;
    const roleName =
      item.gift_name || (gl === 1 ? "总督" : gl === 2 ? "提督" : "舰长");
    const avatar =
      buildChatImageProxyUrl(item.user?.avatar_url, serverPort, { avatarThumb: false }) ??
      "/danmaku-assets/builtin-emots/avatar-guard.svg";
    return {
      key: `cer-guard-${item.id}`,
      coalesceKey: `guard:${item.user?.uid || item.id}:${gl}`,
      kind: "guard",
      userName: item.user?.name || "新晋航海家",
      avatarUrl: avatar,
      guardLevel: gl,
      giftName: roleName,
      actionLabel: "荣登大航海",
      num: item.num || 1,
      amountLabel: formatMonetaryTag(item.money).label,
      artworkUrl: avatar,
      isGrand: true,
      pulseSeq: 1,
    };
  }

  if (mode === "guard_only") return null;

  if (item.kind === "gift") {
    const isFree = item.money.currency_status === "free" && !item.blind_gift;
    if (isFree) return null;
    const spendMilli = getEffectiveSpendMilli(item);
    const minMilli = floodMode
      ? 100_000
      : mode === "all_paid"
        ? 1_000
        : 25_000;
    if (spendMilli < minMilli) return null;

    const rawWebp = !freezeStatic ? item.gift_webp : null;
    const art =
      buildChatImageProxyUrl(rawWebp || item.gift_icon, serverPort) ??
      (item.blind_gift
        ? "/danmaku-assets/builtin-emots/gift-crystal.svg"
        : "/danmaku-assets/builtin-emots/gift-flower.svg");
    const uid = item.user?.uid || item.user?.name || item.id;
    const coalesceKey = item.batch_combo_id
      ? `combo:${item.batch_combo_id}`
      : `gift:${uid}:${item.gift_id || item.gift_name}`;

    if (item.blind_gift) {
      return {
        key: `cer-bb-${item.id}`,
        coalesceKey,
        kind: "blind_box",
        userName: item.user?.name || "幸运观众",
        avatarUrl:
          buildChatImageProxyUrl(item.user?.avatar_url, serverPort, { avatarThumb: true }) ??
          undefined,
        guardLevel:
          item.user?.guard_level === 1 ||
          item.user?.guard_level === 2 ||
          item.user?.guard_level === 3
            ? item.user.guard_level
            : 0,
        giftName: item.gift_name,
        boxName: item.blind_gift.original_gift_name || "璀璨盲盒",
        actionLabel: item.blind_gift.gift_action || "盲盒爆出",
        num: item.num || 1,
        amountLabel:
          item.blind_gift.unboxed_value_milli_cny != null
            ? formatMilliCny(item.blind_gift.unboxed_value_milli_cny)
            : formatMonetaryTag(item.money).label,
        artworkUrl: art,
        isGrand: spendMilli >= 100_000,
        pulseSeq: item.num || 1,
      };
    }

    return {
      key: `cer-gift-${item.id}`,
      coalesceKey,
      kind: "gift",
      userName: item.user?.name || "打赏老板",
      avatarUrl:
        buildChatImageProxyUrl(item.user?.avatar_url, serverPort, { avatarThumb: true }) ??
        undefined,
      guardLevel:
        item.user?.guard_level === 1 ||
        item.user?.guard_level === 2 ||
        item.user?.guard_level === 3
          ? item.user.guard_level
          : 0,
      giftName: item.gift_name,
      actionLabel: item.action || "投喂",
      num: item.num || 1,
      amountLabel: formatMonetaryTag(item.money).label,
      artworkUrl: art,
      isGrand: spendMilli >= 100_000,
      pulseSeq: item.num || 1,
    };
  }

  if (item.kind === "super_chat") {
    const minCny = floodMode ? 100 : mode === "all_paid" ? 30 : 50;
    if (item.price_cny < minCny) return null;
    const avatar =
      buildChatImageProxyUrl(item.user?.avatar_url, serverPort, { avatarThumb: false }) ??
      "/danmaku-assets/builtin-emots/sticker-star.svg";
    return {
      key: `cer-sc-${item.id}`,
      coalesceKey: `sc:${item.sc_id || item.id}`,
      kind: "super_chat",
      userName: item.user?.name || "醒目留言老板",
      avatarUrl: avatar,
      guardLevel:
        item.user?.guard_level === 1 ||
        item.user?.guard_level === 2 ||
        item.user?.guard_level === 3
          ? item.user.guard_level
          : 0,
      giftName: item.message.slice(0, 22) + (item.message.length > 22 ? "…" : ""),
      actionLabel: "点亮醒目留言",
      num: 1,
      amountLabel: `¥${item.price_cny}`,
      artworkUrl: avatar,
      isGrand: item.price_cny >= 100,
      pulseSeq: 1,
    };
  }

  return null;
}

function buildAuditionCeremony(signal: DanmakuAuditionFxSignal): CeremonyQueueItem {
  if (signal.kind === "guard") {
    const tiers: readonly (1 | 2 | 3)[] = [1, 2, 3];
    const gl = tiers[signal.seq % 3];
    const role = gl === 1 ? "总督" : gl === 2 ? "提督" : "舰长";
    const price = gl === 1 ? "¥19998" : gl === 2 ? "¥1998" : "¥138";
    return {
      key: `aud-guard-${signal.seq}`,
      coalesceKey: `aud-guard-${signal.seq}`,
      kind: "guard",
      userName: gl === 1 ? "流光总督大人" : gl === 2 ? "月蚀星海提督" : "新晋星航舰长",
      avatarUrl: "/danmaku-assets/builtin-emots/avatar-guard.svg",
      guardLevel: gl,
      giftName: role,
      actionLabel: "开通大航海",
      num: 1,
      amountLabel: price,
      artworkUrl: "/danmaku-assets/builtin-emots/avatar-guard.svg",
      isGrand: true,
      pulseSeq: signal.seq,
    };
  }
  if (signal.kind === "super_chat") {
    return {
      key: `aud-sc-${signal.seq}`,
      coalesceKey: `aud-sc-${signal.seq}`,
      kind: "super_chat",
      userName: "深夜点歌老板",
      avatarUrl: "/danmaku-assets/builtin-emots/sticker-star.svg",
      guardLevel: 1,
      giftName: "辛苦啦主播！点一首《夜曲》～",
      actionLabel: "高额醒目留言",
      num: 1,
      amountLabel: "¥100",
      artworkUrl: "/danmaku-assets/builtin-emots/sticker-star.svg",
      isGrand: true,
      pulseSeq: signal.seq,
    };
  }
  return {
    key: `aud-gift-${signal.seq}`,
    coalesceKey: `aud-gift-${signal.seq}`,
    kind: "blind_box",
    userName: "手气测试老板",
    guardLevel: 2,
    giftName: "璀璨星钻",
    boxName: "心动盲盒",
    actionLabel: "盲盒爆出大奖",
    num: 1,
    amountLabel: "¥280",
    artworkUrl: "/danmaku-assets/builtin-emots/gift-crystal.svg",
    isGrand: true,
    pulseSeq: signal.seq,
  };
}

/**
 * Guard 3-Tier Heraldic Wing & Crown Crest SVG (`舰长` Azure Wings / `提督` Amethyst Astrolabe Twin-Wings / `总督` Crimson-Gold Six-Wing Crown).
 */
const GuardHeraldicCrestSvg: React.FC<{ guardLevel: 1 | 2 | 3 }> = React.memo(({ guardLevel }) => {
  const palette =
    guardLevel === 1
      ? { primary: "#FDE047", secondary: "#FB7185", rim: "#FEF08A" }
      : guardLevel === 2
        ? { primary: "#E9D5FF", secondary: "#C084FC", rim: "#FDE68A" }
        : { primary: "#BAE6FD", secondary: "#38BDF8", rim: "#E0F2FE" };

  return (
    <svg
      viewBox="0 0 180 140"
      aria-hidden="true"
      style={{
        position: "absolute",
        width: "168px",
        height: "130px",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -52%)",
        pointerEvents: "none",
        filter: `drop-shadow(0 0 10px ${palette.secondary}88)`,
      }}
    >
      {/* Left Heraldic Wing */}
      <g fill={palette.primary} stroke={palette.rim} strokeWidth="1.3">
        <path d="M54 74 C32 64, 14 48, 8 28 C22 34, 38 44, 56 60 Z" opacity="0.95" />
        <path d="M52 82 C30 78, 16 68, 10 52 C24 56, 38 64, 54 72 Z" opacity="0.82" />
        {guardLevel <= 2 && (
          <path d="M54 90 C36 92, 22 86, 16 74 C28 76, 42 80, 56 84 Z" opacity="0.7" />
        )}
      </g>
      {/* Right Heraldic Wing */}
      <g fill={palette.primary} stroke={palette.rim} strokeWidth="1.3">
        <path d="M126 74 C148 64, 166 48, 172 28 C158 34, 142 44, 124 60 Z" opacity="0.95" />
        <path d="M128 82 C150 78, 164 68, 170 52 C156 56, 142 64, 126 72 Z" opacity="0.82" />
        {guardLevel <= 2 && (
          <path d="M126 90 C144 92, 158 86, 164 74 C152 76, 138 80, 124 84 Z" opacity="0.7" />
        )}
      </g>
      {/* Top Royal Crown for Viceroy / Star Diadem for Admiral / Anchor Star for Captain */}
      {guardLevel === 1 ? (
        <path
          d="M72 28 L77 14 L90 23 L103 14 L108 28 Z"
          fill="#FDE047"
          stroke="#FFFFFF"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      ) : guardLevel === 2 ? (
        <path
          d="M90 12 L93.5 21 L103 24 L93.5 27 L90 36 L86.5 27 L77 24 L86.5 21 Z"
          fill="#FDE68A"
          stroke="#FFFFFF"
          strokeWidth="1.2"
        />
      ) : (
        <circle cx="90" cy="23" r="5" fill="#7DD3FC" stroke="#FFFFFF" strokeWidth="1.4" />
      )}
    </svg>
  );
});
GuardHeraldicCrestSvg.displayName = "GuardHeraldicCrestSvg";

/**
 * Non-blocking Spotlight Ceremony Showcase (`CantoGiftCeremonyStage`, z-index 32):
 * Centers celebrations around the actual HD Bilibili Gift Artwork (`gift_webp` / `gift_icon`)
 * or Guard User Avatar + 3-tier heraldic wings, with full support for 3rd-party theme pack
 * `ceremony` custom magic rings & animated WebP overlays.
 */
export const CantoGiftCeremonyStage: React.FC<CantoGiftCeremonyStageProps> = ({
  mode,
  fxEnabled,
  floodMode,
  usingDemo,
  liveItems,
  liveRoomGeneration,
  liveLastSeq,
  auditionExtras,
  auditionSignal,
  tokens,
  extPack,
  serverPort,
  freezeStatic,
  compactStage = false,
  onEmitCenterBurst,
}) => {
  const [active, setActive] = useState<CeremonyQueueItem | null>(null);
  const [exiting, setExiting] = useState(false);
  const queueRef = useRef<CeremonyQueueItem[]>([]);
  const activeRef = useRef<CeremonyQueueItem | null>(null);
  activeRef.current = active;

  const highWaterLiveSeqRef = useRef<number | null>(null);
  const seenGiftCountByIdRef = useRef<Map<string, number>>(new Map());
  const highWaterAuditionLenRef = useRef<number>(auditionExtras.length);
  const lastSignalSeqRef = useRef<number>(auditionSignal?.seq ?? 0);

  const enqueueOrCoalesce = (incoming: CeremonyQueueItem, preempt = false) => {
    // Coalesce combo updates into currently playing ceremony if keys match!
    if (activeRef.current && activeRef.current.coalesceKey === incoming.coalesceKey) {
      const merged: CeremonyQueueItem = {
        ...activeRef.current,
        num: Math.max(activeRef.current.num, incoming.num),
        amountLabel: incoming.amountLabel || activeRef.current.amountLabel,
        artworkUrl: incoming.artworkUrl || activeRef.current.artworkUrl,
        pulseSeq: activeRef.current.pulseSeq + 1,
      };
      setActive(merged);
      return;
    }

    // Coalesce into waiting queue if present
    const existingIdx = queueRef.current.findIndex(
      (q) => q.coalesceKey === incoming.coalesceKey,
    );
    if (existingIdx >= 0) {
      const prev = queueRef.current[existingIdx];
      queueRef.current[existingIdx] = {
        ...prev,
        num: Math.max(prev.num, incoming.num),
        amountLabel: incoming.amountLabel || prev.amountLabel,
        pulseSeq: prev.pulseSeq + 1,
      };
      return;
    }

    if (preempt) {
      queueRef.current = [];
      setExiting(false);
      setActive(incoming);
      onEmitCenterBurst?.({ isGrand: incoming.isGrand, originY: compactStage ? 0.34 : 0.27 });
      return;
    }

    if (!activeRef.current) {
      setExiting(false);
      setActive(incoming);
      onEmitCenterBurst?.({ isGrand: incoming.isGrand, originY: compactStage ? 0.34 : 0.27 });
    } else if (queueRef.current.length < 4) {
      queueRef.current.push(incoming);
    }
  };

  // Advance serial ceremony queue cleanly
  useEffect(() => {
    if (!active) return;
    const hasBacklog = queueRef.current.length > 0;
    const holdMs = hasBacklog ? 1750 : 2850;
    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, holdMs);
    const doneTimer = window.setTimeout(() => {
      const next = queueRef.current.shift() ?? null;
      setExiting(false);
      setActive(next);
      if (next) {
        onEmitCenterBurst?.({ isGrand: next.isGrand, originY: compactStage ? 0.34 : 0.27 });
      }
    }, holdMs + 320);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [active?.key, active?.pulseSeq, compactStage]);

  // Watch live feed arrivals & in-place combo upsert escalations (strictly skipping initial historical snapshot!)
  useEffect(() => {
    if (usingDemo) {
      highWaterLiveSeqRef.current = null;
      seenGiftCountByIdRef.current.clear();
      return;
    }
    if (liveItems.length === 0) {
      // Before first WS snapshot (`liveRoomGeneration === 0`), keep `null` so historical snapshot never replays;
      // once WS has connected to an empty room (`liveRoomGeneration >= 1`), arm at `liveLastSeq` so the very first live gift triggers!
      highWaterLiveSeqRef.current =
        (liveRoomGeneration ?? 0) > 0 ? (liveLastSeq ?? 0) : null;
      seenGiftCountByIdRef.current.clear();
      return;
    }
    const maxItemSeq = liveItems[liveItems.length - 1].seq;
    const effectiveSeq = Math.max(maxItemSeq, liveLastSeq ?? 0);
    if (highWaterLiveSeqRef.current === null || effectiveSeq < highWaterLiveSeqRef.current) {
      highWaterLiveSeqRef.current = effectiveSeq;
      seenGiftCountByIdRef.current.clear();
      for (const item of liveItems) {
        if (item.kind === "gift") {
          seenGiftCountByIdRef.current.set(item.id, item.num || 1);
        }
      }
      return;
    }
    if (effectiveSeq <= highWaterLiveSeqRef.current) return;
    const prevSeq = highWaterLiveSeqRef.current;
    highWaterLiveSeqRef.current = effectiveSeq;

    if (!fxEnabled || mode === "off") {
      for (const item of liveItems) {
        if (item.kind === "gift") {
          seenGiftCountByIdRef.current.set(item.id, item.num || 1);
        }
      }
      return;
    }
    for (const item of liveItems) {
      const isNewSeq = item.seq > prevSeq;
      const isEscalatedGift =
        item.kind === "gift" &&
        (item.num || 1) > (seenGiftCountByIdRef.current.get(item.id) ?? 0);
      if (item.kind === "gift") {
        seenGiftCountByIdRef.current.set(item.id, item.num || 1);
      }
      if (!isNewSeq && !isEscalatedGift) continue;
      const cer = buildCeremonyFromFeedItem(item, mode, floodMode, serverPort, freezeStatic);
      if (cer) enqueueOrCoalesce(cer, false);
    }
  }, [usingDemo, liveItems, liveRoomGeneration, liveLastSeq, fxEnabled, mode, floodMode, serverPort, freezeStatic]);

  // Watch Darkroom `▶ 演练弹幕入场` extras
  useEffect(() => {
    if (!usingDemo) {
      highWaterAuditionLenRef.current = 0;
      return;
    }
    if (auditionExtras.length <= highWaterAuditionLenRef.current) {
      highWaterAuditionLenRef.current = auditionExtras.length;
      return;
    }
    const newest = auditionExtras[auditionExtras.length - 1];
    highWaterAuditionLenRef.current = auditionExtras.length;
    if (!newest || !fxEnabled || mode === "off") return;
    const cer = buildCeremonyFromFeedItem(newest, mode, false, serverPort, freezeStatic);
    if (cer) enqueueOrCoalesce(cer, false);
  }, [usingDemo, auditionExtras, fxEnabled, mode, serverPort, freezeStatic]);

  // Watch explicit Darkroom `✨ 试放礼物/上舰特效` button (always previews immediately!)
  useEffect(() => {
    if (!auditionSignal || auditionSignal.seq <= lastSignalSeqRef.current) return;
    lastSignalSeqRef.current = auditionSignal.seq;
    enqueueOrCoalesce(buildAuditionCeremony(auditionSignal), true);
  }, [auditionSignal]);

  const packCeremony = useMemo(() => {
    const c = extPack?.ceremony;
    if (!c) return null;
    return {
      giftHaloUrl: resolveThemePackAssetUrl(c.gift_halo_asset, serverPort),
      guardHaloUrl: resolveThemePackAssetUrl(c.guard_halo_asset, serverPort),
      giftBurstUrl: resolveThemePackAssetUrl(c.gift_burst_webp, serverPort),
      guardBurstUrl: resolveThemePackAssetUrl(c.guard_burst_webp, serverPort),
      scBurstUrl: resolveThemePackAssetUrl(c.sc_burst_webp, serverPort),
    };
  }, [extPack, serverPort]);

  if (!active) return null;

  const isGuard = active.kind === "guard";
  const isSc = active.kind === "super_chat";
  const ringPrimary =
    isGuard && active.guardLevel === 1
      ? "#FDE047"
      : isGuard && active.guardLevel === 2
        ? "#E879F9"
        : isGuard
          ? "#38BDF8"
          : tokens.accent;
  const ringSecondary =
    isGuard && active.guardLevel === 1
      ? "#FB7185"
      : isGuard && active.guardLevel === 2
        ? "#FDE68A"
        : tokens.secondary;

  const customHaloUrl = isGuard
    ? packCeremony?.guardHaloUrl || packCeremony?.giftHaloUrl
    : packCeremony?.giftHaloUrl;
  const customBurstUrl = isGuard
    ? packCeremony?.guardBurstUrl
    : isSc
      ? packCeremony?.scBurstUrl || packCeremony?.giftBurstUrl
      : packCeremony?.giftBurstUrl;

  const artSize = compactStage ? 58 : 74;
  const haloSize = compactStage ? 116 : 146;

  return (
    <>
      <style>{CEREMONY_KEYFRAMES}</style>
      <div
        data-canto-ceremony={active.kind}
        aria-hidden="true"
        style={{
          position: "absolute",
          left: "50%",
          top: compactStage ? "34px" : "clamp(42px, 11%, 76px)",
          zIndex: 32,
          width: "min(86%, 320px)",
          pointerEvents: "none",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          animation: exiting
            ? "cantoCeremonyExit 300ms cubic-bezier(0.4, 0, 1, 1) forwards"
            : "cantoCeremonyEnter 380ms cubic-bezier(0.22, 1.25, 0.36, 1) forwards",
        }}
      >
        {/* Spotlight Artwork Pedestal + Rotating Magic Rings + Custom Burst Slot */}
        <div
          style={{
            position: "relative",
            width: `${haloSize}px`,
            height: `${haloSize - 10}px`,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {/* Radial Spotlight Glow & 12-Ray Volumetric Starburst */}
          <div
            style={{
              position: "absolute",
              inset: "-10px",
              borderRadius: "999px",
              background: `radial-gradient(circle, ${ringPrimary}55 0%, ${ringSecondary}26 44%, rgba(0,0,0,0) 72%)`,
            }}
          />
          <svg
            viewBox="0 0 160 160"
            style={{
              position: "absolute",
              width: `${haloSize + 14}px`,
              height: `${haloSize + 14}px`,
              opacity: 0.78,
              animation: freezeStatic ? undefined : "cantoCeremonySpinSlow 14s linear infinite",
            }}
          >
            {Array.from({ length: 12 }).map((_, idx) => (
              <polygon
                key={idx}
                points="80,8 84,64 76,64"
                fill={idx % 2 === 0 ? ringPrimary : ringSecondary}
                opacity={idx % 2 === 0 ? "0.38" : "0.22"}
                transform={`rotate(${idx * 30} 80 80)`}
              />
            ))}
          </svg>

          {/* Theme / Author Custom Magic Astrolabe Halo */}
          {customHaloUrl ? (
            <img
              src={customHaloUrl}
              alt=""
              style={{
                position: "absolute",
                width: `${haloSize}px`,
                height: `${haloSize}px`,
                objectFit: "contain",
                animation: freezeStatic ? undefined : "cantoCeremonySpinSlow 11s linear infinite",
              }}
            />
          ) : (
            <svg
              viewBox="0 0 140 140"
              style={{
                position: "absolute",
                width: `${haloSize - 6}px`,
                height: `${haloSize - 6}px`,
                animation: freezeStatic ? undefined : "cantoCeremonySpinReverse 10s linear infinite",
              }}
            >
              <circle
                cx="70"
                cy="70"
                r="58"
                fill="none"
                stroke={ringPrimary}
                strokeWidth="1.6"
                strokeDasharray="7 5"
                opacity="0.88"
              />
              <circle
                cx="70"
                cy="70"
                r="47"
                fill="none"
                stroke={ringSecondary}
                strokeWidth="1.2"
                opacity="0.72"
              />
              <polygon
                points="70,10 74,20 70,17 66,20"
                fill="#FFFFFF"
              />
              <polygon
                points="70,130 74,120 70,123 66,120"
                fill="#FFFFFF"
              />
              <polygon
                points="10,70 20,74 17,70 20,66"
                fill={ringSecondary}
              />
              <polygon
                points="130,70 120,74 123,70 120,66"
                fill={ringSecondary}
              />
            </svg>
          )}

          {/* Guard 3-Tier Heraldic Wings Behind User Avatar */}
          {isGuard && (
            <GuardHeraldicCrestSvg
              guardLevel={
                active.guardLevel === 1 || active.guardLevel === 2 ? active.guardLevel : 3
              }
            />
          )}

          {/* Actual HD Bilibili Gift Artwork / Guard User Avatar Centerpiece */}
          <div
            style={{
              position: "relative",
              zIndex: 3,
              width: `${artSize}px`,
              height: `${artSize}px`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              animation: freezeStatic ? undefined : "cantoCeremonyFloat 2.1s ease-in-out infinite",
            }}
          >
            {active.artworkUrl && (
              <img
                src={active.artworkUrl}
                alt={active.giftName}
                data-ceremony-hero-art="true"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: isGuard || isSc ? "cover" : "contain",
                  borderRadius: isGuard || isSc ? "999px" : "14px",
                  border:
                    isGuard || isSc
                      ? `2.5px solid ${ringPrimary}`
                      : "none",
                  boxShadow:
                    isGuard || isSc
                      ? `0 0 18px ${ringPrimary}99, 0 6px 16px rgba(0,0,0,0.45)`
                      : "none",
                  filter:
                    !isGuard && !isSc
                      ? `drop-shadow(0 6px 14px rgba(0,0,0,0.45)) drop-shadow(0 0 12px ${ringPrimary}99)`
                      : undefined,
                }}
              />
            )}

            {/* Combo Multiplier Pop Pill on Gift Artwork */}
            {!isGuard && !isSc && active.num > 1 && (
              <span
                key={active.pulseSeq}
                style={{
                  position: "absolute",
                  right: "-12px",
                  bottom: "-4px",
                  padding: "1px 8px",
                  borderRadius: "999px",
                  background: `linear-gradient(135deg, ${ringPrimary}, ${ringSecondary})`,
                  color: "#090612",
                  fontWeight: 900,
                  fontSize: "13px",
                  letterSpacing: "0.02em",
                  boxShadow: "0 4px 12px rgba(0,0,0,0.45)",
                  border: "1.5px solid rgba(255,255,255,0.9)",
                  animation: "cantoCeremonyComboPop 260ms cubic-bezier(0.22, 1.3, 0.36, 1)",
                }}
              >
                ×{active.num}
              </span>
            )}
          </div>

          {/* Optional 3rd-Party Author Custom Animated Burst WebP Overlay */}
          {customBurstUrl && !freezeStatic && (
            <img
              src={customBurstUrl}
              alt=""
              style={{
                position: "absolute",
                inset: "-16px",
                width: "calc(100% + 32px)",
                height: "calc(100% + 32px)",
                objectFit: "contain",
                zIndex: 4,
              }}
            />
          )}
        </div>

        {/* Spotlight Ribbon Plaque Underneath Artwork */}
        <div
          style={{
            marginTop: "-6px",
            position: "relative",
            zIndex: 5,
            maxWidth: "100%",
            padding: compactStage ? "5px 12px" : "6px 15px",
            borderRadius: "999px",
            background: tokens.isLight
              ? "linear-gradient(135deg, rgba(255,252,254,0.96), rgba(253,242,248,0.94))"
              : "linear-gradient(135deg, rgba(14,10,30,0.94), rgba(28,16,52,0.92))",
            border: `1.5px solid ${ringPrimary}bb`,
            boxShadow: `0 8px 22px rgba(0,0,0,0.36), 0 0 16px ${ringPrimary}44`,
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "center",
            gap: "4px 6px",
            textAlign: "center",
            color: tokens.isLight ? "#1F122B" : "#FAF5FF",
            fontSize: compactStage ? "11.5px" : "12.5px",
            lineHeight: 1.3,
          }}
        >
          <span
            style={{
              fontWeight: 800,
              color: tokens.isLight ? "#831843" : ringPrimary,
              overflowWrap: "anywhere",
            }}
          >
            {active.userName}
          </span>
          <span style={{ opacity: 0.84, fontSize: "11px", overflowWrap: "anywhere" }}>
            {active.boxName ? `${active.boxName}爆出` : active.actionLabel}
          </span>
          <span
            style={{
              fontWeight: 800,
              overflowWrap: "anywhere",
            }}
          >
            {active.giftName}
          </span>
          {active.amountLabel && (
            <span
              style={{
                padding: "1px 7px",
                borderRadius: "999px",
                background: `${ringPrimary}2b`,
                border: `1px solid ${ringPrimary}88`,
                color: tokens.isLight ? "#701A75" : "#FEF08A",
                fontWeight: 800,
                fontSize: "11px",
                fontFamily: "var(--canto-font-mono, ui-monospace, monospace)",
                whiteSpace: "nowrap",
              }}
            >
              {active.amountLabel}
            </span>
          )}
        </div>
      </div>
    </>
  );
};
