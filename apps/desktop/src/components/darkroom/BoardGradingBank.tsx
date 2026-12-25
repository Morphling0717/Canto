import React, { Suspense, useState } from "react";
import { Boxes, RotateCcw, Sparkles } from "lucide-react";
import type { BoardCoverShape, OverlayConfig } from "../../types";
import {
  BOARD_LAYOUT_PRESETS,
  CANTO_THEME_SUITES,
  isSimpleCustomizableTheme,
  resolveOverlayBoardConfig,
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
  useExternalThemePacks,
} from "../theme/externalThemePacks";

const ThemePackWorkshopModal = React.lazy(() =>
  import("./ThemePackWorkshopModal").then((m) => ({ default: m.ThemePackWorkshopModal })),
);

export interface BoardGradingBankProps {
  bank: "layout" | "color" | "type";
  overlay: OverlayConfig;
  systemFonts: string[];
  loadingFonts: boolean;
  onRefreshFonts: () => void;
  onUpdateBoard: (patch: Partial<OverlayConfig>) => void;
  onOpenSuiteSync: () => void;
}

const COVER_SHAPE_OPTIONS: readonly { id: BoardCoverShape; label: string }[] = [
  { id: "theme", label: "随主题" },
  { id: "disc", label: "黑胶圆" },
  { id: "rounded", label: "圆角" },
  { id: "chamfer", label: "切角" },
];

export const BoardGradingBank: React.FC<BoardGradingBankProps> = ({
  bank,
  overlay,
  systemFonts,
  loadingFonts,
  onRefreshFonts,
  onUpdateBoard,
  onOpenSuiteSync,
}) => {
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const extBoardPacks = useExternalThemePacks().filter(
    (p) =>
      p.enabled &&
      !p.error &&
      !isLegacyBundledPrismDuplicate(p) &&
      p.targets.includes("board"),
  );
  const cfg = resolveOverlayBoardConfig(overlay);
  const isSimpleTheme = isSimpleCustomizableTheme(cfg.theme);

  const resetBoardVisuals = () => {
    onUpdateBoard({
      board_layout: "orbital_timeline",
      theme: "nocturne",
      color_mode: "theme_native",
      accent_color: "#d946ef",
      accent_secondary_color: "",
      text_color: "",
      muted_text_color: "",
      stroke_color: "#000000",
      bg_color: "",
      frame_border_color: "",
      card_bg_color: "",
      card_border_color: "",
      text_opacity: 1.0,
      bg_opacity: 0.92,
      opacity: 0.92,
      show_stage_frame: true,
      frame_opacity: 0.95,
      card_bg_opacity: 0.88,
      show_ornaments: true,
      ornament_scale: 1.0,
      ambient_motion_enabled: true,
      ornament_hue_sync: false,
      show_board_header: true,
      show_now_playing: true,
      show_cover: true,
      cover_scale: 1.0,
      cover_shape: "theme",
      show_badges: true,
      show_progress: true,
      card_padding: 1.0,
      fx_intensity: 1.0,
      fx_quality: "full",
      font_scale: 1.15,
      font_weight: 600,
      title_font_scale: 1.35,
      song_title_font_scale: 1.0,
      meta_font_scale: 1.0,
      queue_font_scale: 1.0,
      lyric_font_scale: 1.0,
      letter_spacing: 0,
      line_height: 1.35,
      stroke_width: 0,
      text_shadow_strength: 0.5,
      card_width: 540,
      scale: 1.0,
    });
  };

  if (bank === "layout") {
    return (
      <>
        {/* 10 Built-in Themes + External Workshop Packs (Strictly preserves active BRD-01..06 layout!) */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/40 bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-bold text-[var(--canto-ink)]">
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
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
              >
                <Sparkles className="h-2.5 w-2.5" /> 三源同步
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {CANTO_THEME_SUITES.map((t) => {
              const isAct = cfg.theme === t.id;
              const swatch = `linear-gradient(135deg, ${t.accent}, ${t.secondary})`;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-darkroom-couture-board={t.id}
                  onClick={() => onUpdateBoard({ theme: t.id })}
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
            {extBoardPacks.map((p) => {
              const isAct = cfg.theme === p.theme_id;
              const swatch = `linear-gradient(135deg, ${p.tokens.accent}, ${p.tokens.secondary})`;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onUpdateBoard({ theme: p.theme_id as OverlayConfig["theme"] })}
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
                targetFilter="board"
                onApplyTheme={(tid) => onUpdateBoard({ theme: tid })}
                onClose={() => setWorkshopOpen(false)}
              />
            </Suspense>
          )}
        </div>

        {/* 6 Spatial Layouts (decoupled from all 8 Couture suites!) */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--canto-ink)]">
              空间排版结构（6 套 · 不改皮肤）
            </span>
            <button
              type="button"
              onClick={resetBoardVisuals}
              title="恢复点歌板默认排版、主题、配色与字号"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <RotateCcw className="h-2.5 w-2.5" /> 恢复默认
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {BOARD_LAYOUT_PRESETS.map((lt) => {
              const active = cfg.board_layout === lt.id;
              return (
                <button
                  key={lt.id}
                  type="button"
                  onClick={() => onUpdateBoard({ board_layout: lt.id })}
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

        {/* Stage Frame, Ornaments & Ambient Motion */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
              STAGE FRAME &amp; ORNAMENTS // 舞台外框与精绘饰件
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdateBoard({
                  show_stage_frame: false,
                  bg_opacity: 0,
                  card_bg_opacity: 0.72,
                })
              }
              className="rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[9.5px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              纯透明无外框
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <ConsoleToggle
              label="显示舞台外框"
              desc="0% 底透仍可镂空留框"
              checked={cfg.show_stage_frame}
              onChange={(v) => onUpdateBoard({ show_stage_frame: v })}
            />
            {!isSimpleTheme && (
              <ConsoleToggle
                label="精绘角饰与徽章"
                desc="蝴蝶 / 王冠 / 花枝"
                checked={cfg.show_ornaments}
                onChange={(v) => onUpdateBoard({ show_ornaments: v })}
              />
            )}
            {!isSimpleTheme && (
              <ConsoleToggle
                label="常驻循环动效"
                desc="轻柔呼吸与飘逸微动"
                checked={cfg.ambient_motion_enabled}
                onChange={(v) => onUpdateBoard({ ambient_motion_enabled: v })}
              />
            )}
            <ConsoleToggle
              label="切歌微粒特效"
              checked={overlay.enable_animations !== false}
              onChange={(v) => onUpdateBoard({ enable_animations: v })}
            />
          </div>
          {!isSimpleTheme && cfg.show_ornaments && (
            <ConsoleSlider
              label="精绘饰件缩放比例"
              valueText={`${Math.round(cfg.ornament_scale * 100)}%`}
              min={0.6}
              max={1.4}
              step={0.05}
              value={cfg.ornament_scale}
              onChange={(v) => onUpdateBoard({ ornament_scale: v })}
            />
          )}
        </div>

        {/* 7 Detachable Song Board Modules */}
        <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
            MODULAR SWITCHBOARD // 7 大组件自由拆装
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <ConsoleToggle
              label="顶部标题栏"
              checked={cfg.show_board_header}
              onChange={(v) => onUpdateBoard({ show_board_header: v })}
            />
            <ConsoleToggle
              label="当前播放主卡"
              checked={cfg.show_now_playing}
              onChange={(v) => onUpdateBoard({ show_now_playing: v })}
            />
            <ConsoleToggle
              label="专辑封面"
              checked={cfg.show_cover}
              onChange={(v) => onUpdateBoard({ show_cover: v })}
            />
            <ConsoleToggle
              label="平台与点歌徽章"
              checked={cfg.show_badges}
              onChange={(v) => onUpdateBoard({ show_badges: v })}
            />
            <ConsoleToggle
              label="进度条与时间码"
              checked={cfg.show_progress}
              onChange={(v) => onUpdateBoard({ show_progress: v })}
            />
            <ConsoleToggle
              label="显示点歌人"
              checked={Boolean(overlay.show_requester)}
              onChange={(v) => onUpdateBoard({ show_requester: v })}
            />
            <ConsoleToggle
              label="点歌板内嵌歌词"
              desc={overlay.lyrics_mode === "separate" ? "独立源中 · 点此切回内嵌" : undefined}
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
              label="待播队列模块"
              checked={Boolean(overlay.show_queue)}
              onChange={(v) => onUpdateBoard({ show_queue: v })}
            />
            <ConsoleToggle
              label="队列超限滚屏"
              checked={overlay.queue_auto_scroll !== false}
              onChange={(v) => onUpdateBoard({ queue_auto_scroll: v })}
            />
          </div>

          {cfg.show_cover && (
            <div className="space-y-2 border-t border-[var(--canto-hairline)] pt-2">
              <ConsoleSlider
                label="专辑封面尺寸"
                valueText={`${Math.round(cfg.cover_scale * 100)}%`}
                min={0.6}
                max={1.5}
                step={0.05}
                value={cfg.cover_scale}
                onChange={(v) => onUpdateBoard({ cover_scale: v })}
              />
              <div className="grid grid-cols-4 gap-1">
                {COVER_SHAPE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onUpdateBoard({ cover_shape: opt.id })}
                    className={`rounded-lg py-1 text-[10px] font-semibold transition-all ${
                      cfg.cover_shape === opt.id
                        ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                        : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {overlay.show_queue && (
            <ConsoleSlider
              label="最多显示队列数"
              valueText={`${overlay.max_visible_queue} 首`}
              min={1}
              max={10}
              step={1}
              value={overlay.max_visible_queue}
              onChange={(v) => onUpdateBoard({ max_visible_queue: v })}
            />
          )}
        </div>

        {/* Title & Command Marquee */}
        <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
            TITLE &amp; MARQUEE // 标题与指令走马灯
          </div>
          {cfg.show_board_header && (
            <div>
              <label className="mb-1 block text-[11px] text-[var(--canto-ink-secondary)]">
                自定义点歌板标题（留空隐藏标题文字）
              </label>
              <input
                value={overlay.board_title ?? "直播间点歌台"}
                onChange={(e) => onUpdateBoard({ board_title: e.target.value })}
                placeholder="例如：阿水直播间点歌台 ♪"
                className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              />
            </div>
          )}
          <ConsoleToggle
            label="底部指令走马灯"
            checked={overlay.show_marquee !== false}
            onChange={(v) => onUpdateBoard({ show_marquee: v })}
          />
          {overlay.show_marquee !== false && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <ConsoleSlider
                  label="走马灯字号"
                  valueText={`${overlay.marquee_font_size ?? 15}px`}
                  min={10}
                  max={36}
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
            </>
          )}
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
          onSwitchToSimple={() => onUpdateBoard({ theme: "simple", color_mode: "custom" })}
          onApplySimplePreset={(p) =>
            onUpdateBoard({
              theme: "simple",
              color_mode: "custom",
              bg_color: p.bg_color,
              frame_border_color: p.frame_border_color,
              card_bg_color: p.card_bg_color,
              card_border_color: p.card_border_color,
              accent_color: p.accent_color,
              accent_secondary_color: p.accent_secondary_color,
              text_color: p.text_color,
              muted_text_color: p.muted_color,
              stroke_color: p.stroke_color,
            })
          }
          onChangeFxQuality={(fx_quality) => onUpdateBoard({ fx_quality })}
        />

        {/* 4-Layer Independent Opacity */}
        <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
          <div className="canto-mono text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
            4-LAYER OPACITY // 四层独立不透明度
          </div>
          <div className="grid grid-cols-2 gap-2">
            <ConsoleSlider
              label="文字不透明度"
              valueText={`${Math.round(cfg.text_opacity * 100)}%`}
              min={0.2}
              max={1}
              step={0.01}
              value={cfg.text_opacity}
              onChange={(v) => onUpdateBoard({ text_opacity: v })}
            />
            <ConsoleSlider
              label="舞台外框不透明度"
              valueText={!cfg.show_stage_frame ? "已隐藏" : `${Math.round(cfg.frame_opacity * 100)}%`}
              min={0}
              max={1}
              step={0.02}
              value={cfg.frame_opacity}
              onChange={(v) => onUpdateBoard({ frame_opacity: v })}
            />
            <ConsoleSlider
              label="内卡与队列底透"
              valueText={
                cfg.card_bg_opacity <= 0.01 ? "0% 纯透" : `${Math.round(cfg.card_bg_opacity * 100)}%`
              }
              min={0}
              max={1}
              step={0.02}
              value={cfg.card_bg_opacity}
              onChange={(v) => onUpdateBoard({ card_bg_opacity: v })}
            />
            <ConsoleSlider
              label="舞台内部底透"
              valueText={
                cfg.bg_opacity <= 0.01 ? "0% 镂空框" : `${Math.round(cfg.bg_opacity * 100)}%`
              }
              min={0}
              max={1}
              step={0.01}
              value={cfg.bg_opacity}
              onChange={(v) => onUpdateBoard({ bg_opacity: v, opacity: Math.max(0.25, v) })}
            />
          </div>
        </div>

        {/* Full Per-Module Color Customization — ONLY unlocked for「极简自定义」 */}
        {isSimpleTheme && (
          <div className="space-y-2.5 rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-surface)] p-3">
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
                  onClick={() => onUpdateBoard({ color_mode: "custom", accent_color: c })}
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
                onChange={(e) => onUpdateBoard({ color_mode: "custom", accent_color: e.target.value })}
                className="h-6 w-8 cursor-pointer rounded border border-[var(--canto-hairline)] bg-transparent p-0.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 border-t border-[var(--canto-hairline)] pt-2.5">
              <ConsoleColorCell
                label="整体底板色"
                value={cfg.bg_color}
                fallbackHex="#111520"
                autoLabel="默认暗底"
                onChange={(hex) => onUpdateBoard({ bg_color: hex })}
                onClear={() => onUpdateBoard({ bg_color: "" })}
              />
              <ConsoleColorCell
                label="外框边框色"
                value={cfg.frame_border_color}
                fallbackHex="#334155"
                autoLabel="默认灰边"
                onChange={(hex) => onUpdateBoard({ frame_border_color: hex })}
                onClear={() => onUpdateBoard({ frame_border_color: "" })}
              />
              <ConsoleColorCell
                label="内卡 / 队列底色"
                value={cfg.card_bg_color}
                fallbackHex="#1b2234"
                autoLabel="随底板"
                onChange={(hex) => onUpdateBoard({ card_bg_color: hex })}
                onClear={() => onUpdateBoard({ card_bg_color: "" })}
              />
              <ConsoleColorCell
                label="内卡边框色"
                value={cfg.card_border_color}
                fallbackHex="#334155"
                autoLabel="自动柔边"
                onChange={(hex) => onUpdateBoard({ card_border_color: hex })}
                onClear={() => onUpdateBoard({ card_border_color: "" })}
              />
              <ConsoleColorCell
                label="主强调色"
                value={cfg.accent_color}
                fallbackHex="#38bdf8"
                onChange={(hex) => onUpdateBoard({ color_mode: "custom", accent_color: hex })}
              />
              <ConsoleColorCell
                label="副强调色"
                value={cfg.accent_secondary_color}
                fallbackHex="#a78bfa"
                autoLabel="默认副色"
                onChange={(hex) =>
                  onUpdateBoard({ color_mode: "custom", accent_secondary_color: hex })
                }
                onClear={() => onUpdateBoard({ accent_secondary_color: "" })}
              />
              <ConsoleColorCell
                label="主文字色"
                value={cfg.text_color}
                fallbackHex="#f8fafc"
                autoLabel="明暗自判"
                onChange={(hex) => onUpdateBoard({ text_color: hex })}
                onClear={() => onUpdateBoard({ text_color: "" })}
              />
              <ConsoleColorCell
                label="次级 / 歌手色"
                value={cfg.muted_text_color}
                fallbackHex="#94a3b8"
                autoLabel="自动柔化"
                onChange={(hex) => onUpdateBoard({ muted_text_color: hex })}
                onClear={() => onUpdateBoard({ muted_text_color: "" })}
              />
              <ConsoleColorCell
                label="文字描边色"
                value={cfg.stroke_color}
                fallbackHex="#000000"
                onChange={(hex) => onUpdateBoard({ stroke_color: hex })}
              />
            </div>

            <div className="border-t border-[var(--canto-hairline)] pt-2">
              <ConsoleSlider
                label="外框与卡片圆角"
                valueText={`${cfg.corner_radius}px`}
                min={0}
                max={32}
                step={2}
                value={cfg.corner_radius}
                onChange={(v) => onUpdateBoard({ corner_radius: v })}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <ConsoleSlider
            label="光效粒子强度"
            valueText={`${Math.round(cfg.fx_intensity * 100)}%`}
            min={0}
            max={1.5}
            step={0.05}
            value={cfg.fx_intensity}
            onChange={(v) => onUpdateBoard({ fx_intensity: v })}
          />
          <ConsoleSlider
            label="文字描边粗细"
            valueText={`${cfg.stroke_width.toFixed(1)}px`}
            min={0}
            max={4}
            step={0.2}
            value={cfg.stroke_width}
            onChange={(v) => onUpdateBoard({ stroke_width: v })}
          />
          <ConsoleSlider
            label="立体阴影深度"
            valueText={`${Math.round(cfg.text_shadow_strength * 100)}%`}
            min={0}
            max={1.5}
            step={0.05}
            value={cfg.text_shadow_strength}
            onChange={(v) => onUpdateBoard({ text_shadow_strength: v })}
          />
        </div>
      </>
    );
  }

  // bank === "type"
  return (
    <>
      <CantoFontPicker
        label="点歌板本机字体"
        value={overlay.font_family ?? ""}
        fonts={systemFonts}
        loading={loadingFonts}
        onRefresh={onRefreshFonts}
        onChange={(font_family) => onUpdateBoard({ font_family })}
      />

      {/* Font Weight Selector */}
      <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
        <div className="text-[11px] font-semibold text-[var(--canto-ink-secondary)]">文字字重</div>
        <div className="grid grid-cols-6 gap-1">
          {CANTO_WEIGHT_STEPS.map((w) => (
            <button
              key={w.value}
              type="button"
              onClick={() => onUpdateBoard({ font_weight: w.value })}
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
          SECTION TYPOGRAPHY // 分版块独立字号
        </div>
        <div className="grid grid-cols-2 gap-2">
          <ConsoleSlider
            label="全局基准字号"
            valueText={`${cfg.font_scale.toFixed(2)}x`}
            min={0.7}
            max={2.0}
            step={0.05}
            value={cfg.font_scale}
            onChange={(v) => onUpdateBoard({ font_scale: v })}
          />
          <ConsoleSlider
            label="顶栏标题字号"
            valueText={`${cfg.title_font_scale.toFixed(2)}x`}
            min={0.7}
            max={2.2}
            step={0.05}
            value={cfg.title_font_scale}
            onChange={(v) => onUpdateBoard({ title_font_scale: v })}
          />
          <ConsoleSlider
            label="当前歌名字号"
            valueText={`${cfg.song_title_font_scale.toFixed(2)}x`}
            min={0.7}
            max={2.2}
            step={0.05}
            value={cfg.song_title_font_scale}
            onChange={(v) => onUpdateBoard({ song_title_font_scale: v })}
          />
          <ConsoleSlider
            label="歌手 / 点歌人 / 时间"
            valueText={`${cfg.meta_font_scale.toFixed(2)}x`}
            min={0.65}
            max={1.8}
            step={0.05}
            value={cfg.meta_font_scale}
            onChange={(v) => onUpdateBoard({ meta_font_scale: v })}
          />
          <ConsoleSlider
            label="待播队列字号"
            valueText={`${cfg.queue_font_scale.toFixed(2)}x`}
            min={0.65}
            max={1.8}
            step={0.05}
            value={cfg.queue_font_scale}
            onChange={(v) => onUpdateBoard({ queue_font_scale: v })}
          />
          <ConsoleSlider
            label="内嵌歌词字号"
            valueText={`${cfg.lyric_font_scale.toFixed(2)}x`}
            min={0.65}
            max={1.8}
            step={0.05}
            value={cfg.lyric_font_scale}
            onChange={(v) => onUpdateBoard({ lyric_font_scale: v })}
          />
        </div>
      </div>

      {/* Geometry & Tracking */}
      <div className="grid grid-cols-2 gap-2">
        {(() => {
          const isWideLayout =
            cfg.board_layout === "broadcast_bar" || cfg.board_layout === "turntable_deck";
          const minBoardWidth = isWideLayout ? 480 : 360;
          const displayWidth = Math.max(minBoardWidth, cfg.card_width);
          return (
            <ConsoleSlider
              label={isWideLayout ? "点歌板宽度 (横排≥480)" : "点歌板宽度"}
              valueText={`${displayWidth}px`}
              min={minBoardWidth}
              max={960}
              step={10}
              value={displayWidth}
              onChange={(v) => onUpdateBoard({ card_width: v })}
            />
          );
        })()}
        <ConsoleSlider
          label="整体缩放"
          valueText={`${cfg.scale.toFixed(2)}x`}
          min={0.5}
          max={2.0}
          step={0.05}
          value={cfg.scale}
          onChange={(v) => onUpdateBoard({ scale: v })}
        />
        <ConsoleSlider
          label="舞台内边距"
          valueText={`${Math.round(cfg.card_padding * 100)}%`}
          min={0.6}
          max={1.5}
          step={0.05}
          value={cfg.card_padding}
          onChange={(v) => onUpdateBoard({ card_padding: v })}
        />
        <ConsoleSlider
          label="字间距"
          valueText={`${cfg.letter_spacing.toFixed(1)}px`}
          min={-1}
          max={8}
          step={0.5}
          value={cfg.letter_spacing}
          onChange={(v) => onUpdateBoard({ letter_spacing: v })}
        />
        <ConsoleSlider
          label="文字行高"
          valueText={`${cfg.line_height.toFixed(2)}`}
          min={1.05}
          max={1.9}
          step={0.05}
          value={cfg.line_height}
          onChange={(v) => onUpdateBoard({ line_height: v })}
        />
      </div>
    </>
  );
};
