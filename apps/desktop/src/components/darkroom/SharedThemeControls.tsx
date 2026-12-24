import React from "react";
import { Palette } from "lucide-react";
import type { CantoThemeId, FxQualityTier } from "../../types";
import {
  isSimpleCustomizableTheme,
  SIMPLE_THEME_STARTER_PRESETS,
  type SimpleThemeStarterPreset,
} from "../theme/cantoThemeSuites";

const FX_TIERS: readonly { id: FxQualityTier; label: string; desc: string }[] = [
  { id: "full", label: "完整光效", desc: "按需 WebGL2 GPU 粒子" },
  { id: "reduced", label: "轻量 2D", desc: "Canvas 2D 低耗能模式" },
  { id: "minimal", label: "极简零耗", desc: "零粒子纯 CSS 极速渲染" },
];

export interface SharedThemeControlsProps {
  activeTheme: CantoThemeId;
  activeBgColor?: string;
  activeAccent?: string;
  fxQuality: FxQualityTier;
  onSwitchToSimple: () => void;
  onApplySimplePreset: (preset: SimpleThemeStarterPreset) => void;
  onChangeFxQuality: (tier: FxQualityTier) => void;
}

/**
 * Focused Color-Mode Notice / Simple Starter Presets + 3-Tier FX Quality Control Deck
 * shared across CH-01 (点歌板), CH-03 (逐字歌词), and CH-07 (弹幕姬).
 *
 * Theme selection lives exclusively in the「舞台模块」bank; styled themes always lock to
 * their native palettes, while「极简自定义」(`simple`) unlocks full per-module color pickers.
 */
export const SharedThemeControls: React.FC<SharedThemeControlsProps> = ({
  activeTheme,
  activeBgColor = "",
  activeAccent = "",
  fxQuality,
  onSwitchToSimple,
  onApplySimplePreset,
  onChangeFxQuality,
}) => {
  const isSimple = isSimpleCustomizableTheme(activeTheme);

  return (
    <div className="space-y-3">
      {isSimple ? (
        <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/40 bg-[var(--canto-surface)] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--canto-ink)]">
              极简起步配色（点选后仍可逐项微调）
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {SIMPLE_THEME_STARTER_PRESETS.map((p) => {
              const matched =
                activeBgColor.toLowerCase() === p.bg_color.toLowerCase() &&
                activeAccent.toLowerCase() === p.accent_color.toLowerCase();
              return (
                <button
                  key={p.id}
                  type="button"
                  data-darkroom-simple-preset={p.id}
                  onClick={() => onApplySimplePreset(p)}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-all ${
                    matched
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-hairline-strong)]"
                  }`}
                >
                  <span
                    className="h-4 w-4 shrink-0 rounded-full border"
                    style={{
                      backgroundColor: p.bg_color,
                      borderColor: p.accent_color,
                      boxShadow: `inset 0 0 0 2px ${p.card_bg_color}`,
                    }}
                  />
                  <span className="truncate text-[11px] font-semibold text-[var(--canto-ink)]">
                    {p.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--canto-ink-secondary)]">
            <Palette className="h-3.5 w-3.5 shrink-0 text-[var(--canto-accent)]" />
            <span className="leading-snug">
              当前使用原厂配色；如需自由调各模块颜色，可切换为「极简自定义」
            </span>
          </div>
          <button
            type="button"
            onClick={onSwitchToSimple}
            className="shrink-0 whitespace-nowrap rounded-lg border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-2 py-1 text-[10px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
          >
            切到极简自定义
          </button>
        </div>
      )}

      {/* 3-Tier Performance & GPU FX Quality Selector */}
      <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--canto-ink)]">光效渲染档位</span>
          <span className="text-[9.5px] text-[var(--canto-ink-muted)]">闲置零 GPU 占用</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {FX_TIERS.map((tier) => {
            const active = fxQuality === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => onChangeFxQuality(tier.id)}
                title={tier.desc}
                className={`rounded-lg border px-1.5 py-1.5 text-center transition-all ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <div className="text-[10.5px] font-semibold">{tier.label}</div>
                <div className="mt-0.5 truncate text-[8.5px] opacity-75">
                  {tier.id === "full" ? "GPU 粒子" : tier.id === "reduced" ? "Canvas 2D" : "零粒子"}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
