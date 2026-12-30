import React, { useEffect, useMemo, useRef } from "react";
import { ChevronLeft, ChevronRight, Film, Sparkles } from "lucide-react";
import type { FoliumModVisualizerDescriptor } from "../../types";
import { isShortcutRecording } from "../../utils/shortcuts";
import {
  BOARD_LAYOUT_PRESETS,
  DANMAKU_LAYOUT_PRESETS,
  EFFECT_VISUALIZER_PRESETS,
  LYRICS_EFFECT_PRESETS,
  SPECTRUM_STYLES,
  VIDEO_THEMES,
  type DarkroomChannel,
} from "./darkroomPresets";
import { COMPOSITE_LAYOUT_TEMPLATES } from "./StageCompositeEditor";

export type EffectEngineFilter = "all" | "dom" | "canvas" | "pixi" | "webgl3d" | "mods";

interface ReelFrameItem {
  id: string;
  code: string;
  name: string;
  desc: string;
  badge: string;
  accent: string;
  isMod?: boolean;
}

interface FilmstripReelDockProps {
  activeChannel: DarkroomChannel;
  activePresetId: string;
  effectGroupFilter: EffectEngineFilter;
  modVisualizers: FoliumModVisualizerDescriptor[];
  onChangeEffectGroupFilter: (f: EffectEngineFilter) => void;
  onSelectPreset: (id: string) => void;
}

/**
 * Bottom Preset Strip Dock seated right beneath the Preview Monitor.
 */
export const FilmstripReelDock: React.FC<FilmstripReelDockProps> = ({
  activeChannel,
  activePresetId,
  effectGroupFilter,
  modVisualizers,
  onChangeEffectGroupFilter,
  onSelectPreset,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);

  const items: ReelFrameItem[] = useMemo(() => {
    if (activeChannel === "board") {
      return BOARD_LAYOUT_PRESETS.map((lt) => ({
        id: lt.id,
        code: lt.code,
        name: lt.name,
        desc: lt.desc,
        badge: lt.badge,
        accent: lt.accent,
      }));
    }
    if (activeChannel === "video") {
      return VIDEO_THEMES.map((t, i) => ({
        id: t.id,
        code: `FRM-0${i + 1}`,
        name: t.name,
        desc: t.desc,
        badge: "",
        accent: t.accent,
      }));
    }
    if (activeChannel === "lyrics") {
      return LYRICS_EFFECT_PRESETS.map((ef, i) => ({
        id: ef.id,
        code: `K-${String(i + 1).padStart(2, "0")}`,
        name: ef.name,
        desc: ef.desc,
        badge: ef.badge,
        accent: ef.accent,
      }));
    }
    if (activeChannel === "spectrum") {
      return SPECTRUM_STYLES.map((st, i) => ({
        id: st.id,
        code: `FFT-0${i + 1}`,
        name: st.name,
        desc: st.desc,
        badge: "",
        accent: st.accent,
      }));
    }
    if (activeChannel === "composite") {
      return COMPOSITE_LAYOUT_TEMPLATES.map((tpl) => ({
        id: tpl.id,
        code: tpl.code,
        name: tpl.name,
        desc: tpl.desc,
        badge: tpl.badge,
        accent: tpl.accent,
      }));
    }
    if (activeChannel === "danmaku") {
      return DANMAKU_LAYOUT_PRESETS.map((lt) => ({
        id: lt.id,
        code: lt.code,
        name: lt.name,
        desc: lt.desc,
        badge: lt.badge,
        accent: lt.accent,
      }));
    }

    // Effect presets: 18 built-ins + third-party mods
    const builtIns: ReelFrameItem[] =
      effectGroupFilter === "mods"
        ? []
        : EFFECT_VISUALIZER_PRESETS.filter(
            (m) => effectGroupFilter === "all" || m.group === effectGroupFilter,
          ).map((m) => ({
            id: m.id,
            code: m.code,
            name: m.name,
            desc: m.desc,
            badge: m.tier,
            accent: m.accent,
          }));

    const mods: ReelFrameItem[] =
      effectGroupFilter === "all" || effectGroupFilter === "mods"
        ? modVisualizers.map((mv, idx) => ({
            id: mv.mode,
            code: `MOD-${String(idx + 1).padStart(2, "0")}`,
            name: mv.label,
            desc: mv.modName,
            badge: "扩展",
            accent: "#a78bfa",
            isMod: true,
          }))
        : [];

    return [...builtIns, ...mods];
  }, [activeChannel, effectGroupFilter, modVisualizers]);

  const activeIdx = items.findIndex((it) => it.id === activePresetId);

  const stepReel = (delta: -1 | 1) => {
    if (items.length === 0) return;
    const base = activeIdx >= 0 ? activeIdx : 0;
    const next = (base + delta + items.length) % items.length;
    onSelectPreset(items[next].id);
  };

  // Keyboard `[` / `]` reel stepping (skipping inputs and shortcut recorder)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutRecording()) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "[") {
        e.preventDefault();
        stepReel(-1);
      } else if (e.key === "]") {
        e.preventDefault();
        stepReel(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items, activeIdx]);

  // Smoothly keep active film frame visible
  useEffect(() => {
    activeBtnRef.current?.scrollIntoView({
      behavior: "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }, [activePresetId, activeChannel]);

  const reelTitle =
    activeChannel === "board"
      ? "点歌板布局"
      : activeChannel === "video"
        ? "视频边框"
        : activeChannel === "lyrics"
          ? "歌词布局"
          : activeChannel === "spectrum"
            ? "频谱样式"
            : activeChannel === "composite"
              ? "布局模板"
              : activeChannel === "danmaku"
                ? "弹幕布局"
                : "特效样式";

  return (
    <div className="canto-glass-sheet relative shrink-0 overflow-hidden rounded-2xl px-3.5 py-2.5 select-none">
      {/* Header & Filter Bar */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-[var(--canto-ink-muted)]">
          {activeChannel === "effect" ? (
            <Sparkles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          ) : (
            <Film className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          )}
          <span className="font-semibold text-[var(--canto-ink-secondary)]">{reelTitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeChannel === "effect" && (
            <div className="inline-flex items-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[10.5px]">
              {(
                [
                  { id: "all" as const, label: "全部" },
                  { id: "dom" as const, label: "轻量" },
                  { id: "canvas" as const, label: "标准" },
                  { id: "pixi" as const, label: "华丽" },
                  { id: "webgl3d" as const, label: "3D" },
                  ...(modVisualizers.length > 0
                    ? [{ id: "mods" as const, label: "扩展" }]
                    : []),
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onChangeEffectGroupFilter(g.id)}
                  className={`rounded-md px-2 py-0.5 transition-all ${
                    effectGroupFilter === g.id
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}

          {/* Prev / Next Stepper */}
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => stepReel(-1)}
              title="上一个"
              className="flex h-6 w-6 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => stepReel(1)}
              title="下一个"
              className="flex h-6 w-6 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Horizontal Preset Cards Strip */}
      <div
        ref={scrollerRef}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && scrollerRef.current) {
            scrollerRef.current.scrollLeft += e.deltaY;
          }
        }}
        className="flex items-stretch gap-2 overflow-x-auto pb-1 pt-0.5 [scrollbar-width:thin]"
      >
        {items.map((item) => {
          const active = item.id === activePresetId;
          return (
            <button
              key={item.id}
              ref={active ? activeBtnRef : null}
              type="button"
              onClick={() => onSelectPreset(item.id)}
              title={item.desc ? `${item.name} — ${item.desc}` : item.name}
              className={`group relative flex min-w-[120px] shrink-0 items-center justify-between gap-2 overflow-hidden rounded-xl border px-3 pb-2 pt-2.5 text-left transition-all duration-200 ${
                active
                  ? "-translate-y-0.5 border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)] shadow-[0_8px_24px_rgba(0,0,0,0.28)] ring-1 ring-[var(--canto-accent)]/35"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:-translate-y-0.5 hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)]"
              }`}
            >
              <span
                aria-hidden="true"
                style={{ backgroundColor: item.accent }}
                className={`absolute inset-x-0 top-0 h-[3px] transition-opacity ${
                  active ? "opacity-100" : "opacity-55 group-hover:opacity-90"
                }`}
              />

              <div className="flex min-w-0 items-center gap-1.5">
                {active && <span className="canto-led-active h-1.5 w-1.5 shrink-0 rounded-full" />}
                <span className="truncate text-xs font-semibold text-[var(--canto-ink)]">
                  {item.name}
                </span>
              </div>

              {item.badge && (
                <span
                  className={`shrink-0 rounded-full px-1.5 py-0 text-[9.5px] font-medium ${
                    active
                      ? "bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                      : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
