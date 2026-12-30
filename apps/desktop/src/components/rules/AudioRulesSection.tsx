import React, { useEffect, useState } from "react";
import { Activity, Cpu } from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import type { AppConfig, AudioBackendKind, MpvProbeResult, StageSnapshot } from "../../types";
import type {
  ClearSliderFn,
  PatchConfigFn,
  ScheduleSliderFn,
  UpdateCfgFn,
} from "./RulesShared";

interface AudioRulesSectionProps {
  snapshot: StageSnapshot;
  cfg: AppConfig;
  sliderDrafts: Record<string, number>;
  updateCfg: UpdateCfgFn;
  patchConfig: PatchConfigFn;
  scheduleSlider: ScheduleSliderFn;
  clearSlider: ClearSliderFn;
}

export const AudioRulesSection: React.FC<AudioRulesSectionProps> = ({
  snapshot,
  cfg,
  sliderDrafts,
  updateCfg,
  patchConfig,
  scheduleSlider,
  clearSlider,
}) => {
  const [mpvPathDraft, setMpvPathDraft] = useState(cfg.mpv_path);
  const [mpvArgsDraft, setMpvArgsDraft] = useState(cfg.mpv_extra_args);
  const [mpvProbe, setMpvProbe] = useState<MpvProbeResult | null>(null);
  const [probingMpv, setProbingMpv] = useState(false);

  useEffect(() => {
    setMpvPathDraft(cfg.mpv_path);
  }, [cfg.mpv_path]);

  useEffect(() => {
    setMpvArgsDraft(cfg.mpv_extra_args);
  }, [cfg.mpv_extra_args]);

  const commitMpvSettings = () => {
    const nextPath = mpvPathDraft.trim();
    const nextArgs = mpvArgsDraft.trim();
    updateCfg((latest) =>
      nextPath !== latest.mpv_path || nextArgs !== latest.mpv_extra_args
        ? { ...latest, mpv_path: nextPath, mpv_extra_args: nextArgs }
        : latest,
    );
  };

  const handleProbeMpv = async () => {
    commitMpvSettings();
    setProbingMpv(true);
    try {
      const res = await fireflyApi.probeMpv(mpvPathDraft.trim() || cfg.mpv_path);
      setMpvProbe(res);
    } catch (e) {
      setMpvProbe({
        available: false,
        path: mpvPathDraft.trim() || cfg.mpv_path,
        message: String(e),
      });
    } finally {
      setProbingMpv(false);
    }
  };

  return (
    <>
      {/* Audio Playback Backend */}
      <div className="glass-panel min-w-0 space-y-4 rounded-3xl p-6 2xl:col-span-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-bold text-[var(--canto-ink)]">音频播放方式</h3>
          </div>
          <span className="rounded-full border border-sky-400/30 bg-sky-400/15 px-2.5 py-0.5 text-[11px] canto-ink-sky">
            当前：{snapshot.active_audio_backend === "mpv_ipc" ? "外部 mpv" : "内置播放"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          {(
            [
              {
                id: "native_rodio" as AudioBackendKind,
                title: "内置播放（默认）",
              },
              {
                id: "mpv_ipc" as AudioBackendKind,
                title: "外部 mpv 播放器",
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              onClick={() => updateCfg((latest) => ({ ...latest, audio_backend: opt.id }))}
              className={`rounded-2xl border p-3 text-left transition-all ${
                cfg.audio_backend === opt.id
                  ? "border-amber-300/45 bg-amber-400/15 text-[var(--canto-ink)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface)]"
              }`}
            >
              <div className="font-semibold">{opt.title}</div>
            </button>
          ))}
        </div>

        <div className="space-y-2.5 text-xs">
          <div>
            <label className="mb-1 block text-[var(--canto-ink-secondary)]">mpv 程序路径</label>
            <div className="flex gap-2">
              <input
                value={mpvPathDraft}
                onChange={(e) => setMpvPathDraft(e.target.value)}
                onBlur={commitMpvSettings}
                onKeyDown={(e) => e.key === "Enter" && commitMpvSettings()}
                placeholder="例如：mpv 或 C:\Tools\mpv\mpv.exe"
                className="min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-[var(--canto-ink)] outline-none focus:border-sky-400/40"
              />
              <button
                onClick={() => void handleProbeMpv()}
                disabled={probingMpv}
                className="shrink-0 rounded-xl border border-sky-400/35 bg-sky-400/15 px-3 py-1.5 text-xs font-medium canto-ink-sky hover:bg-sky-400/25"
              >
                {probingMpv ? "检测中..." : "检测 mpv"}
              </button>
            </div>
            {mpvProbe && (
              <div
                className={`mt-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] ${
                  mpvProbe.available ? "canto-tone-emerald" : "canto-tone-rose"
                }`}
              >
                {mpvProbe.message}
              </div>
            )}
          </div>
          <div>
            <label className="mb-1 block text-[var(--canto-ink-secondary)]">mpv 附加启动参数（可选）</label>
            <div className="flex gap-2">
              <input
                value={mpvArgsDraft}
                onChange={(e) => setMpvArgsDraft(e.target.value)}
                onBlur={commitMpvSettings}
                onKeyDown={(e) => e.key === "Enter" && commitMpvSettings()}
                placeholder="例如：--cache=yes --demuxer-max-bytes=32M"
                className="min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-[var(--canto-ink)] outline-none focus:border-sky-400/40"
              />
              {(mpvPathDraft.trim() !== cfg.mpv_path || mpvArgsDraft.trim() !== cfg.mpv_extra_args) && (
                <button
                  onClick={commitMpvSettings}
                  className="shrink-0 rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-1.5 text-xs font-medium canto-ink-amber hover:bg-amber-400/25"
                >
                  保存
                </button>
              )}
            </div>
          </div>

          {/* Pause Fade-Out & Resume Fade-In */}
          <div className="space-y-2.5 border-t border-[var(--canto-hairline)] pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold canto-ink-amber">暂停与恢复时音量淡入淡出</div>
              <input
                type="checkbox"
                checked={cfg.pause_fade_enabled !== false}
                onChange={(e) =>
                  updateCfg((latest) => ({ ...latest, pause_fade_enabled: e.target.checked }))
                }
                className="accent-amber-400"
              />
            </div>

            {cfg.pause_fade_enabled !== false && (
              <div>
                <div className="mb-1 flex justify-between text-[var(--canto-ink-secondary)]">
                  <span>淡入淡出时长</span>
                  <span className="font-mono canto-ink-amber">
                    {sliderDrafts.pause_fade_ms ?? cfg.pause_fade_ms ?? 450} ms
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1500}
                  step={50}
                  value={sliderDrafts.pause_fade_ms ?? cfg.pause_fade_ms ?? 450}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (!Number.isFinite(n)) return;
                    const clamped = Math.max(0, Math.min(1500, Math.round(n)));
                    scheduleSlider("pause_fade_ms", clamped, (latest, v) =>
                      patchConfig({ ...latest, pause_fade_ms: v }),
                    );
                  }}
                  className="w-full accent-amber-400"
                />
                <div className="mt-1 flex justify-between text-[10px] text-[var(--canto-ink-muted)]">
                  <span>0ms</span>
                  <span>450ms</span>
                  <span>1500ms</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Auto Volume Balance & Lyrics Settings */}
      <div className="glass-panel min-w-0 space-y-4 rounded-3xl p-6 2xl:col-span-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-[var(--canto-ink)]">自动平衡歌曲音量</h3>
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--canto-ink-secondary)]">
            <input
              type="checkbox"
              checked={cfg.loudness.enabled}
              onChange={(e) =>
                updateCfg((latest) => ({
                  ...latest,
                  loudness: { ...latest.loudness, enabled: e.target.checked },
                }))
              }
              className="accent-emerald-400"
            />
            启用
          </label>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <div className="mb-1 flex justify-between text-[var(--canto-ink-secondary)]">
              <span>基准音量</span>
              <span className="font-mono canto-ink-emerald">
                {(sliderDrafts.target_lufs ?? cfg.loudness.target_lufs).toFixed(1)} LUFS
              </span>
            </div>
            <input
              type="range"
              min={-23}
              max={-9}
              step={0.5}
              value={sliderDrafts.target_lufs ?? cfg.loudness.target_lufs}
              onChange={(e) =>
                scheduleSlider("target_lufs", Number(e.target.value), (latest, v) =>
                  patchConfig({
                    ...latest,
                    loudness: { ...latest.loudness, target_lufs: v },
                  }),
                )
              }
              className="w-full accent-emerald-400"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="mb-1 flex justify-between text-[var(--canto-ink-secondary)]">
                <span>最大放大</span>
                <span className="font-mono canto-ink-amber">
                  +{(sliderDrafts.max_gain_db ?? cfg.loudness.max_gain_db).toFixed(0)} dB
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={12}
                step={1}
                value={sliderDrafts.max_gain_db ?? cfg.loudness.max_gain_db}
                onChange={(e) =>
                  scheduleSlider("max_gain_db", Number(e.target.value), (latest, v) =>
                    patchConfig({
                      ...latest,
                      loudness: { ...latest.loudness, max_gain_db: v },
                    }),
                  )
                }
                className="w-full accent-amber-400"
              />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[var(--canto-ink-secondary)]">
                <span>最大压低</span>
                <span className="font-mono canto-ink-sky">
                  {(sliderDrafts.min_gain_db ?? cfg.loudness.min_gain_db).toFixed(0)} dB
                </span>
              </div>
              <input
                type="range"
                min={-18}
                max={-3}
                step={1}
                value={sliderDrafts.min_gain_db ?? cfg.loudness.min_gain_db}
                onChange={(e) =>
                  scheduleSlider("min_gain_db", Number(e.target.value), (latest, v) =>
                    patchConfig({
                      ...latest,
                      loudness: { ...latest.loudness, min_gain_db: v },
                    }),
                  )
                }
                className="w-full accent-sky-400"
              />
            </div>
          </div>

          {/* Lyrics Settings */}
          <div className="space-y-2.5 border-t border-[var(--canto-hairline)] pt-3.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold canto-ink-emerald">歌词设置</span>
              {(sliderDrafts.lyric_offset_ms ?? cfg.lyric_offset_ms ?? 0) !== 0 && (
                <button
                  onClick={() => {
                    clearSlider("lyric_offset_ms");
                    fireflyApi.setLyricOffsetMs(0).catch(() => {});
                  }}
                  className="rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                >
                  重置
                </button>
              )}
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[var(--canto-ink-secondary)]">
                <span>歌词时间偏移</span>
                <span className="font-mono canto-ink-emerald">
                  {(sliderDrafts.lyric_offset_ms ?? cfg.lyric_offset_ms ?? 0) >= 0
                    ? `+${sliderDrafts.lyric_offset_ms ?? cfg.lyric_offset_ms ?? 0}`
                    : sliderDrafts.lyric_offset_ms ?? cfg.lyric_offset_ms ?? 0}{" "}
                  ms
                </span>
              </div>
              <input
                type="range"
                min={-2000}
                max={2000}
                step={50}
                value={sliderDrafts.lyric_offset_ms ?? cfg.lyric_offset_ms ?? 0}
                onChange={(e) =>
                  scheduleSlider("lyric_offset_ms", Number(e.target.value), (_latest, v) => {
                    fireflyApi.setLyricOffsetMs(v).catch(() => {});
                  })
                }
                className="w-full accent-emerald-400"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-[var(--canto-ink)]">
              <span className="font-medium">自动补全缺失歌词与日韩音译</span>
              <input
                type="checkbox"
                checked={cfg.auto_enrich_lyrics !== false}
                onChange={(e) =>
                  updateCfg((latest) => ({ ...latest, auto_enrich_lyrics: e.target.checked }))
                }
                className="shrink-0 accent-emerald-400"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-[var(--canto-ink)]">
              <span className="font-medium">自动匹配逐字歌词</span>
              <input
                type="checkbox"
                checked={cfg.upgrade_lrc_to_karaoke !== false}
                disabled={cfg.auto_enrich_lyrics === false}
                onChange={(e) =>
                  updateCfg((latest) => ({
                    ...latest,
                    upgrade_lrc_to_karaoke: e.target.checked,
                  }))
                }
                className="shrink-0 accent-emerald-400 disabled:opacity-40"
              />
            </label>
          </div>
        </div>
      </div>
    </>
  );
};
