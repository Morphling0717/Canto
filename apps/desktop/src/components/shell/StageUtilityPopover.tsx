import React, { useEffect, useRef, useState } from "react";
import {
  Disc3,
  Eye,
  GalleryHorizontalEnd,
  Layers,
  Moon,
  Palette,
  Radio,
  Rows3,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  resolveEffectiveMotionLevel,
  useUiMotionStore,
  type UiMotionLevel,
} from "../../motion/useUiMotionStore";
import {
  switchThemeWithRipple,
  useStageThemeStore,
  type StageViewMode,
} from "../../theme/stageTheme";
import { useStageStableSnapshot } from "../../store/stageStore";
import { getActionShortcutLabel } from "../../utils/shortcuts";

interface StageUtilityPopoverProps {
  danmakuCount: number;
  drawerOpen: boolean;
  coverPrimaryHex: string | null;
  onToggleDrawer: () => void;
  onSelectStageView: (next: StageViewMode) => void;
}

/**
 * Bottom-Right Floating Twin Orbs + Sculpted Stage Utility Sheet:
 * - Orb 1: Broadcast Studio Rack Drawer (`导播舱`, Ctrl+D)
 * - Orb 2: Stage Utility Sheet (`舞台光影与形态`): Cinema vs 3D Carousel picker, Queue A/B style (`侧脊` vs `卡片`),
 *   Lights On/Off (开灯/关灯), Living Cover Aura, OKLab Cover Accent, Spotlight Dimming, Motion Tier.
 */
export const StageUtilityPopover: React.FC<StageUtilityPopoverProps> = ({
  danmakuCount,
  drawerOpen,
  coverPrimaryHex,
  onToggleDrawer,
  onSelectStageView,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const theme = useStageThemeStore((s) => s.theme);
  const accentMode = useStageThemeStore((s) => s.accentMode);
  const toggleAccentMode = useStageThemeStore((s) => s.toggleAccentMode);
  const stageView = useStageThemeStore((s) => s.stageView);
  const queueStyle = useStageThemeStore((s) => s.queueStyle);
  const setQueueStyle = useStageThemeStore((s) => s.setQueueStyle);
  const spotlightDim = useStageThemeStore((s) => s.spotlightDim);
  const setSpotlightDim = useStageThemeStore((s) => s.setSpotlightDim);
  const spotlightStrength = useStageThemeStore((s) => s.spotlightStrength);
  const setSpotlightStrength = useStageThemeStore((s) => s.setSpotlightStrength);
  const coverAuraEnabled = useStageThemeStore((s) => s.coverAuraEnabled);
  const setCoverAuraEnabled = useStageThemeStore((s) => s.setCoverAuraEnabled);

  const motionLevel = useUiMotionStore((s) => s.level);
  const setMotionLevel = useUiMotionStore((s) => s.setLevel);
  const effectiveMotion = useUiMotionStore(resolveEffectiveMotionLevel);
  const cfg = useStageStableSnapshot()?.config;
  const scStageView = getActionShortcutLabel(cfg, "toggle_stage_view");
  const scRackDrawer = getActionShortcutLabel(cfg, "toggle_rack_drawer");

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleLightSwitch = (next: "nocturne" | "playbill", e: React.MouseEvent) => {
    switchThemeWithRipple(
      next,
      { x: e.clientX, y: e.clientY },
      effectiveMotion !== "off",
      coverPrimaryHex,
    );
  };

  return (
    <div
      ref={wrapRef}
      className={`fixed bottom-3.5 right-3.5 z-50 flex flex-col items-end gap-2.5 transition-all duration-250 ease-out select-none ${
        drawerOpen ? "pointer-events-none translate-x-6 opacity-0" : "opacity-100"
      }`}
    >
      {/* Floating Sculpted Stage Utility Sheet */}
      {open && (
        <div className="canto-glass-sheet animate-toast-in w-[298px] rounded-2xl p-4 text-[var(--canto-ink)]">
          <div className="flex items-center justify-between border-b border-[var(--canto-hairline)] pb-2.5">
            <div>
              <div className="text-[12px] font-semibold">舞台光影与形态</div>
              <div className="canto-mono text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
                CANTO SOUNDSTAGE STUDIO
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Visual 2-Card Stage Mode Switcher */}
          <div className="mt-3">
            <div className="canto-mono mb-2 text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
              舞台形态 · STAGE VIEW{scStageView ? ` (${scStageView})` : ""}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onSelectStageView("cinema")}
                className={`flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left transition-all ${
                  stageView === "cinema"
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <Disc3
                    className={`h-4 w-4 ${
                      stageView === "cinema"
                        ? "text-[var(--canto-accent)]"
                        : "text-[var(--canto-ink-secondary)]"
                    }`}
                  />
                  <span className="canto-mono text-[8px] opacity-60">A</span>
                </div>
                <div className="text-[11px] font-semibold">剧场主景</div>
                <div className="text-[9px] leading-tight text-[var(--canto-ink-muted)]">
                  3D 歌匣 + 排期架
                </div>
              </button>

              <button
                type="button"
                onClick={() => onSelectStageView("carousel")}
                className={`flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left transition-all ${
                  stageView === "carousel"
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <GalleryHorizontalEnd
                    className={`h-4 w-4 ${
                      stageView === "carousel"
                        ? "text-[var(--canto-accent)]"
                        : "text-[var(--canto-ink-secondary)]"
                    }`}
                  />
                  <span className="canto-mono text-[8px] opacity-60">B</span>
                </div>
                <div className="text-[11px] font-semibold">声匣弧轨</div>
                <div className="text-[9px] leading-tight text-[var(--canto-ink-muted)]">
                  3D 立体唱片匣
                </div>
              </button>
            </div>
          </div>

          {/* Right Queue Live A/B Style Switcher (`抽匣侧脊` vs `封面卡片`) */}
          <div className="mt-3 flex items-center justify-between">
            <span className="text-[11px] text-[var(--canto-ink-secondary)]">主景右侧队列</span>
            <div className="inline-flex rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setQueueStyle("spines")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-all ${
                  queueStyle === "spines"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Rows3 className="h-2.5 w-2.5" /> 侧脊抽匣
              </button>
              <button
                type="button"
                onClick={() => setQueueStyle("posters")}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-all ${
                  queueStyle === "posters"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Layers className="h-2.5 w-2.5" /> 封面卡片
              </button>
            </div>
          </div>

          {/* Lighting Switch: 关灯 (Dark) / 开灯 (Daylight Paper) */}
          <div className="mt-2.5 flex items-center justify-between">
            <span className="text-[11px] text-[var(--canto-ink-secondary)]">剧场照明</span>
            <div className="inline-flex rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[10px]">
              <button
                type="button"
                onClick={(e) => handleLightSwitch("nocturne", e)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-all ${
                  theme === "nocturne"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Moon className="h-3 w-3" /> 关灯
              </button>
              <button
                type="button"
                onClick={(e) => handleLightSwitch("playbill", e)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-all ${
                  theme === "playbill"
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <Sun className="h-3 w-3" /> 开灯
              </button>
            </div>
          </div>

          {/* Living Cover Aura & OKLab Cover Accent */}
          <div className="mt-3 space-y-2.5 border-t border-[var(--canto-hairline)] pt-3 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[var(--canto-ink-secondary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                流动封面光场
              </span>
              <button
                type="button"
                onClick={() => setCoverAuraEnabled(!coverAuraEnabled)}
                className={`relative h-5 w-9 rounded-full transition-colors ${
                  coverAuraEnabled ? "bg-[var(--canto-accent)]" : "bg-[var(--canto-hairline-strong)]"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    coverAuraEnabled ? "left-[18px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[var(--canto-ink-secondary)]">
                <Palette className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                封面取色 (OKLab)
              </span>
              <button
                type="button"
                onClick={toggleAccentMode}
                className={`relative h-5 w-9 rounded-full transition-colors ${
                  accentMode === "cover"
                    ? "bg-[var(--canto-accent)]"
                    : "bg-[var(--canto-hairline-strong)]"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    accentMode === "cover" ? "left-[18px]" : "left-0.5"
                  }`}
                />
              </button>
            </div>

            {/* Depth Spotlight Dimming */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[var(--canto-ink-secondary)]">
                  <Eye className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                  景深暗化聚焦
                </span>
                <button
                  type="button"
                  onClick={() => setSpotlightDim(!spotlightDim)}
                  className={`relative h-5 w-9 rounded-full transition-colors ${
                    spotlightDim
                      ? "bg-[var(--canto-accent)]"
                      : "bg-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      spotlightDim ? "left-[18px]" : "left-0.5"
                    }`}
                  />
                </button>
              </div>
              {spotlightDim && (
                <div className="flex items-center gap-2 pl-5">
                  <input
                    type="range"
                    min={15}
                    max={85}
                    value={Math.round(spotlightStrength * 100)}
                    onChange={(e) => setSpotlightStrength(Number(e.target.value) / 100)}
                    className="h-1 flex-1 cursor-pointer accent-[var(--canto-accent)]"
                  />
                  <span className="canto-mono w-8 text-right text-[10px] text-[var(--canto-ink-muted)]">
                    {Math.round(spotlightStrength * 100)}%
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 3-Tier Motion Quality */}
          <div className="mt-3 flex items-center justify-between border-t border-[var(--canto-hairline)] pt-3">
            <span className="text-[11px] text-[var(--canto-ink-secondary)]">动效档位</span>
            <div className="inline-flex rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[10px]">
              {(
                [
                  { id: "full" as UiMotionLevel, label: "完整" },
                  { id: "reduced" as UiMotionLevel, label: "精简" },
                  { id: "off" as UiMotionLevel, label: "关闭" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMotionLevel(m.id)}
                  className={`rounded-full px-2 py-0.5 transition-colors ${
                    motionLevel === m.id
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Bottom-Right Floating Twin Orbs */}
      <div className="flex items-center gap-2">
        {/* Broadcast Rack Drawer Trigger (`导播舱`, Ctrl+D) */}
        <button
          type="button"
          onClick={onToggleDrawer}
          title={`导播机柜：实时电传弹幕 / 信号注入矩阵 / 已唱磁带卷 / 声卡跳线盘${scRackDrawer ? ` (${scRackDrawer})` : ""}`}
          className="canto-capsule inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-[11px] font-medium text-[var(--canto-ink)] transition-all hover:scale-[1.04]"
        >
          <Radio className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          <span>导播舱</span>
          {danmakuCount > 0 && (
            <span className="canto-mono rounded-full bg-[var(--canto-surface-hover)] px-1.5 py-0.2 text-[9px] font-semibold text-[var(--canto-accent)]">
              {String(Math.min(99, danmakuCount)).padStart(2, "0")}
            </span>
          )}
        </button>

        {/* Stage Utility Sheet Trigger */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          title="舞台光影与形态工具"
          className={`canto-capsule flex h-10 w-10 items-center justify-center rounded-full transition-all hover:scale-[1.06] ${
            open
              ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
              : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};
