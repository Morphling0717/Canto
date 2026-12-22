import React, { useEffect, useState } from "react";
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
  type DanmakuAssistantConfig,
  type DanmakuEnterMode,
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
import { CantoFontPicker } from "./CantoFontPicker";
import { DANMAKU_SKINS } from "../danmaku/danmakuSkins";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import {
  ACCENT_PRESETS,
  BOARD_THEMES,
  CANVAS_ASPECT_PRESETS,
  EFFECT_BG_MODES,
  LYRICS_COLOR_PALETTES,
  LYRICS_THEMES,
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
}

const ConsoleColorCell: React.FC<{
  label: string;
  value: string;
  fallbackHex: string;
  autoLabel?: string;
  onChange: (hex: string) => void;
  onClear?: () => void;
}> = ({ label, value, fallbackHex, autoLabel = "自动", onChange, onClear }) => {
  const normalized = /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : "";
  const displayHex = normalized || fallbackHex;
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-2">
      <div className="min-w-0">
        <div className="truncate text-[11px] font-medium text-[var(--canto-ink-secondary)]">
          {label}
        </div>
        <div className="canto-mono mt-0.5 text-[9.5px] uppercase text-[var(--canto-ink-muted)]">
          {normalized || autoLabel}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onClear && normalized && (
          <button
            type="button"
            onClick={onClear}
            title={`恢复为${autoLabel}`}
            className="rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
          >
            {autoLabel}
          </button>
        )}
        <input
          type="color"
          value={displayHex}
          onChange={(e) => onChange(e.target.value)}
          className="h-6 w-7 cursor-pointer rounded border border-[var(--canto-hairline)] bg-transparent p-0.5"
        />
      </div>
    </div>
  );
};

const LYRICS_WEIGHT_STEPS = [
  { value: 400, label: "常规" },
  { value: 600, label: "半粗" },
  { value: 700, label: "粗体" },
  { value: 800, label: "特粗" },
  { value: 900, label: "超黑" },
] as const;

const ConsoleSlider: React.FC<{
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, valueText, min, max, step, value, onChange }) => (
  <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2">
    <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
      <span className="text-[var(--canto-ink-secondary)]">{label}</span>
      <span className="canto-mono font-semibold text-[var(--canto-accent)]">{valueText}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-1.5 w-full cursor-pointer accent-[var(--canto-accent)]"
    />
  </div>
);

const ConsoleToggle: React.FC<{
  label: string;
  desc?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all ${
      checked
        ? "border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)]"
        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
    }`}
  >
    <div className="min-w-0">
      <div className="truncate text-[11px] font-medium text-[var(--canto-ink)]">{label}</div>
      {desc && <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{desc}</div>}
    </div>
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-semibold ${
        checked
          ? "border-[var(--canto-accent)]/60 bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
          : "border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          checked ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
        }`}
      />
      {checked ? "ON" : "OFF"}
    </span>
  </button>
);

const CHANNEL_META: Record<
  DarkroomChannel,
  { code: string; title: string; note: string; dot: string }
> = {
  board: {
    code: "CH-01",
    title: "点歌板调色台",
    note: "仅调节【点歌板源】，与其他源完全独立",
    dot: "#f5b95f",
  },
  video: {
    code: "CH-02",
    title: "独立视频调色台",
    note: "仅调节【独立 BV 视频源】，推荐铺满画布",
    dot: "#38bdf8",
  },
  lyrics: {
    code: "CH-03",
    title: "逐字歌词调色台",
    note: "桌面提词窗独立控制上下句与翻译，关闭 OBS 项不影响提词器",
    dot: "#34d399",
  },
  spectrum: {
    code: "CH-04",
    title: "音频频谱调色台",
    note: "2048 点真 FFT + EMA-AGC 实时驱动，独立于点歌板",
    dot: "#e879f9",
  },
  effect: {
    code: "CH-05",
    title: "特效 PV 调色台",
    note: "物理隔离 /effect.html · 18 套文字 PV 源自 Folia AGPL-3.0",
    dot: "#fb7185",
  },
  composite: {
    code: "CH-06",
    title: "全包舞台排版台",
    note: "自由拖拽组件与 VTuber 双层夹心",
    dot: "#2dd4bf",
  },
  danmaku: {
    code: "CH-07",
    title: "弹幕姬调色台",
    note: "5 套原创透明皮肤 · 同步 OBS 源、Spout2 零新增进程合批与全包舞台",
    dot: "#fb923c",
  },
};

/**
 * Right-Wing『Braun 三组调色控制台 · Tactile Broadcast Grading Console』
 * - Replaces 2,000px endless scrolling forms with 3 focused console banks (4 on Effect with Mods)
 * - 100% dual-lighting token native (Nocturne Dark + Daylight Studio Paper)
 * - Zero controls dropped across all 5 OBS sources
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
}) => {
  const [bank, setBank] = useState<ConsoleBank>("layout");
  const [effectDimDraft, setEffectDimDraft] = useState<{ w: string; h: string } | null>(null);

  useEffect(() => {
    if (activeChannel !== "effect" && bank === "mods") {
      setBank("layout");
    }
  }, [activeChannel, bank]);

  const meta = CHANNEL_META[activeChannel];

  const banks: { id: ConsoleBank; label: string; icon: React.ComponentType<{ className?: string }> }[] =
    activeChannel === "effect"
      ? [
          { id: "layout", label: "构图画布", icon: Layers },
          { id: "color", label: "色彩光影", icon: Palette },
          { id: "type", label: "字型律动", icon: Type },
          { id: "mods", label: "模组工坊", icon: Boxes },
        ]
      : [
          { id: "layout", label: "构图内容", icon: SlidersHorizontal },
          { id: "color", label: "色彩光影", icon: Palette },
          { id: "type", label: "字型细节", icon: Type },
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
      {/* Dual-Lighting Anodized Console Header */}
      <div className="shrink-0 space-y-2.5 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3 text-[var(--canto-ink)] select-none">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="canto-mono flex items-center gap-1.5 text-[10px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: meta.dot }} />
              <span>{meta.code} // GRADING CONSOLE</span>
            </div>
            <div className="mt-0.5 truncate text-sm font-semibold text-[var(--canto-ink)]">
              {meta.title}
            </div>
          </div>

          {activeChannel !== "board" && activeChannel !== "danmaku" && (
            <button
              type="button"
              onClick={handleSyncBoardAccent}
              title="将点歌板当前强调色一键同步到此源"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 text-[10px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <Palette className="h-3 w-3 text-[var(--canto-accent)]" /> 同步点歌板色
            </button>
          )}
        </div>

        <div className="text-[10.5px] leading-snug text-[var(--canto-ink-muted)]">{meta.note}</div>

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
        {activeChannel === "board" && bank === "layout" && (
          <>
            <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                TITLE &amp; MARQUEE // 标题与指令走马灯
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--canto-ink-secondary)]">
                  自定义点歌板标题（留空隐藏标题栏）
                </label>
                <input
                  value={overlay.board_title ?? "直播间点歌台"}
                  onChange={(e) => onUpdateBoard({ board_title: e.target.value })}
                  placeholder="例如：阿水直播间点歌台 ♪"
                  className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                />
              </div>
              <ConsoleSlider
                label="标题字号倍率"
                valueText={`${(overlay.title_font_scale ?? 1.35).toFixed(2)}x`}
                min={0.9}
                max={1.8}
                step={0.05}
                value={overlay.title_font_scale ?? 1.35}
                onChange={(v) => onUpdateBoard({ title_font_scale: v })}
              />
              <ConsoleToggle
                label="底部指令走马灯"
                checked={overlay.show_marquee !== false}
                onChange={(v) => onUpdateBoard({ show_marquee: v })}
              />
              <div className="grid grid-cols-2 gap-2">
                <ConsoleSlider
                  label="走马灯字号"
                  valueText={`${overlay.marquee_font_size ?? 15}px`}
                  min={10}
                  max={40}
                  step={1}
                  value={overlay.marquee_font_size ?? 15}
                  onChange={(v) => onUpdateBoard({ marquee_font_size: v })}
                />
                <ConsoleSlider
                  label="走马灯周期"
                  valueText={`${overlay.marquee_speed ?? 26}s`}
                  min={10}
                  max={60}
                  step={2}
                  value={overlay.marquee_speed ?? 26}
                  onChange={(v) => onUpdateBoard({ marquee_speed: v })}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--canto-ink-secondary)]">
                  自定义走马灯文案（留空自动滚动已启用指令）
                </label>
                <input
                  value={overlay.marquee_custom_text ?? ""}
                  onChange={(e) => onUpdateBoard({ marquee_custom_text: e.target.value })}
                  placeholder="留空 = 自动滚动全部平台点歌指令..."
                  className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                />
              </div>
            </div>

            <ConsoleSlider
              label="最多显示队列数"
              valueText={`${overlay.max_visible_queue} 首`}
              min={1}
              max={10}
              step={1}
              value={overlay.max_visible_queue}
              onChange={(v) => onUpdateBoard({ max_visible_queue: v })}
            />

            <div className="grid grid-cols-2 gap-2">
              <ConsoleToggle
                label="点歌板内嵌歌词"
                desc={overlay.lyrics_mode === "separate" ? "独立歌词源模式中 · 点此切回内嵌" : undefined}
                checked={Boolean(overlay.show_lyrics && overlay.lyrics_mode !== "separate")}
                onChange={(v) =>
                  onUpdateBoard(
                    v ? { show_lyrics: true, lyrics_mode: "embedded" } : { show_lyrics: false },
                  )
                }
              />
              <ConsoleToggle
                label="内嵌歌词翻译"
                checked={Boolean(overlay.show_translation)}
                onChange={(v) => onUpdateBoard({ show_translation: v })}
              />
              <ConsoleToggle
                label="显示待播队列"
                checked={Boolean(overlay.show_queue)}
                onChange={(v) => onUpdateBoard({ show_queue: v })}
              />
              <ConsoleToggle
                label="队列超限滚屏"
                checked={overlay.queue_auto_scroll !== false}
                onChange={(v) => onUpdateBoard({ queue_auto_scroll: v })}
              />
              <ConsoleToggle
                label="显示点歌人"
                checked={Boolean(overlay.show_requester)}
                onChange={(v) => onUpdateBoard({ show_requester: v })}
              />
              <ConsoleToggle
                label="微粒与切歌动效"
                checked={overlay.enable_animations !== false}
                onChange={(v) => onUpdateBoard({ enable_animations: v })}
              />
            </div>
          </>
        )}

        {activeChannel === "board" && bank === "color" && (
          <>
            <div className="space-y-2">
              <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                BOARD ARCHITECTURES // 6 套独立构图点歌板（亦可从下方胶片带直切）
              </div>
              <div className="grid grid-cols-2 gap-2">
                {BOARD_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onUpdateBoard({ theme: t.id, accent_color: t.accent })}
                    className={`rounded-xl border p-2.5 text-left transition-all ${
                      overlay.theme === t.id
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.accent }} />
                      <span className="text-xs font-semibold text-[var(--canto-ink)]">{t.name}</span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{t.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">点歌板强调色</div>
              <div className="flex flex-wrap items-center gap-2">
                {ACCENT_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateBoard({ accent_color: c })}
                    className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                      overlay.accent_color === c
                        ? "scale-110 border-[var(--canto-ink)]"
                        : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
                <input
                  type="color"
                  value={overlay.accent_color}
                  onChange={(e) => onUpdateBoard({ accent_color: e.target.value })}
                  className="h-6 w-8 cursor-pointer rounded bg-transparent"
                />
              </div>
            </div>

            <ConsoleToggle
              label="封面主色动态流光"
              desc="根据当前播放封面实时渲染背景色晕"
              checked={overlay.cover_ambient_glow !== false}
              onChange={(v) => onUpdateBoard({ cover_ambient_glow: v })}
            />

            <ConsoleSlider
              label="点歌板不透明度"
              valueText={`${Math.round(overlay.opacity * 100)}%`}
              min={0.25}
              max={1}
              step={0.01}
              value={overlay.opacity}
              onChange={(v) => onUpdateBoard({ opacity: v })}
            />
          </>
        )}

        {activeChannel === "board" && bank === "type" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="点歌板宽度"
                valueText={`${overlay.card_width ?? 540}px`}
                min={380}
                max={920}
                step={10}
                value={overlay.card_width ?? 540}
                onChange={(v) => onUpdateBoard({ card_width: v })}
              />
              <ConsoleSlider
                label="字体缩放"
                valueText={`${(overlay.font_scale ?? 1.15).toFixed(2)}x`}
                min={0.75}
                max={2.0}
                step={0.05}
                value={overlay.font_scale ?? 1.15}
                onChange={(v) => onUpdateBoard({ font_scale: v })}
              />
              <ConsoleSlider
                label="整体缩放"
                valueText={`${overlay.scale.toFixed(2)}x`}
                min={0.6}
                max={2.0}
                step={0.05}
                value={overlay.scale}
                onChange={(v) => onUpdateBoard({ scale: v })}
              />
              <ConsoleSlider
                label="卡片圆角"
                valueText={`${overlay.corner_radius}px`}
                min={0}
                max={32}
                step={2}
                value={overlay.corner_radius}
                onChange={(v) => onUpdateBoard({ corner_radius: v })}
              />
            </div>

            <CantoFontPicker
              label="点歌板本机字体"
              value={overlay.font_family ?? ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={onRefreshFonts}
              onChange={(font_family) => onUpdateBoard({ font_family })}
            />
          </>
        )}

        {/* ======================== CH-02 VIDEO ======================== */}
        {activeChannel === "video" && bank === "layout" && (
          <>
            <ConsoleToggle
              label="铺满 OBS 浏览器源画布（推荐）"
              desc="开启后在 OBS 拉红框自由缩放 16:9；关闭按固定宽度渲染"
              checked={videoCfg.fill_canvas}
              onChange={(v) => onUpdateVideo({ fill_canvas: v })}
            />

            {!videoCfg.fill_canvas && (
              <div className="grid grid-cols-2 gap-2">
                <ConsoleSlider
                  label="固定视频宽度"
                  valueText={`${videoCfg.width}px`}
                  min={480}
                  max={1920}
                  step={20}
                  value={videoCfg.width}
                  onChange={(v) => onUpdateVideo({ width: v })}
                />
                <ConsoleSlider
                  label="视频画面缩放"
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
                label="显示底部标题 HUD"
                checked={Boolean(videoCfg.show_hud)}
                onChange={(v) => onUpdateVideo({ show_hud: v })}
              />
              <ConsoleToggle
                label="显示点视频观众"
                checked={Boolean(videoCfg.show_requester)}
                onChange={(v) => onUpdateVideo({ show_requester: v })}
              />
              <ConsoleToggle
                label="显示视频进度条"
                checked={Boolean(videoCfg.show_progress)}
                onChange={(v) => onUpdateVideo({ show_progress: v })}
              />
              <ConsoleToggle
                label="切视频进场动效"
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
                  <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{t.desc}</div>
                </button>
              ))}
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">视频 HUD 强调色</div>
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
              label="视频源不透明度"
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
                label="信息栏字号缩放"
                valueText={`${videoCfg.font_scale.toFixed(2)}x`}
                min={0.65}
                max={2.2}
                step={0.05}
                value={videoCfg.font_scale}
                onChange={(v) => onUpdateVideo({ font_scale: v })}
              />
              <ConsoleSlider
                label="视频边框圆角"
                valueText={`${videoCfg.corner_radius}px`}
                min={0}
                max={32}
                step={2}
                value={videoCfg.corner_radius}
                onChange={(v) => onUpdateVideo({ corner_radius: v })}
              />
            </div>

            <CantoFontPicker
              label="独立视频源信息栏字体"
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
            {/* 独立逐字动效（8 选 1，不绑死 K-01..K-10 任意排版） */}
            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">
                  逐字动效（独立混搭）
                </span>
                <span className="text-[10px] text-[var(--canto-ink-muted)]">不绑死排版</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LYRICS_WORD_MOTIONS.map((m) => {
                  const active = (lyricsCfg.word_motion || "sweep") === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onUpdateLyrics({ word_motion: m.id })}
                      className={`rounded-lg border px-2 py-1.5 text-left transition-all ${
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
                      <div className="mt-0.5 truncate text-[9.5px] text-[var(--canto-ink-muted)]">
                        {m.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">字幕水平对齐</span>
                <button
                  type="button"
                  onClick={() => onUpdateLyrics({ ...DEFAULT_LYRICS_WIDGET })}
                  title="恢复歌词默认排版、皮肤、颜色与字号"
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
              label="跟随歌声节拍律动"
              desc="驱动蓝闪蝶展翅、声波地平、冲击波与唱片声环随音乐实时跳动"
              checked={lyricsCfg.audio_reactive !== false}
              onChange={(v) => onUpdateLyrics({ audio_reactive: v })}
            />

            <div className="grid grid-cols-2 gap-2">
              <ConsoleToggle
                label="日语振假名"
                checked={lyricsCfg.show_furigana !== false}
                onChange={(v) => onUpdateLyrics({ show_furigana: v })}
              />
              <ConsoleToggle
                label="逐字 / 逐行音译"
                checked={lyricsCfg.show_roma !== false}
                onChange={(v) => onUpdateLyrics({ show_roma: v })}
              />
              <ConsoleToggle
                label="双语翻译"
                checked={lyricsCfg.show_translation !== false}
                onChange={(v) => onUpdateLyrics({ show_translation: v })}
              />
              <ConsoleToggle
                label="显示上下句歌词"
                checked={lyricsCfg.show_prev_next !== false}
                onChange={(v) => onUpdateLyrics({ show_prev_next: v })}
              />
              <ConsoleToggle
                label="唱字发光晕"
                checked={lyricsCfg.active_glow !== false}
                onChange={(v) => onUpdateLyrics({ active_glow: v })}
              />
              <ConsoleToggle
                label="启用逐字动效"
                checked={lyricsCfg.enable_animations !== false}
                onChange={(v) => onUpdateLyrics({ enable_animations: v })}
              />
            </div>

            <ConsoleSlider
              label="舞台光效与粒子强度（0% 纯享排版）"
              valueText={`${Math.round((lyricsCfg.stage_fx_intensity ?? 1) * 100)}%`}
              min={0}
              max={1.8}
              step={0.05}
              value={lyricsCfg.stage_fx_intensity ?? 1}
              onChange={(v) => onUpdateLyrics({ stage_fx_intensity: v })}
            />

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="逐字动效幅度"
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
              <ConsoleSlider
                label="歌词显示宽度"
                valueText={`${lyricsCfg.width}px`}
                min={360}
                max={1400}
                step={20}
                value={lyricsCfg.width}
                onChange={(v) => onUpdateLyrics({ width: v })}
              />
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

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
              底部胶片卷切换 10 套空间排版、上方选逐字动效、色彩页换底板皮肤，三者完全解耦且绝不覆盖你的自定义配色。
            </div>
          </>
        )}

        {activeChannel === "lyrics" && bank === "color" && (
          <>
            {/* 10 套底板皮肤（换皮肤绝不覆写自定义颜色） */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">字幕底板皮肤</span>
                <span className="text-[10px] text-[var(--canto-ink-muted)]">换皮肤保留你的配色</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LYRICS_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onUpdateLyrics({ theme: t.id })}
                    className={`rounded-xl border px-2.5 py-2 text-left transition-all ${
                      lyricsCfg.theme === t.id
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                        style={{ backgroundColor: t.accent }}
                      />
                      <span className="truncate text-[11.5px] font-semibold text-[var(--canto-ink)]">
                        {t.name}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-[var(--canto-ink-muted)]">
                      {t.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* 配色来源 + 一键直播间调色盘 */}
            <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">配色方式</span>
                <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                  {(
                    [
                      { id: "custom", label: "自由配色" },
                      { id: "cover_auto", label: "随封面换色" },
                    ] as const
                  ).map((cm) => {
                    const active = (lyricsCfg.color_mode ?? "custom") === cm.id;
                    return (
                      <button
                        key={cm.id}
                        type="button"
                        onClick={() => onUpdateLyrics({ color_mode: cm.id })}
                        className={`rounded-md px-2.5 py-1 transition-all ${
                          active
                            ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                            : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                        }`}
                      >
                        {cm.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(lyricsCfg.color_mode ?? "custom") === "cover_auto" && (
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[var(--canto-ink-muted)]">
                  切歌时自动从专辑封面提取主副流光色；下方的描边色与翻译文字色依然按你的设定生效。
                </div>
              )}

              <div>
                <div className="mb-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  一键套用直播间配色
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {LYRICS_COLOR_PALETTES.map((p) => {
                    const matched =
                      (lyricsCfg.color_mode ?? "custom") !== "cover_auto" &&
                      lyricsCfg.accent_color.toLowerCase() === p.accent_color.toLowerCase() &&
                      (lyricsCfg.stroke_color ?? "#000000").toLowerCase() ===
                        p.stroke_color.toLowerCase();
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          onUpdateLyrics({
                            color_mode: "custom",
                            accent_color: p.accent_color,
                            accent_secondary_color: p.accent_secondary_color,
                            unfilled_color: p.unfilled_color,
                            text_color: p.text_color,
                            roma_color: p.roma_color,
                            stroke_color: p.stroke_color,
                          })
                        }
                        className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left transition-all ${
                          matched
                            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-hairline-strong)]"
                        }`}
                      >
                        <span
                          className="h-4 w-4 shrink-0 rounded-full border border-white/25 shadow-sm"
                          style={{
                            background: `linear-gradient(135deg, ${p.accent_color} 0%, ${p.accent_secondary_color} 100%)`,
                            boxShadow: `0 0 0 1.5px ${p.stroke_color}`,
                          }}
                        />
                        <span className="truncate text-[11px] font-medium text-[var(--canto-ink)]">
                          {p.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 完整逐项自由取色 */}
            <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">已唱主色</span>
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
                      : "#f5b95f"
                  }
                  onChange={(e) =>
                    onUpdateLyrics({ color_mode: "custom", accent_color: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer rounded border border-[var(--canto-hairline)] bg-transparent p-0.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5 border-t border-[var(--canto-hairline)] pt-2.5">
                <ConsoleColorCell
                  label="流光副色"
                  value={lyricsCfg.accent_secondary_color ?? ""}
                  fallbackHex="#fff3d1"
                  autoLabel="自动提亮"
                  onChange={(hex) =>
                    onUpdateLyrics({ color_mode: "custom", accent_secondary_color: hex })
                  }
                  onClear={() => onUpdateLyrics({ accent_secondary_color: "" })}
                />
                <ConsoleColorCell
                  label="未唱歌词色"
                  value={lyricsCfg.unfilled_color ?? ""}
                  fallbackHex="#d6d0c4"
                  autoLabel="自动浅灰"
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
                  label="音译 / 注音色"
                  value={lyricsCfg.roma_color ?? ""}
                  fallbackHex="#f5cf8e"
                  autoLabel="跟随主色"
                  onChange={(hex) => onUpdateLyrics({ roma_color: hex })}
                  onClear={() => onUpdateLyrics({ roma_color: "" })}
                />
                <ConsoleColorCell
                  label="描边与阴影色"
                  value={lyricsCfg.stroke_color ?? "#000000"}
                  fallbackHex="#000000"
                  onChange={(hex) => onUpdateLyrics({ stroke_color: hex })}
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdateLyrics({ color_mode: "custom", accent_color: overlay.accent_color })
                  }
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-2 text-[11px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <span
                    className="h-3 w-3 rounded-full border border-white/25"
                    style={{ backgroundColor: overlay.accent_color }}
                  />
                  同步点歌板色
                </button>
              </div>
            </div>

            {/* 字体不透明度 & 底板不透明度 彻底分开独立调节！ */}
            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="字体不透明度"
                valueText={`${Math.round((lyricsCfg.text_opacity ?? 1) * 100)}%`}
                min={0.2}
                max={1}
                step={0.01}
                value={lyricsCfg.text_opacity ?? 1}
                onChange={(v) => onUpdateLyrics({ text_opacity: v, opacity: 1 })}
              />
              <ConsoleSlider
                label="底板不透明度"
                valueText={
                  lyricsCfg.theme === "transparent"
                    ? "无底板"
                    : `${Math.round((lyricsCfg.bg_opacity ?? 0.78) * 100)}%`
                }
                min={0}
                max={1}
                step={0.01}
                value={lyricsCfg.bg_opacity ?? 0.78}
                onChange={(v) => onUpdateLyrics({ bg_opacity: v })}
              />
            </div>

            {/* 光影强度 */}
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
                label="立体阴影深度"
                valueText={`${Math.round((lyricsCfg.text_shadow_strength ?? 0.85) * 100)}%`}
                min={0}
                max={1.5}
                step={0.05}
                value={lyricsCfg.text_shadow_strength ?? 0.85}
                onChange={(v) => onUpdateLyrics({ text_shadow_strength: v })}
              />
            </div>

            {/* 非透明底板材质自定义 */}
            {lyricsCfg.theme !== "transparent" && (
              <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                <div className="text-xs font-semibold text-[var(--canto-ink)]">底板材质微调</div>
                <ConsoleColorCell
                  label="底板自定义颜色"
                  value={lyricsCfg.bg_color ?? ""}
                  fallbackHex="#14131a"
                  autoLabel="皮肤原色"
                  onChange={(hex) => onUpdateLyrics({ bg_color: hex })}
                  onClear={() => onUpdateLyrics({ bg_color: "" })}
                />
                <div className="grid grid-cols-2 gap-2">
                  <ConsoleSlider
                    label="毛玻璃模糊"
                    valueText={`${Math.round(lyricsCfg.backdrop_blur ?? 12)}px`}
                    min={0}
                    max={24}
                    step={1}
                    value={lyricsCfg.backdrop_blur ?? 12}
                    onChange={(v) => onUpdateLyrics({ backdrop_blur: v })}
                  />
                  <ConsoleSlider
                    label="底板圆角"
                    valueText={`${lyricsCfg.corner_radius}px`}
                    min={0}
                    max={48}
                    step={2}
                    value={lyricsCfg.corner_radius}
                    onChange={(v) => onUpdateLyrics({ corner_radius: v })}
                  />
                </div>
                <ConsoleSlider
                  label="底板内边距"
                  valueText={`${(lyricsCfg.card_padding ?? 1).toFixed(2)}x`}
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={lyricsCfg.card_padding ?? 1}
                  onChange={(v) => onUpdateLyrics({ card_padding: v })}
                />
              </div>
            )}
          </>
        )}

        {activeChannel === "lyrics" && bank === "type" && (
          <>
            <CantoFontPicker
              label="独立歌词源本机字体"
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

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="主词字号"
                valueText={`${lyricsCfg.font_scale.toFixed(2)}x`}
                min={0.65}
                max={2.4}
                step={0.05}
                value={lyricsCfg.font_scale}
                onChange={(v) => onUpdateLyrics({ font_scale: v })}
              />
              <ConsoleSlider
                label="翻译 / 音译比例"
                valueText={`${Math.round((lyricsCfg.sub_font_scale ?? 0.85) * 100)}%`}
                min={0.55}
                max={1.35}
                step={0.05}
                value={lyricsCfg.sub_font_scale ?? 0.85}
                onChange={(v) => onUpdateLyrics({ sub_font_scale: v })}
              />
              <ConsoleSlider
                label="歌词字距"
                valueText={`${(lyricsCfg.letter_spacing ?? 1).toFixed(1)}px`}
                min={-2}
                max={16}
                step={0.5}
                value={lyricsCfg.letter_spacing ?? 1}
                onChange={(v) => onUpdateLyrics({ letter_spacing: v })}
              />
              <ConsoleSlider
                label="歌词行距"
                valueText={`${(lyricsCfg.line_height ?? 1.45).toFixed(2)}`}
                min={1.0}
                max={2.2}
                step={0.05}
                value={lyricsCfg.line_height ?? 1.45}
                onChange={(v) => onUpdateLyrics({ line_height: v })}
              />
            </div>

            <ConsoleSlider
              label="文字描边粗细"
              valueText={`${(lyricsCfg.stroke_width ?? 2).toFixed(1)}px`}
              min={0}
              max={6}
              step={0.5}
              value={lyricsCfg.stroke_width ?? 2}
              onChange={(v) => onUpdateLyrics({ stroke_width: v })}
            />

            <ConsoleSlider
              label="全局歌词提前量（全源同步）"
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

        {/* ======================== CH-04 SPECTRUM ======================== */}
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
                label="频段柱数量"
                valueText={`${spectrumCfg.bar_count} 根`}
                min={16}
                max={64}
                step={4}
                value={spectrumCfg.bar_count}
                onChange={(v) => onUpdateSpectrum({ bar_count: v })}
              />
              <ConsoleSlider
                label="灵敏度增益"
                valueText={`${spectrumCfg.sensitivity.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={spectrumCfg.sensitivity}
                onChange={(v) => onUpdateSpectrum({ sensitivity: v })}
              />
            </div>

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
              双路真 2048 点 FFT：内置播歌直采 Rust 音频引擎；全民K歌或外部播放器（QQ / 网易云 / 酷狗 / 酷我 / Apple Music / 汽水 / Spotify）开播时自动启用进程树独占 WASAPI 回环，屏蔽麦克风与游戏杂音。
            </div>
          </>
        )}

        {activeChannel === "spectrum" && bank === "color" && (
          <>
            <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--canto-ink)]">配色驱动模式</span>
                <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                  {(
                    [
                      { id: "accent", label: "双色渐变" },
                      { id: "cover_auto", label: "封面取色" },
                      { id: "rainbow", label: "炫彩流光" },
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
                    <span>副色渐变</span>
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
                  <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{t.desc}</div>
                </button>
              ))}
            </div>

            <ConsoleToggle
              label="启用频谱霓虹发光晕"
              checked={spectrumCfg.glow !== false}
              onChange={(v) => onUpdateSpectrum({ glow: v })}
            />

            <ConsoleSlider
              label="频谱不透明度"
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
              label="频谱整体缩放"
              valueText={`${spectrumCfg.scale.toFixed(2)}x`}
              min={0.5}
              max={2.0}
              step={0.05}
              value={spectrumCfg.scale}
              onChange={(v) => onUpdateSpectrum({ scale: v })}
            />
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3 text-xs">
              <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                RECOMMENDED OBS CANVAS
              </div>
              <div className="canto-mono mt-1.5 text-lg font-semibold text-[var(--canto-ink)]">
                {Math.round(spectrumCfg.width * spectrumCfg.scale + 32)} ×{" "}
                {Math.round(spectrumCfg.height * spectrumCfg.scale + 32)} px
              </div>
              <div className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                使用右上角「OBS 接线台」一键注入时，系统将自动套用此画布尺寸。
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
                    <div className="canto-mono flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-[var(--canto-accent)]">
                      <Sparkles className="h-3 w-3" /> 当前模式专属微调
                    </div>

                    {(effectCfg.mode === "classic" || effectCfg.mode === "partita") && (
                      <ConsoleToggle
                        label="防止歌词重叠 (avoidOverlap)"
                        desc="自动按放大与旋转外扩计算间距，避免长句字词叠压"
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
                    <span className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                      MULTI-ASPECT CANVAS // 多比例画布
                    </span>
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
                label="副字幕护眼底板"
                checked={Boolean(effectCfg.subtitle_overlay_background)}
                onChange={(v) => onUpdateEffect({ subtitle_overlay_background: v })}
              />
              <ConsoleToggle
                label="角落歌曲信息卡"
                checked={Boolean(effectCfg.show_now_playing_card)}
                onChange={(v) => onUpdateEffect({ show_now_playing_card: v })}
              />
              <ConsoleToggle
                label="极低负载静态降载"
                checked={effectCfg.static_mode}
                onChange={(v) => onUpdateEffect({ static_mode: v })}
              />
              <ConsoleToggle
                label="OBS 纯透明背景"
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
                label="OBS 纯透明背景"
                checked={effectCfg.transparent}
                onChange={(v) => onUpdateEffect({ transparent: v })}
              />
              <ConsoleToggle
                label="亮色 / 日间极性"
                checked={effectCfg.is_daylight}
                onChange={(v) => onUpdateEffect({ is_daylight: v })}
              />
              <ConsoleToggle
                label="Rust 真频谱与节拍"
                checked={effectCfg.audio_reactive}
                onChange={(v) => onUpdateEffect({ audio_reactive: v })}
              />
              <ConsoleToggle
                label="静态降载模式"
                checked={effectCfg.static_mode}
                onChange={(v) => onUpdateEffect({ static_mode: v })}
              />
            </div>

            {!effectCfg.transparent && (
              <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                <div className="text-xs font-semibold text-[var(--canto-ink)]">
                  非透明动态背景渲染器（5 套着色器/油画）
                </div>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                  {EFFECT_BG_MODES.map((bg) => {
                    const active = (effectCfg.background_mode || "latent") === bg.id;
                    return (
                      <button
                        key={bg.id}
                        type="button"
                        title={bg.desc}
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
                    封面自动取色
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
                    <span>高光强调色</span>
                    <input
                      type="color"
                      value={effectCfg.accent_color}
                      onChange={(e) => onUpdateEffect({ accent_color: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span>辅色/辉光</span>
                    <input
                      type="color"
                      value={effectCfg.secondary_color}
                      onChange={(e) => onUpdateEffect({ secondary_color: e.target.value })}
                      className="h-5 w-7 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span>背景底色</span>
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
                  <option value="0.5">0.5x（极省 GPU）</option>
                  <option value="0.75">0.75x（推荐集显）</option>
                  <option value="1">1.0x（标准高清）</option>
                  <option value="1.5">1.5x（超清抗锯齿）</option>
                  <option value="2">2.0x（极致超采）</option>
                </select>
              </div>
              <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">抗锯齿 (MSAA)</div>
                <select
                  value={effectCfg.antialias || "auto"}
                  onChange={(e) => onUpdateEffect({ antialias: e.target.value })}
                  className="h-7 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                >
                  <option value="auto">自动均衡</option>
                  <option value="on">强制开启</option>
                  <option value="off">关闭省显存</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <ConsoleSlider
                label="节拍脉冲强度"
                valueText={`${effectCfg.beat_strength.toFixed(2)}x`}
                min={0}
                max={2.0}
                step={0.05}
                value={effectCfg.beat_strength}
                onChange={(v) => onUpdateEffect({ beat_strength: v })}
              />
              <ConsoleSlider
                label="整体不透明度"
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
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">副字幕轨道</div>
                <select
                  value={effectCfg.subtitle_content_mode}
                  onChange={(e) => onUpdateEffect({ subtitle_content_mode: e.target.value })}
                  className="h-7 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-xs text-[var(--canto-ink)] outline-none"
                >
                  <option value="translation">仅显示翻译</option>
                  <option value="romanization">仅显示音译</option>
                  <option value="both">翻译 + 音译双显</option>
                  <option value="none">隐藏副字幕</option>
                </select>
              </div>
              <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
                <div className="mb-1 text-[11px] text-[var(--canto-ink-secondary)]">歌词字重</div>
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
                label="主歌词字号缩放"
                valueText={`${effectCfg.lyrics_font_scale.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={effectCfg.lyrics_font_scale}
                onChange={(v) => onUpdateEffect({ lyrics_font_scale: v })}
              />
              <ConsoleSlider
                label="副字幕字号缩放"
                valueText={`${effectCfg.subtitle_font_scale.toFixed(2)}x`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={effectCfg.subtitle_font_scale}
                onChange={(v) => onUpdateEffect({ subtitle_font_scale: v })}
              />
            </div>

            <ConsoleSlider
              label="全局歌词提前量（全源同步）"
              valueText={`${effectiveLyricOffsetMs >= 0 ? "+" : ""}${effectiveLyricOffsetMs}ms`}
              min={-2000}
              max={2000}
              step={50}
              value={effectiveLyricOffsetMs}
              onChange={onChangeLyricOffsetMs}
            />

            <CantoFontPicker
              label="特效字幕专属本机字体"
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
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
              内置 18 套文字 PV 渲染器改编自开源项目 <strong>Folia (AGPL-3.0)</strong>，并由歌匣适配纯 Rust 实时音频 FFT 与 OBS 透明多比例画布；下方可继续导入第三方 Folium 模组 ZIP 热扩展。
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
        {activeChannel === "danmaku" && bank === "layout" && (
          <>
            <div className="flex flex-wrap gap-2">
              {isTauriRuntime() && (
                <button
                  type="button"
                  onClick={() => fireflyApi.toggleDesktopDanmaku().catch(() => {})}
                  className="flex-1 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] px-3 py-2 text-[11px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
                >
                  弹出 / 隐藏桌面悬浮弹幕窗 (Alt+J)
                </button>
              )}
              <button
                type="button"
                onClick={() => fireflyApi.injectMockChatEvent("burst").catch(() => {})}
                className="flex-1 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3 py-2 text-[11px] font-semibold text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
              >
                发送 12 条实况演练信号
              </button>
            </div>

            <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
              <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                OBS / Spout2 画布尺寸预设
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { label: "标准 480×720", w: 480, h: 720 },
                    { label: "紧凑 420×640", w: 420, h: 640 },
                    { label: "长条 540×960", w: 540, h: 960 },
                  ] as const
                ).map((p) => {
                  const active =
                    (danmakuCfg.overlay_width ?? 480) === p.w &&
                    (danmakuCfg.overlay_height ?? 720) === p.h;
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
                valueText={`${danmakuCfg.overlay_width ?? 480}px`}
                min={280}
                max={960}
                step={20}
                value={danmakuCfg.overlay_width ?? 480}
                onChange={(v) => onUpdateDanmaku({ overlay_width: v })}
              />
              <ConsoleSlider
                label="画面高度"
                valueText={`${danmakuCfg.overlay_height ?? 720}px`}
                min={320}
                max={1280}
                step={20}
                value={danmakuCfg.overlay_height ?? 720}
                onChange={(v) => onUpdateDanmaku({ overlay_height: v })}
              />
            </div>

            <ConsoleSlider
              label="同屏最大渲染条数（高频防卡）"
              valueText={`${danmakuCfg.overlay_max_items ?? 24} 条`}
              min={8}
              max={60}
              step={2}
              value={danmakuCfg.overlay_max_items ?? 24}
              onChange={(v) => onUpdateDanmaku({ overlay_max_items: v })}
            />

            <div className="space-y-1.5">
              <ConsoleToggle
                label="顶部常驻醒目留言 (SC) 倒计时条"
                checked={danmakuCfg.show_sc_ticker !== false}
                onChange={(v) => onUpdateDanmaku({ show_sc_ticker: v }, true)}
              />
              <ConsoleToggle
                label="显示付费礼物与盲盒盈亏"
                checked={danmakuCfg.show_gifts}
                onChange={(v) => onUpdateDanmaku({ show_gifts: v }, true)}
              />
              <ConsoleToggle
                label="显示免费礼物（辣条 / 银瓜子）"
                checked={danmakuCfg.show_free_gifts}
                onChange={(v) => onUpdateDanmaku({ show_free_gifts: v }, true)}
              />
              <ConsoleToggle
                label="显示醒目留言 (SuperChat)"
                checked={danmakuCfg.show_super_chat}
                onChange={(v) => onUpdateDanmaku({ show_super_chat: v }, true)}
              />
              <ConsoleToggle
                label="显示大航海（舰长 / 提督 / 总督）"
                checked={danmakuCfg.show_guard}
                onChange={(v) => onUpdateDanmaku({ show_guard: v }, true)}
              />
              <ConsoleToggle
                label="显示电池红包与开奖状态"
                checked={danmakuCfg.show_red_pocket}
                onChange={(v) => onUpdateDanmaku({ show_red_pocket: v }, true)}
              />
              <ConsoleToggle
                label="显示点赞提醒"
                checked={danmakuCfg.show_like}
                onChange={(v) => onUpdateDanmaku({ show_like: v }, true)}
              />
            </div>

            <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
              <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                进房欢迎条显示策略
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    ["off", "关闭"],
                    ["ticker", "底部滚条"],
                    ["guard_only", "仅大航海"],
                    ["all", "全部入流"],
                  ] as [DanmakuEnterMode, string][]
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onUpdateDanmaku({ enter_mode: m }, true)}
                    className={`rounded-lg py-1.5 text-[10px] font-medium transition-all ${
                      danmakuCfg.enter_mode === m
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {activeChannel === "danmaku" && bank === "color" && (
          <>
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                选择原创透明皮肤（亦可按底部胶片或 [ / ] 键试片）
              </div>
              <div className="space-y-1.5">
                {DANMAKU_SKINS.map((sk) => {
                  const active = danmakuCfg.skin === sk.id;
                  return (
                    <button
                      key={sk.id}
                      type="button"
                      onClick={() => onUpdateDanmaku({ skin: sk.id }, true)}
                      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition-all ${
                        active
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                      }`}
                    >
                      <span
                        className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: sk.accent }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11.5px] font-semibold text-[var(--canto-ink)]">
                            {sk.name}
                          </span>
                          <span className="rounded-full bg-[var(--canto-bg-elevated)] px-1.5 py-px text-[9px] text-[var(--canto-ink-muted)]">
                            {sk.badge}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] leading-snug text-[var(--canto-ink-muted)]">
                          {sk.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <ConsoleSlider
              label="OBS / Spout2 卡片底板不透明度"
              valueText={`${Math.round((danmakuCfg.overlay_opacity ?? 0.78) * 100)}%`}
              min={0}
              max={1}
              step={0.04}
              value={danmakuCfg.overlay_opacity ?? 0.78}
              onChange={(v) => onUpdateDanmaku({ overlay_opacity: v })}
            />

            <ConsoleSlider
              label="桌面悬浮弹幕窗默认不透明度"
              valueText={`${Math.round(danmakuCfg.desktop_opacity * 100)}%`}
              min={0.18}
              max={0.96}
              step={0.04}
              value={danmakuCfg.desktop_opacity}
              onChange={(v) => onUpdateDanmaku({ desktop_opacity: v })}
            />

            <ConsoleToggle
              label="Spout2 模式静态贴纸防抖（推荐开启）"
              desc="把 B 站动态大表情定格为清晰首帧，避免高刷 WGC 采集抖动"
              checked={danmakuCfg.spout_static_stickers !== false}
              onChange={(v) => onUpdateDanmaku({ spout_static_stickers: v }, true)}
            />
          </>
        )}

        {activeChannel === "danmaku" && bank === "type" && (
          <>
            <ConsoleSlider
              label="弹幕字号缩放"
              valueText={`${danmakuCfg.font_scale.toFixed(2)}x`}
              min={0.75}
              max={1.6}
              step={0.05}
              value={danmakuCfg.font_scale}
              onChange={(v) => onUpdateDanmaku({ font_scale: v })}
            />

            <div className="space-y-1.5">
              <ConsoleToggle
                label="显示观众头像"
                desc="经由本机小图缓存桶代理，不占专辑封面内存"
                checked={danmakuCfg.show_avatar}
                onChange={(v) => onUpdateDanmaku({ show_avatar: v }, true)}
              />
              <ConsoleToggle
                label="显示粉丝勋章与牌子等级"
                checked={danmakuCfg.show_medal}
                onChange={(v) => onUpdateDanmaku({ show_medal: v }, true)}
              />
              <ConsoleToggle
                label="显示消息时间戳"
                checked={danmakuCfg.show_timestamp}
                onChange={(v) => onUpdateDanmaku({ show_timestamp: v }, true)}
              />
              <ConsoleToggle
                label="自动隐藏抽奖 / 红包自动口令弹幕"
                desc="过滤天选时刻、电池红包自动发出的刷屏口令"
                checked={danmakuCfg.hide_lottery_danmaku}
                onChange={(v) => onUpdateDanmaku({ hide_lottery_danmaku: v }, true)}
              />
              <ConsoleToggle
                label="在弹幕姬中隐藏点歌/切歌指令"
                desc="仅在弹幕流隐藏，不影响正常点歌功能"
                checked={danmakuCfg.hide_song_commands}
                onChange={(v) => onUpdateDanmaku({ hide_song_commands: v }, true)}
              />
            </div>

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
                      danmakuCfg.min_gift_milli_cny === milli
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
        )}
      </div>
    </aside>
  );
};
