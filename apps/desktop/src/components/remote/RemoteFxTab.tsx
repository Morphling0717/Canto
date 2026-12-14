import React, { useMemo, useState } from "react";
import {
  Check,
  Film,
  Layers,
  Monitor,
  Sparkles,
  Subtitles,
} from "lucide-react";
import type { StageSnapshot } from "../../types";
import { resolveEffectWidget } from "../../types";
import { BOARD_THEMES, EFFECT_VISUALIZER_PRESETS } from "../darkroom/darkroomPresets";

interface RemoteFxTabProps {
  snapshot: StageSnapshot;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

type EffectGroupFilter = "all" | "dom" | "canvas" | "pixi" | "webgl3d";

const EFFECT_GROUPS: { id: EffectGroupFilter; label: string }[] = [
  { id: "all", label: "全部 18" },
  { id: "dom", label: "DOM 极速" },
  { id: "canvas", label: "Canvas" },
  { id: "pixi", label: "PixiJS 8" },
  { id: "webgl3d", label: "WebGL 3D" },
];

export const RemoteFxTab: React.FC<RemoteFxTabProps> = ({
  snapshot,
  sendCmd,
  remoteFetch,
  onToast,
}) => {
  const [groupFilter, setGroupFilter] = useState<EffectGroupFilter>("all");
  const [updatingConfig, setUpdatingConfig] = useState(false);

  const effectCfg = useMemo(() => resolveEffectWidget(snapshot.config.overlay), [snapshot.config.overlay]);
  const currentEffectMode = effectCfg.mode;
  const currentBoardTheme = snapshot.config.overlay.theme || "firefly";
  const isCustomModActive = !EFFECT_VISUALIZER_PRESETS.some((p) => p.id === currentEffectMode);

  const filteredPresets = useMemo(() => {
    if (groupFilter === "all") return EFFECT_VISUALIZER_PRESETS;
    return EFFECT_VISUALIZER_PRESETS.filter((p) => p.group === groupFilter);
  }, [groupFilter]);

  const toggleBoardLyrics = async () => {
    if (updatingConfig) return;
    setUpdatingConfig(true);
    try {
      const nextShow = !snapshot.config.overlay.show_lyrics;
      await remoteFetch("/api/config", {
        method: "POST",
        body: JSON.stringify({
          ...snapshot.config,
          overlay: {
            ...snapshot.config.overlay,
            show_lyrics: nextShow,
          },
        }),
      });
      onToast("info", nextShow ? "已开启点歌板内嵌歌词" : "已关闭点歌板内嵌歌词");
    } catch (e) {
      onToast("error", "更新配置失败", e instanceof Error ? e.message : String(e));
    } finally {
      setUpdatingConfig(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 px-4 pb-6 pt-3">
      {/* Quick Stage Switches */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--canto-ink-muted)]">
          <Monitor className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          <span>舞台快捷开关</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              sendCmd({
                cmd: "set_global_video_enabled",
                enabled: !snapshot.config.global_video_enabled,
              });
            }}
            className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-center transition active:scale-95 ${
              snapshot.config.global_video_enabled
                ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
            }`}
          >
            <Film className="h-4.5 w-4.5" />
            <span className="text-[11px] font-medium">全局视频</span>
            <span className="canto-mono text-[9px] opacity-75">
              {snapshot.config.global_video_enabled ? "ON" : "OFF"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              sendCmd({ cmd: "toggle_desktop_lyrics" });
              onToast("info", "已切换桌面浮窗提词器");
            }}
            className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2 py-3 text-center text-[var(--canto-ink-primary)] transition active:scale-95"
          >
            <Subtitles className="h-4.5 w-4.5 text-[var(--canto-accent)]" />
            <span className="text-[11px] font-medium">桌面提词窗</span>
            <span className="canto-mono text-[9px] text-[var(--canto-ink-muted)]">显/隐切换</span>
          </button>

          <button
            type="button"
            disabled={updatingConfig}
            onClick={() => void toggleBoardLyrics()}
            className={`flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-center transition active:scale-95 disabled:opacity-50 ${
              snapshot.config.overlay.show_lyrics
                ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
            }`}
          >
            <Layers className="h-4.5 w-4.5" />
            <span className="text-[11px] font-medium">板内嵌歌词</span>
            <span className="canto-mono text-[9px] opacity-75">
              {snapshot.config.overlay.show_lyrics ? "ON" : "OFF"}
            </span>
          </button>
        </div>
      </section>

      {/* 6 OBS Board Themes */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--canto-ink-muted)]">
            <Layers className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
            <span>OBS 点歌板架构皮肤 (6)</span>
          </div>
          <span className="text-[11px] text-[var(--canto-ink-secondary)]">
            {BOARD_THEMES.find((t) => t.id === currentBoardTheme)?.name || currentBoardTheme}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {BOARD_THEMES.map((theme) => {
            const active = currentBoardTheme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => {
                  sendCmd({ cmd: "switch_board_theme", theme: theme.id });
                  onToast("success", `点歌板已切换：${theme.name}`);
                }}
                className={`relative flex flex-col items-start rounded-2xl border p-3 text-left transition active:scale-[0.98] ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/80"
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: theme.accent }}
                    />
                    <span className="text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                      {theme.name}
                    </span>
                  </div>
                  {active && <Check className="h-3.5 w-3.5 text-[var(--canto-accent)]" />}
                </div>
                <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-[var(--canto-ink-muted)]">
                  {theme.desc}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 18 Folia Effect Lyric PV Presets */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--canto-ink-muted)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
            <span>特效文字 PV (Folia 18 套)</span>
          </div>
          <span className="canto-mono text-[10px] text-[var(--canto-ink-secondary)]">
            {currentEffectMode}
          </span>
        </div>

        {isCustomModActive && (
          <div className="mb-2.5 flex items-center justify-between rounded-xl border border-violet-400/40 bg-violet-500/12 px-3 py-2 text-[11px] text-violet-200">
            <span>当前正在运行第三方模组</span>
            <span className="canto-mono font-semibold">{currentEffectMode}</span>
          </div>
        )}

        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
          {EFFECT_GROUPS.map((g) => {
            const active = groupFilter === g.id;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroupFilter(g.id)}
                className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {g.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {filteredPresets.map((preset) => {
            const active = currentEffectMode === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  sendCmd({ cmd: "switch_effect_mode", mode: preset.id });
                  onToast("success", `特效字幕已切换：${preset.name}`);
                }}
                className={`relative flex flex-col items-start rounded-2xl border p-3 text-left transition active:scale-[0.98] ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/80"
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="canto-mono text-[9px] font-semibold uppercase tracking-wider text-[var(--canto-ink-muted)]">
                    {preset.code} · {preset.tier}
                  </span>
                  {active && <Check className="h-3.5 w-3.5 text-[var(--canto-accent)]" />}
                </div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: preset.accent }}
                  />
                  <span className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                    {preset.name}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-[var(--canto-ink-muted)]">
                  {preset.desc}
                </p>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
