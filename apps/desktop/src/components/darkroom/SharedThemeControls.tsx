import React from "react";
import { Palette } from "lucide-react";
import type { CantoThemeId, FxQualityTier } from "../../types";
import {
  isSimpleCustomizableTheme,
  SIMPLE_THEME_STARTER_PRESETS,
  type SimpleThemeStarterPreset,
} from "../theme/cantoThemeSuites";

const FX_TIERS: readonly { id: FxQualityTier; label: string }[] = [
  { id: "full", label: "标准" },
  { id: "reduced", label: "轻量" },
  { id: "minimal", label: "关闭" },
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
 * Shared starter color presets and FX tier controls across Song Board, Lyrics, and Danmaku.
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
            <span className="text-xs font-semibold text-[var(--canto-ink)]">预设配色</span>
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
            <span className="leading-snug">当前主题使用固定配色</span>
          </div>
          <button
            type="button"
            onClick={onSwitchToSimple}
            className="shrink-0 whitespace-nowrap rounded-lg border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-2 py-1 text-[10px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
          >
            自定义配色
          </button>
        </div>
      )}

      {/* FX Quality Selector */}
      <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--canto-ink)]">特效档位</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {FX_TIERS.map((tier) => {
            const active = fxQuality === tier.id;
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => onChangeFxQuality(tier.id)}
                className={`rounded-lg border px-1.5 py-1.5 text-center text-[10.5px] font-semibold transition-all ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {tier.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
