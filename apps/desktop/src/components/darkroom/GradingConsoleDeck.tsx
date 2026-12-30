import React, { Suspense, useEffect, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Boxes,
  Layers,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Type,
} from "lucide-react";
import {
  DEFAULT_LYRICS_WIDGET,
  type AppConfig,
  type CantoThemeId,
  type DanmakuAssistantConfig,
  type EffectModInfo,
  type EffectWidgetConfig,
  type FoliumModVisualizerDescriptor,
  type LyricsWidgetConfig,
  type ObsProbeStatus,
  type OverlayConfig,
  type SpectrumWidgetConfig,
  type StageSnapshot,
  type VideoWidgetConfig,
} from "../../types";
import { EffectModsManagerCard } from "../EffectModsManagerCard";
import { LyricPickerPopover } from "../lyrics/LyricPickerPopover";
import { PlayerCapCompatCard } from "../PlayerCapCompatCard";
import {
  CANTO_THEME_SUITES,
  isSimpleCustomizableTheme,
  normalizeCantoThemeId,
  normalizeFxQuality,
} from "../theme/cantoThemeSuites";
import {
  isLegacyBundledPrismDuplicate,
  useExternalThemePacks,
} from "../theme/externalThemePacks";
import { BoardGradingBank } from "./BoardGradingBank";

const ThemePackWorkshopModal = React.lazy(() =>
  import("./ThemePackWorkshopModal").then((m) => ({ default: m.ThemePackWorkshopModal })),
);
import { CantoFontPicker } from "./CantoFontPicker";
import {
  ConsoleColorCell,
  ConsoleSlider,
  ConsoleToggle,
} from "./ConsolePrimitives";
import { DanmakuGradingBank } from "./DanmakuGradingBank";
import type { DanmakuAuditionFxSignal } from "../danmaku/DanmakuOverlayWidget";
import { SharedThemeControls } from "./SharedThemeControls";
import {
  ACCENT_PRESETS,
  CANVAS_ASPECT_PRESETS,
  EFFECT_BG_MODES,
  LYRICS_WORD_MOTIONS,
  SPECTRUM_THEMES,
  VIDEO_THEMES,
  resolveLocalizedSettingText,
  type DarkroomChannel,
} from "./darkroomPresets";

type ConsoleBank = "layout" | "color" | "type" | "mods";

interface GradingConsoleDeckProps {
  activeChannel: DarkroomChannel;
  snapshot?: StageSnapshot;
  config: AppConfig;
  overlay: OverlayConfig;
  videoCfg: VideoWidgetConfig;
  lyricsCfg: LyricsWidgetConfig;
  spectrumCfg: SpectrumWidgetConfig;
  effectCfg: EffectWidgetConfig;
  danmakuCfg: DanmakuAssistantConfig;
  effectiveLyricOffsetMs: number;
  obsStatus: ObsProbeStatus | null;
  systemFonts: string[];
  loadingFonts: boolean;
  onRefreshFonts: () => void;
  onUpdateBoard: (patch: Partial<OverlayConfig>) => void;
  onUpdateVideo: (patch: Partial<VideoWidgetConfig>) => void;
  onUpdateLyrics: (patch: Partial<LyricsWidgetConfig>) => void;
  onUpdateSpectrum: (patch: Partial<SpectrumWidgetConfig>) => void;
  onUpdateEffect: (patch: Partial<EffectWidgetConfig>) => void;
  onUpdateDanmaku: (patch: Partial<DanmakuAssistantConfig>, immediate?: boolean) => void;
  onUpdateEffectModeTuning: (mode: string, patch: Record<string, unknown>) => void;
  onChangeLyricOffsetMs: (ms: number) => void;
  // Mods & PlayerCap
  effectMods: EffectModInfo[];
  modVisualizers: FoliumModVisualizerDescriptor[];
  modRuntimeErrors: Record<string, string>;
  importingMod: boolean;
  modActionMsg: { tone: "ok" | "err"; text: string } | null;
  onImportEffectMod: (file: File) => void;
  onToggleEffectMod: (id: string, enabled: boolean, expectedSha256?: string | null) => void;
  onDeleteEffectMod: (id: string) => void;
  onRefreshMods: () => void;
  onUpdatePlayerCapConfig: (next: AppConfig) => void;
  onAuditionDanmakuFx: (opts?: Omit<DanmakuAuditionFxSignal, "seq">) => void;
  onAuditionDanmakuArrival: () => void;
  onOpenSuiteSync: () => void;
}

const LYRICS_WEIGHT_STEPS = [
  { value: 400, label: "常规" },
  { value: 600, label: "半粗" },
  { value: 700, label: "粗体" },
  { value: 800, label: "特粗" },
  { value: 900, label: "超黑" },
] as const;

const CHANNEL_META: Record<
  DarkroomChannel,
  { code: string; title: string; dot: string }
> = {
  board: {
    code: "CH-01",
    title: "点歌板设置",
    dot: "#f5b95f",
  },
  video: {
    code: "CH-02",
    title: "视频设置",
    dot: "#38bdf8",
  },
  lyrics: {
    code: "CH-03",
    title: "歌词设置",
    dot: "#34d399",
  },
  spectrum: {
    code: "CH-04",
    title: "频谱设置",
    dot: "#e879f9",
  },
  effect: {
    code: "CH-05",
    title: "歌词特效设置",
    dot: "#fb7185",
  },
  composite: {
    code: "CH-06",
    title: "组合画面设置",
    dot: "#2dd4bf",
  },
  danmaku: {
    code: "CH-07",
    title: "弹幕设置",
    dot: "#fb923c",
  },
};

/**
 * Right-hand Channel Settings Panel
 */
export const GradingConsoleDeck: React.FC<GradingConsoleDeckProps> = ({
  activeChannel,
  snapshot,
  config,
  overlay,
  videoCfg,
  lyricsCfg,
  spectrumCfg,
  effectCfg,
  danmakuCfg,
  effectiveLyricOffsetMs,
  obsStatus,
  systemFonts,
  loadingFonts,
  onRefreshFonts,
  onUpdateBoard,
  onUpdateVideo,
  onUpdateLyrics,
  onUpdateSpectrum,
  onUpdateEffect,
  onUpdateDanmaku,
  onUpdateEffectModeTuning,
  onChangeLyricOffsetMs,
  effectMods,
  modVisualizers,
  modRuntimeErrors,
  importingMod,
  modActionMsg,
  onImportEffectMod,
  onToggleEffectMod,
  onDeleteEffectMod,
  onRefreshMods,
  onUpdatePlayerCapConfig,
  onAuditionDanmakuFx,
  onAuditionDanmakuArrival,
  onOpenSuiteSync,
}) => {
  const [bank, setBank] = useState<ConsoleBank>("layout");
  const [effectDimDraft, setEffectDimDraft] = useState<{ w: string; h: string } | null>(null);
  const [lyricsWorkshopOpen, setLyricsWorkshopOpen] = useState(false);
  const externalPacks = useExternalThemePacks();
  const extLyricsPacks = externalPacks.filter(
    (p) =>
      p.enabled &&
      !p.error &&
      !isLegacyBundledPrismDuplicate(p) &&
      (p.targets.length === 0 || p.targets.includes("lyrics")),
  );
  const activeLyricsTheme = normalizeCantoThemeId(lyricsCfg.theme, "morpho");
  const isSimpleLyrics = isSimpleCustomizableTheme(activeLyricsTheme);

  useEffect(() => {
    if (activeChannel !== "effect" && bank === "mods") {
      setBank("layout");
    }
  }, [activeChannel, bank]);

  const meta = CHANNEL_META[activeChannel];

  const banks: { id: ConsoleBank; label: string; icon: React.ComponentType<{ className?: string }> }[] =
    activeChannel === "effect"
      ? [
          { id: "layout", label: "画面", icon: Layers },
          { id: "color", label: "颜色", icon: Palette },
          { id: "type", label: "字体", icon: Type },
          { id: "mods", label: "扩展模组", icon: Boxes },
        ]
      : [
          { id: "layout", label: "布局与内容", icon: SlidersHorizontal },
          { id: "color", label: "颜色", icon: Palette },
          { id: "type", label: "字体", icon: Type },
        ];

  const handleSyncBoardAccent = () => {
    if (activeChannel === "video") {
      onUpdateVideo({
        theme: overlay.theme === "bar" ? "firefly" : overlay.theme,
        accent_color: overlay.accent_color,
      });
    } else if (activeChannel === "lyrics") {
      onUpdateLyrics({ accent_color: overlay.accent_color });
    } else if (activeChannel === "spectrum") {
      onUpdateSpectrum({ accent_color: overlay.accent_color });
    } else if (activeChannel === "effect") {
      onUpdateEffect({ color_mode: "custom", accent_color: overlay.accent_color });
    }
  };

  return (
    <aside className="canto-glass-sheet flex h-full min-h-0 flex-col overflow-hidden rounded-2xl">
      {/* Panel Header */}
      <div className="shrink-0 space-y-2.5 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3 text-[var(--canto-ink)] select-none">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: meta.dot }} />
            <div className="truncate text-sm font-semibold text-[var(--canto-ink)]">
              {meta.title}
            </div>
          </div>

          {activeChannel === "board" || activeChannel === "lyrics" || activeChannel === "danmaku" ? (
            <button
              type="button"
              onClick={onOpenSuiteSync}
              title="统一设置点歌板、逐字歌词与弹幕的主题"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-2.5 text-[10px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
            >
              <Sparkles className="h-3 w-3" /> 统一主题
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSyncBoardAccent}
              title="使用点歌板当前主色"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 text-[10px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <Palette className="h-3 w-3 text-[var(--canto-accent)]" /> 同步点歌板配色
            </button>
          )}
        </div>

        {/* Mechanical Bank Switcher */}
        <div
          className={`grid gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1 ${
            banks.length === 4 ? "grid-cols-4" : "grid-cols-3"
          }`}
        >
          {banks.map((b) => {
            const Icon = b.icon;
            const active = bank === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => setBank(b.id)}
                className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] transition-all ${
                  active
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span className="truncate">{b.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Active Bank Controls */}
      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4 [scrollbar-width:thin]">
        {/* ======================== CH-01 BOARD ======================== */}
        {activeChannel === "board" && bank !== "mods" && (
          <BoardGradingBank
            bank={bank}
            overlay={overlay}
            systemFonts={systemFonts}
            loadingFonts={loadingFonts}
            onRefreshFonts={onRefreshFonts}
            onUpdateBoard={onUpdateBoard}
            onOpenSuiteSync={onOpenSuiteSync}
          />
        )}

        {/* ======================== VIDEO ======================== */}
        {activeChannel === "video" && bank === "layout" && (
          <>
            <ConsoleToggle
              label="铺满画布"
              checked={videoCfg.fill_canvas}
              onChange={(v) => onUpdateVideo({ fill_canvas: v })}
            />

            {!videoCfg.fill_canvas && (
              <div className="grid grid-cols-2 gap-2">
                <ConsoleSlider
                  label="固定宽度"
                  valueText={`${videoCfg.width}px`}
                  min={480}
                  max={1920}
                  step={20}
                  value={videoCfg.width}
                  onChange={(v) => onUpdateVideo({ width: v })}
                />
                <ConsoleSlider
                  label="画面缩放"
                  valueText={`${videoCfg.scale.toFixed(2)}x`}
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={videoCfg.scale}
                  onChange={(v) => onUpdateVideo({ scale: v })}
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <ConsoleToggle
                label="显示底部标题栏"
                checked={Boolean(videoCfg.show_hud)}
                onChange={(v) => onUpdateVideo({ show_hud: v })}
              />
              <ConsoleToggle
                label="显示点播人"
                checked={Boolean(videoCfg.show_requester)}
                onChange={(v) => onUpdateVideo({ show_requester: v })}
              />
              <ConsoleToggle
                label="显示进度条"
                checked={Boolean(videoCfg.show_progress)}
                onChange={(v) => onUpdateVideo({ show_progress: v })}
              />
              <ConsoleToggle
                label="切换动画"
                checked={Boolean(videoCfg.enable_animations)}
                onChange={(v) => onUpdateVideo({ enable_animations: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "video" && bank === "color" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              {VIDEO_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onUpdateVideo({ theme: t.id, accent_color: t.accent })}
                  className={`rounded-xl border p-2.5 text-left transition-all ${
                    videoCfg.theme === t.id
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.accent }} />
                    <span className="text-xs font-semibold text-[var(--canto-ink)]">{t.name}</span>
                  </div>
                </button>
              ))}
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">主色</div>
              <div className="flex flex-wrap items-center gap-2">
                {ACCENT_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateVideo({ accent_color: c })}
                    className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                      videoCfg.accent_color === c
                        ? "scale-110 border-[var(--canto-ink)]"
                        : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <input
                  type="color"
                  value={videoCfg.accent_color}
                  onChange={(e) => onUpdateVideo({ accent_color: e.target.value })}
                  className="h-6 w-8 cursor-pointer rounded bg-transparent"
                />
              </div>
            </div>

            <ConsoleSlider
              label="不透明度"
              valueText={`${Math.round(videoCfg.opacity * 100)}%`}
              min={0.3}
              max={1}
              step={0.01}
              value={videoCfg.opacity}
              onChange={(v) => onUpdateVideo({ opacity: v })}
            />
          </>
        )}

        {activeChannel === "video" && bank === "type" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="字号缩放"
                valueText={`${videoCfg.font_scale.toFixed(2)}x`}
                min={0.65}
                max={2.2}
                step={0.05}
                value={videoCfg.font_scale}
                onChange={(v) => onUpdateVideo({ font_scale: v })}
              />
              <ConsoleSlider
                label="边框圆角"
                valueText={`${videoCfg.corner_radius}px`}
                min={0}
                max={32}
                step={2}
                value={videoCfg.corner_radius}
                onChange={(v) => onUpdateVideo({ corner_radius: v })}
              />
            </div>

            <CantoFontPicker
              label="字体"
              value={videoCfg.font_family ?? ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={onRefreshFonts}
              onChange={(font_family) => onUpdateVideo({ font_family })}
            />
          </>
        )}

        {/* ======================== CH-03 LYRICS ======================== */}
        {activeChannel === "lyrics" && bank === "layout" && (
          <>
            {/* 10 Built-in Lyric Stage Themes + Installed Workshop Theme Packs */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/40 bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-xs font-bold text-[var(--canto-ink)]">
                  主题风格
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setLyricsWorkshopOpen(true)}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                  >
                    <Boxes className="h-2.5 w-2.5 text-[var(--canto-accent)]" /> 外部主题
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateLyrics({
                        show_stage_frame: false,
                        bg_opacity: 0,
                        frame_opacity: 0,
                      })
                    }
                    className="whitespace-nowrap rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                  >
                    无外框
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {CANTO_THEME_SUITES.map((t) => {
                  const isAct = activeLyricsTheme === t.id;
                  const swatch = `linear-gradient(135deg, ${t.accent}, ${t.secondary})`;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      data-darkroom-couture-lyric={t.id}
                      onClick={() => onUpdateLyrics({ theme: t.id })}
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
                {extLyricsPacks.map((p) => {
                  const isAct = lyricsCfg.theme === p.theme_id;
                  const swatch = `linear-gradient(135deg, ${p.tokens.accent}, ${p.tokens.secondary})`;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onUpdateLyrics({ theme: p.theme_id })}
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
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ background: swatch }}
                        />
                        <span className="truncate text-[11px] font-bold text-[var(--canto-ink)]">
                          {p.name}
                        </span>
                        <span className="ml-auto shrink-0 rounded bg-emerald-500/15 px-1 text-[8.5px] font-semibold text-emerald-400">
                          外部
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {lyricsWorkshopOpen && (
                <Suspense fallback={null}>
                  <ThemePackWorkshopModal
                    activeTheme={lyricsCfg.theme as CantoThemeId}
                    targetFilter="lyrics"
                    onApplyTheme={(tid) => onUpdateLyrics({ theme: tid })}
                    onClose={() => setLyricsWorkshopOpen(false)}
                  />
                </Suspense>
              )}
            </div>

            {/* Frame, Ornaments, Header & Ambient Motion */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">边框与装饰</div>
              <div className="grid grid-cols-2 gap-1.5">
                <ConsoleToggle
                  label="显示外框"
                  checked={lyricsCfg.show_stage_frame !== false}
                  onChange={(v) =>
                    onUpdateLyrics({
                      show_stage_frame: v,
                      ...(v && (lyricsCfg.frame_opacity ?? 0.95) <= 0.01 ? { frame_opacity: 0.95 } : {}),
                    })
                  }
                />
                {!isSimpleLyrics && (
                  <ConsoleToggle
                    label="主题装饰"
                    checked={lyricsCfg.show_ornaments !== false}
                    onChange={(v) => onUpdateLyrics({ show_ornaments: v })}
                  />
                )}
                {!isSimpleLyrics && (
                  <ConsoleToggle
                    label="装饰动画"
                    checked={lyricsCfg.ambient_motion_enabled !== false}
                    onChange={(v) => onUpdateLyrics({ ambient_motion_enabled: v })}
                  />
                )}
                <ConsoleToggle
                  label="顶部标题"
                  checked={Boolean(lyricsCfg.show_stage_header)}
                  onChange={(v) => onUpdateLyrics({ show_stage_header: v })}
                />
              </div>
              {!isSimpleLyrics && lyricsCfg.show_ornaments !== false && (
                <ConsoleSlider
                  label="装饰大小"
                  valueText={`${Math.round((lyricsCfg.ornament_scale ?? 1) * 100)}%`}
                  min={0.6}
                  max={1.4}
                  step={0.05}
                  value={lyricsCfg.ornament_scale ?? 1}
                  onChange={(v) => onUpdateLyrics({ ornament_scale: v })}
                />
              )}
              {lyricsCfg.show_stage_header && (
                <input
                  value={lyricsCfg.stage_title ?? ""}
                  onChange={(e) => onUpdateLyrics({ stage_title: e.target.value })}
                  placeholder="自定义标题（留空使用默认）"
                  className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                />
              )}
            </div>

            {/* 独立逐字动画 */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">逐字动画</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LYRICS_WORD_MOTIONS.map((m) => {
                  const active = (lyricsCfg.word_motion || "sweep") === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateLyrics({ word_motion: m.id })}
                      className={`rounded-lg border px-2.5 py-2 text-left transition-all ${
                        active
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-hairline-strong)]"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: m.accent }}
                        />
                        <span className="truncate text-[11px] font-semibold text-[var(--canto-ink)]">
                          {m.name}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">对齐方式</span>
                <button
                  type="button"
                  onClick={() => onUpdateLyrics({ ...DEFAULT_LYRICS_WIDGET })}
                  title="恢复歌词默认设置"
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  恢复默认
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
                {(
                  [
                    { id: "left", label: "左对齐", icon: AlignLeft },
                    { id: "center", label: "居中", icon: AlignCenter },
                    { id: "right", label: "右对齐", icon: AlignRight },
                  ] as const
                ).map((al) => {
                  const Icon = al.icon;
                  const active = lyricsCfg.align === al.id;
                  return (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => onUpdateLyrics({ align: al.id })}
                      className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 transition-all ${
                        active
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      <Icon className="h-3 w-3" /> {al.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <ConsoleToggle
              label="随音乐节拍跳动"
              checked={lyricsCfg.audio_reactive !== false}
              onChange={(v) => onUpdateLyrics({ audio_reactive: v })}
            />

            <div className="grid grid-cols-2 gap-2">
              <ConsoleToggle
                label="日语注音"
                checked={lyricsCfg.show_furigana !== false}
                onChange={(v) => onUpdateLyrics({ show_furigana: v })}
              />
              <ConsoleToggle
                label="音译 / 罗马音"
                checked={lyricsCfg.show_roma !== false}
                onChange={(v) => onUpdateLyrics({ show_roma: v })}
              />
              <ConsoleToggle
                label="双语翻译"
                checked={lyricsCfg.show_translation !== false}
                onChange={(v) => onUpdateLyrics({ show_translation: v })}
              />
              <ConsoleToggle
                label="显示上下句"
                checked={lyricsCfg.show_prev_next !== false}
                onChange={(v) => onUpdateLyrics({ show_prev_next: v })}
              />
              <ConsoleToggle
                label="唱字发光"
                checked={lyricsCfg.active_glow !== false}
                onChange={(v) => onUpdateLyrics({ active_glow: v })}
              />
              <ConsoleToggle
                label="逐字动画"
                checked={lyricsCfg.enable_animations !== false}
                onChange={(v) => onUpdateLyrics({ enable_animations: v })}
              />
            </div>

            <ConsoleSlider
              label="背景特效强度"
              valueText={`${Math.round((lyricsCfg.stage_fx_intensity ?? 1) * 100)}%`}
              min={0}
              max={1.8}
              step={0.05}
              value={lyricsCfg.stage_fx_intensity ?? 1}
              onChange={(v) => onUpdateLyrics({ stage_fx_intensity: v })}
            />

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="动画幅度"
                valueText={`${Math.round((lyricsCfg.motion_intensity ?? 1) * 100)}%`}
                min={0.2}
                max={1.8}
                step={0.05}
                value={lyricsCfg.motion_intensity ?? 1}
                onChange={(v) => onUpdateLyrics({ motion_intensity: v })}
              />
              <ConsoleSlider
                label="上下句间距"
                valueText={`${Math.round(lyricsCfg.context_line_gap ?? 6)}px`}
                min={0}
                max={24}
                step={1}
                value={lyricsCfg.context_line_gap ?? 6}
                onChange={(v) => onUpdateLyrics({ context_line_gap: v })}
              />
              {(() => {
                const isVerticalLyric = lyricsCfg.effect_style === "vertical_scroll";
                const maxLyricW = isVerticalLyric ? 1200 : 1400;
                const displayLyricW = Math.min(maxLyricW, lyricsCfg.width);
                return (
                  <ConsoleSlider
                    label={isVerticalLyric ? "歌词宽度 (竖排≤1200)" : "歌词宽度"}
                    valueText={`${displayLyricW}px`}
                    min={360}
                    max={maxLyricW}
                    step={20}
                    value={displayLyricW}
                    onChange={(v) => onUpdateLyrics({ width: v })}
                  />
                );
              })()}
              <ConsoleSlider
                label="整体缩放"
                valueText={`${lyricsCfg.scale.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={lyricsCfg.scale}
                onChange={(v) => onUpdateLyrics({ scale: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "lyrics" && bank === "color" && (
          <>
            <SharedThemeControls
              activeTheme={activeLyricsTheme}
              activeBgColor={lyricsCfg.bg_color ?? ""}
              activeAccent={lyricsCfg.accent_color}
              fxQuality={normalizeFxQuality(lyricsCfg.fx_quality)}
              onSwitchToSimple={() => onUpdateLyrics({ theme: "simple", color_mode: "custom" })}
              onApplySimplePreset={(p) =>
                onUpdateLyrics({
                  theme: "simple",
                  color_mode: "custom",
                  bg_color: p.bg_color,
                  frame_border_color: p.frame_border_color,
                  accent_color: p.accent_color,
                  accent_secondary_color: p.accent_secondary_color,
                  unfilled_color: p.unfilled_color,
                  text_color: p.text_color,
                  roma_color: p.roma_color,
                  stroke_color: p.stroke_color,
                })
              }
              onChangeFxQuality={(fx_quality) => onUpdateLyrics({ fx_quality })}
            />

            {/* 三层独立不透明度 */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">不透明度</div>
              <div className="grid grid-cols-2 gap-2">
                <ConsoleSlider
                  label="文字"
                  valueText={`${Math.round((lyricsCfg.text_opacity ?? 1) * 100)}%`}
                  min={0.2}
                  max={1}
                  step={0.01}
                  value={lyricsCfg.text_opacity ?? 1}
                  onChange={(v) => onUpdateLyrics({ text_opacity: v, opacity: 1 })}
                />
                <ConsoleSlider
                  label="外框"
                  valueText={
                    lyricsCfg.show_stage_frame === false
                      ? "已隐藏"
                      : `${Math.round((lyricsCfg.frame_opacity ?? 0.95) * 100)}%`
                  }
                  min={0}
                  max={1}
                  step={0.02}
                  value={lyricsCfg.frame_opacity ?? 0.95}
                  onChange={(v) => onUpdateLyrics({ frame_opacity: v })}
                />
              </div>
              <ConsoleSlider
                label="背景透明度"
                valueText={`${Math.round((lyricsCfg.bg_opacity ?? 0.78) * 100)}%`}
                min={0}
                max={1}
                step={0.01}
                value={lyricsCfg.bg_opacity ?? 0.78}
                onChange={(v) => onUpdateLyrics({ bg_opacity: v })}
              />
            </div>

            {/* 完整逐项自由取色 — 仅在「极简自定义」主题下开放 */}
            {isSimpleLyrics && (
              <div className="space-y-2.5 rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-surface)] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--canto-ink)]">自定义颜色</span>
                  <span className="canto-mono text-[10px] uppercase text-[var(--canto-ink-muted)]">
                    {lyricsCfg.accent_color}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {ACCENT_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => onUpdateLyrics({ color_mode: "custom", accent_color: c })}
                      className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                        lyricsCfg.accent_color.toLowerCase() === c.toLowerCase()
                          ? "scale-110 border-[var(--canto-ink)]"
                          : "border-transparent"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                  <input
                    type="color"
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(lyricsCfg.accent_color)
                        ? lyricsCfg.accent_color
                        : "#38bdf8"
                    }
                    onChange={(e) =>
                      onUpdateLyrics({ color_mode: "custom", accent_color: e.target.value })
                    }
                    className="h-6 w-8 cursor-pointer rounded border border-[var(--canto-hairline)] bg-transparent p-0.5"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5 border-t border-[var(--canto-hairline)] pt-2.5">
                  <ConsoleColorCell
                    label="背景色"
                    value={lyricsCfg.bg_color ?? ""}
                    fallbackHex="#111520"
                    onChange={(hex) => onUpdateLyrics({ bg_color: hex })}
                    onClear={() => onUpdateLyrics({ bg_color: "" })}
                  />
                  <ConsoleColorCell
                    label="外框颜色"
                    value={lyricsCfg.frame_border_color ?? ""}
                    fallbackHex="#334155"
                    onChange={(hex) => onUpdateLyrics({ frame_border_color: hex })}
                    onClear={() => onUpdateLyrics({ frame_border_color: "" })}
                  />
                  <ConsoleColorCell
                    label="已唱主色"
                    value={lyricsCfg.accent_color}
                    fallbackHex="#38bdf8"
                    onChange={(hex) => onUpdateLyrics({ color_mode: "custom", accent_color: hex })}
                  />
                  <ConsoleColorCell
                    label="已唱副色"
                    value={lyricsCfg.accent_secondary_color ?? ""}
                    fallbackHex="#a78bfa"
                    onChange={(hex) =>
                      onUpdateLyrics({ color_mode: "custom", accent_secondary_color: hex })
                    }
                    onClear={() => onUpdateLyrics({ accent_secondary_color: "" })}
                  />
                  <ConsoleColorCell
                    label="未唱歌词色"
                    value={lyricsCfg.unfilled_color ?? ""}
                    fallbackHex="#cbd5e1"
                    onChange={(hex) => onUpdateLyrics({ unfilled_color: hex })}
                    onClear={() => onUpdateLyrics({ unfilled_color: "" })}
                  />
                  <ConsoleColorCell
                    label="翻译与上下句"
                    value={lyricsCfg.text_color}
                    fallbackHex="#ffffff"
                    onChange={(hex) => onUpdateLyrics({ text_color: hex })}
                  />
                  <ConsoleColorCell
                    label="音译与注音色"
                    value={lyricsCfg.roma_color ?? ""}
                    fallbackHex="#7dd3fc"
                    onChange={(hex) => onUpdateLyrics({ roma_color: hex })}
                    onClear={() => onUpdateLyrics({ roma_color: "" })}
                  />
                  <ConsoleColorCell
                    label="文字描边色"
                    value={lyricsCfg.stroke_color ?? "#000000"}
                    fallbackHex="#000000"
                    onChange={(hex) => onUpdateLyrics({ stroke_color: hex })}
                  />
                </div>

                <div className="border-t border-[var(--canto-hairline)] pt-2">
                  <ConsoleSlider
                    label="圆角大小"
                    valueText={`${lyricsCfg.corner_radius ?? 18}px`}
                    min={0}
                    max={36}
                    step={2}
                    value={lyricsCfg.corner_radius ?? 18}
                    onChange={(v) => onUpdateLyrics({ corner_radius: v })}
                  />
                </div>
              </div>
            )}

            {/* 发光与内边距 */}
            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="唱字发光强度"
                valueText={`${Math.round((lyricsCfg.glow_intensity ?? 1) * 100)}%`}
                min={0}
                max={2.0}
                step={0.05}
                value={lyricsCfg.glow_intensity ?? 1}
                onChange={(v) => onUpdateLyrics({ glow_intensity: v })}
              />
              <ConsoleSlider
                label="文字阴影"
                valueText={`${Math.round((lyricsCfg.text_shadow_strength ?? 0.85) * 100)}%`}
                min={0}
                max={1.5}
                step={0.05}
                value={lyricsCfg.text_shadow_strength ?? 0.85}
                onChange={(v) => onUpdateLyrics({ text_shadow_strength: v })}
              />
            </div>

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <ConsoleSlider
                label="内边距"
                valueText={`${(lyricsCfg.card_padding ?? 1).toFixed(2)}x`}
                min={0.6}
                max={1.6}
                step={0.05}
                value={lyricsCfg.card_padding ?? 1}
                onChange={(v) => onUpdateLyrics({ card_padding: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "lyrics" && bank === "type" && (
          <>
            <CantoFontPicker
              label="字体"
              value={lyricsCfg.font_family ?? ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={onRefreshFonts}
              onChange={(font_family) => onUpdateLyrics({ font_family })}
            />

            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--canto-ink)]">字体粗细</span>
                <span className="canto-mono text-[10.5px] font-semibold text-[var(--canto-accent)]">
                  {lyricsCfg.font_weight ?? 800}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                {LYRICS_WEIGHT_STEPS.map((w) => {
                  const active = (lyricsCfg.font_weight ?? 800) === w.value;
                  return (
                    <button
                      key={w.value}
                      type="button"
                      onClick={() => onUpdateLyrics({ font_weight: w.value })}
                      className={`rounded-md py-1.5 transition-all ${
                        active
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {w.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4 Independent Lyric Section Font Scalers */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">字号大小</div>
              <div className="grid grid-cols-2 gap-2">
                <ConsoleSlider
                  label="主歌词"
                  valueText={`${lyricsCfg.font_scale.toFixed(2)}x`}
                  min={0.65}
                  max={2.4}
                  step={0.05}
                  value={lyricsCfg.font_scale}
                  onChange={(v) => onUpdateLyrics({ font_scale: v })}
                />
                <ConsoleSlider
                  label="翻译"
                  valueText={`${Math.round((lyricsCfg.trans_font_scale ?? lyricsCfg.sub_font_scale ?? 0.88) * 100)}%`}
                  min={0.55}
                  max={1.5}
                  step={0.05}
                  value={lyricsCfg.trans_font_scale ?? lyricsCfg.sub_font_scale ?? 0.88}
                  onChange={(v) => onUpdateLyrics({ trans_font_scale: v })}
                />
                <ConsoleSlider
                  label="音译与注音"
                  valueText={`${Math.round((lyricsCfg.roma_font_scale ?? lyricsCfg.sub_font_scale ?? 0.82) * 100)}%`}
                  min={0.55}
                  max={1.5}
                  step={0.05}
                  value={lyricsCfg.roma_font_scale ?? lyricsCfg.sub_font_scale ?? 0.82}
                  onChange={(v) => onUpdateLyrics({ roma_font_scale: v })}
                />
                <ConsoleSlider
                  label="上下句"
                  valueText={`${Math.round((lyricsCfg.context_font_scale ?? lyricsCfg.sub_font_scale ?? 0.85) * 100)}%`}
                  min={0.55}
                  max={1.5}
                  step={0.05}
                  value={lyricsCfg.context_font_scale ?? lyricsCfg.sub_font_scale ?? 0.85}
                  onChange={(v) => onUpdateLyrics({ context_font_scale: v })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="字间距"
                valueText={`${(lyricsCfg.letter_spacing ?? 1).toFixed(1)}px`}
                min={-2}
                max={16}
                step={0.5}
                value={lyricsCfg.letter_spacing ?? 1}
                onChange={(v) => onUpdateLyrics({ letter_spacing: v })}
              />
              <ConsoleSlider
                label="行高"
                valueText={`${(lyricsCfg.line_height ?? 1.45).toFixed(2)}`}
                min={1.0}
                max={2.2}
                step={0.05}
                value={lyricsCfg.line_height ?? 1.45}
                onChange={(v) => onUpdateLyrics({ line_height: v })}
              />
            </div>

            <ConsoleSlider
              label="文字描边"
              valueText={`${(lyricsCfg.stroke_width ?? 2).toFixed(1)}px`}
              min={0}
              max={6}
              step={0.5}
              value={lyricsCfg.stroke_width ?? 2}
              onChange={(v) => onUpdateLyrics({ stroke_width: v })}
            />

            <ConsoleSlider
              label="歌词时间偏移"
              valueText={`${effectiveLyricOffsetMs >= 0 ? "+" : ""}${effectiveLyricOffsetMs}ms`}
              min={-2000}
              max={2000}
              step={50}
              value={effectiveLyricOffsetMs}
              onChange={onChangeLyricOffsetMs}
            />

            {snapshot && <LyricPickerPopover snapshot={snapshot} variant="inline" />}
          </>
        )}

        {/* ======================== SPECTRUM ======================== */}
        {activeChannel === "spectrum" && bank === "layout" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="频谱宽度"
                valueText={`${spectrumCfg.width}px`}
                min={280}
                max={1600}
                step={20}
                value={spectrumCfg.width}
                onChange={(v) => onUpdateSpectrum({ width: v })}
              />
              <ConsoleSlider
                label="频谱高度"
                valueText={`${spectrumCfg.height}px`}
                min={60}
                max={420}
                step={10}
                value={spectrumCfg.height}
                onChange={(v) => onUpdateSpectrum({ height: v })}
              />
              <ConsoleSlider
                label="柱条数量"
                valueText={`${spectrumCfg.bar_count} 根`}
                min={16}
                max={64}
                step={4}
                value={spectrumCfg.bar_count}
                onChange={(v) => onUpdateSpectrum({ bar_count: v })}
              />
              <ConsoleSlider
                label="灵敏度"
                valueText={`${spectrumCfg.sensitivity.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={spectrumCfg.sensitivity}
                onChange={(v) => onUpdateSpectrum({ sensitivity: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "spectrum" && bank === "color" && (
          <>
            <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">配色方式</span>
                <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                  {(
                    [
                      { id: "accent", label: "双色渐变" },
                      { id: "cover_auto", label: "跟随封面" },
                      { id: "rainbow", label: "彩虹" },
                    ] as const
                  ).map((cm) => (
                    <button
                      key={cm.id}
                      type="button"
                      onClick={() => onUpdateSpectrum({ color_mode: cm.id })}
                      className={`rounded-md px-2 py-0.5 transition-all ${
                        (spectrumCfg.color_mode || "accent") === cm.id
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)]"
                      }`}
                    >
                      {cm.label}
                    </button>
                  ))}
                </div>
              </div>

              {spectrumCfg.color_mode !== "rainbow" && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <label className="flex items-center gap-1.5 text-[var(--canto-ink-secondary)]">
                    <span>主色</span>
                    <input
                      type="color"
                      value={spectrumCfg.accent_color}
                      onChange={(e) => onUpdateSpectrum({ accent_color: e.target.value })}
                      className="h-6 w-8 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[var(--canto-ink-secondary)]">
                    <span>副色</span>
                    <input
                      type="color"
                      value={spectrumCfg.secondary_color}
                      onChange={(e) => onUpdateSpectrum({ secondary_color: e.target.value })}
                      className="h-6 w-8 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <div className="flex items-center gap-1.5">
                    {ACCENT_PRESETS.slice(0, 5).map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => onUpdateSpectrum({ accent_color: c })}
                        className="h-5 w-5 rounded-full border border-white/25 transition-transform hover:scale-110"
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {SPECTRUM_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onUpdateSpectrum({ theme: t.id })}
                  className={`rounded-xl border p-2.5 text-left transition-all ${
                    spectrumCfg.theme === t.id
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <div className="text-xs font-semibold text-[var(--canto-ink)]">{t.name}</div>
                </button>
              ))}
            </div>

            <ConsoleToggle
              label="发光效果"
              checked={spectrumCfg.glow !== false}
              onChange={(v) => onUpdateSpectrum({ glow: v })}
            />

            <ConsoleSlider
              label="不透明度"
              valueText={`${Math.round(spectrumCfg.opacity * 100)}%`}
              min={0.25}
              max={1}
              step={0.01}
              value={spectrumCfg.opacity}
              onChange={(v) => onUpdateSpectrum({ opacity: v })}
            />
          </>
        )}

        {activeChannel === "spectrum" && bank === "type" && (
          <>
            <ConsoleSlider
              label="整体缩放"
              valueText={`${spectrumCfg.scale.toFixed(2)}x`}
              min={0.5}
              max={2.0}
              step={0.05}
              value={spectrumCfg.scale}
              onChange={(v) => onUpdateSpectrum({ scale: v })}
            />
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3 text-xs">
              <div className="text-xs font-semibold text-[var(--canto-ink-secondary)]">
                推荐画布尺寸
              </div>
              <div className="canto-mono mt-1.5 text-lg font-semibold text-[var(--canto-ink)]">
                {Math.round(spectrumCfg.width * spectrumCfg.scale + 32)} ×{" "}
                {Math.round(spectrumCfg.height * spectrumCfg.scale + 32)} px
              </div>
              <div className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                自动添加到 OBS 时会使用此画布尺寸。
              </div>
            </div>
          </>
        )}

        {/* ======================== CH-05 EFFECT PV ======================== */}
        {activeChannel === "effect" && bank === "layout" && (
          <>
            {/* Active Third-Party Mod Dynamic Settings */}
            {(() => {
              const activeModVis = modVisualizers.find((mv) => mv.mode === effectCfg.mode);
              if (!activeModVis || !activeModVis.settings || activeModVis.settings.length === 0) {
                return null;
              }
              const modeTune =
                (effectCfg.mode_tunings?.[effectCfg.mode] as Record<string, unknown> | undefined) ??
                {};
              return (
                <div className="space-y-2 rounded-xl border border-violet-500/40 bg-violet-500/[0.08] p-3">
                  <div className="text-xs font-semibold text-[var(--canto-ink)]">
                    第三方模组「{activeModVis.label}」专属参数
                  </div>
                  {activeModVis.settings.map((field) => {
                    const label = resolveLocalizedSettingText(field.label, field.key);
                    const desc = field.description
                      ? resolveLocalizedSettingText(field.description, "")
                      : "";
                    const currentVal =
                      modeTune[field.key] !== undefined ? modeTune[field.key] : field.defaultValue;

                    if (field.type === "number") {
                      const min = typeof field.min === "number" ? field.min : 0;
                      const max = typeof field.max === "number" ? field.max : 2;
                      const step = typeof field.step === "number" ? field.step : 0.05;
                      const numVal =
                        typeof currentVal === "number" && Number.isFinite(currentVal)
                          ? currentVal
                          : min;
                      return (
                        <ConsoleSlider
                          key={field.key}
                          label={label}
                          valueText={numVal.toFixed(2)}
                          min={min}
                          max={max}
                          step={step}
                          value={numVal}
                          onChange={(v) => onUpdateEffectModeTuning(effectCfg.mode, { [field.key]: v })}
                        />
                      );
                    }
                    if (field.type === "boolean") {
                      return (
                        <ConsoleToggle
                          key={field.key}
                          label={label}
                          desc={desc}
                          checked={Boolean(currentVal)}
                          onChange={(v) => onUpdateEffectModeTuning(effectCfg.mode, { [field.key]: v })}
                        />
                      );
                    }
                    if (field.type === "select" && Array.isArray(field.options)) {
                      return (
                        <div key={field.key} className="space-y-1">
                          <div className="text-[11px] text-[var(--canto-ink-secondary)]">{label}</div>
                          <select
                            value={String(currentVal ?? "")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning(effectCfg.mode, { [field.key]: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                          >
                            {field.options.map((opt) => (
                              <option
                                key={opt.value}
                                value={opt.value}
                                className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
                              >
                                {resolveLocalizedSettingText(opt.label, opt.value)}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }
                    if (field.type === "color") {
                      return (
                        <label
                          key={field.key}
                          className="flex items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)]"
                        >
                          <span>{label}</span>
                          <input
                            type="color"
                            value={typeof currentVal === "string" ? currentVal : "#ffffff"}
                            onChange={(e) =>
                              onUpdateEffectModeTuning(effectCfg.mode, { [field.key]: e.target.value })
                            }
                            className="h-5 w-7 cursor-pointer rounded bg-transparent"
                          />
                        </label>
                      );
                    }
                    if (field.type === "string") {
                      return (
                        <div key={field.key} className="space-y-1">
                          <div className="text-[11px] text-[var(--canto-ink-secondary)]">{label}</div>
                          <input
                            type="text"
                            value={typeof currentVal === "string" ? currentVal : String(currentVal ?? "")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning(effectCfg.mode, { [field.key]: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                          />
                        </div>
                      );
                    }
                    return null;
                  })}
                </div>
              );
            })()}

            {/* Active Built-In Visualizer Mode Specific Tuning */}
            {(effectCfg.mode === "classic" ||
              effectCfg.mode === "partita" ||
              effectCfg.mode === "nebbia" ||
              effectCfg.mode === "machi" ||
              effectCfg.mode === "sonnet" ||
              effectCfg.mode === "diorama") &&
              (() => {
                const modeTune =
                  (effectCfg.mode_tunings?.[effectCfg.mode] as Record<string, unknown> | undefined) ??
                  {};
                return (
                  <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] p-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-accent)]">
                      <Sparkles className="h-3.5 w-3.5" /> 当前特效选项
                    </div>

                    {(effectCfg.mode === "classic" || effectCfg.mode === "partita") && (
                      <ConsoleToggle
                        label="防止文字重叠"
                        checked={Boolean(modeTune.avoidOverlap)}
                        onChange={(v) => onUpdateEffectModeTuning(effectCfg.mode, { avoidOverlap: v })}
                      />
                    )}

                    {effectCfg.mode === "nebbia" && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">
                            窗外场景
                          </div>
                          <select
                            value={String(modeTune.behind || "night")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning("nebbia", { behind: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                          >
                            <option value="night">雨夜车窗街景</option>
                            <option value="aquarium">深海水母水族箱</option>
                            <option value="backdrop">通用动态背景</option>
                          </select>
                        </div>
                        <div>
                          <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">
                            玻璃质感
                          </div>
                          <select
                            value={String(modeTune.glass || "rain")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning("nebbia", { glass: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                          >
                            <option value="rain">人声雨滴玻璃</option>
                            <option value="dew">细密凝露水珠</option>
                            <option value="snow">冬日飘雪窗霜</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {effectCfg.mode === "machi" && (
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">
                            3D 街区
                          </div>
                          <select
                            value={String(modeTune.scene || "auto")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning("machi", { scene: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 text-xs text-[var(--canto-ink)] outline-none"
                          >
                            <option value="auto">按曲自动</option>
                            <option value="konbini">深夜便利店</option>
                            <option value="station">电车站台</option>
                            <option value="kowloon">九龙霓虹</option>
                          </select>
                        </div>
                        <div>
                          <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">
                            时段光照
                          </div>
                          <select
                            value={String(modeTune.timeOfDay || "auto")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning("machi", { timeOfDay: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 text-xs text-[var(--canto-ink)] outline-none"
                          >
                            <option value="auto">自动</option>
                            <option value="night">夜景</option>
                            <option value="dusk">黄昏</option>
                            <option value="day">晴昼</option>
                          </select>
                        </div>
                        <div>
                          <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">
                            天气粒子
                          </div>
                          <select
                            value={String(modeTune.weather || "auto")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning("machi", { weather: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 text-xs text-[var(--canto-ink)] outline-none"
                          >
                            <option value="auto">自动</option>
                            <option value="clear">晴朗</option>
                            <option value="rain">细雨</option>
                            <option value="snow">飞雪</option>
                            <option value="fog">迷雾</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {effectCfg.mode === "sonnet" && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="mb-1 text-[10.5px] text-[var(--canto-ink-secondary)]">
                            海报画框
                          </div>
                          <select
                            value={String(modeTune.outerFrameMode || "frame")}
                            onChange={(e) =>
                              onUpdateEffectModeTuning("sonnet", { outerFrameMode: e.target.value })
                            }
                            className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                          >
                            <option value="frame">胶片边角框</option>
                            <option value="full">完整画框</option>
                            <option value="none">无边框透明</option>
                          </select>
                        </div>
                        <div className="flex items-end">
                          <ConsoleToggle
                            label="色散/后处理"
                            checked={modeTune.postProcessEnabled !== false}
                            onChange={(v) =>
                              onUpdateEffectModeTuning("sonnet", { postProcessEnabled: v })
                            }
                          />
                        </div>
                      </div>
                    )}

                    {effectCfg.mode === "diorama" && (
                      <div className="grid grid-cols-2 gap-2">
                        <ConsoleToggle
                          label="关键词高光着色"
                          checked={modeTune.keywordColoringEnabled !== false}
                          onChange={(v) =>
                            onUpdateEffectModeTuning("diorama", { keywordColoringEnabled: v })
                          }
                        />
                        <ConsoleToggle
                          label="节拍粒子重影"
                          checked={modeTune.soulEnabled !== false}
                          onChange={(v) => onUpdateEffectModeTuning("diorama", { soulEnabled: v })}
                        />
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Multi-Aspect Canvas Studio */}
            {(() => {
              const clampW = (v: number) => Math.max(360, Math.min(5120, Math.round(v)));
              const clampH = (v: number) => Math.max(360, Math.min(3840, Math.round(v)));
              const commitDim = (nextWStr: string, nextHStr: string) => {
                const nw = Number(nextWStr);
                const nh = Number(nextHStr);
                setEffectDimDraft(null);
                const patch: Partial<EffectWidgetConfig> = {};
                if (Number.isFinite(nw) && nw > 0) patch.width = clampW(nw);
                if (Number.isFinite(nh) && nh > 0) patch.height = clampH(nh);
                if (patch.width !== undefined || patch.height !== undefined) {
                  onUpdateEffect(patch);
                }
              };
              const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
              const snapEven = (raw: number) => Math.floor(raw / 2) * 2;
              const screenPhysW =
                typeof window !== "undefined" ? clampW(snapEven(window.screen.width * dpr)) : 1920;
              const screenPhysH =
                typeof window !== "undefined" ? clampH(snapEven(window.screen.height * dpr)) : 1080;
              const obsCanvasW = obsStatus?.canvas_width ? clampW(obsStatus.canvas_width) : null;
              const obsCanvasH = obsStatus?.canvas_height ? clampH(obsStatus.canvas_height) : null;

              return (
                <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-[var(--canto-ink)]">画布尺寸</span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEffectDimDraft(null);
                          onUpdateEffect({ width: screenPhysW, height: screenPhysH });
                        }}
                        className="rounded-md border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                      >
                        本机 ({screenPhysW}×{screenPhysH})
                      </button>
                      {obsCanvasW && obsCanvasH && (
                        <button
                          type="button"
                          onClick={() => {
                            setEffectDimDraft(null);
                            onUpdateEffect({ width: obsCanvasW, height: obsCanvasH });
                          }}
                          className="rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-400"
                        >
                          OBS ({obsCanvasW}×{obsCanvasH})
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {CANVAS_ASPECT_PRESETS.map((p) => {
                      const active = effectCfg.width === p.w && effectCfg.height === p.h;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setEffectDimDraft(null);
                            onUpdateEffect({ width: p.w, height: p.h });
                          }}
                          title={`${p.w} × ${p.h}`}
                          className={`rounded-lg border px-2 py-0.5 text-[10.5px] transition-colors ${
                            active
                              ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                              : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2 pt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                    <span>自定义</span>
                    <input
                      type="number"
                      min={360}
                      max={5120}
                      aria-label="特效画布宽度"
                      value={effectDimDraft ? effectDimDraft.w : String(effectCfg.width)}
                      onFocus={() =>
                        setEffectDimDraft({
                          w: String(effectCfg.width),
                          h: String(effectCfg.height),
                        })
                      }
                      onChange={(e) =>
                        setEffectDimDraft((prev) => ({
                          w: e.target.value,
                          h: prev?.h ?? String(effectCfg.height),
                        }))
                      }
                      onBlur={(e) =>
                        commitDim(e.target.value, effectDimDraft?.h ?? String(effectCfg.height))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitDim(
                            e.currentTarget.value,
                            effectDimDraft?.h ?? String(effectCfg.height),
                          );
                          e.currentTarget.blur();
                        }
                      }}
                      className="canto-mono h-7 w-20 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-center text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                    />
                    <span className="opacity-45">×</span>
                    <input
                      type="number"
                      min={360}
                      max={3840}
                      aria-label="特效画布高度"
                      value={effectDimDraft ? effectDimDraft.h : String(effectCfg.height)}
                      onFocus={() =>
                        setEffectDimDraft({
                          w: String(effectCfg.width),
                          h: String(effectCfg.height),
                        })
                      }
                      onChange={(e) =>
                        setEffectDimDraft((prev) => ({
                          w: prev?.w ?? String(effectCfg.width),
                          h: e.target.value,
                        }))
                      }
                      onBlur={(e) =>
                        commitDim(effectDimDraft?.w ?? String(effectCfg.width), e.target.value)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitDim(
                            effectDimDraft?.w ?? String(effectCfg.width),
                            e.currentTarget.value,
                          );
                          e.currentTarget.blur();
                        }
                      }}
                      className="canto-mono h-7 w-20 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-center text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                    />
                  </div>
                </div>
              );
            })()}

            <div className="grid grid-cols-2 gap-2">
              <ConsoleToggle
                label="副字幕底衬"
                checked={Boolean(effectCfg.subtitle_overlay_background)}
                onChange={(v) => onUpdateEffect({ subtitle_overlay_background: v })}
              />
              <ConsoleToggle
                label="显示歌曲信息卡"
                checked={Boolean(effectCfg.show_now_playing_card)}
                onChange={(v) => onUpdateEffect({ show_now_playing_card: v })}
              />
              <ConsoleToggle
                label="静态省资源模式"
                checked={effectCfg.static_mode}
                onChange={(v) => onUpdateEffect({ static_mode: v })}
              />
              <ConsoleToggle
                label="透明背景"
                checked={effectCfg.transparent}
                onChange={(v) => onUpdateEffect({ transparent: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "effect" && bank === "color" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <ConsoleToggle
                label="透明背景"
                checked={effectCfg.transparent}
                onChange={(v) => onUpdateEffect({ transparent: v })}
              />
              <ConsoleToggle
                label="浅色模式"
                checked={effectCfg.is_daylight}
                onChange={(v) => onUpdateEffect({ is_daylight: v })}
              />
              <ConsoleToggle
                label="随音乐节拍跳动"
                checked={effectCfg.audio_reactive}
                onChange={(v) => onUpdateEffect({ audio_reactive: v })}
              />
              <ConsoleToggle
                label="静态省资源模式"
                checked={effectCfg.static_mode}
                onChange={(v) => onUpdateEffect({ static_mode: v })}
              />
            </div>

            {!effectCfg.transparent && (
              <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                <div className="text-xs font-semibold text-[var(--canto-ink)]">动态背景样式</div>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                  {EFFECT_BG_MODES.map((bg) => {
                    const active = (effectCfg.background_mode || "latent") === bg.id;
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        onClick={() => onUpdateEffect({ background_mode: bg.id })}
                        className={`rounded-lg border px-1.5 py-1.5 text-[10.5px] transition-all ${
                          active
                            ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                        }`}
                      >
                        {bg.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Color Mode */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">配色方案</span>
                <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => onUpdateEffect({ color_mode: "cover_auto" })}
                    className={`rounded-md px-2 py-0.5 ${
                      effectCfg.color_mode !== "custom"
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)]"
                    }`}
                  >
                    跟随封面
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateEffect({ color_mode: "custom" })}
                    className={`rounded-md px-2 py-0.5 ${
                      effectCfg.color_mode === "custom"
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)]"
                    }`}
                  >
                    自定义配色
                  </button>
                </div>
              </div>
              {effectCfg.color_mode === "custom" && (
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-[var(--canto-ink-secondary)]">
                  <label className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span>主文字色</span>
                    <input
                      type="color"
                      value={effectCfg.primary_color}
                      onChange={(e) => onUpdateEffect({ primary_color: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span>主色</span>
                    <input
                      type="color"
                      value={effectCfg.accent_color}
                      onChange={(e) => onUpdateEffect({ accent_color: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span>副色</span>
                    <input
                      type="color"
                      value={effectCfg.secondary_color}
                      onChange={(e) => onUpdateEffect({ secondary_color: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span>背景色</span>
                    <input
                      type="color"
                      value={effectCfg.background_color}
                      onChange={(e) => onUpdateEffect({ background_color: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">清晰度倍率</div>
                <select
                  value={String(effectCfg.render_scale)}
                  onChange={(e) => onUpdateEffect({ render_scale: Number(e.target.value) })}
                  className="h-7 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                >
                  <option value="0.5">0.5x（低负载）</option>
                  <option value="0.75">0.75x</option>
                  <option value="1">1.0x（标准）</option>
                  <option value="1.5">1.5x（高清）</option>
                  <option value="2">2.0x（超清）</option>
                </select>
              </div>
              <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">边缘平滑</div>
                <select
                  value={effectCfg.antialias || "auto"}
                  onChange={(e) => onUpdateEffect({ antialias: e.target.value })}
                  className="h-7 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                >
                  <option value="auto">自动</option>
                  <option value="on">开启</option>
                  <option value="off">关闭</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="节拍响应强度"
                valueText={`${effectCfg.beat_strength.toFixed(2)}x`}
                min={0}
                max={2.0}
                step={0.05}
                value={effectCfg.beat_strength}
                onChange={(v) => onUpdateEffect({ beat_strength: v })}
              />
              <ConsoleSlider
                label="不透明度"
                valueText={`${Math.round(effectCfg.opacity * 100)}%`}
                min={0.1}
                max={1.0}
                step={0.02}
                value={effectCfg.opacity}
                onChange={(v) => onUpdateEffect({ opacity: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "effect" && bank === "type" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">副字幕内容</div>
                <select
                  value={effectCfg.subtitle_content_mode}
                  onChange={(e) => onUpdateEffect({ subtitle_content_mode: e.target.value })}
                  className="h-7 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                >
                  <option value="translation">仅显示翻译</option>
                  <option value="romanization">仅显示音译</option>
                  <option value="both">翻译 + 音译</option>
                  <option value="none">不显示</option>
                </select>
              </div>
              <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">字体粗细</div>
                <select
                  value={String(effectCfg.font_weight || 600)}
                  onChange={(e) => onUpdateEffect({ font_weight: Number(e.target.value) })}
                  className="h-7 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                >
                  <option value="400">400 常规</option>
                  <option value="500">500 中等</option>
                  <option value="600">600 半粗</option>
                  <option value="700">700 粗体</option>
                  <option value="800">800 特粗</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="主歌词字号"
                valueText={`${effectCfg.lyrics_font_scale.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={effectCfg.lyrics_font_scale}
                onChange={(v) => onUpdateEffect({ lyrics_font_scale: v })}
              />
              <ConsoleSlider
                label="副字幕字号"
                valueText={`${effectCfg.subtitle_font_scale.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={effectCfg.subtitle_font_scale}
                onChange={(v) => onUpdateEffect({ subtitle_font_scale: v })}
              />
            </div>

            <ConsoleSlider
              label="歌词时间偏移"
              valueText={`${effectiveLyricOffsetMs >= 0 ? "+" : ""}${effectiveLyricOffsetMs}ms`}
              min={-2000}
              max={2000}
              step={50}
              value={effectiveLyricOffsetMs}
              onChange={onChangeLyricOffsetMs}
            />

            <CantoFontPicker
              label="字体"
              value={effectCfg.font_family || ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={onRefreshFonts}
              onChange={(font_family) => onUpdateEffect({ font_family })}
            />
          </>
        )}

        {activeChannel === "effect" && bank === "mods" && (
          <>
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
              内置 18 套歌词特效改编自开源项目 <strong>Folia (AGPL-3.0)</strong>。
            </div>

            <EffectModsManagerCard
              mods={effectMods}
              descriptors={modVisualizers}
              runtimeErrors={modRuntimeErrors}
              activeMode={effectCfg.mode}
              importing={importingMod}
              actionMsg={modActionMsg}
              onImportZip={onImportEffectMod}
              onToggleMod={onToggleEffectMod}
              onDeleteMod={onDeleteEffectMod}
              onSelectMode={(mode) => onUpdateEffect({ mode })}
              onRefresh={onRefreshMods}
            />

            <PlayerCapCompatCard
              compact
              config={config}
              onUpdateConfig={onUpdatePlayerCapConfig}
            />
          </>
        )}

        {/* ══════════════════ CH-07 DANMAKU ASSISTANT ══════════════════ */}
        {activeChannel === "danmaku" && bank !== "mods" && (
          <DanmakuGradingBank
            bank={bank}
            danmakuCfg={danmakuCfg}
            serverPort={config.server_port}
            systemFonts={systemFonts}
            loadingFonts={loadingFonts}
            onRefreshFonts={onRefreshFonts}
            onUpdateDanmaku={onUpdateDanmaku}
            onAuditionGiftFx={onAuditionDanmakuFx}
            onAuditionArrival={onAuditionDanmakuArrival}
            onOpenSuiteSync={onOpenSuiteSync}
          />
        )}
      </div>
    </aside>
  );
};
