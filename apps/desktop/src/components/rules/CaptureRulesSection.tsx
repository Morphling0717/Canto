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
      {/* v0.4.0 Singer Stage Fusion & External Player Capture Card */}
      <div className="glass-panel min-w-0 space-y-4 rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Mic className="h-4 w-4 canto-ink-amber" />
            <h2 className="text-base font-bold text-[var(--canto-ink)]">
              唱见舞台融合与外源采集（全民K歌 / GSMTC / 进程频谱隔离）
            </h2>
          </div>
          <label className="flex cursor-pointer items-center gap-2 rounded-full border border-amber-300/35 bg-amber-400/10 px-3 py-1 text-xs font-medium canto-ink-amber">
            <input
              type="checkbox"
              checked={capCfg.enabled}
              onChange={(e) => patchCapture({ enabled: e.target.checked })}
              className="accent-amber-400"
            />
            启用多源舞台融合
          </label>
        </div>

        <p className="text-xs leading-relaxed text-[var(--canto-ink-secondary)]">
          纯只读采集全民K歌双轨逐字歌词与毫秒级 PCM 时钟，以及 QQ音乐 / 网易云 / 酷狗 / Apple Music / Spotify 等外部播放器，并按「全民K歌优先 &gt; 点歌台与外部播放器」自动路由至 OBS 歌词、频谱与桌面提词窗。
        </p>

        <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 ${!capCfg.enabled ? "opacity-50" : ""}`}>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">全民K歌 PC 原生只读采集</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">零注入采集双轨逐字+音译与 PCM 进度，最小化不卡词</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.wesing_enabled}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ wesing_enabled: e.target.checked })}
              className="accent-amber-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">WinRT GSMTC 通用外部播放器</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">自动识别 QQ/网易云/酷狗/Apple Music/Spotify 并防自身回环</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.gsmtc_enabled}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ gsmtc_enabled: e.target.checked })}
              className="accent-cyan-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">外部播放器自动跨源补逐字歌词</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">自动为 GSMTC 歌曲匹配 QQ/网易云/酷狗逐字词、振假名与音译</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.gsmtc_auto_enrich_lyrics}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) => patchCapture({ gsmtc_auto_enrich_lyrics: e.target.checked })}
              className="accent-emerald-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">GSMTC 默认忽略浏览器标签页</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">防止直播时 Edge / Chrome / Firefox 看网页视频误抢占 OBS</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.gsmtc_ignore_browsers}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) => patchCapture({ gsmtc_ignore_browsers: e.target.checked })}
              className="accent-sky-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">进程树独占 WASAPI 频谱隔离</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">仅抓播放器进程树声音，彻底屏蔽麦克风人声与游戏杂音</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.process_loopback_spectrum}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ process_loopback_spectrum: e.target.checked })}
              className="accent-fuchsia-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">OBS 点歌板同步展示外部演唱曲目</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">全民K歌/外部开播时点歌板主卡片同步显示演唱曲目（队列保留）</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.show_external_on_board}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ show_external_on_board: e.target.checked })}
              className="accent-amber-400"
            />
          </label>
        </div>

        {/* Singer Auto-Ducking & Holding Countdown (WeSing Prior) */}
        <div className={`grid grid-cols-1 gap-3 border-t border-[var(--canto-hairline)] pt-3 md:grid-cols-3 ${!capCfg.enabled ? "opacity-50" : ""}`}>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-amber-300/25 bg-amber-400/[0.06] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-semibold canto-ink-amber">全民K歌唱见自动避让（推荐）</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">全民K歌开唱瞬间平滑淡出暂停歌匣点歌 BGM，不丢进度</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.auto_pause_internal_on_prior}
              disabled={!capCfg.enabled}
              onChange={(e) => patchCapture({ auto_pause_internal_on_prior: e.target.checked })}
              className="shrink-0 accent-amber-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">全民K歌停唱宽限后自动续播 BGM</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">停唱过完宽限期后淡入续播刚避让暂停的 BGM（手动暂停不会误恢复）</div>
            </div>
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
              <span className="font-medium">全民K歌暂停宽限防闪切</span>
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
            <div className="mt-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
              喝水/切歌暂停期间冻结 OBS 歌词不回跳，超时释放且防旧外源幽灵复活
            </div>
          </div>
        </div>

        {/* External GSMTC Players Auto-Ducking & Auto-Resume */}
        <div className={`grid grid-cols-1 gap-3 border-t border-[var(--canto-hairline)] pt-3 md:grid-cols-3 ${!capCfg.enabled || !capCfg.gsmtc_enabled ? "opacity-50" : ""}`}>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-cyan-400/25 bg-cyan-500/[0.06] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-semibold canto-ink-sky">外部播放器开播自动避让 BGM</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">Apple Music / QQ / 网易云 / 酷狗 / 汽水 / Spotify 开播时自动淡出暂停歌匣 BGM</div>
            </div>
            <input
              type="checkbox"
              checked={capCfg.auto_pause_internal_on_gsmtc}
              disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
              onChange={(e) => patchCapture({ auto_pause_internal_on_gsmtc: e.target.checked })}
              className="shrink-0 accent-cyan-400"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-ink)]">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">外部播放器停播后自动续播 BGM</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">外源暂停、播完或关闭后，经下方防抖宽限平滑淡入续播歌匣 BGM</div>
            </div>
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
              <span className="font-medium">外源停播切歌防抖宽限</span>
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
            <div className="mt-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
              防止外部播放器切换下一首歌的 1~2 秒空档误触发 BGM 闪播（推荐 3s）
            </div>
          </div>
        </div>

        {/* GSMTC Ignored Apps Editor */}
        <div className={`space-y-2.5 border-t border-[var(--canto-hairline)] pt-3 text-xs ${!capCfg.enabled || !capCfg.gsmtc_enabled ? "opacity-50" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-medium text-[var(--canto-ink)]">GSMTC 自定义忽略应用（防止非音乐软件抢占舞台或触发避让）</div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">
                填写进程名或应用标识关键词（不区分大小写，如 PotPlayer64.exe、vlc.exe、Discord.exe）
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={newIgnoredApp}
                disabled={!capCfg.enabled || !capCfg.gsmtc_enabled}
                onChange={(e) => setNewIgnoredApp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addIgnoredApp();
                }}
                placeholder="例如：PotPlayer64.exe"
                className="w-48 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-xs text-[var(--canto-ink)] outline-none focus:border-cyan-400/45"
              />
              <button
                type="button"
                disabled={!capCfg.enabled || !capCfg.gsmtc_enabled || !newIgnoredApp.trim()}
                onClick={addIgnoredApp}
                className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-1.5 text-xs font-medium canto-ink-sky hover:bg-cyan-500/25 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> 添加忽略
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
