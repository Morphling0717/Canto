import React, { Suspense, useEffect, useState } from "react";
import { Boxes, Check, Palette, Sparkles, X } from "lucide-react";
import type { CantoThemeId } from "../../types";
import {
  CANTO_THEME_SUITES,
  getThemeSuiteMeta,
  isSimpleCustomizableTheme,
  SIMPLE_THEME_STARTER_PRESETS,
} from "../theme/cantoThemeSuites";
import {
  isLegacyBundledPrismDuplicate,
  useExternalThemePacks,
} from "../theme/externalThemePacks";

const ThemePackWorkshopModal = React.lazy(() =>
  import("./ThemePackWorkshopModal").then((m) => ({ default: m.ThemePackWorkshopModal })),
);

export type SuitePaletteSyncMode = "recommended" | "palette" | "keep";

export interface ThemeSuiteSyncPayload {
  theme: CantoThemeId;
  paletteMode: SuitePaletteSyncMode;
  paletteId?: string;
  applyBoard: boolean;
  applyLyrics: boolean;
  applyDanmaku: boolean;
  syncFontFamily: boolean;
}

export interface ThemeSuiteSyncModalProps {
  initialTheme: CantoThemeId;
  currentFontFamily?: string;
  onApply: (payload: ThemeSuiteSyncPayload) => void;
  onClose: () => void;
}

/**
 * 「一键主题套装」modal allowing streamers to harmonize
 * `01 点歌板` + `03 逐字歌词` + `07 弹幕姬` atomically in one click while strictly
 * preserving each channel's independent spatial layout, dimensions, and section font sizes.
 */
export const ThemeSuiteSyncModal: React.FC<ThemeSuiteSyncModalProps> = ({
  initialTheme,
  currentFontFamily,
  onApply,
  onClose,
}) => {
  const [selectedTheme, setSelectedTheme] = useState<CantoThemeId>(initialTheme);
  const [simplePresetId, setSimplePresetId] = useState<string>(
    SIMPLE_THEME_STARTER_PRESETS[0].id,
  );
  const [keepSimpleCustom, setKeepSimpleCustom] = useState(false);
  const [applyBoard, setApplyBoard] = useState(true);
  const [applyLyrics, setApplyLyrics] = useState(true);
  const [applyDanmaku, setApplyDanmaku] = useState(true);
  const [syncFontFamily, setSyncFontFamily] = useState(false);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const extPacks = useExternalThemePacks().filter(
    (p) => p.enabled && !p.error && !isLegacyBundledPrismDuplicate(p),
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const activeMeta = getThemeSuiteMeta(selectedTheme);
  const isSimple = isSimpleCustomizableTheme(selectedTheme);
  const anyTarget = applyBoard || applyLyrics || applyDanmaku;

  const handleConfirm = () => {
    if (!anyTarget) return;
    onApply({
      theme: selectedTheme,
      paletteMode: isSimple ? (keepSimpleCustom ? "keep" : "palette") : "recommended",
      paletteId: isSimple ? simplePresetId : undefined,
      applyBoard,
      applyLyrics,
      applyDanmaku,
      syncFontFamily,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="一键主题套装同步"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="canto-glass-sheet flex max-h-[88vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-[var(--canto-hairline-strong)] text-[var(--canto-ink)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
              <Palette className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-bold">一键主题套装 · 三源同频换装</div>
              <div className="text-[11px] text-[var(--canto-ink-muted)]">
                同步点歌板 / 逐字歌词 / 弹幕姬主题风格，各源排版、尺寸与字号保持不变
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 [scrollbar-width:thin]">
          {/* Step 1: Pick Theme */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">1. 选择主题风格</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setWorkshopOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <Boxes className="h-3 w-3 text-[var(--canto-accent)]" /> 主题工坊 (.zip)
                </button>
                <span className="canto-mono text-[10px] text-[var(--canto-accent)]">
                  已选：{activeMeta.name}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {CANTO_THEME_SUITES.map((t) => {
                const active = selectedTheme === t.id;
                const swatch = `linear-gradient(135deg, ${t.accent}, ${t.secondary})`;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTheme(t.id)}
                    className={`relative overflow-hidden rounded-xl border px-3 py-2.5 text-left transition-all ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] ring-1 ring-[var(--canto-accent)]/40"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-[3px]"
                      style={{ backgroundImage: swatch }}
                    />
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                        style={{ background: swatch }}
                      />
                      <span className="truncate text-xs font-bold">{t.name}</span>
                      {t.polarity === "light" && (
                        <span className="ml-auto shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-400">
                          浅色
                        </span>
                      )}
                      {t.id === "simple" && (
                        <span className="ml-auto shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-400">
                          可配色
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}

              {extPacks.map((p) => {
                const active = selectedTheme === p.theme_id;
                const swatch = `linear-gradient(135deg, ${p.tokens.accent}, ${p.tokens.secondary})`;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedTheme(p.theme_id as CantoThemeId)}
                    className={`relative overflow-hidden rounded-xl border px-3 py-2.5 text-left transition-all ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] ring-1 ring-[var(--canto-accent)]/40"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 top-0 h-[3px]"
                      style={{ backgroundImage: swatch }}
                    />
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ background: swatch }}
                      />
                      <span className="truncate text-xs font-bold">{p.name}</span>
                      <span className="ml-auto shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-400">
                        工坊
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2 (Only when「极简自定义」is selected): Pick Starter Preset or Keep Existing Custom Colors */}
          {isSimple && (
            <div className="space-y-2 rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-surface)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">极简配色方案</span>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--canto-ink-secondary)]">
                  <input
                    type="checkbox"
                    checked={keepSimpleCustom}
                    onChange={(e) => setKeepSimpleCustom(e.target.checked)}
                    className="accent-[var(--canto-accent)]"
                  />
                  保留各源已自定义的颜色
                </label>
              </div>
              {!keepSimpleCustom && (
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {SIMPLE_THEME_STARTER_PRESETS.map((p) => {
                    const active = simplePresetId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSimplePresetId(p.id)}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-all ${
                          active
                            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]"
                        }`}
                      >
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full border"
                          style={{
                            backgroundColor: p.bg_color,
                            borderColor: p.accent_color,
                          }}
                        />
                        <span className="truncate text-[11px] font-semibold">{p.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Step 2/3: Target Channels & Optional Font Sync */}
          <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="text-xs font-semibold">2. 选择要同步的直播源</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    label: "01 点歌板",
                    desc: "保留当前 6 选 1 构图",
                    checked: applyBoard,
                    toggle: () => setApplyBoard((v) => !v),
                  },
                  {
                    label: "03 逐字歌词",
                    desc: "保留当前 10 选 1 排版",
                    checked: applyLyrics,
                    toggle: () => setApplyLyrics((v) => !v),
                  },
                  {
                    label: "07 弹幕姬",
                    desc: "保留当前 7 选 1 空间排版",
                    checked: applyDanmaku,
                    toggle: () => setApplyDanmaku((v) => !v),
                  },
                ] as const
              ).map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  onClick={ch.toggle}
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-left transition-all ${
                    ch.checked
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] opacity-65"
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      ch.checked
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent)] text-black"
                        : "border-[var(--canto-hairline-strong)]"
                    }`}
                  >
                    {ch.checked && <Check className="h-3 w-3" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold">{ch.label}</div>
                    <div className="text-[9.5px] text-[var(--canto-ink-muted)]">{ch.desc}</div>
                  </div>
                </button>
              ))}
            </div>

            {currentFontFamily && currentFontFamily.trim() && (
              <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-1.5 text-[11px]">
                <input
                  type="checkbox"
                  checked={syncFontFamily}
                  onChange={(e) => setSyncFontFamily(e.target.checked)}
                  className="accent-[var(--canto-accent)]"
                />
                <span>
                  同时将当前字体「<strong>{currentFontFamily}</strong>」同步到已勾选的直播源
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-5 py-3">
          <div className="text-[11px] text-[var(--canto-ink-muted)]">
            实时同步至 OBS 浏览器源、Spout2 画面与全包舞台
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--canto-hairline)] px-4 py-1.5 text-xs font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!anyTarget}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-4 py-1.5 text-xs font-bold text-[var(--canto-cta-ink)] shadow-sm transition-opacity hover:opacity-95 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" /> 一键应用「{activeMeta.name}」
            </button>
          </div>
        </div>
      </div>

      {workshopOpen && (
        <Suspense fallback={null}>
          <ThemePackWorkshopModal
            activeTheme={selectedTheme}
            onApplyTheme={(tid) => setSelectedTheme(tid)}
            onClose={() => setWorkshopOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
