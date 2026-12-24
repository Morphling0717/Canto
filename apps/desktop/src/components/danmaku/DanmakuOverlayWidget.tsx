import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type {
  ActiveSuperChat,
  ChatFeedItem,
  DanmakuAssistantConfig,
  ResolvedDanmakuConfig,
} from "../../types";
import {
  CantoStageFxHost,
  useSharedStageFx,
  type CantoStageFxHandle,
} from "../theme/CantoStageFxHost";
import { classifyChatItemFx } from "../theme/cantoFxBudget";
import {
  canonicalizeDanmakuLayoutId,
  getDanmakuLayoutMeta,
  resolveCantoSurfaceTokens,
  resolveDanmakuVisualConfig,
  themeRgba,
} from "../theme/cantoThemeSuites";
import {
  buildExternalPackRootCssVars,
  ExternalPackSceneLayers,
  hasCustomPackOrnaments,
  hasCustomPackTopCrest,
  isExternalVariantFrameless,
  isPureCanvasPack,
  packReplacesNativeFrameBox,
  resolveBaseCoutureSuite,
  resolveExternalPackVariantId,
  resolveThemePackAssetUrl,
  useExternalThemePack,
} from "../theme/externalThemePacks";
import {
  isCoutureSuiteTheme,
  type CoutureShellThemeId,
} from "../lyrics/platform/lyricsThemeContract";
import { useChatFeedStream } from "./chatFeedStore";
import {
  adaptActivityTicker,
  adaptChatFeedItem,
  adaptPinnedSuperChats,
  adaptRoomRuntimeMeta,
  adaptRuntimeSettings,
} from "./platform/danmakuPresentationAdapter";
import { CoutureDanmakuShell } from "./platform/CoutureDanmakuShell";
import {
  DanmakuPlatformBadgeContext,
  resolveDanmakuThemeKit,
} from "./platform/CoutureDanmakuKit";
import { formatRoomOnlineLabel } from "./platform/eventContract";
import { StageRoot } from "./platform/StageRoot";
import { CantoGiftCeremonyStage } from "./platform/primitives/CantoGiftCeremonyStage";
import {
  CantoStageMediaFxHost,
  hasExternalThemeCustomAnimations,
  hasExternalThemeCustomSpotlight,
} from "./vap/CantoStageMediaFxHost";
import { danmakuThemeRegistry } from "./platform/themeRegistry";
import { DepthCascadeEngine, DepthSpotlightBackdrop } from "./layouts/DepthCascadeEngine";
import { DuetDialogEngine } from "./layouts/DuetDialogEngine";
import { FloatingStreamEngine } from "./layouts/FloatingStreamEngine";
import { OrbitalCompactEngine } from "./layouts/OrbitalCompactEngine";
import { SpotlightSplitEngine } from "./layouts/SpotlightSplitEngine";
import { VerticalScrollEngine } from "./layouts/VerticalScrollEngine";
import {
  doesTickerMatchEnterMode,
  filterDanmakuFeedItems,
  mergeActivityBurst,
  selectPriorityBoundedItems,
  type ActivityBurstBucket,
} from "./danmakuStreamPolicy";
import {
  buildDemoActiveSuperChats,
  DEMO_DANMAKU_ITEMS,
} from "./danmakuSkins";

export interface DanmakuAuditionFxSignal {
  seq: number;
  kind: "gift" | "super_chat" | "guard" | "blind_box" | "entry" | "special";
  /** Explicit Bilibili official VAP effect_id (e.g. 397/398/399/643/701/715) triggered from Darkroom preview library */
  officialEffectId?: number;
  guardLevel?: 1 | 2 | 3;
  giftName?: string;
  amountLabel?: string;
  prizeIconUrl?: string;
}

export interface DanmakuOverlayWidgetProps {
  serverPort?: number;
  config?: Partial<DanmakuAssistantConfig> | null;
  /** Override width/height (e.g. when embedded in StageComposite or fixed-size tile) */
  width?: number;
  height?: number;
  /** True when rendered inside Spout2 WGC offscreen WebView2 (enables static-sticker freeze if configured) */
  isSpout?: boolean;
  /** Show curated demo chat items when live room stream has no items yet */
  demoWhenIdle?: boolean;
  /** Pure demo mode (never opens `/ws/chat`, used in Darkroom audition when "演示样片" is active) */
  forceDemoOnly?: boolean;
  /** Fill parent container (`100% × 100%`) instead of fixed pixel `overlay_width × overlay_height` */
  fillParent?: boolean;
  /** Optional cover-extracted palette when `color_mode === "cover_auto"` */
  coverPalette?: { primary: string; secondary: string } | null;
  /** Optional Darkroom live FX audition trigger (`✨ 试放礼物 / 上舰特效`) */
  auditionFxSignal?: DanmakuAuditionFxSignal | null;
  /** Optional Darkroom live arrival & FLIP reflow audition trigger (`▶ 演练弹幕入场`) */
  auditionArrivalSeq?: number;
}

function buildFontStack(customFamily?: string): string | undefined {
  const trimmed = (customFamily || "").trim();
  if (!trimmed) return undefined;
  const escaped = trimmed.replace(/"/g, '\\"');
  return `"${escaped}", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif`;
}

/**
 * Pure transparent OBS Browser Source & Spout2 `SpoutHudAtlas` VTuber Live Danmaku Stage.
 *
 * Architecture:
 * - 4-Layer Decoupled Stage Container (`DanmakuStageFrame`):
 *   Layer 0 Interior Backdrop (`panel_bg_opacity`) | Layer 1 Independent Outer Frame & Crest (`frame_opacity`)
 *   | Layer 2 Safe-Padded Content Stream (`text_opacity`) | Layer 3 Demand-Driven GPU FX (`CantoStageFxHost`)
 * - 4 Structurally Independent Layouts (`card` / `bubble` / `compact` / `stream`) × 14 Theme Visual Systems
 * - 5-Tier Viewer Identity Ladder (`normal` / `fan` / `captain` / `admiral` / `governor`)
 * - 4 Dedicated Special Event Centerpiece Prototypes (Gift+BlindBox / SuperChat / Guard / RedPocket)
 * - Zero-dependency GPU FLIP smooth upward reflow + graceful top-edge dissolve + flood protection (>20 msg/s)
 */
export const DanmakuOverlayWidget: React.FC<DanmakuOverlayWidgetProps> = ({
  serverPort = 29580,
  config: configProp,
  width,
  height,
  isSpout = false,
  demoWhenIdle = false,
  forceDemoOnly = false,
  fillParent = false,
  coverPalette = null,
  auditionFxSignal = null,
  auditionArrivalSeq = 0,
}) => {
  const { state: liveFeed } = useChatFeedStream(!forceDemoOnly, serverPort);

  const cfg = useMemo<ResolvedDanmakuConfig>(
    () =>
      resolveDanmakuVisualConfig({
        ...liveFeed.config,
        ...(configProp ?? {}),
      }),
    [liveFeed.config, configProp],
  );
  const extPack = useExternalThemePack(cfg.theme, serverPort);
  const packHasOrnaments = hasCustomPackOrnaments(extPack);

  const canonicalLayout = canonicalizeDanmakuLayoutId(cfg.overlay_layout);
  const layoutMeta = getDanmakuLayoutMeta(canonicalLayout);

  // Effective surface opacity for light/dark polarity detection:
  // if either per-row cards OR outer stage backdrop is visible, honor theme light/dark polarity.
  const effectiveBackdropOpacity = Math.max(
    canonicalLayout === "floating_stream" ? 0 : cfg.card_bg_opacity,
    cfg.panel_bg_opacity,
  );

  const tokens = useMemo(
    () =>
      resolveCantoSurfaceTokens({
        theme: cfg.theme,
        accentColor: cfg.accent_color,
        secondaryColor: cfg.accent_secondary_color,
        textColor: cfg.text_color,
        mutedColor: cfg.meta_color,
        strokeColor: cfg.stroke_color,
        bgColor: cfg.bg_color,
        bgOpacity: effectiveBackdropOpacity,
        strokeWidth: cfg.stroke_width,
        textShadowStrength: cfg.text_shadow_strength,
        coverPalette,
        colorMode: cfg.color_mode,
      }),
    [cfg, effectiveBackdropOpacity, coverPalette, extPack],
  );

  const freezeStatic = Boolean(isSpout && cfg.spout_freeze_stickers);
  const maxItems = Math.max(6, Math.min(80, cfg.overlay_max_items));
  const usingDemo = forceDemoOnly || (demoWhenIdle && liveFeed.items.length === 0);

  // Darkroom live single-item arrival audition queue (exercises real entrance + GPU FLIP + particles!)
  const [auditionExtras, setAuditionExtras] = useState<ChatFeedItem[]>([]);
  const lastArrivalSeqRef = useRef<number>(auditionArrivalSeq);
  const auditionFreshIdsRef = useRef<Set<string>>(new Set());

  // Shared FX host (when mounted inside StageCompositeView) vs standalone demand-driven FX host
  const sharedFx = useSharedStageFx();
  const localFxRef = useRef<CantoStageFxHandle | null>(null);
  const fxEnabled = cfg.enable_animations && cfg.gift_fx_enabled && cfg.fx_intensity > 0.02;

  useEffect(() => {
    if (!usingDemo) {
      if (auditionExtras.length > 0) setAuditionExtras([]);
      return;
    }
    if (auditionArrivalSeq <= lastArrivalSeqRef.current) return;
    lastArrivalSeqRef.current = auditionArrivalSeq;

    const template = DEMO_DANMAKU_ITEMS[(auditionArrivalSeq - 1) % DEMO_DANMAKU_ITEMS.length];
    const cloned: ChatFeedItem = {
      ...template,
      id: `audition-live-${auditionArrivalSeq}-${template.id}`,
      seq: 10_000 + auditionArrivalSeq,
      timestamp_ms: Date.now(),
    };
    auditionFreshIdsRef.current.add(cloned.id);
    if (auditionFreshIdsRef.current.size > 16) {
      auditionFreshIdsRef.current = new Set([cloned.id]);
    }
    setAuditionExtras((prev) => [...prev.slice(-11), cloned]);

    if (fxEnabled) {
      const fx = classifyChatItemFx(cloned);
      if (fx) {
        const payload = {
          id: `aud-arr-fx-${cloned.id}`,
          theme: cfg.theme,
          accent: tokens.accent,
          secondary: tokens.secondary,
          priority: fx.priority,
          intensity: fx.intensity * cfg.fx_intensity,
          originX: 0.52,
          originY: 0.72,
        };
        if (sharedFx) {
          sharedFx.submitBurst(payload);
        } else {
          localFxRef.current?.triggerBurst(payload);
        }
      }
    }
  }, [
    usingDemo,
    auditionArrivalSeq,
    auditionExtras.length,
    fxEnabled,
    cfg.theme,
    cfg.fx_intensity,
    tokens.accent,
    tokens.secondary,
    sharedFx,
  ]);

  const rawItems: ChatFeedItem[] = useMemo(() => {
    const source = usingDemo
      ? [...DEMO_DANMAKU_ITEMS, ...auditionExtras]
      : liveFeed.items;
    return filterDanmakuFeedItems(source, cfg);
  }, [
    usingDemo,
    auditionExtras,
    liveFeed.items,
    cfg.show_gifts,
    cfg.show_free_gifts,
    cfg.show_super_chat,
    cfg.show_guard,
    cfg.show_red_pocket,
    cfg.show_like,
    cfg.enter_mode,
    cfg.hide_song_commands,
    cfg.min_gift_milli_cny,
  ]);

  const deferredItems = useDeferredValue(rawItems);
  const visibleItems = useMemo(
    () => selectPriorityBoundedItems(deferredItems, maxItems),
    [deferredItems, maxItems],
  );

  // High-water sequence tracker so historical snapshots NEVER fire celebration fireworks or entrance spam!
  const highWaterSeqRef = useRef<number | null>(null);
  const freshIdsRef = useRef<Set<string>>(new Set());
  const arrivalTimestampsRef = useRef<number[]>([]);
  const floodCooldownTimerRef = useRef<number | null>(null);
  const [floodMode, setFloodMode] = useState(false);

  useEffect(() => {
    return () => {
      if (floodCooldownTimerRef.current !== null) {
        window.clearTimeout(floodCooldownTimerRef.current);
        floodCooldownTimerRef.current = null;
      }
    };
  }, []);

  // Detect genuinely new live arrivals & trigger GPU gift/SC/guard bursts
  useEffect(() => {
    if (usingDemo) {
      highWaterSeqRef.current = null;
      freshIdsRef.current.clear();
      setFloodMode(false);
      return;
    }
    const items = liveFeed.items;
    if (items.length === 0) {
      highWaterSeqRef.current = 0;
      setFloodMode(false);
      return;
    }
    const maxSeq = items[items.length - 1].seq;
    if (highWaterSeqRef.current === null || maxSeq < highWaterSeqRef.current) {
      highWaterSeqRef.current = maxSeq;
      freshIdsRef.current.clear();
      return;
    }

    if (maxSeq <= highWaterSeqRef.current) return;

    const prevWatermark = highWaterSeqRef.current;
    highWaterSeqRef.current = maxSeq;

    const now = performance.now();
    const newlyArrived = items.filter((it) => it.seq > prevWatermark);
    for (const it of newlyArrived) {
      freshIdsRef.current.add(it.id);
      arrivalTimestampsRef.current.push(now);
    }
    if (freshIdsRef.current.size > maxItems * 2) {
      const keep = new Set(items.slice(-maxItems).map((x) => x.id));
      freshIdsRef.current = keep;
    }
    // Sliding 1-second rate detector with automatic silent-cooldown recovery:
    // enters flood protection at >12 msg/s and exits automatically once traffic cools (<6 msg/s for 1.5s).
    arrivalTimestampsRef.current = arrivalTimestampsRef.current.filter((t) => now - t <= 1000);
    const rate = arrivalTimestampsRef.current.length;
    if (rate > 12) {
      setFloodMode(true);
      if (floodCooldownTimerRef.current !== null) {
        window.clearTimeout(floodCooldownTimerRef.current);
      }
      floodCooldownTimerRef.current = window.setTimeout(() => {
        floodCooldownTimerRef.current = null;
        const checkNow = performance.now();
        arrivalTimestampsRef.current = arrivalTimestampsRef.current.filter((t) => checkNow - t <= 1000);
        if (arrivalTimestampsRef.current.length < 6) {
          setFloodMode(false);
        }
      }, 1500);
    } else if (rate < 6 && floodCooldownTimerRef.current === null) {
      setFloodMode(false);
    }

    if (!fxEnabled) return;

    for (const it of newlyArrived) {
      const fx = classifyChatItemFx(it);
      if (!fx) continue;
      const payload = {
        id: `dm-fx-${it.id}`,
        theme: cfg.theme,
        accent: tokens.accent,
        secondary: tokens.secondary,
        priority: fx.priority,
        intensity: fx.intensity * cfg.fx_intensity,
        originX: 0.52,
        originY: 0.68,
        coalesceKey: fx.coalesceKey,
      };
      if (sharedFx) {
        sharedFx.submitBurst(payload);
      } else {
        localFxRef.current?.triggerBurst(payload);
      }
    }
  }, [
    usingDemo,
    liveFeed.items,
    maxItems,
    fxEnabled,
    cfg.theme,
    cfg.fx_intensity,
    tokens.accent,
    tokens.secondary,
    sharedFx,
  ]);

  // Live Darkroom FX Audition trigger (`✨ 试放礼物 / 上舰特效`)
  const lastAuditionSeqRef = useRef<number>(auditionFxSignal?.seq ?? 0);
  const [auditionFlash, setAuditionFlash] = useState<string | null>(null);
  useEffect(() => {
    if (!auditionFxSignal || auditionFxSignal.seq <= lastAuditionSeqRef.current) return;
    lastAuditionSeqRef.current = auditionFxSignal.seq;

    const usesMediaFxAudition =
      Boolean(auditionFxSignal.officialEffectId) ||
      cfg.official_fx_style === "bilibili_official" ||
      (cfg.official_fx_style === "theme_custom" &&
        (hasExternalThemeCustomAnimations(extPack) ||
          !hasExternalThemeCustomSpotlight(extPack)));

    if (usesMediaFxAudition) {
      const label = auditionFxSignal.giftName
        ? `🎬 官方动画试放 · ${auditionFxSignal.giftName}`
        : "🎬 B 站官方特效试放中";
      setAuditionFlash(label);
      const timer = window.setTimeout(() => setAuditionFlash(null), 2000);
      return () => window.clearTimeout(timer);
    }

    if (cfg.official_fx_style === "off") return;

    const isCritical = auditionFxSignal.kind === "guard";
    const label =
      auditionFxSignal.kind === "guard"
        ? "♛ 总督降临 · 原厂聚光特效试放"
        : auditionFxSignal.kind === "super_chat"
          ? "✦ 醒目留言 SC · 原厂聚光特效试放"
          : "🎁 璀璨盲盒 · 原厂聚光特效试放";
    setAuditionFlash(label);
    const timer = window.setTimeout(() => setAuditionFlash(null), 2200);

    const payload = {
      id: `audition-${auditionFxSignal.seq}`,
      theme: cfg.theme,
      accent: tokens.accent,
      secondary: tokens.secondary,
      priority: isCritical ? ("critical" as const) : ("high" as const),
      intensity: Math.max(0.8, cfg.fx_intensity) * (isCritical ? 1.35 : 1.1),
      originX: 0.5,
      originY: 0.55,
    };
    if (sharedFx) {
      sharedFx.submitBurst(payload);
    } else {
      localFxRef.current?.triggerBurst(payload);
    }
    return () => window.clearTimeout(timer);
  }, [
    auditionFxSignal,
    cfg.theme,
    cfg.fx_intensity,
    cfg.official_fx_style,
    extPack,
    tokens.accent,
    tokens.secondary,
    sharedFx,
  ]);

  const activeSuperChats: ActiveSuperChat[] = useMemo(() => {
    if (!cfg.show_sc_ticker || !cfg.show_super_chat) return [];
    return usingDemo ? buildDemoActiveSuperChats() : liveFeed.activeSuperChats;
  }, [cfg.show_sc_ticker, cfg.show_super_chat, usingDemo, liveFeed.activeSuperChats]);

  const isCanvasBase = isPureCanvasPack(extPack);
  const extVariantId = resolveExternalPackVariantId(extPack, cfg.theme_variant);
  const extVariantFrameless = isExternalVariantFrameless(extPack, extVariantId);
  const packSuppliesFrame = packReplacesNativeFrameBox(extPack, {
    target: "danmaku",
    orientation: layoutMeta.orientation,
    layoutId: canonicalLayout,
    variantId: extVariantId,
  });

  const platformLookupTheme = isCanvasBase
    ? "canvas"
    : extPack
      ? resolveBaseCoutureSuite(extPack, "nocturne")
      : cfg.theme;

  const platformTheme = useMemo(() => {
    if (canonicalLayout !== "signature") {
      return undefined;
    }
    if (isCanvasBase) {
      return danmakuThemeRegistry.get("canvas");
    }
    if (extPack && extPack.ornaments.frame_svg) {
      // Legacy v1 external packs with frame_svg on non-canvas base Suite render via CoutureDanmakuShell
      return undefined;
    }
    return danmakuThemeRegistry.get(platformLookupTheme);
  }, [canonicalLayout, isCanvasBase, platformLookupTheme, extPack]);

  // 1-second lightweight countdown clock when active pinned SCs exist
  const [scClockMs, setScClockMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (activeSuperChats.length === 0) return;
    setScClockMs(Date.now());
    const id = window.setInterval(() => setScClockMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeSuperChats.length]);

  const rawBoxW = width ?? cfg.overlay_width;
  const rawBoxH = height ?? cfg.overlay_height;
  // Defensive aspect guard: never stretch a horizontal handscroll into a tall portrait box
  const boxW =
    canonicalLayout === "vertical_scroll" && rawBoxH > rawBoxW * 1.15
      ? Math.max(rawBoxW, 720)
      : rawBoxW;
  const boxH =
    canonicalLayout === "vertical_scroll" && rawBoxH > rawBoxW * 1.15
      ? Math.min(rawBoxH, 460)
      : rawBoxH;
  const fontStack = buildFontStack(cfg.font_family);

  // 4-second short-window burst aggregation for welcome & interaction ticker
  const [activityBurst, setActivityBurst] = useState<ActivityBurstBucket | null>(null);
  const lastTickerKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (usingDemo || cfg.enter_mode === "off") {
      setActivityBurst(null);
      lastTickerKeyRef.current = null;
      return;
    }
    const t = liveFeed.latestTicker;
    if (!t || !doesTickerMatchEnterMode(t, cfg.enter_mode)) {
      if (!doesTickerMatchEnterMode(t, cfg.enter_mode)) {
        setActivityBurst(null);
      }
      return;
    }
    const key = `${liveFeed.roomGeneration}:${t.seq}:${t.id}`;
    if (lastTickerKeyRef.current === key) return;
    lastTickerKeyRef.current = key;
    setActivityBurst((prev) => mergeActivityBurst(prev, t, Date.now(), 4000));
  }, [usingDemo, cfg.enter_mode, liveFeed.roomGeneration, liveFeed.latestTicker]);

  const tickerText = useMemo(() => {
    if (cfg.enter_mode === "off") return null;
    if (usingDemo) {
      return cfg.enter_mode === "guard_only"
        ? "欢迎总督 流光总督大人 降临歌回直播间"
        : "进房路人 等 3 人进入了直播间";
    }
    if (activityBurst) return activityBurst.latestText;
    const t = liveFeed.latestTicker;
    if (!t || !doesTickerMatchEnterMode(t, cfg.enter_mode)) return null;
    if (t.kind === "interact") return `${t.user?.name || "观众"} 进入了直播间`;
    if (t.kind === "like") return `♥ ${t.user?.name || "观众"} ${t.like_text}`;
    if (t.kind === "entry_effect") return t.copy_writing.replace(/<%|%>/g, "");
    return null;
  }, [cfg.enter_mode, usingDemo, activityBurst, liveFeed.latestTicker]);

  const isEventFreshById = (eventId: string) =>
    usingDemo ? auditionFreshIdsRef.current.has(eventId) : freshIdsRef.current.has(eventId);

  const platformEvents = useMemo(
    () =>
      visibleItems.map((it) =>
        adaptChatFeedItem(
          it,
          liveFeed.roomGeneration,
          serverPort,
          cfg.animate_bilibili_emots,
        ),
      ),
    [visibleItems, liveFeed.roomGeneration, serverPort, cfg.animate_bilibili_emots],
  );

  const platformPinnedScs = useMemo(
    () => adaptPinnedSuperChats(activeSuperChats, serverPort, scClockMs),
    [activeSuperChats, serverPort, scClockMs],
  );

  const platformActivity = useMemo(
    () => adaptActivityTicker(tickerText, liveFeed.latestTicker),
    [tickerText, liveFeed.latestTicker],
  );

  const platformRoomMeta = useMemo(
    () => adaptRoomRuntimeMeta(liveFeed.roomState, usingDemo),
    [liveFeed.roomState, usingDemo],
  );

  const isDualPlatform = useMemo(() => {
    const activePlatforms = platformRoomMeta?.activePlatforms;
    if (activePlatforms && activePlatforms.length >= 2) return true;
    if (
      platformRoomMeta?.bilibiliOnline != null &&
      platformRoomMeta?.douyinOnline != null
    ) {
      return true;
    }
    let hasBili = false;
    let hasDouyin = false;
    for (const it of visibleItems) {
      const p = it.platform || it.user?.platform;
      if (p === "douyin") hasDouyin = true;
      else if (it.user || it.platform === "bilibili") hasBili = true;
      if (hasBili && hasDouyin) return true;
    }
    return false;
  }, [platformRoomMeta, visibleItems]);

  const douyinLiveItems = useMemo(
    () =>
      liveFeed.items.filter(
        (it) => it.platform === "douyin" || it.user?.platform === "douyin",
      ),
    [liveFeed.items],
  );

  const packHasTopCrest = hasCustomPackTopCrest(extPack, "danmaku", {
    orientation: layoutMeta.orientation,
    layoutId: canonicalLayout,
    variantId: extVariantId,
  });

  const platformSettings = useMemo(() => {
    const base = adaptRuntimeSettings(
      cfg,
      isSpout,
      freezeStatic,
      coverPalette,
      {
        width: boxW,
        height: boxH,
      },
      isDualPlatform,
    );
    if (!extPack) return base;
    if (isCanvasBase) {
      return {
        ...base,
        variantId: extVariantId,
        showStageHeader: packHasTopCrest ? false : base.showStageHeader,
      };
    }
    return packHasOrnaments
      ? {
          ...base,
          variantId: extVariantId,
          showOrnaments: false,
          showStageFrame: packSuppliesFrame ? false : base.showStageFrame,
          showStageHeader: packHasTopCrest ? false : base.showStageHeader,
        }
      : base;
  }, [
    cfg,
    isSpout,
    freezeStatic,
    coverPalette,
    boxW,
    boxH,
    isDualPlatform,
    extPack,
    isCanvasBase,
    extVariantId,
    packHasOrnaments,
    packSuppliesFrame,
    packHasTopCrest,
  ]);

  const platformFloodState = useMemo(
    () => ({
      active: floodMode,
      eventsPerSec: arrivalTimestampsRef.current.length,
    }),
    [floodMode],
  );

  const handlePlatformBurst = useMemo(
    () => (req: { themeId: string; intensity: "gentle" | "celebration" | "grand"; colors: readonly string[]; originYRatio?: number }) => {
      if (!fxEnabled) return;
      const payload = {
        id: `plat-fx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        theme: req.themeId,
        accent: req.colors[0] ?? tokens.accent,
        secondary: req.colors[1] ?? tokens.secondary,
        priority: req.intensity === "grand" ? ("critical" as const) : req.intensity === "celebration" ? ("high" as const) : ("normal" as const),
        intensity: (req.intensity === "grand" ? 1.35 : req.intensity === "celebration" ? 1.05 : 0.7) * cfg.fx_intensity,
        originX: 0.52,
        originY: req.originYRatio ?? 0.68,
      };
      if (sharedFx) {
        sharedFx.submitBurst(payload);
      } else {
        localFxRef.current?.triggerBurst(payload);
      }
    },
    [fxEnabled, tokens.accent, tokens.secondary, cfg.fx_intensity, sharedFx],
  );

  const renderSpatialStage = () => {
    const engineProps = {
      events: platformEvents,
      pinnedSuperChats: platformPinnedScs,
      latestActivity: platformActivity,
      roomMeta: platformRoomMeta,
      floodState: platformFloodState,
      cfg,
      tokens,
      isSpout,
      freezeStatic,
      isEventFresh: isEventFreshById,
    };

    let engineNode: React.ReactNode;
    switch (canonicalLayout) {
      case "spotlight_split":
        engineNode = <SpotlightSplitEngine {...engineProps} />;
        break;
      case "duet_dialog":
        engineNode = <DuetDialogEngine {...engineProps} />;
        break;
      case "depth_cascade":
        engineNode = <DepthCascadeEngine {...engineProps} />;
        break;
      case "vertical_scroll":
        engineNode = <VerticalScrollEngine {...engineProps} />;
        break;
      case "orbital_compact":
        engineNode = <OrbitalCompactEngine {...engineProps} />;
        break;
      case "signature":
        engineNode = <SpotlightSplitEngine {...engineProps} />;
        break;
      case "floating_stream":
      default:
        engineNode = <FloatingStreamEngine {...engineProps} />;
        break;
    }

    const isFrameless = canonicalLayout === "floating_stream" || extVariantFrameless;
    const resolvedCoutureTheme: CoutureShellThemeId = isCanvasBase
      ? "canvas"
      : extPack
        ? (resolveBaseCoutureSuite(extPack, "nocturne") as CoutureShellThemeId)
        : isCoutureSuiteTheme(cfg.theme)
          ? (cfg.theme as CoutureShellThemeId)
          : "nocturne";
    const kit = resolveDanmakuThemeKit(cfg, tokens);
    return (
      <DanmakuPlatformBadgeContext.Provider value={isDualPlatform}>
        <CoutureDanmakuShell
        theme={resolvedCoutureTheme}
        polarityOverride={
          extPack ? (extPack.polarity === "light" ? "light" : "dark") : undefined
        }
        orientation={layoutMeta.orientation}
        frameless={isFrameless}
        surfaceOpacity={cfg.panel_bg_opacity}
        frameOpacity={cfg.frame_opacity}
        showStageFrame={cfg.show_stage_frame}
        showStageHeader={packHasTopCrest ? false : cfg.show_stage_header}
        stageTitle={cfg.stage_title || extPack?.emblem_label || ""}
        showOrnaments={packHasOrnaments ? false : cfg.show_ornaments}
        hideNativeFrameLine={packSuppliesFrame}
        ornamentScale={cfg.ornament_scale}
        ambientMotionEnabled={cfg.ambient_motion_enabled}
        ornamentHueSync={cfg.ornament_hue_sync}
        colorMode={cfg.color_mode}
        accentColor={cfg.accent_color}
        secondaryColor={cfg.accent_secondary_color}
        bgColor={cfg.bg_color}
        frameBorderColor={cfg.frame_border_color}
        cornerRadius={cfg.corner_radius}
        coverPalette={coverPalette}
        showOnlineCount={cfg.show_online_count}
        fontScale={cfg.font_scale}
        statusFontScale={cfg.status_font_scale}
        cardPadding={cfg.card_padding}
        stagePaddingScale={cfg.stage_padding_scale}
        stageMaskCssUrl={resolveThemePackAssetUrl(
          layoutMeta.orientation === "handscroll"
            ? extPack?.stage_mask?.handscroll
            : extPack?.stage_mask?.portrait,
          serverPort,
        )}
        enableStageTilt={cfg.enable_stage_tilt}
        stageTiltDeg={cfg.stage_tilt_deg}
        stageWidthPx={boxW}
        stageHeightPx={boxH}
        bubbleWidthMode={cfg.bubble_width_mode}
        bubbleWidthPct={cfg.bubble_width_pct}
        messageAlign={cfg.message_align}
        roomMeta={platformRoomMeta}
        latestActivity={platformActivity}
        auditionFlash={auditionFlash}
        floodActive={floodMode}
        motionEnabled={cfg.enable_animations}
        backdropLayer={
          canonicalLayout === "depth_cascade" ? (
            <DepthSpotlightBackdrop kit={kit} />
          ) : undefined
        }
        externalSceneLayers={
          extPack && !isFrameless && packHasOrnaments ? (
            <ExternalPackSceneLayers
              pack={extPack}
              serverPort={serverPort}
              target="danmaku"
              orientation={layoutMeta.orientation}
              layoutId={canonicalLayout}
              variantId={extVariantId}
              bgOpacity={cfg.panel_bg_opacity}
              showFrame={cfg.show_stage_frame}
              frameOpacity={cfg.frame_opacity}
              showOrnaments={cfg.show_ornaments}
              ornamentScale={cfg.ornament_scale}
              ambientOn={cfg.enable_animations && cfg.ambient_motion_enabled && !floodMode}
              ornamentHueSync={cfg.ornament_hue_sync}
            />
          ) : undefined
        }
      >
        {engineNode}
      </CoutureDanmakuShell>
      </DanmakuPlatformBadgeContext.Provider>
    );
  };

  const packRootVars = useMemo(
    () => buildExternalPackRootCssVars(extPack, serverPort),
    [extPack, serverPort],
  );
  const effectivePolarity = extPack
    ? extPack.polarity === "light"
      ? "light"
      : "dark"
    : tokens.isLight
      ? "light"
      : "dark";

  const rootHasStatusBar =
    Boolean(platformActivity?.text) ||
    Boolean(cfg.show_online_count && formatRoomOnlineLabel(platformRoomMeta));
  const rootStatusFontPx = Math.max(
    12,
    Math.round(
      13 *
        Math.max(0.7, cfg.font_scale) *
        Math.max(0.75, cfg.status_font_scale ?? 1) *
        10,
    ) / 10,
  );
  const rootStatusBottomReserve = rootHasStatusBar
    ? Math.round(rootStatusFontPx + 26)
    : 0;

  return (
    <div
      data-canto-source="danmaku"
      data-canto-layout={canonicalLayout}
      data-canto-orientation={layoutMeta.orientation}
      data-canto-variant={extPack ? extVariantId : cfg.theme_variant || "default"}
      data-canto-polarity={effectivePolarity}
      data-canto-color-mode={cfg.color_mode}
      data-canto-hollow={cfg.panel_bg_opacity <= 0.01 ? "true" : "false"}
      data-canto-danmaku-skin={cfg.skin}
      data-canto-danmaku-layout={canonicalLayout}
      data-canto-danmaku-theme={cfg.theme}
      data-canto-ext-theme={extPack ? extPack.id : undefined}
      data-canto-motion={cfg.enable_animations ? "on" : "off"}
      style={{
        ...packRootVars,
        ["--canto-stage-pad-scale" as string]: String(cfg.stage_padding_scale ?? 1),
        ["--canto-status-reserve" as string]: `${rootStatusBottomReserve}px`,
        width: fillParent ? "100%" : `${boxW}px`,
        height: fillParent ? "100%" : `${boxH}px`,
        contain: "strict",
        containerType: "size",
        background: "transparent",
        backgroundColor: "rgba(0, 0, 0, 0)",
        fontFamily: fontStack,
      }}
      className="relative flex flex-col overflow-hidden select-none"
    >
      {extPack &&
        !isCanvasBase &&
        Boolean(platformTheme) &&
        canonicalLayout !== "floating_stream" &&
        !extVariantFrameless &&
        packHasOrnaments && (
          <ExternalPackSceneLayers
            pack={extPack}
            serverPort={serverPort}
            target="danmaku"
            orientation={layoutMeta.orientation}
            layoutId={canonicalLayout}
            variantId={extVariantId}
            planes={["backdrop"]}
            bgOpacity={cfg.panel_bg_opacity}
            showFrame={cfg.show_stage_frame}
            frameOpacity={cfg.frame_opacity}
            showOrnaments={cfg.show_ornaments}
            ornamentScale={cfg.ornament_scale}
            ambientOn={cfg.enable_animations && cfg.ambient_motion_enabled && !floodMode}
            ornamentHueSync={cfg.ornament_hue_sync}
          />
        )}

      {platformTheme ? (
        <StageRoot
          theme={platformTheme}
          streamEvents={platformEvents}
          pinnedSuperChats={platformPinnedScs}
          latestActivity={platformActivity}
          roomMeta={platformRoomMeta}
          floodState={platformFloodState}
          settings={platformSettings}
          auditionFlash={auditionFlash}
          isEventFresh={isEventFreshById}
          onEmitFxBurst={handlePlatformBurst}
        />
      ) : (
        renderSpatialStage()
      )}

      {extPack &&
        !isCanvasBase &&
        Boolean(platformTheme) &&
        canonicalLayout !== "floating_stream" &&
        !extVariantFrameless &&
        packHasOrnaments && (
          <ExternalPackSceneLayers
            pack={extPack}
            serverPort={serverPort}
            target="danmaku"
            orientation={layoutMeta.orientation}
            layoutId={canonicalLayout}
            variantId={extVariantId}
            planes={["frame", "ambient", "breakout"]}
            bgOpacity={cfg.panel_bg_opacity}
            showFrame={cfg.show_stage_frame}
            frameOpacity={cfg.frame_opacity}
            showOrnaments={cfg.show_ornaments}
            ornamentScale={cfg.ornament_scale}
            ambientOn={cfg.enable_animations && cfg.ambient_motion_enabled && !floodMode}
            ornamentHueSync={cfg.ornament_hue_sync}
          />
        )}

      {/* Layer 3: Demand-Driven GPU Particle FX Overlay (0 WebGL contexts until first gift/SC/guard!) */}
      {!sharedFx && (
        <CantoStageFxHost
          hostRef={localFxRef}
          theme={cfg.theme}
          quality={cfg.fx_quality}
          enabled={fxEnabled}
          fxIntensity={cfg.fx_intensity}
          className="z-30"
        />
      )}

      {/* Layer 3.5: Canto Built-In / Theme-Pack Spotlight Ceremony Showcase
          - When `canto_spotlight` or `theme_custom` spotlight: serves all platforms.
          - When `bilibili_official`: automatically serves Douyin high-value gifts (which have no Bilibili VAP asset)
            without double-triggering alongside Bilibili Official VAP! */}
      {(() => {
        const allPlatformSpotlight =
          cfg.official_fx_style === "canto_spotlight" ||
          (cfg.official_fx_style === "theme_custom" &&
            !hasExternalThemeCustomAnimations(extPack) &&
            hasExternalThemeCustomSpotlight(extPack));
        const douyinFallbackSpotlight =
          !allPlatformSpotlight && cfg.official_fx_style === "bilibili_official";
        return (
          <CantoGiftCeremonyStage
            mode={
              allPlatformSpotlight || douyinFallbackSpotlight
                ? cfg.ceremony_fx_mode
                : "off"
            }
            fxEnabled={fxEnabled}
            floodMode={floodMode}
            usingDemo={usingDemo}
            liveItems={allPlatformSpotlight ? liveFeed.items : douyinLiveItems}
            liveRoomGeneration={liveFeed.roomGeneration}
            liveLastSeq={liveFeed.lastSeq}
            auditionExtras={allPlatformSpotlight ? auditionExtras : []}
            auditionSignal={
              allPlatformSpotlight && !auditionFxSignal?.officialEffectId
                ? auditionFxSignal
                : null
            }
            tokens={tokens}
            extPack={extPack}
            serverPort={serverPort}
            freezeStatic={freezeStatic}
            compactStage={canonicalLayout === "vertical_scroll"}
            onEmitCenterBurst={({ isGrand, originY }) => {
              if (!fxEnabled) return;
              const payload = {
                id: `cer-burst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                theme: cfg.theme,
                accent: tokens.accent,
                secondary: tokens.secondary,
                priority: isGrand ? ("critical" as const) : ("high" as const),
                intensity: Math.max(0.85, cfg.fx_intensity) * (isGrand ? 1.35 : 1.1),
                originX: 0.5,
                originY,
              };
              if (sharedFx) {
                sharedFx.submitBurst(payload);
              } else {
                localFxRef.current?.triggerBurst(payload);
              }
            }}
          />
        );
      })()}

      {/* Layer 4: Default #1 Priority Official Bilibili VAP MP4+JSON & 3rd-Party Custom Video FX Player
          (Rendered above outer frame & stageMask so circular/arched frames never clip official Guard/Gift animations) */}
      <CantoStageMediaFxHost
        styleMode={cfg.official_fx_style}
        targetMode={cfg.official_fx_target}
        surface="danmaku"
        scale={cfg.official_fx_scale}
        fxEnabled={fxEnabled}
        floodMode={floodMode}
        usingDemo={usingDemo}
        liveItems={liveFeed.items}
        auditionExtras={auditionExtras}
        auditionSignal={auditionFxSignal}
        extPack={extPack}
        serverPort={serverPort}
      />
    </div>
  );
};
