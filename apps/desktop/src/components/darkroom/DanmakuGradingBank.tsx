import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Boxes, Check, ChevronDown, ChevronUp, Copy, Film, Play, RotateCcw, Search, Sparkles } from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import type {
  DanmakuAssistantConfig,
  DanmakuAvatarMode,
  DanmakuBubbleWidthMode,
  DanmakuCeremonyFxMode,
  DanmakuEnterMode,
  DanmakuMessageAlign,
  DanmakuOfficialFxStyle,
  DanmakuOfficialFxTarget,
} from "../../types";
import type { DanmakuAuditionFxSignal } from "../danmaku/DanmakuOverlayWidget";
import {
  buildOfficialFxCatalogUrl,
  type OfficialFxCatalogItem,
} from "../danmaku/vap/vapTypes";
import {
  hasExternalThemeCustomAnimations,
  hasExternalThemeCustomSpotlight,
} from "../danmaku/vap/CantoStageMediaFxHost";
import { buildChatImageProxyUrl } from "../danmaku/formatMoney";
import { danmakuThemeRegistry } from "../danmaku/platform/themeRegistry";
import {
  canonicalizeDanmakuLayoutId,
  CANTO_THEME_SUITES,
  DANMAKU_LAYOUT_PRESETS,
  getDanmakuLayoutMeta,
  isCanonicalDanmakuPresetSize,
  isSimpleCustomizableTheme,
  resolveDanmakuVisualConfig,
} from "../theme/cantoThemeSuites";
import { CantoFontPicker } from "./CantoFontPicker";
import {
  CANTO_WEIGHT_STEPS,
  ConsoleColorCell,
  ConsoleSlider,
  ConsoleToggle,
} from "./ConsolePrimitives";
import { ACCENT_PRESETS } from "./darkroomPresets";
import { SharedThemeControls } from "./SharedThemeControls";
import {
  isLegacyBundledPrismDuplicate,
  useExternalThemePack,
  useExternalThemePacks,
} from "../theme/externalThemePacks";

const ThemePackWorkshopModal = React.lazy(() =>
  import("./ThemePackWorkshopModal").then((m) => ({ default: m.ThemePackWorkshopModal })),
);

export interface DanmakuGradingBankProps {
  bank: "layout" | "color" | "type";
  danmakuCfg: DanmakuAssistantConfig;
  serverPort?: number;
  systemFonts: string[];
  loadingFonts: boolean;
  onRefreshFonts: () => void;
  onUpdateDanmaku: (patch: Partial<DanmakuAssistantConfig>, immediate?: boolean) => void;
  onAuditionGiftFx: (opts?: Omit<DanmakuAuditionFxSignal, "seq">) => void;
  onAuditionArrival: () => void;
  onOpenSuiteSync: () => void;
}

export const DanmakuGradingBank: React.FC<DanmakuGradingBankProps> = ({
  bank,
  danmakuCfg,
  serverPort = 29580,
  systemFonts,
  loadingFonts,
  onRefreshFonts,
  onUpdateDanmaku,
  onAuditionGiftFx,
  onAuditionArrival,
  onOpenSuiteSync,
}) => {
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [fxLibraryOpen, setFxLibraryOpen] = useState(false);
  const [fxCatalog, setFxCatalog] = useState<OfficialFxCatalogItem[]>([]);
  const [fxCatalogLoading, setFxCatalogLoading] = useState(false);
  const [fxSearch, setFxSearch] = useState("");
  const [fxCategory, setFxCategory] = useState<"gift" | "blind_box" | "guard" | "entry" | "special">("gift");
  const [fxSort, setFxSort] = useState<"price_desc" | "price_asc" | "cached">("price_desc");
  const [fxVisibleLimit, setFxVisibleLimit] = useState(60);
  const [copiedGiftFxUrl, setCopiedGiftFxUrl] = useState(false);
  const [customEmotesNotice, setCustomEmotesNotice] = useState<string | null>(null);
  const lastNonOffEnterModeRef = useRef<Exclude<DanmakuEnterMode, "off">>("ticker");

  useEffect(() => {
    if (!fxLibraryOpen) return;
    let cancelled = false;
    let followUpTimer: number | null = null;
    const loadCatalog = (initial: boolean) => {
      if (initial) setFxCatalogLoading(true);
      fetch(buildOfficialFxCatalogUrl(serverPort))
        .then((r) => (r.ok ? r.json() : []))
        .then((data) => {
          if (cancelled || !Array.isArray(data)) return;
          const rows = data as OfficialFxCatalogItem[];
          setFxCatalog(rows);
          // If backend background getGiftDetail batch enrichment is still filling missing names,
          // silently re-fetch once after 4s so newly named gifts pop in seamlessly!
          if (initial) {
            const unnamedGifts = rows.filter(
              (x) => x.kind === "gift" && x.display_name.startsWith("活动/限定礼物 #"),
            ).length;
            if (unnamedGifts > 20) {
              followUpTimer = window.setTimeout(() => loadCatalog(false), 4200);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled && initial) setFxCatalogLoading(false);
        });
    };
    loadCatalog(true);
    return () => {
      cancelled = true;
      if (followUpTimer !== null) window.clearTimeout(followUpTimer);
    };
  }, [fxLibraryOpen, serverPort]);

  useEffect(() => {
    setFxVisibleLimit(60);
  }, [fxCategory, fxSort, fxSearch]);

  const fxCategoryCounts = useMemo(() => {
    const counts = { gift: 0, blind_box: 0, guard: 0, entry: 0, special: 0 };
    for (const it of fxCatalog) {
      if (it.kind === "blind_box" || it.is_blind_box) counts.blind_box += 1;
      else if (it.kind === "guard") counts.guard += 1;
      else if (it.kind === "entry") counts.entry += 1;
      else if (it.kind === "special") counts.special += 1;
      else counts.gift += 1;
    }
    return counts;
  }, [fxCatalog]);

  // Real gift icon for realistic blind-box audition previews (e.g. a mid-tier prize icon from live catalog)
  const sampleBlindPrizeIconUrl = useMemo(() => {
    const midPrize = fxCatalog.find(
      (it) =>
        it.kind === "gift" &&
        Boolean(it.icon_url) &&
        it.price_gold >= 15_000 &&
        it.price_gold <= 120_000,
    );
    return midPrize?.icon_url ?? undefined;
  }, [fxCatalog]);

  const filteredFxMatches = useMemo(() => {
    const q = fxSearch.trim().toLowerCase();
    const pool = fxCatalog.filter((it) => {
      // When searching by keyword/ID, search across ALL 2,515+ items regardless of active tab!
      if (!q) {
        const bucket =
          it.kind === "blind_box" || it.is_blind_box
            ? "blind_box"
            : it.kind === "guard"
              ? "guard"
              : it.kind === "entry"
                ? "entry"
                : it.kind === "special"
                  ? "special"
                  : "gift";
        if (bucket !== fxCategory) return false;
      }
      if (fxSort === "cached" && !it.cached_locally) return false;
      if (!q) return true;
      return (
        it.display_name.toLowerCase().includes(q) ||
        String(it.effect_id).includes(q) ||
        (it.gift_id != null && String(it.gift_id).includes(q))
      );
    });

    const sorted = [...pool];
    if (fxSort === "price_asc") {
      sorted.sort((a, b) => {
        const pa = a.price_gold > 0 ? a.price_gold : Number.MAX_SAFE_INTEGER;
        const pb = b.price_gold > 0 ? b.price_gold : Number.MAX_SAFE_INTEGER;
        return pa - pb || a.effect_id - b.effect_id;
      });
    } else if (fxSort === "cached") {
      sorted.sort((a, b) => b.price_gold - a.price_gold || a.effect_id - b.effect_id);
    }
    return sorted;
  }, [fxCatalog, fxCategory, fxSort, fxSearch]);

  const visibleFxCatalog = useMemo(
    () => filteredFxMatches.slice(0, fxVisibleLimit),
    [filteredFxMatches, fxVisibleLimit],
  );

  const standaloneGiftFxUrl = `http://127.0.0.1:${serverPort}/overlay.html?widget=gift_fx`;
  const copyStandaloneGiftFxUrl = () => {
    navigator.clipboard?.writeText(standaloneGiftFxUrl).catch(() => {});
    setCopiedGiftFxUrl(true);
    window.setTimeout(() => setCopiedGiftFxUrl(false), 1800);
  };
  const extDanmakuPacks = useExternalThemePacks().filter(
    (p) =>
      p.enabled &&
      !p.error &&
      !isLegacyBundledPrismDuplicate(p) &&
      p.targets.includes("danmaku"),
  );
  const cfg = resolveDanmakuVisualConfig(danmakuCfg);
  const isSimpleTheme = isSimpleCustomizableTheme(cfg.theme);
  if (cfg.enter_mode !== "off") {
    lastNonOffEnterModeRef.current = cfg.enter_mode;
  }
  const canonicalLayout = canonicalizeDanmakuLayoutId(cfg.overlay_layout);
  const activeLayoutMeta = getDanmakuLayoutMeta(canonicalLayout);
  const activeExtPack = useExternalThemePack(cfg.theme, serverPort);
  const platformManifest =
    canonicalLayout === "signature"
      ? danmakuThemeRegistry.getManifest(cfg.theme)
      : undefined;
  const availableVariants: readonly {
    id: string;
    label: string;
    description?: string;
    hasVisibleFrame?: boolean;
  }[] = activeExtPack?.variants?.length
    ? activeExtPack.variants.map((v) => ({
        id: v.id,
        label: v.label,
        description: v.description,
        hasVisibleFrame: !v.frameless,
      }))
    : platformManifest?.variants ?? [];
  const activeVariant =
    availableVariants.find((v) => v.id === cfg.theme_variant) ??
    availableVariants[0];
  const isFramelessVariant =
    canonicalLayout === "floating_stream" || activeVariant?.hasVisibleFrame === false;
  const avatarOmittedByTheme = platformManifest?.supportedSettings.avatarToggle === false;

  const selectSpatialLayout = (layoutId: typeof activeLayoutMeta.id) => {
    const nextMeta = getDanmakuLayoutMeta(layoutId);
    const shouldAutoSize =
      activeLayoutMeta.orientation !== nextMeta.orientation ||
      isCanonicalDanmakuPresetSize(cfg.overlay_width, cfg.overlay_height);
    onUpdateDanmaku(
      {
        overlay_layout: layoutId,
        ...(shouldAutoSize
          ? {
              overlay_width: nextMeta.recommendedSize.w,
              overlay_height: nextMeta.recommendedSize.h,
            }
          : {}),
      },
      true,
    );
  };

  const resetDanmakuVisuals = () => {
    onUpdateDanmaku(
      {
        overlay_layout: "signature",
        theme: "nocturne",
        theme_variant: "",
        bubble_width_mode: "fill",
        bubble_width_pct: 86,
        message_align: "left",
        color_mode: "theme_native",
        accent_color: "#d946ef",
        accent_secondary_color: "#e9d5ff",
        name_color: "",
        respect_user_name_color: true,
        text_color: "",
        meta_color: "",
        stroke_color: "#15051f",
        bg_color: "",
        frame_border_color: "",
        card_bg_color: "",
        card_border_color: "",
        gift_card_bg_color: "",
        text_opacity: 1.0,
        card_bg_opacity: 0.82,
        panel_bg_opacity: 0.36,
        show_stage_frame: true,
        frame_opacity: 0.95,
        show_ornaments: true,
        ornament_scale: 1.0,
        ambient_motion_enabled: true,
        ornament_hue_sync: false,
        show_stage_header: true,
        stage_title: "",
        enable_stage_tilt: false,
        stage_tilt_deg: 0,
        highlight_latest: true,
        overlay_opacity: 0.78,
        card_padding: 1.0,
        stage_padding_scale: 1.0,
        item_gap: 6,
        font_family: "",
        font_scale: 1.0,
        font_weight: 500,
        name_font_scale: 1.0,
        body_font_scale: 1.0,
        gift_font_scale: 1.0,
        meta_font_scale: 1.0,
        status_font_scale: 1.0,
        avatar_size: 24,
        avatar_mode: "theme",
        show_online_count: true,
        letter_spacing: 0,
        line_height: 1.38,
        stroke_width: 0,
        text_shadow_strength: 0.55,
        enable_animations: true,
        gift_fx_enabled: true,
        ceremony_fx_mode: "high_value",
        official_fx_style: "bilibili_official",
        official_fx_target: "danmaku_and_standalone",
        official_fx_scale: 0.92,
        animate_bilibili_emots: true,
        fx_intensity: 1.0,
        fx_quality: "full",
        tier_styling_enabled: true,
        fan_medal_current_room_only: true,
      },
      true,
    );
  };

  if (bank === "layout") {
    return (
      <>
        {/* Live Audition & Desktop Floating Window Quick Actions */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onAuditionGiftFx()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-2.5 py-2 text-[11px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
          >
            <Sparkles className="h-3.5 w-3.5" /> 试放礼物/上舰特效
          </button>
          <button
            type="button"
            onClick={onAuditionArrival}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2.5 py-2 text-[11px] font-semibold text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
          >
            <Play className="h-3 w-3 text-[var(--canto-accent)]" /> 演练弹幕入场
          </button>
        </div>

        {/* Official Bilibili Guard & Gift Animation Quick Audition Bar + Expandable Preview Library */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--canto-ink)]">
              <Film className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              B 站官方动画试放
            </span>
            <button
              type="button"
              onClick={() => setFxLibraryOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              {fxLibraryOpen ? "收起礼物动画库" : "展开全部礼物动画"}
              {fxLibraryOpen ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                [397, 3, "舰长登船", "¥138"],
                [398, 2, "提督就任", "¥1,998"],
                [399, 1, "总督上任", "¥19,998"],
              ] as const
            ).map(([eid, gl, label, amt]) => (
              <button
                key={eid}
                type="button"
                onClick={() =>
                  onAuditionGiftFx({
                    kind: "guard",
                    officialEffectId: eid,
                    guardLevel: gl,
                    giftName: label,
                    amountLabel: amt,
                  })
                }
                className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 py-1.5 text-[10.5px] font-semibold text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              >
                {label}
              </button>
            ))}
          </div>
          {fxLibraryOpen && (
            <div className="space-y-1.5 border-t border-[var(--canto-hairline)] pt-2">
              <div className="flex items-center justify-between gap-2 text-[9.5px] text-[var(--canto-ink-muted)]">
                <span>
                  {fxCatalog.length > 0
                    ? `已同步 ${fxCatalog.length.toLocaleString()} 套 B 站官方动画`
                    : "正在同步 B 站官方动画目录..."}
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ["price_desc", "价格↓"],
                      ["price_asc", "价格↑"],
                      ["cached", "已缓存"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setFxSort(mode)}
                      className={`rounded px-1.5 py-0.5 text-[9px] font-semibold transition-colors ${
                        fxSort === mode
                          ? "bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                          : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5 Official Animation Category Tabs */}
              <div className="grid grid-cols-5 gap-1">
                {(
                  [
                    ["gift", "礼物", fxCategoryCounts.gift],
                    ["blind_box", "盲盒", fxCategoryCounts.blind_box],
                    ["guard", "大航海", fxCategoryCounts.guard],
                    ["entry", "进房", fxCategoryCounts.entry],
                    ["special", "荣耀", fxCategoryCounts.special],
                  ] as const
                ).map(([cat, label, cnt]) => (
                  <button
                    key={cat}
                    type="button"
                    data-darkroom-fx-cat={cat}
                    onClick={() => setFxCategory(cat)}
                    className={`rounded-md border px-1 py-1 text-center transition-all ${
                      fxCategory === cat
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    <div className="text-[9.5px] font-semibold leading-tight">{label}</div>
                    <div className="text-[8.5px] opacity-75">{cnt}</div>
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--canto-ink-muted)]" />
                <input
                  type="text"
                  value={fxSearch}
                  onChange={(e) => setFxSearch(e.target.value)}
                  placeholder="全库搜索礼物 / 盲盒名或特效 ID（如：盲盒 / 烟火 / 715）"
                  className="w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1 pl-6 pr-2 text-[10.5px] text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
                />
              </div>

              <div
                className="max-h-56 space-y-1 overflow-y-auto pr-0.5"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (
                    el.scrollHeight - el.scrollTop - el.clientHeight < 64 &&
                    fxVisibleLimit < filteredFxMatches.length
                  ) {
                    setFxVisibleLimit((prev) => Math.min(filteredFxMatches.length, prev + 80));
                  }
                }}
              >
                {fxCatalogLoading && fxCatalog.length === 0 ? (
                  <div className="py-3 text-center text-[10.5px] text-[var(--canto-ink-muted)]">
                    正在同步 B 站官方全屏礼物目录...
                  </div>
                ) : visibleFxCatalog.length === 0 ? (
                  <div className="py-3 text-center text-[10.5px] text-[var(--canto-ink-muted)]">
                    未找到匹配的官方动画
                  </div>
                ) : (
                  <>
                    {visibleFxCatalog.map((item) => {
                      const priceYuan =
                        item.price_gold > 0
                          ? `¥${(item.price_gold / 1000).toFixed(item.price_gold % 1000 === 0 ? 0 : 1)}`
                          : "";
                      const sizeKb =
                        item.file_size > 0
                          ? item.file_size >= 1_048_576
                            ? `${(item.file_size / 1_048_576).toFixed(1)} MB`
                            : `${Math.round(item.file_size / 1024)} KB`
                          : "";
                      const iconSrc = buildChatImageProxyUrl(item.icon_url, serverPort);
                      const isBlindBoxItem = item.kind === "blind_box" || item.is_blind_box;
                      const auditionKind: "guard" | "blind_box" | "gift" | "entry" | "special" =
                        item.kind === "guard"
                          ? "guard"
                          : isBlindBoxItem
                            ? "blind_box"
                            : item.kind === "entry"
                              ? "entry"
                              : item.kind === "special"
                                ? "special"
                                : "gift";
                      return (
                        <button
                          key={item.effect_id}
                          type="button"
                          onClick={() =>
                            onAuditionGiftFx({
                              kind: auditionKind,
                              officialEffectId: item.effect_id,
                              guardLevel:
                                item.guard_level === 1 ||
                                item.guard_level === 2 ||
                                item.guard_level === 3
                                  ? item.guard_level
                                  : undefined,
                              giftName: item.display_name,
                              amountLabel: priceYuan,
                              prizeIconUrl: isBlindBoxItem ? sampleBlindPrizeIconUrl : undefined,
                            })
                          }
                          className="flex w-full items-center gap-2 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-1.5 text-left transition-colors hover:border-[var(--canto-accent)]"
                        >
                          {iconSrc ? (
                            <img
                              src={iconSrc}
                              alt=""
                              className="h-6 w-6 shrink-0 rounded object-contain"
                            />
                          ) : (
                            <Film className="h-4 w-4 shrink-0 text-[var(--canto-ink-muted)]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="break-words text-[10.5px] font-semibold leading-snug text-[var(--canto-ink)]">
                              {item.display_name}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[9.5px] text-[var(--canto-ink-muted)]">
                              {priceYuan && <span className="text-amber-300/90">{priceYuan}</span>}
                              <span>#{item.effect_id}</span>
                              {sizeKb && <span>{sizeKb}</span>}
                              {isBlindBoxItem && (
                                <span className="rounded bg-pink-500/15 px-1 text-[8.5px] text-pink-300">
                                  盲盒
                                </span>
                              )}
                              {item.cached_locally && (
                                <span className="rounded bg-emerald-500/15 px-1 text-[8.5px] text-emerald-400">
                                  已缓存
                                </span>
                              )}
                            </div>
                          </div>
                          <span className="shrink-0 text-[10px] font-semibold text-[var(--canto-accent)]">
                            试放
                          </span>
                        </button>
                      );
                    })}
                    {visibleFxCatalog.length < filteredFxMatches.length && (
                      <button
                        type="button"
                        onClick={() =>
                          setFxVisibleLimit((prev) => Math.min(filteredFxMatches.length, prev + 80))
                        }
                        className="w-full rounded-lg border border-dashed border-[var(--canto-hairline-strong)] py-1.5 text-center text-[10px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-accent)]"
                      >
                        加载更多（已显示 {visibleFxCatalog.length} / {filteredFxMatches.length}）
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 10 Built-in Themes + External Workshop Packs (Strictly preserves active DM-01..08 layout!) */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-semibold text-[var(--canto-ink)]">
              主题风格
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setWorkshopOpen(true)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              >
                <Boxes className="h-2.5 w-2.5 text-[var(--canto-accent)]" /> 主题工坊
              </button>
              <button
                type="button"
                onClick={onOpenSuiteSync}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-black"
              >
                <Sparkles className="h-2.5 w-2.5" /> 三源同步
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {CANTO_THEME_SUITES.map((t) => {
              const isAct = cfg.theme === t.id;
              const swatch = `linear-gradient(135deg, ${t.accent}, ${t.secondary})`;
              const manifest = danmakuThemeRegistry.getManifest(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  data-darkroom-platform-theme={t.id}
                  onClick={() =>
                    onUpdateDanmaku(
                      {
                        theme: t.id,
                        theme_variant:
                          t.id === "prism"
                            ? "stained_cathedral"
                            : manifest?.variants?.[0]?.id ?? "",
                        ...(cfg.frame_opacity <= 0.02
                          ? { show_stage_frame: true, frame_opacity: 0.95 }
                          : {}),
                      },
                      true,
                    )
                  }
                  className={`relative overflow-hidden rounded-xl border px-2.5 py-2 text-left transition-all ${
                    isAct
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] shadow-sm"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                    style={{ backgroundImage: swatch, opacity: isAct ? 1 : 0.7 }}
                  />
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: swatch }}
                    />
                    <span className="truncate text-[11px] font-bold text-[var(--canto-ink)]">
                      {t.name}
                    </span>
                    {t.polarity === "light" && (
                      <span className="ml-auto shrink-0 rounded bg-amber-500/15 px-1 text-[8.5px] font-semibold text-amber-400">
                        浅色
                      </span>
                    )}
                    {t.id === "simple" && (
                      <span className="ml-auto shrink-0 rounded bg-sky-500/15 px-1 text-[8.5px] font-semibold text-sky-400">
                        可配色
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
            {extDanmakuPacks.map((p) => {
              const isAct = cfg.theme === p.theme_id;
              const swatch = `linear-gradient(135deg, ${p.tokens.accent}, ${p.tokens.secondary})`;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onUpdateDanmaku(
                      {
                        theme: p.theme_id as DanmakuAssistantConfig["theme"],
                        theme_variant: "",
                        show_stage_frame: true,
                        ...(cfg.frame_opacity <= 0.02 ? { frame_opacity: 0.95 } : {}),
                        ...(cfg.panel_bg_opacity <= 0.02 ? { panel_bg_opacity: 0.72 } : {}),
                      },
                      true,
                    )
                  }
                  className={`relative overflow-hidden rounded-xl border px-2.5 py-2 text-left transition-all ${
                    isAct
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] shadow-sm"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                    style={{ backgroundImage: swatch }}
                  />
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: swatch }} />
                    <span className="truncate text-[11px] font-bold text-[var(--canto-ink)]">{p.name}</span>
                    <span className="ml-auto shrink-0 rounded bg-emerald-500/15 px-1 text-[8.5px] font-semibold text-emerald-400">
                      工坊
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {workshopOpen && (
            <Suspense fallback={null}>
              <ThemePackWorkshopModal
                activeTheme={cfg.theme}
                targetFilter="danmaku"
                onApplyTheme={(tid) =>
                  onUpdateDanmaku(
                    {
                      theme: tid,
                      theme_variant: "",
                      show_stage_frame: true,
                      ...(cfg.frame_opacity <= 0.02 ? { frame_opacity: 0.95 } : {}),
                      ...(cfg.panel_bg_opacity <= 0.02 ? { panel_bg_opacity: 0.72 } : {}),
                    },
                    true,
                  )
                }
                onClose={() => setWorkshopOpen(false)}
              />
            </Suspense>
          )}

          {availableVariants.length > 0 && (
            <div className="space-y-1.5 border-t border-[var(--canto-hairline)] pt-2">
              <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                {activeExtPack ? activeExtPack.name : platformManifest?.name} · 主题专属构图变体
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {availableVariants.map((v) => {
                  const isAct = activeVariant?.id === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      data-darkroom-variant={v.id}
                      onClick={() =>
                        onUpdateDanmaku(
                          {
                            theme_variant: v.id,
                            ...(v.hasVisibleFrame !== false
                              ? {
                                  show_stage_frame: true,
                                  ...(cfg.frame_opacity <= 0.02 ? { frame_opacity: 0.95 } : {}),
                                  ...(v.id === availableVariants[0]?.id &&
                                  cfg.panel_bg_opacity <= 0.02
                                    ? { panel_bg_opacity: 0.72 }
                                    : {}),
                                }
                              : {}),
                          },
                          true,
                        )
                      }
                      className={`rounded-lg border px-2 py-1.5 text-left transition-all ${
                        isAct
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      <div className="truncate text-[11px] font-semibold">{v.label}</div>
                      <div className="mt-0.5 truncate text-[9.5px] opacity-75">{v.description}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => fireflyApi.injectMockChatEvent("burst").catch(() => {})}
          className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
        >
          向真实弹幕流发送 12 条压力演练消息
        </button>

        {isTauriRuntime() && (
          <button
            type="button"
            onClick={() => fireflyApi.toggleDesktopDanmaku().catch(() => {})}
            className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
          >
            弹出 / 隐藏桌面悬浮弹幕窗（Alt+J）
          </button>
        )}

        {/* 7 Spatial Layouts (Decoupled Orthogonally from All Themes!) */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--canto-ink)]">
              弹幕空间排版（7 套 · 不改皮肤）
            </span>
            <button
              type="button"
              onClick={resetDanmakuVisuals}
              title="恢复弹幕姬默认排版、主题、配色与字号"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <RotateCcw className="h-2.5 w-2.5" /> 恢复默认
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {DANMAKU_LAYOUT_PRESETS.map((lt) => {
              const active = canonicalLayout === lt.id;
              return (
                <button
                  key={lt.id}
                  type="button"
                  data-darkroom-danmaku-layout={lt.id}
                  onClick={() => selectSpatialLayout(lt.id)}
                  className={`rounded-lg border px-2 py-1.5 text-left transition-all ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: lt.accent }}
                    />
                    <span className="truncate text-[11px] font-semibold text-[var(--canto-ink)]">
                      {lt.name}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[9.5px] text-[var(--canto-ink-muted)]">
                    {lt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Bubble Width Mode, Custom Percentage, Horizontal Alignment & Frame Breathing Clearance */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
              BUBBLE &amp; BREATHING // 气泡占宽、对齐与框内留白
            </span>
            <span className="text-[9.5px] text-[var(--canto-ink-muted)]">
              {canonicalLayout === "duet_dialog"
                ? "左右双轨 · 控制单轨气泡宽"
                : canonicalLayout === "vertical_scroll"
                  ? "竖排卷 · 锚点与列容"
                  : canonicalLayout === "orbital_compact"
                    ? "靠右时星轨脊自动贴右"
                    : "7 套排版全生效"}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ["fill", "铺满舞台宽"],
                ["fit", "随内容自适应"],
                ["custom", "自定义占宽"],
              ] as [DanmakuBubbleWidthMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-darkroom-width-mode={mode}
                onClick={() => onUpdateDanmaku({ bubble_width_mode: mode }, true)}
                className={`rounded-lg py-1.5 text-[10px] font-semibold transition-all ${
                  cfg.bubble_width_mode === mode
                    ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className={cfg.bubble_width_mode === "fill" ? "opacity-50" : ""}>
            <ConsoleSlider
              label={
                cfg.bubble_width_mode === "fit"
                  ? "自适应最大占宽上限"
                  : cfg.bubble_width_mode === "custom"
                    ? "自定义气泡占宽比例"
                    : "气泡宽度（当前铺满 100%）"
              }
              valueText={cfg.bubble_width_mode === "fill" ? "100%" : `${cfg.bubble_width_pct}%`}
              min={50}
              max={100}
              step={2}
              value={cfg.bubble_width_pct}
              onChange={(v) =>
                onUpdateDanmaku(
                  {
                    bubble_width_pct: v,
                    ...(cfg.bubble_width_mode === "fill" ? { bubble_width_mode: "custom" } : {}),
                  },
                )
              }
            />
          </div>
          {canonicalLayout === "duet_dialog" ? (
            <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[10px] text-[var(--canto-ink-muted)]">
              当前为「交错对谈台」：普通观众自动靠左轨、舰长/提督/总督与回复自动靠右轨；上方占宽控制单轨气泡宽度。
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ["left", "靠左对齐"],
                  ["center", "居中对齐"],
                  ["right", "靠右对齐"],
                ] as [DanmakuMessageAlign, string][]
              ).map(([al, label]) => (
                <button
                  key={al}
                  type="button"
                  data-darkroom-align={al}
                  onClick={() => onUpdateDanmaku({ message_align: al }, true)}
                  className={`rounded-lg py-1 text-[10px] font-medium transition-all ${
                    cfg.message_align === al
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="border-t border-[var(--canto-hairline)] pt-1.5">
            <ConsoleSlider
              label="框内留白（空间呼吸感）"
              valueText={`${Math.round(cfg.stage_padding_scale * 100)}%`}
              min={0.65}
              max={1.65}
              step={0.05}
              value={cfg.stage_padding_scale}
              onChange={(v) => onUpdateDanmaku({ stage_padding_scale: v })}
            />
          </div>
        </div>

        {/* Stage Outer Frame, Ornaments & Header Crest Controls */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
              OUTER STAGE FRAME // 舞台外框、精绘饰件与常驻动效
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdateDanmaku(
                  { show_stage_frame: false, panel_bg_opacity: 0 },
                  true,
                )
              }
              className="rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              纯透明无外框
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <ConsoleToggle
              label="显示独立舞台外框"
              desc="0% 底透仍保留镂空雕框"
              checked={cfg.show_stage_frame}
              onChange={(v) =>
                onUpdateDanmaku(
                  {
                    show_stage_frame: v,
                    ...(v && cfg.frame_opacity <= 0.02 ? { frame_opacity: 0.95 } : {}),
                  },
                  true,
                )
              }
            />
            {!isSimpleTheme && (
              <ConsoleToggle
                label="精绘角饰与徽章"
                desc="蝴蝶 / 王冠 / 花枝"
                checked={cfg.show_ornaments}
                onChange={(v) => onUpdateDanmaku({ show_ornaments: v }, true)}
              />
            )}
            {!isSimpleTheme && (
              <ConsoleToggle
                label="常驻循环动效"
                desc="轻柔振翅 / 飘落 / 扫光"
                checked={cfg.ambient_motion_enabled}
                onChange={(v) => onUpdateDanmaku({ ambient_motion_enabled: v }, true)}
              />
            )}
            <ConsoleToggle
              label="顶部主题标头"
              checked={cfg.show_stage_header}
              onChange={(v) => onUpdateDanmaku({ show_stage_header: v }, true)}
            />
            <ConsoleToggle
              label="创意舞台倾角"
              desc={
                cfg.enable_stage_tilt && Math.abs(cfg.stage_tilt_deg) >= 0.05
                  ? `当前 ${cfg.stage_tilt_deg > 0 ? "+" : ""}${cfg.stage_tilt_deg.toFixed(2)}°`
                  : "默认 0° 水平归正"
              }
              checked={cfg.enable_stage_tilt && Math.abs(cfg.stage_tilt_deg) >= 0.05}
              onChange={(v) =>
                onUpdateDanmaku(
                  {
                    enable_stage_tilt: v,
                    stage_tilt_deg: v
                      ? Math.abs(cfg.stage_tilt_deg) >= 0.05
                        ? cfg.stage_tilt_deg
                        : -1.5
                      : 0,
                  },
                  true,
                )
              }
            />
            <ConsoleToggle
              label="最新消息聚焦光"
              checked={cfg.highlight_latest}
              onChange={(v) => onUpdateDanmaku({ highlight_latest: v }, true)}
            />
          </div>
          {cfg.enable_stage_tilt && Math.abs(cfg.stage_tilt_deg) >= 0.05 && (
            <div className="space-y-1.5 rounded-lg border border-[var(--canto-accent)]/35 bg-[var(--canto-bg-elevated)] p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-[var(--canto-ink-secondary)]">
                  舞台倾斜角度（自动保比防切边）
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateDanmaku({ enable_stage_tilt: false, stage_tilt_deg: 0 }, true)
                  }
                  className="rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  归正 0°
                </button>
              </div>
              <ConsoleSlider
                label="左倾 (-) ↔ 右倾 (+)"
                valueText={`${cfg.stage_tilt_deg > 0 ? "+" : ""}${cfg.stage_tilt_deg.toFixed(2)}°`}
                min={-6}
                max={6}
                step={0.25}
                value={cfg.stage_tilt_deg}
                onChange={(v) =>
                  onUpdateDanmaku({
                    enable_stage_tilt: Math.abs(v) >= 0.05,
                    stage_tilt_deg: Math.abs(v) < 0.05 ? 0 : v,
                  })
                }
              />
            </div>
          )}
          {!isSimpleTheme && cfg.show_ornaments && (
            <ConsoleSlider
              label="精绘饰件缩放比例"
              valueText={`${Math.round(cfg.ornament_scale * 100)}%`}
              min={0.6}
              max={1.4}
              step={0.05}
              value={cfg.ornament_scale}
              onChange={(v) => onUpdateDanmaku({ ornament_scale: v })}
            />
          )}
          {cfg.show_stage_frame && cfg.show_stage_header && (
            <label className="block space-y-1">
              <span className="text-[10.5px] font-medium text-[var(--canto-ink-secondary)]">
                自定义舞台标头文字（留空用主题专属标头）
              </span>
              <input
                type="text"
                maxLength={40}
                value={cfg.stage_title}
                onChange={(e) => onUpdateDanmaku({ stage_title: e.target.value })}
                placeholder="例如：阿水的互动席 / CHATROOM"
                className="w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
              />
            </label>
          )}
        </div>

        {/* Canvas Presets & Dimensions */}
        <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
              OBS / Spout2 画布尺寸预设
            </span>
            {(cfg.overlay_width !== activeLayoutMeta.recommendedSize.w ||
              cfg.overlay_height !== activeLayoutMeta.recommendedSize.h) && (
              <button
                type="button"
                onClick={() =>
                  onUpdateDanmaku(
                    {
                      overlay_width: activeLayoutMeta.recommendedSize.w,
                      overlay_height: activeLayoutMeta.recommendedSize.h,
                    },
                    true,
                  )
                }
                className="rounded-md border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
              >
                适配 {activeLayoutMeta.recommendedSize.w}×{activeLayoutMeta.recommendedSize.h}
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { label: "立式 480×720", w: 480, h: 720 },
                { label: "紧凑 420×640", w: 420, h: 640 },
                { label: "横卷 720×460", w: 720, h: 460 },
                { label: "高屏 540×960", w: 540, h: 960 },
              ] as const
            ).map((p) => {
              const active = cfg.overlay_width === p.w && cfg.overlay_height === p.h;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    onUpdateDanmaku({ overlay_width: p.w, overlay_height: p.h }, true)
                  }
                  className={`rounded-lg border px-2 py-1.5 text-[10px] font-medium transition-all ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <ConsoleSlider
            label="画面宽度"
            valueText={`${cfg.overlay_width}px`}
            min={280}
            max={1200}
            step={20}
            value={cfg.overlay_width}
            onChange={(v) => onUpdateDanmaku({ overlay_width: v })}
          />
          <ConsoleSlider
            label="画面高度"
            valueText={`${cfg.overlay_height}px`}
            min={240}
            max={1280}
            step={20}
            value={cfg.overlay_height}
            onChange={(v) => onUpdateDanmaku({ overlay_height: v })}
          />
        </div>

        <ConsoleSlider
          label="同屏最大渲染条数（高频防卡）"
          valueText={`${cfg.overlay_max_items} 条`}
          min={8}
          max={60}
          step={2}
          value={cfg.overlay_max_items}
          onChange={(v) => onUpdateDanmaku({ overlay_max_items: v })}
        />

        <div className="grid grid-cols-2 gap-1.5">
          <ConsoleToggle
            label="进房欢迎提示"
            desc={cfg.enter_mode === "off" ? "已关闭进房提示" : "开启 · 下方可选呈现位置"}
            checked={cfg.enter_mode !== "off"}
            onChange={(on) =>
              onUpdateDanmaku(
                {
                  enter_mode: on ? lastNonOffEnterModeRef.current || "ticker" : "off",
                },
                true,
              )
            }
          />
          <ConsoleToggle
            label="在线人数状态胶囊"
            desc="可独立开关 · 无框同样显示"
            checked={cfg.show_online_count}
            onChange={(v) => onUpdateDanmaku({ show_online_count: v }, true)}
          />
          <ConsoleToggle
            label="顶部 SC 倒计时条"
            checked={cfg.show_sc_ticker !== false}
            onChange={(v) => onUpdateDanmaku({ show_sc_ticker: v }, true)}
          />
          <ConsoleToggle
            label="付费礼物与盲盒"
            checked={cfg.show_gifts}
            onChange={(v) => onUpdateDanmaku({ show_gifts: v }, true)}
          />
          <ConsoleToggle
            label="免费礼物（辣条）"
            checked={cfg.show_free_gifts}
            onChange={(v) => onUpdateDanmaku({ show_free_gifts: v }, true)}
          />
          <ConsoleToggle
            label="醒目留言 (SC)"
            checked={cfg.show_super_chat}
            onChange={(v) => onUpdateDanmaku({ show_super_chat: v }, true)}
          />
          <ConsoleToggle
            label="大航海开通提醒"
            checked={cfg.show_guard}
            onChange={(v) => onUpdateDanmaku({ show_guard: v }, true)}
          />
          <ConsoleToggle
            label="电池红包提醒"
            checked={cfg.show_red_pocket}
            onChange={(v) => onUpdateDanmaku({ show_red_pocket: v }, true)}
          />
          <ConsoleToggle
            label="点赞提醒"
            checked={cfg.show_like}
            onChange={(v) => onUpdateDanmaku({ show_like: v }, true)}
          />
        </div>

        {cfg.enter_mode !== "off" && (
          <div className="space-y-1.5 rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-surface)] p-2.5">
            <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
              进房欢迎提示展示方式
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ["ticker", "底部欢迎条"],
                  ["guard_only", "仅大航海进房"],
                  ["all", "进弹幕列表"],
                ] as [Exclude<DanmakuEnterMode, "off">, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onUpdateDanmaku({ enter_mode: m }, true)}
                  className={`rounded-lg py-1.5 text-[10px] font-medium transition-all ${
                    cfg.enter_mode === m
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
          <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
            付费礼物最低展示门槛
          </div>
          <div className="grid grid-cols-5 gap-1">
            {(
              [
                [0, "全部"],
                [1000, "¥1+"],
                [5000, "¥5+"],
                [10000, "¥10+"],
                [30000, "¥30+"],
              ] as const
            ).map(([milli, label]) => (
              <button
                key={milli}
                type="button"
                onClick={() => onUpdateDanmaku({ min_gift_milli_cny: milli }, true)}
                className={`rounded-lg py-1.5 font-mono text-[10px] font-semibold transition-all ${
                  cfg.min_gift_milli_cny === milli
                    ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </>
    );
  }

  if (bank === "color") {
    return (
      <>
        <SharedThemeControls
          activeTheme={cfg.theme}
          activeBgColor={cfg.bg_color}
          activeAccent={cfg.accent_color}
          fxQuality={cfg.fx_quality}
          onSwitchToSimple={() =>
            onUpdateDanmaku({ theme: "simple", theme_variant: "", color_mode: "custom" }, true)
          }
          onApplySimplePreset={(p) =>
            onUpdateDanmaku(
              {
                theme: "simple",
                theme_variant: "",
                color_mode: "custom",
                bg_color: p.bg_color,
                frame_border_color: p.frame_border_color,
                card_bg_color: p.card_bg_color,
                card_border_color: p.card_border_color,
                gift_card_bg_color: p.gift_card_bg_color,
                accent_color: p.accent_color,
                accent_secondary_color: p.accent_secondary_color,
                name_color: p.name_color,
                text_color: p.text_color,
                meta_color: p.muted_color,
                stroke_color: p.stroke_color,
              },
              true,
            )
          }
          onChangeFxQuality={(fx_quality) => onUpdateDanmaku({ fx_quality }, true)}
        />

        {/* 5-Tier Identity & Gift FX Controls */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--canto-ink)]">
              5 档身份区分与礼物动效
            </span>
            <button
              type="button"
              onClick={() => onAuditionGiftFx()}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-black"
            >
              <Sparkles className="h-2.5 w-2.5" /> 试放特效
            </button>
          </div>
          <ConsoleToggle
            label="5 档观众身份视觉区分"
            desc="一般用户 / 粉丝团 / 舰长 / 提督 / 总督（无气泡模式同样生效）"
            checked={cfg.tier_styling_enabled}
            onChange={(v) => onUpdateDanmaku({ tier_styling_enabled: v }, true)}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <ConsoleToggle
              label="仅本房粉丝牌生效"
              checked={cfg.fan_medal_current_room_only}
              onChange={(v) => onUpdateDanmaku({ fan_medal_current_room_only: v }, true)}
            />
            <ConsoleToggle
              label="进场与卡片动效"
              checked={cfg.enable_animations}
              onChange={(v) => onUpdateDanmaku({ enable_animations: v }, true)}
            />
            <ConsoleToggle
              label="礼物/SC/上舰光效"
              checked={cfg.gift_fx_enabled}
              onChange={(v) => onUpdateDanmaku({ gift_fx_enabled: v }, true)}
            />
            <ConsoleToggle
              label="保留 B 站原名色"
              checked={cfg.respect_user_name_color}
              onChange={(v) => onUpdateDanmaku({ respect_user_name_color: v }, true)}
            />
          </div>
          <ConsoleSlider
            label="粒子与特效强度"
            valueText={`${Math.round(cfg.fx_intensity * 100)}%`}
            min={0}
            max={1.5}
            step={0.05}
            value={cfg.fx_intensity}
            onChange={(v) => onUpdateDanmaku({ fx_intensity: v })}
          />
          <div className="space-y-2 border-t border-[var(--canto-hairline)] pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                礼物与上舰大特效方案
              </span>
              {activeExtPack &&
                (hasExternalThemeCustomAnimations(activeExtPack) ||
                  hasExternalThemeCustomSpotlight(activeExtPack)) && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-400">
                    当前主题含作者自制特效
                  </span>
                )}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  ["bilibili_official", "B 站官方动画（默认）", "上舰与全屏礼物直接播 B 站原版透明动画"],
                  ["theme_custom", "主题作者自制优先", "优先播主题包自制特效，未覆盖时回退官方"],
                  ["canto_spotlight", "歌匣原厂聚光灯", "围绕礼物主图与上舰头像的内置法阵特效"],
                  ["off", "关闭大特效", "仅保留弹幕列表内的礼物与上舰卡片"],
                ] as [DanmakuOfficialFxStyle, string, string][]
              ).map(([m, label, desc]) => (
                <button
                  key={m}
                  type="button"
                  title={desc}
                  onClick={() => onUpdateDanmaku({ official_fx_style: m }, true)}
                  className={`rounded-lg border px-2 py-1.5 text-left transition-all ${
                    cfg.official_fx_style === m
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <div className="text-[10.5px] font-semibold leading-snug">{label}</div>
                  <div className="mt-0.5 break-words text-[9px] leading-snug text-[var(--canto-ink-muted)]">
                    {desc}
                  </div>
                </button>
              ))}
            </div>

            {cfg.official_fx_style !== "off" && (
              <>
                <div className="grid grid-cols-2 gap-1 pt-0.5">
                  {(
                    [
                      ["danmaku_and_standalone", "弹幕姬内 + 独立全屏源"],
                      ["standalone_only", "仅独立全屏特效源播放"],
                    ] as [DanmakuOfficialFxTarget, string][]
                  ).map(([t, label]) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => onUpdateDanmaku({ official_fx_target: t }, true)}
                      className={`rounded-lg py-1.5 text-[10px] font-semibold transition-all ${
                        cfg.official_fx_target === t
                          ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                          : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={copyStandaloneGiftFxUrl}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[10px] font-semibold text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  {copiedGiftFxUrl ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" /> 已复制独立全屏特效 OBS 地址（?widget=gift_fx）
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3 text-[var(--canto-accent)]" /> 复制独立全屏特效 OBS 地址（?widget=gift_fx）
                    </>
                  )}
                </button>

                {(cfg.official_fx_style === "bilibili_official" ||
                  cfg.official_fx_style === "theme_custom") && (
                  <ConsoleSlider
                    label="官方/自制视频动画缩放"
                    valueText={`${Math.round(cfg.official_fx_scale * 100)}%`}
                    min={0.5}
                    max={1.35}
                    step={0.02}
                    value={cfg.official_fx_scale}
                    onChange={(v) => onUpdateDanmaku({ official_fx_scale: v })}
                  />
                )}
              </>
            )}

            {(cfg.official_fx_style === "canto_spotlight" ||
              cfg.official_fx_style === "theme_custom") && (
              <div className="space-y-1 pt-1">
                <div className="text-[10px] font-semibold text-[var(--canto-ink-muted)]">
                  聚光灯法阵触发门槛
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      ["off", "关闭"],
                      ["guard_only", "仅上舰"],
                      ["high_value", "贵重+上舰"],
                      ["all_paid", "全部付费"],
                    ] as [DanmakuCeremonyFxMode, string][]
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateDanmaku({ ceremony_fx_mode: m }, true)}
                      className={`rounded-lg py-1.5 text-[10px] font-semibold transition-all ${
                        cfg.ceremony_fx_mode === m
                          ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                          : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <ConsoleToggle
            label="还原 B 站动态装扮 / 充电表情"
            desc="将直播间被压成静态的装扮/收藏集/充电动态表情自动还原为真动图"
            checked={cfg.animate_bilibili_emots !== false}
            onChange={(v) => onUpdateDanmaku({ animate_bilibili_emots: v }, true)}
          />
        </div>

        {/* 4-Way Orthogonal Opacity Sliders (Frame / Backdrop / Cards / Text strictly decoupled!) */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
            4-LAYER OPACITY // 四层独立不透明度
          </div>
          <div className="grid grid-cols-2 gap-2">
            <ConsoleSlider
              label="文字与徽章不透明度"
              valueText={`${Math.round(cfg.text_opacity * 100)}%`}
              min={0.2}
              max={1}
              step={0.01}
              value={cfg.text_opacity}
              onChange={(v) => onUpdateDanmaku({ text_opacity: v })}
            />
            <ConsoleSlider
              label="舞台外框与角饰浓度"
              valueText={
                isFramelessVariant
                  ? "纯无框变体"
                  : !cfg.show_stage_frame
                    ? "已隐藏"
                    : `${Math.round(cfg.frame_opacity * 100)}%`
              }
              min={0}
              max={1}
              step={0.02}
              value={cfg.frame_opacity}
              onChange={(v) => onUpdateDanmaku({ frame_opacity: v })}
            />
            <ConsoleSlider
              label="单条卡片/气泡底透"
              valueText={
                cfg.overlay_layout === "stream" || cfg.overlay_layout === "floating_stream"
                  ? "无气泡"
                  : `${Math.round(cfg.card_bg_opacity * 100)}%`
              }
              min={0}
              max={1}
              step={0.02}
              value={cfg.card_bg_opacity}
              onChange={(v) => onUpdateDanmaku({ card_bg_opacity: v, overlay_opacity: v })}
            />
            <ConsoleSlider
              label="舞台内部底板底透"
              valueText={
                cfg.panel_bg_opacity <= 0.01
                  ? "0% 纯透"
                  : `${Math.round(cfg.panel_bg_opacity * 100)}%`
              }
              min={0}
              max={1}
              step={0.02}
              value={cfg.panel_bg_opacity}
              onChange={(v) => onUpdateDanmaku({ panel_bg_opacity: v })}
            />
          </div>
        </div>

        {/* Full Per-Module Custom Colors — ONLY unlocked for「极简自定义」 */}
        {isSimpleTheme && (
          <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-surface)] p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--canto-ink)]">各模块颜色定制</span>
              <span className="canto-mono text-[10px] uppercase text-[var(--canto-ink-muted)]">
                {cfg.accent_color}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {ACCENT_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => onUpdateDanmaku({ color_mode: "custom", accent_color: c }, true)}
                  className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                    cfg.accent_color.toLowerCase() === c.toLowerCase()
                      ? "scale-110 border-[var(--canto-ink)]"
                      : "border-transparent"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(cfg.accent_color) ? cfg.accent_color : "#38bdf8"}
                onChange={(e) => onUpdateDanmaku({ color_mode: "custom", accent_color: e.target.value })}
                className="h-6 w-8 cursor-pointer rounded border border-[var(--canto-hairline)] bg-transparent p-0.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 border-t border-[var(--canto-hairline)] pt-2">
              <ConsoleColorCell
                label="舞台底板色"
                value={cfg.bg_color}
                fallbackHex="#111520"
                autoLabel="默认暗底"
                onChange={(hex) => onUpdateDanmaku({ bg_color: hex })}
                onClear={() => onUpdateDanmaku({ bg_color: "" }, true)}
              />
              <ConsoleColorCell
                label="外框边框色"
                value={cfg.frame_border_color}
                fallbackHex="#334155"
                autoLabel="默认灰边"
                onChange={(hex) => onUpdateDanmaku({ frame_border_color: hex })}
                onClear={() => onUpdateDanmaku({ frame_border_color: "" }, true)}
              />
              <ConsoleColorCell
                label="气泡 / 卡片底色"
                value={cfg.card_bg_color}
                fallbackHex="#1b2234"
                autoLabel="随底板"
                onChange={(hex) => onUpdateDanmaku({ card_bg_color: hex })}
                onClear={() => onUpdateDanmaku({ card_bg_color: "" }, true)}
              />
              <ConsoleColorCell
                label="气泡边框色"
                value={cfg.card_border_color}
                fallbackHex="#334155"
                autoLabel="自动柔边"
                onChange={(hex) => onUpdateDanmaku({ card_border_color: hex })}
                onClear={() => onUpdateDanmaku({ card_border_color: "" }, true)}
              />
              <ConsoleColorCell
                label="礼物 / SC 卡底色"
                value={cfg.gift_card_bg_color}
                fallbackHex="#1e293b"
                autoLabel="默认突出"
                onChange={(hex) => onUpdateDanmaku({ gift_card_bg_color: hex })}
                onClear={() => onUpdateDanmaku({ gift_card_bg_color: "" }, true)}
              />
              <ConsoleColorCell
                label="主题强调色"
                value={cfg.accent_color}
                fallbackHex="#38bdf8"
                onChange={(hex) => onUpdateDanmaku({ color_mode: "custom", accent_color: hex })}
              />
              <ConsoleColorCell
                label="副强调色"
                value={cfg.accent_secondary_color}
                fallbackHex="#a78bfa"
                autoLabel="默认副色"
                onChange={(hex) =>
                  onUpdateDanmaku({ color_mode: "custom", accent_secondary_color: hex })
                }
                onClear={() => onUpdateDanmaku({ accent_secondary_color: "" }, true)}
              />
              <ConsoleColorCell
                label="昵称文字色"
                value={cfg.name_color}
                fallbackHex="#93c5fd"
                autoLabel="随强调色"
                onChange={(hex) => onUpdateDanmaku({ name_color: hex })}
                onClear={() => onUpdateDanmaku({ name_color: "" }, true)}
              />
              <ConsoleColorCell
                label="弹幕正文色"
                value={cfg.text_color}
                fallbackHex="#f8fafc"
                autoLabel="明暗自判"
                onChange={(hex) => onUpdateDanmaku({ text_color: hex })}
                onClear={() => onUpdateDanmaku({ text_color: "" }, true)}
              />
              <ConsoleColorCell
                label="时间 / 次级色"
                value={cfg.meta_color}
                fallbackHex="#94a3b8"
                autoLabel="自动柔化"
                onChange={(hex) => onUpdateDanmaku({ meta_color: hex })}
                onClear={() => onUpdateDanmaku({ meta_color: "" }, true)}
              />
              <ConsoleColorCell
                label="文字描边色"
                value={cfg.stroke_color}
                fallbackHex="#000000"
                onChange={(hex) => onUpdateDanmaku({ stroke_color: hex })}
              />
            </div>

            <div className="border-t border-[var(--canto-hairline)] pt-2">
              <ConsoleSlider
                label="外框与气泡圆角"
                valueText={`${cfg.corner_radius}px`}
                min={0}
                max={28}
                step={2}
                value={cfg.corner_radius}
                onChange={(v) => onUpdateDanmaku({ corner_radius: v })}
              />
            </div>
          </div>
        )}

        <ConsoleSlider
          label="桌面悬浮窗底透"
          valueText={`${Math.round(cfg.desktop_opacity * 100)}%`}
          min={0.18}
          max={0.96}
          step={0.04}
          value={cfg.desktop_opacity}
          onChange={(v) => onUpdateDanmaku({ desktop_opacity: v })}
        />

        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
          <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
            ANIMATED EMOTICONS // 动态表情与本房自定义动图
          </div>
          <ConsoleToggle
            label="还原 B 站动态装扮 / 收藏集 / 充电表情"
            desc="自动把直播间被压成静态的付费动图还原为高清透明动态 WebP"
            checked={cfg.animate_bilibili_emots !== false}
            onChange={(v) => onUpdateDanmaku({ animate_bilibili_emots: v }, true)}
          />
          <ConsoleToggle
            label="Spout2 输出时定格动态表情为静态帧"
            desc="默认关闭（Shoost / Spout2 流畅播放 60fps 动图）；仅极低配省性能时再开"
            checked={Boolean(cfg.spout_freeze_stickers)}
            onChange={(v) => onUpdateDanmaku({ spout_freeze_stickers: v }, true)}
          />
          {isTauriRuntime() && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--canto-hairline)] pt-2">
              <div className="min-w-0 flex-1">
                <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                  本房舰长/粉丝团表情本地动图替换
                </div>
                <div className="text-[9.5px] text-[var(--canto-ink-muted)]">
                  {customEmotesNotice ??
                    "把画师原版 .webp / .gif 按表情名放进 custom-emotes/ 即可覆盖 B 站静态房标"}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    fireflyApi
                      .openCustomEmotesDir()
                      .then((res) =>
                        setCustomEmotesNotice(`已打开目录（当前已加载 ${res.count} 个自定义表情）`),
                      )
                      .catch((e) => setCustomEmotesNotice(`打开失败：${String(e)}`));
                  }}
                  className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  打开目录
                </button>
                <button
                  type="button"
                  onClick={() => {
                    fireflyApi
                      .reloadCustomEmotes()
                      .then((res) =>
                        setCustomEmotesNotice(`已刷新本地自定义表情：共 ${res.count} 个生效`),
                      )
                      .catch((e) => setCustomEmotesNotice(`刷新失败：${String(e)}`));
                  }}
                  className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  刷新
                </button>
              </div>
            </div>
          )}
        </div>
      </>
    );
  }

  // bank === "type"
  return (
    <>
      <CantoFontPicker
        label="弹幕姬本机字体"
        value={cfg.font_family}
        fonts={systemFonts}
        loading={loadingFonts}
        onRefresh={onRefreshFonts}
        onChange={(font_family) => onUpdateDanmaku({ font_family }, true)}
      />

      <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
        <div className="text-[11px] font-semibold text-[var(--canto-ink-secondary)]">文字字重</div>
        <div className="grid grid-cols-6 gap-1">
          {CANTO_WEIGHT_STEPS.map((w) => (
            <button
              key={w.value}
              type="button"
              onClick={() => onUpdateDanmaku({ font_weight: w.value }, true)}
              className={`rounded-lg py-1 text-[10px] font-semibold transition-all ${
                cfg.font_weight === w.value
                  ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                  : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {/* Independent Per-Section Font Sizes */}
      <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
        <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
          SECTION SIZES // 分版块独立字号与头像
        </div>
        <div className="grid grid-cols-2 gap-2">
          <ConsoleSlider
            label="全局基准字号"
            valueText={`${cfg.font_scale.toFixed(2)}x`}
            min={0.75}
            max={1.6}
            step={0.05}
            value={cfg.font_scale}
            onChange={(v) => onUpdateDanmaku({ font_scale: v })}
          />
          <ConsoleSlider
            label="观众昵称字号"
            valueText={`${cfg.name_font_scale.toFixed(2)}x`}
            min={0.7}
            max={1.6}
            step={0.05}
            value={cfg.name_font_scale}
            onChange={(v) => onUpdateDanmaku({ name_font_scale: v })}
          />
          <ConsoleSlider
            label="弹幕正文字号"
            valueText={`${cfg.body_font_scale.toFixed(2)}x`}
            min={0.7}
            max={1.8}
            step={0.05}
            value={cfg.body_font_scale}
            onChange={(v) => onUpdateDanmaku({ body_font_scale: v })}
          />
          <ConsoleSlider
            label="礼物 / SC 字号"
            valueText={`${cfg.gift_font_scale.toFixed(2)}x`}
            min={0.7}
            max={1.6}
            step={0.05}
            value={cfg.gift_font_scale}
            onChange={(v) => onUpdateDanmaku({ gift_font_scale: v })}
          />
          <ConsoleSlider
            label="牌子 / 时间字号"
            valueText={`${cfg.meta_font_scale.toFixed(2)}x`}
            min={0.65}
            max={1.5}
            step={0.05}
            value={cfg.meta_font_scale}
            onChange={(v) => onUpdateDanmaku({ meta_font_scale: v })}
          />
          <ConsoleSlider
            label="进房 / 在线状态字号"
            valueText={`${cfg.status_font_scale.toFixed(2)}x`}
            min={0.8}
            max={1.6}
            step={0.05}
            value={cfg.status_font_scale}
            onChange={(v) => onUpdateDanmaku({ status_font_scale: v })}
          />
          <ConsoleSlider
            label="头像大小"
            valueText={`${cfg.avatar_size}px`}
            min={18}
            max={36}
            step={2}
            value={cfg.avatar_size}
            onChange={(v) => onUpdateDanmaku({ avatar_size: v })}
          />
        </div>
      </div>

      {/* 3-State Avatar Policy (`theme` | `always` | `hidden`) */}
      <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
            观众头像显示策略
          </span>
          {avatarOmittedByTheme && cfg.avatar_mode === "theme" && (
            <span className="text-[9.5px] text-[var(--canto-ink-muted)]">当前原厂省略头像</span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ["theme", "随主题原厂"],
              ["always", "强制全部显示"],
              ["hidden", "全部隐藏"],
            ] as [DanmakuAvatarMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() =>
                onUpdateDanmaku(
                  { avatar_mode: mode, show_avatar: mode !== "hidden" },
                  true,
                )
              }
              className={`rounded-lg py-1.5 text-[10px] font-semibold transition-all ${
                cfg.avatar_mode === mode
                  ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                  : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Spacing, Stroke & Shadows (Dead corner_radius retired!) */}
      <div className="grid grid-cols-2 gap-2">
        <ConsoleSlider
          label="条目垂直间距"
          valueText={`${cfg.item_gap}px`}
          min={2}
          max={18}
          step={1}
          value={cfg.item_gap}
          onChange={(v) => onUpdateDanmaku({ item_gap: v })}
        />
        <ConsoleSlider
          label="卡片内边距"
          valueText={`${Math.round(cfg.card_padding * 100)}%`}
          min={0.6}
          max={1.5}
          step={0.05}
          value={cfg.card_padding}
          onChange={(v) => onUpdateDanmaku({ card_padding: v })}
        />
        <ConsoleSlider
          label="字间距"
          valueText={`${cfg.letter_spacing.toFixed(1)}px`}
          min={-1}
          max={6}
          step={0.5}
          value={cfg.letter_spacing}
          onChange={(v) => onUpdateDanmaku({ letter_spacing: v })}
        />
        <ConsoleSlider
          label="行高"
          valueText={`${cfg.line_height.toFixed(2)}`}
          min={1.1}
          max={1.8}
          step={0.05}
          value={cfg.line_height}
          onChange={(v) => onUpdateDanmaku({ line_height: v })}
        />
        <ConsoleSlider
          label="文字描边"
          valueText={`${cfg.stroke_width.toFixed(1)}px`}
          min={0}
          max={4}
          step={0.2}
          value={cfg.stroke_width}
          onChange={(v) => onUpdateDanmaku({ stroke_width: v })}
        />
        <ConsoleSlider
          label="立体阴影深度"
          valueText={`${Math.round(cfg.text_shadow_strength * 100)}%`}
          min={0}
          max={1.5}
          step={0.05}
          value={cfg.text_shadow_strength}
          onChange={(v) => onUpdateDanmaku({ text_shadow_strength: v })}
        />
      </div>

      <div className="space-y-1.5">
        <ConsoleToggle
          label="显示粉丝勋章与牌子等级"
          checked={cfg.show_medal}
          onChange={(v) => onUpdateDanmaku({ show_medal: v }, true)}
        />
        <ConsoleToggle
          label="显示消息时间戳"
          checked={cfg.show_timestamp}
          onChange={(v) => onUpdateDanmaku({ show_timestamp: v }, true)}
        />
        <ConsoleToggle
          label="自动隐藏抽奖 / 红包自动口令弹幕"
          checked={cfg.hide_lottery_danmaku}
          onChange={(v) => onUpdateDanmaku({ hide_lottery_danmaku: v }, true)}
        />
        <ConsoleToggle
          label="在弹幕姬中隐藏点歌 / 切歌指令"
          desc="仅在弹幕流隐藏，不影响正常点歌功能"
          checked={cfg.hide_song_commands}
          onChange={(v) => onUpdateDanmaku({ hide_song_commands: v }, true)}
        />
      </div>
    </>
  );
};
