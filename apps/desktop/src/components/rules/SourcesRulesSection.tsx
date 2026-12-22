import React, { useRef, useState } from "react";
import { FileText, FolderOpen, Layers, Mic, RefreshCw, Trash2, Volume2 } from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import { DEFAULT_SHENGDIAO_CONFIG, providerBadge, type AppConfig } from "../../types";
import { DraftIntInput, DraftTextInput, type UpdateCfgFn } from "./RulesShared";

interface SourcesRulesSectionProps {
  cfg: AppConfig;
  updateCfg: UpdateCfgFn;
}

export const SourcesRulesSection: React.FC<SourcesRulesSectionProps> = ({ cfg, updateCfg }) => {
  const [newLocalDir, setNewLocalDir] = useState("");
  const [priorityDrafts, setPriorityDrafts] = useState<Record<string, string>>({});
  const priorityDraftsRef = useRef<Record<string, string>>({});
  priorityDraftsRef.current = priorityDrafts;

  const sd = cfg.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG;

  return (
    <>
      {/* Multi-Source Priority & Shortcut Commands Table (All 9 miaosic providers) */}
      <div className="glass-panel rounded-3xl p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 canto-ink-amber" />
            <h2 className="text-base font-bold text-[var(--canto-ink)]">多音源点歌指令与优先级（全 9 源）</h2>
          </div>
          <span className="text-xs text-[var(--canto-ink-secondary)]">
            勾选表示参与「点歌」自动顺位回退搜索；取消勾选时仍可通过专属指令（如「点伴奏」）定向点播
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {Object.entries(cfg.diange.sources)
            .sort(([ka, a], [kb, b]) => a.priority - b.priority || ka.localeCompare(kb))
            .map(([sourceKey, rule]) => {
              const badge = providerBadge(sourceKey);
              const updateRule = (patch: Partial<typeof rule>) => {
                updateCfg((latest) => {
                  const latestRule = latest.diange.sources[sourceKey] ?? rule;
                  return {
                    ...latest,
                    diange: {
                      ...latest.diange,
                      sources: {
                        ...latest.diange.sources,
                        [sourceKey]: { ...latestRule, ...patch },
                      },
                    },
                  };
                });
              };
              const commitPriorityDraft = () => {
                const raw = priorityDraftsRef.current[sourceKey];
                if (raw === undefined) return;
                delete priorityDraftsRef.current[sourceKey];
                setPriorityDrafts((prev) => {
                  if (!(sourceKey in prev)) return prev;
                  const next = { ...prev };
                  delete next[sourceKey];
                  return next;
                });
                const n = Number(raw);
                if (Number.isFinite(n)) {
                  const clamped = Math.max(1, Math.min(99, Math.round(n)));
                  if (clamped !== rule.priority) {
                    updateRule({ priority: clamped });
                  }
                }
              };
              return (
                <div
                  key={sourceKey}
                  className="flex items-center gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5"
                >
                  <input
                    type="checkbox"
                    checked={rule.enable}
                    onChange={(e) => updateRule({ enable: e.target.checked })}
                    className="accent-amber-400"
                    title="是否参与通用「点歌」默认搜索队列"
                  />
                  <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.color}`}>
                    {badge.label}
                  </span>
                  <DraftTextInput
                    value={rule.command}
                    onCommit={(next) => updateRule({ command: next })}
                    placeholder="专属指令"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
                  />
                  <div className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--canto-ink-secondary)]">
                    <span>顺位</span>
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={priorityDrafts[sourceKey] ?? String(rule.priority)}
                      onChange={(e) =>
                        setPriorityDrafts((prev) => ({ ...prev, [sourceKey]: e.target.value }))
                      }
                      onBlur={commitPriorityDraft}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitPriorityDraft();
                          (e.currentTarget as HTMLInputElement).blur();
                        }
                      }}
                      title="输入数字后按回车或移开焦点生效排序"
                      className="w-12 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-1 text-center font-mono text-xs canto-ink-amber outline-none"
                    />
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Bottom Row: Danmaku Volume (Yinliang) + Pitch (Shengdiao) + Local Music Dirs + OBS TextInfo */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        {/* Yinliang Danmaku Volume Plugin */}
        <div className="glass-panel space-y-3.5 rounded-3xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2 className="h-4 w-4 canto-ink-amber" />
              <h3 className="text-sm font-bold text-[var(--canto-ink)]">弹幕调音量插件</h3>
            </div>
            <input
              type="checkbox"
              checked={cfg.yinliang.enabled}
              onChange={(e) =>
                updateCfg((latest) => ({
                  ...latest,
                  yinliang: { ...latest.yinliang, enabled: e.target.checked },
                }))
              }
              className="accent-amber-400"
            />
          </div>

          <div className="flex gap-3 text-xs text-[var(--canto-ink-secondary)]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={cfg.yinliang.allow_admin}
                onChange={(e) =>
                  updateCfg((latest) => ({
                    ...latest,
                    yinliang: { ...latest.yinliang, allow_admin: e.target.checked },
                  }))
                }
                className="accent-amber-400"
              />
              允许房管
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={cfg.yinliang.allow_guard}
                onChange={(e) =>
                  updateCfg((latest) => ({
                    ...latest,
                    yinliang: { ...latest.yinliang, allow_guard: e.target.checked },
                  }))
                }
                className="accent-amber-400"
              />
              允许舰长
            </label>
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">调大指令</label>
              <DraftTextInput
                value={cfg.yinliang.volume_up_cmd}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    yinliang: { ...latest.yinliang, volume_up_cmd: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">调小指令</label>
              <DraftTextInput
                value={cfg.yinliang.volume_down_cmd}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    yinliang: { ...latest.yinliang, volume_down_cmd: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[var(--canto-ink-secondary)]">设值指令 (如 音量 60)</label>
                <DraftTextInput
                  value={cfg.yinliang.volume_set_cmd}
                  onCommit={(next) =>
                    updateCfg((latest) => ({
                      ...latest,
                      yinliang: { ...latest.yinliang, volume_set_cmd: next },
                    }))
                  }
                  className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--canto-ink-secondary)]">单次步进 (%)</label>
                <DraftIntInput
                  min={1}
                  max={50}
                  value={Math.round(cfg.yinliang.step * 100)}
                  onCommit={(n) =>
                    updateCfg((latest) => ({
                      ...latest,
                      yinliang: { ...latest.yinliang, step: n / 100 },
                    }))
                  }
                  className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-[var(--canto-ink)] outline-none"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Shengdiao Danmaku Pitch Shift Plugin */}
        <div className="glass-panel space-y-3.5 rounded-3xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mic className="h-4 w-4 canto-ink-amber" />
              <h3 className="text-sm font-bold text-[var(--canto-ink)]">弹幕升降调插件</h3>
            </div>
            <input
              type="checkbox"
              checked={sd.enabled}
              onChange={(e) =>
                updateCfg((latest) => ({
                  ...latest,
                  shengdiao: {
                    ...(latest.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG),
                    enabled: e.target.checked,
                  },
                }))
              }
              className="accent-amber-400"
            />
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
            仅当前歌曲生效、切歌自动回原调。默认仅主播与特权账号可用，防止唱到副歌被误触跑调。
          </p>

          <div className="flex gap-3 text-xs text-[var(--canto-ink-secondary)]">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={sd.allow_admin}
                onChange={(e) =>
                  updateCfg((latest) => ({
                    ...latest,
                    shengdiao: {
                      ...(latest.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG),
                      allow_admin: e.target.checked,
                    },
                  }))
                }
                className="accent-amber-400"
              />
              允许房管
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={sd.allow_guard}
                onChange={(e) =>
                  updateCfg((latest) => ({
                    ...latest,
                    shengdiao: {
                      ...(latest.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG),
                      allow_guard: e.target.checked,
                    },
                  }))
                }
                className="accent-amber-400"
              />
              允许舰长
            </label>
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">升调指令（也支持 升2调 / 升2Key）</label>
              <DraftTextInput
                value={sd.pitch_up_cmd}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    shengdiao: {
                      ...(latest.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG),
                      pitch_up_cmd: next,
                    },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">降调指令（也支持 降3调 / 降两调）</label>
              <DraftTextInput
                value={sd.pitch_down_cmd}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    shengdiao: {
                      ...(latest.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG),
                      pitch_down_cmd: next,
                    },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">恢复原调指令</label>
              <DraftTextInput
                value={sd.pitch_reset_cmd}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    shengdiao: {
                      ...(latest.shengdiao ?? DEFAULT_SHENGDIAO_CONFIG),
                      pitch_reset_cmd: next,
                    },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
          </div>
        </div>

        {/* Local Music Directories */}
        <div className="glass-panel flex flex-col justify-between space-y-3.5 rounded-3xl p-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 canto-ink-amber" />
                <h3 className="text-sm font-bold text-[var(--canto-ink)]">本地曲库目录</h3>
              </div>
              <button
                onClick={() => fireflyApi.rescanLocalLibrary().catch(() => {})}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)] hover:canto-ink-amber"
              >
                <RefreshCw className="h-3 w-3" /> 重新扫描
              </button>
            </div>

            <div className="flex gap-2">
              <input
                value={newLocalDir}
                onChange={(e) => setNewLocalDir(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newLocalDir.trim()) {
                    const dir = newLocalDir.trim();
                    updateCfg((latest) =>
                      latest.local_music_dirs.includes(dir)
                        ? latest
                        : { ...latest, local_music_dirs: [...latest.local_music_dirs, dir] },
                    );
                    setNewLocalDir("");
                  }
                }}
                placeholder="输入本地音乐文件夹路径（如 D:\Music）"
                className="min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-xs text-[var(--canto-ink)] outline-none"
              />
              <button
                onClick={() => {
                  const dir = newLocalDir.trim();
                  if (!dir) return;
                  updateCfg((latest) =>
                    latest.local_music_dirs.includes(dir)
                      ? latest
                      : { ...latest, local_music_dirs: [...latest.local_music_dirs, dir] },
                  );
                  setNewLocalDir("");
                }}
                className="rounded-xl bg-amber-400/20 border border-amber-300/30 px-3 py-1.5 text-xs canto-ink-amber hover:bg-amber-400/30"
              >
                添加
              </button>
            </div>

            <div className="mt-3 space-y-1.5">
              {cfg.local_music_dirs.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--canto-ink-muted)]">
                  暂未添加本地目录（支持 MP3 / FLAC / M4A / WAV / OGG 及同名 .lrc 歌词）
                </div>
              ) : (
                cfg.local_music_dirs.map((dir) => (
                  <div
                    key={dir}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-xs"
                  >
                    <span className="truncate font-mono text-[var(--canto-ink)]">{dir}</span>
                    <button
                      onClick={() =>
                        updateCfg((latest) => ({
                          ...latest,
                          local_music_dirs: latest.local_music_dirs.filter((d) => d !== dir),
                        }))
                      }
                      className="text-[var(--canto-ink-muted)] hover:canto-ink-rose"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* OBS Legacy TextInfo Files */}
        <div className="glass-panel space-y-3.5 rounded-3xl p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 canto-ink-sky" />
              <h3 className="text-sm font-bold text-[var(--canto-ink)]">OBS 文本源导出 (TextInfo)</h3>
            </div>
            <input
              type="checkbox"
              checked={cfg.textinfo.enabled}
              onChange={(e) =>
                updateCfg((latest) => ({
                  ...latest,
                  textinfo: { ...latest.textinfo, enabled: e.target.checked },
                }))
              }
              className="accent-amber-400"
            />
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">输出目录（生成 current.txt 与 playlist.txt）</label>
              <DraftTextInput
                value={cfg.textinfo.output_dir}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    textinfo: { ...latest.textinfo, output_dir: next },
                  }))
                }
                placeholder="例如：D:\OBS\FireflyText"
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">当前播放模板</label>
              <DraftTextInput
                value={cfg.textinfo.current_template}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    textinfo: { ...latest.textinfo, current_template: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--canto-ink-secondary)]">队列行模板（支持 {"{index} {title} {artist} {user} {provider}"}）</label>
              <DraftTextInput
                value={cfg.textinfo.playlist_template}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    textinfo: { ...latest.textinfo, playlist_template: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[var(--canto-ink)] outline-none"
              />
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
