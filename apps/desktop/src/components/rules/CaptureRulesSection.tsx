import React, { Suspense, useState } from "react";
import { Mic, Plus, Trash2 } from "lucide-react";
import type { AppConfig, CaptureRouterConfig } from "../../types";
import type { PatchCaptureFn, PatchConfigFn, ScheduleSliderFn } from "./RulesShared";

const PlayerCapCompatCard = React.lazy(() =>
  import("../PlayerCapCompatCard").then((m) => ({ default: m.PlayerCapCompatCard })),
);

interface CaptureRulesSectionProps {
  cfg: AppConfig;
  capCfg: CaptureRouterConfig;
  sliderDrafts: Record<string, number>;
  patchConfig: PatchConfigFn;
  patchCapture: PatchCaptureFn;
  scheduleSlider: ScheduleSliderFn;
}

export const CaptureRulesSection: React.FC<CaptureRulesSectionProps> = ({
  cfg,
  capCfg,
  sliderDrafts,
  patchConfig,
  patchCapture,
  scheduleSlider,
}) => {
  const [newIgnoredApp, setNewIgnoredApp] = useState("");

  const addIgnoredApp = () => {
    const entry = newIgnoredApp.trim();
    if (!entry) return;
    if (
      !(capCfg.gsmtc_ignored_apps ?? []).some((a) => a.toLowerCase() === entry.toLowerCase())
    ) {
      patchCapture({
        gsmtc_ignored_apps: [...(capCfg.gsmtc_ignored_apps ?? []), entry],
      });
    }
    setNewIgnoredApp("");
  };

  return (
    <>
      {/* External Player Sync */}
      <div className="glass-panel min-w-0 space-y-4 rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Mic className="h-4 w-4 canto-ink-amber" />
            <h2 className="text-base font-bold text-[var(--canto-ink)]">外部播放器同步</h2>
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-amber-300/35 bg-amber-400/10 px-3 py-1 text-xs font-medium canto-ink-amber">
            <input
              type="checkbox"
              checked={capCfg.enabled}
              onChange={(e) => patchCapture({ enabled: e.target.checked })}
              className="accent-amber-400"
            />
            开启
          </label>
        </div>

        <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 ${!capCfg.enabled ? "opacity-50" : ""}`}>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">同步全民K歌（电脑版）</span>
            <input
              type="checkbox"
              checked={capCfg.wesing_enabled}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ wesing_enabled: e.target.checked })}
              className="shrink-0 accent-amber-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">
              同步其他音乐软件（QQ / 网易云 / 酷狗 / Spotify 等）
            </span>
            <input
              type="checkbox"
              checked={capCfg.gsmtc_enabled}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ gsmtc_enabled: e.target.checked })}
              className="shrink-0 accent-cyan-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">自动匹配逐字歌词</span>
            <input
              type="checkbox"
              checked={capCfg.gsmtc_auto_enrich_lyrics}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) => patchCapture({ gsmtc_auto_enrich_lyrics: e.target.checked })}
              className="shrink-0 accent-emerald-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">忽略浏览器网页声音</span>
            <input
              type="checkbox"
              checked={capCfg.gsmtc_ignore_browsers}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) => patchCapture({ gsmtc_ignore_browsers: e.target.checked })}
              className="shrink-0 accent-sky-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">频谱只显示音乐软件声音</span>
            <input
              type="checkbox"
              checked={capCfg.process_loopback_spectrum}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ process_loopback_spectrum: e.target.checked })}
              className="shrink-0 accent-fuchsia-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">点歌板同步显示外部播放歌曲</span>
            <input
              type="checkbox"
              checked={capCfg.show_external_on_board}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ show_external_on_board: e.target.checked })}
              className="shrink-0 accent-amber-400"
            />
          </label>
        </div>

        {/* WeSing Auto-Pause & Auto-Resume */}
        <div className={`grid grid-cols-1 gap-3 border-t border-[var(--canto-hairline)] pt-3 md:grid-cols-3 ${!capCfg.enabled ? "opacity-50" : ""}`}>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-amber-300/25 bg-amber-400/[0.06] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-semibold canto-ink-amber">全民K歌播放时自动暂停点歌台</span>
            <input
              type="checkbox"
              checked={capCfg.auto_pause_internal_on_prior}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ auto_pause_internal_on_prior: e.target.checked })}
              className="shrink-0 accent-amber-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">全民K歌停止后自动恢复播放</span>
            <input
              type="checkbox"
              checked={capCfg.auto_resume_internal_after_holding}
              disabled={!capCfg.enabled || !capCfg.auto_pause_internal_on_prior}
              onChange={(e) =>
                patchCapture({ auto_resume_internal_after_holding: e.target.checked })
              }
              className="shrink-0 accent-emerald-400"
            />
          </label>

          <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between text-[var(--canto-ink)]">
              <span className="font-medium">全民K歌暂停等待时间</span>
              <span className="font-mono font-semibold canto-ink-amber">
                {sliderDrafts.prior_holding_secs ?? capCfg.prior_holding_secs}s
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={60}
              step={1}
              value={sliderDrafts.prior_holding_secs ?? capCfg.prior_holding_secs}
              disabled={!capCfg.enabled}
              onChange={(e) =>
                scheduleSlider("prior_holding_secs", Number(e.target.value), (_latest, v) =>
                  patchCapture({ prior_holding_secs: v }),
                )
              }
              className="mt-1.5 w-full accent-amber-400"
            />
          </div>
        </div>

        {/* External Players Auto-Pause & Auto-Resume */}
        <div className={`grid grid-cols-1 gap-3 border-t border-[var(--canto-hairline)] pt-3 md:grid-cols-3 ${!capCfg.enabled || !capCfg.gsmtc_enabled ? "opacity-50" : ""}`}>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-cyan-400/25 bg-cyan-500/[0.06] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-semibold canto-ink-sky">外部音乐软件播放时自动暂停点歌台</span>
            <input
              type="checkbox"
              checked={capCfg.auto_pause_internal_on_gsmtc}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) => patchCapture({ auto_pause_internal_on_gsmtc: e.target.checked })}
              className="shrink-0 accent-cyan-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <span className="font-medium text-[var(--canto-ink)]">外部音乐软件停止后自动恢复播放</span>
            <input
              type="checkbox"
              checked={capCfg.auto_resume_internal_after_gsmtc}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled || !capCfg.auto_pause_internal_on_gsmtc}
              onChange={(e) =>
                patchCapture({ auto_resume_internal_after_gsmtc: e.target.checked })
              }
              className="shrink-0 accent-emerald-400"
            />
          </label>

          <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between text-[var(--canto-ink)]">
              <span className="font-medium">恢复播放等待时间</span>
              <span className="font-mono font-semibold canto-ink-sky">
                {sliderDrafts.gsmtc_resume_grace_secs ?? capCfg.gsmtc_resume_grace_secs}s
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={30}
              step={1}
              value={sliderDrafts.gsmtc_resume_grace_secs ?? capCfg.gsmtc_resume_grace_secs}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) =>
                scheduleSlider("gsmtc_resume_grace_secs", Number(e.target.value), (_latest, v) =>
                  patchCapture({ gsmtc_resume_grace_secs: v }),
                )
              }
              className="mt-1.5 w-full accent-cyan-400"
            />
          </div>
        </div>

        {/* Ignored Apps Editor */}
        <div className={`space-y-2.5 border-t border-[var(--canto-hairline)] pt-3 text-xs ${!capCfg.enabled || !capCfg.gsmtc_enabled ? "opacity-50" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-[var(--canto-ink)]">忽略的软件</div>
            <div className="flex items-center gap-2">
              <input
                value={newIgnoredApp}
                disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
                onChange={(e) => setNewIgnoredApp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addIgnoredApp();
                }}
                placeholder="如 PotPlayer64.exe"
                className="w-48 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-xs text-[var(--canto-ink)] outline-none focus:border-cyan-400/45"
              />
              <button
                type="button"
                disabled={!capCfg.enabled || !capCfg.gsmtc_enabled || !newIgnoredApp.trim()}
                onClick={addIgnoredApp}
                className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium canto-ink-sky hover:bg-cyan-500/25 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> 添加
              </button>
            </div>
          </div>

          {(capCfg.gsmtc_ignored_apps ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {(capCfg.gsmtc_ignored_apps ?? []).map((app) => (
                <span
                  key={app}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--canto-ink)]"
                >
                  {app}
                  <button
                    type="button"
                    onClick={() =>
                      patchCapture({
                        gsmtc_ignored_apps: (capCfg.gsmtc_ignored_apps ?? []).filter(
                          (a) => a !== app,
                        ),
                      })
                    }
                    className="text-[var(--canto-ink-secondary)] hover:canto-ink-rose"
                    title="移除该忽略项"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Standalone PlayerCap v4 Compatible Server */}
      <Suspense fallback={null}>
        <PlayerCapCompatCard config={cfg} onUpdateConfig={(next) => patchConfig(next)} />
      </Suspense>
    </>
  );
};
