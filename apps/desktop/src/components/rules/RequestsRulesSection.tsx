import React, { useState } from "react";
import { Ban, Plus, ShieldCheck, SlidersHorizontal, Trash2 } from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import {
  getAutoPlayMode,
  type AppConfig,
  type AutoPlayMode,
  type BlacklistKind,
  type StageSnapshot,
} from "../../types";
import { DraftIntInput, DraftTextInput, type UpdateCfgFn } from "./RulesShared";

interface RequestsRulesSectionProps {
  snapshot: StageSnapshot;
  cfg: AppConfig;
  updateCfg: UpdateCfgFn;
}

const BLACKLIST_KIND_LABELS: Record<BlacklistKind, string> = {
  keyword: "关键词",
  title: "歌名",
  bvid: "BV号",
  user_uid: "用户 UID",
};

export const RequestsRulesSection: React.FC<RequestsRulesSectionProps> = ({
  snapshot,
  cfg,
  updateCfg,
}) => {
  const [blKind, setBlKind] = useState<BlacklistKind>("keyword");
  const [blValue, setBlValue] = useState("");
  const [blReason, setBlReason] = useState("");
  const [blExact, setBlExact] = useState(false);
  const [blError, setBlError] = useState<string | null>(null);

  const addBlacklist = async () => {
    const val = blValue.trim();
    if (!val) {
      setBlError("请输入有效的屏蔽值（不能为空白）");
      return;
    }
    setBlError(null);
    try {
      await fireflyApi.addBlacklist(blKind, val, blExact, blReason.trim() || "手动拉黑");
      setBlValue("");
      setBlReason("");
    } catch (e) {
      setBlError(`添加黑名单失败：${String(e)}`);
    }
  };

  const devPrivEnabled = (cfg.privileged_uids ?? []).includes("8628183");

  return (
    <>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Diange & Video Stage Rules */}
        <div className="glass-panel min-w-0 space-y-5 rounded-3xl p-5 sm:p-6 xl:col-span-7">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 canto-ink-amber" />
            <h2 className="text-base font-bold text-[var(--canto-ink)]">点歌规则</h2>
          </div>

          {/* Commands */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">点歌指令（| 分隔）</label>
              <DraftTextInput
                value={cfg.diange.song_commands}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, song_commands: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">点视频指令（| 分隔）</label>
              <DraftTextInput
                value={cfg.diange.video_commands}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, video_commands: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">切歌 / 投票切歌指令</label>
              <DraftTextInput
                value={cfg.qiege.commands}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    qiege: { ...latest.qiege, commands: next },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">撤回点歌指令（| 分隔）</label>
              <DraftTextInput
                value={cfg.diange.cancel_commands ?? "取消点歌|撤回点歌"}
                onCommit={(next) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, cancel_commands: next },
                  }))
                }
                placeholder="取消点歌|撤回点歌"
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">视频声音输出位置</label>
              <select
                value={cfg.video_audio_output}
                onChange={(e) =>
                  updateCfg((latest) => ({
                    ...latest,
                    video_audio_output: e.target.value as AppConfig["video_audio_output"],
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              >
                <option value="obs_overlay">OBS 浏览器源播放声音（推荐）</option>
                <option value="desktop_preview">软件内播放声音</option>
              </select>
            </div>
          </div>

          {/* Numeric Safeguards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[
              {
                label: "单人冷却 (秒)",
                val: cfg.diange.cooldown_secs,
                onChange: (n: number) =>
                  updateCfg((latest) => ({ ...latest, diange: { ...latest.diange, cooldown_secs: n } })),
              },
              {
                label: "单人队列上限",
                val: cfg.diange.user_max,
                onChange: (n: number) =>
                  updateCfg((latest) => ({ ...latest, diange: { ...latest.diange, user_max: n } })),
              },
              {
                label: "总队列上限",
                val: cfg.diange.queue_max,
                onChange: (n: number) =>
                  updateCfg((latest) => ({ ...latest, diange: { ...latest.diange, queue_max: n } })),
              },
              {
                label: "音频最长 (秒)",
                val: cfg.diange.max_audio_duration_secs,
                onChange: (n: number) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, max_audio_duration_secs: n },
                  })),
              },
              {
                label: "BV视频最长 (秒)",
                val: cfg.diange.max_video_duration_secs,
                onChange: (n: number) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, max_video_duration_secs: n },
                  })),
              },
              {
                label: "投票切歌人数",
                val: cfg.qiege.vote_skip_threshold,
                onChange: (n: number) =>
                  updateCfg((latest) => ({
                    ...latest,
                    qiege: { ...latest.qiege, vote_skip_threshold: n },
                  })),
              },
            ].map((field) => (
              <div key={field.label}>
                <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">{field.label}</label>
                <DraftIntInput
                  min={0}
                  value={field.val}
                  onCommit={field.onChange}
                  className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 font-mono text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
                />
              </div>
            ))}
          </div>

          {/* 3-Way Request Auto-Play Mode */}
          <div>
            <label className="mb-1.5 block text-xs text-[var(--canto-ink-secondary)]">自动播放方式</label>
            <select
              value={getAutoPlayMode(cfg.diange)}
              onChange={(e) => {
                const mode = e.target.value as AutoPlayMode;
                updateCfg((latest) => ({
                  ...latest,
                  diange: {
                    ...latest.diange,
                    auto_play_mode: mode,
                    manual_only_mode: mode === "manual_all",
                  },
                }));
              }}
              className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
            >
              <option value="auto_all">全部自动播放</option>
              <option value="audio_only_auto">仅自动播放歌曲，视频手动播放</option>
              <option value="manual_all">全部手动播放（仅加入队列）</option>
            </select>
          </div>

          {/* Toggles */}
          <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
            {[
              {
                label: "按身份优先级插队（房管 / 舰长 / 粉丝牌）",
                checked: cfg.diange.guard_priority_insert,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, guard_priority_insert: v },
                  })),
              },
              {
                label: "抖音 V / V年 会员等同舰长 / 提督优先级",
                checked: cfg.diange.douyin_vip_as_guard !== false,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, douyin_vip_as_guard: v },
                  })),
              },
              {
                label: "发「点歌 BV号」时默认播放视频画面",
                checked: cfg.diange.default_bv_video_mode,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, default_bv_video_mode: v },
                  })),
              },
              {
                label: "有人点歌时立即切掉空闲歌单",
                checked: cfg.diange.skip_idle_on_request,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, skip_idle_on_request: v },
                  })),
              },
              {
                label: "禁止重复点队列中已有的歌",
                checked: cfg.diange.dedupe_in_queue,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, dedupe_in_queue: v },
                  })),
              },
              {
                label: "允许所有观众点歌",
                checked: cfg.diange.allow_everyone,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, allow_everyone: v },
                  })),
              },
              {
                label: "播放失败时自动切下一首",
                checked: cfg.play_next_on_error,
                onChange: (v: boolean) => updateCfg((latest) => ({ ...latest, play_next_on_error: v })),
              },
              {
                label: "歌曲超过最大时长时直接跳过",
                checked: cfg.diange.skip_on_play_exceed,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, skip_on_play_exceed: v },
                  })),
              },
              {
                label: "播到最大时长时自动切歌",
                checked: cfg.diange.skip_on_reach_exceed,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, skip_on_reach_exceed: v },
                  })),
              },
              {
                label: "允许大航海（舰长 / 提督 / 总督）点歌",
                checked: cfg.diange.allow_guard,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, allow_guard: v },
                  })),
              },
              {
                label: "允许房管点歌",
                checked: cfg.diange.allow_admin,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, allow_admin: v },
                  })),
              },
            ].map((t) => (
              <label
                key={t.label}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-[var(--canto-ink)]"
              >
                <span>{t.label}</span>
                <input
                  type="checkbox"
                  checked={t.checked}
                  onChange={(e) => t.onChange(e.target.checked)}
                  className="shrink-0 accent-amber-400"
                />
              </label>
            ))}
          </div>

          {/* Priority Hierarchy Overview */}
          <div className="space-y-2.5 rounded-2xl border border-violet-400/25 bg-gradient-to-br from-violet-500/[0.08] via-sky-500/[0.04] to-transparent p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold canto-ink-violet">点歌插队顺序</div>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  cfg.diange.guard_priority_insert
                    ? "canto-tone-emerald"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {cfg.diange.guard_priority_insert ? "已开启" : "已关闭（按先后顺序）"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {[
                { label: "开发者", cls: "canto-tone-violet" },
                { label: "主播", cls: "canto-tone-amber" },
                ...(cfg.diange.sc_priority_insert !== false
                  ? [{ label: `SC ¥${cfg.diange.sc_min_price_cny ?? 30}+`, cls: "border-amber-300/55 bg-orange-500/25 canto-ink-amber" }]
                  : []),
                { label: "房管", cls: "canto-tone-sky" },
                { label: "总督", cls: "canto-tone-rose" },
                { label: "提督", cls: "border-fuchsia-400/45 bg-fuchsia-500/20 canto-ink-violet" },
                { label: "舰长", cls: "border-pink-400/40 bg-pink-500/20 canto-ink-rose" },
                { label: "粉丝牌", cls: "canto-tone-emerald" },
                { label: "普通观众", cls: "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]" },
              ].map((tier, idx, arr) => (
                <React.Fragment key={tier.label}>
                  <span className={`rounded-lg border px-2 py-0.5 font-medium ${tier.cls}`}>
                    {tier.label}
                  </span>
                  {idx < arr.length - 1 && <span className="font-bold text-[var(--canto-ink-muted)]">＞</span>}
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* SC SuperChat Priority Jump Section */}
          <div className="space-y-3 rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-500/[0.08] via-orange-500/[0.04] to-transparent p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold canto-ink-amber">醒目留言 (SC) 点歌插队</div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-amber-300/30 bg-[var(--canto-surface)] px-3 py-1.5 text-xs font-medium canto-ink-amber">
                <input
                  type="checkbox"
                  checked={cfg.diange.sc_priority_insert !== false}
                  onChange={(e) =>
                    updateCfg((latest) => ({
                      ...latest,
                      diange: { ...latest.diange, sc_priority_insert: e.target.checked },
                    }))
                  }
                  className="accent-amber-400"
                />
                开启
              </label>
            </div>

            {cfg.diange.sc_priority_insert !== false && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-[var(--canto-ink-secondary)]">最低金额 (¥)</label>
                    <DraftIntInput
                      min={0}
                      max={10000}
                      value={cfg.diange.sc_min_price_cny ?? 30}
                      onCommit={(n) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: {
                            ...latest.diange,
                            sc_min_price_cny: n,
                          },
                        }))
                      }
                      className="w-24 rounded-xl border border-amber-300/30 bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-xs canto-ink-amber outline-none focus:border-amber-300"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[30, 50, 100, 200].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() =>
                          updateCfg((latest) => ({
                            ...latest,
                            diange: { ...latest.diange, sc_min_price_cny: amt },
                          }))
                        }
                        className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition-colors ${
                          (cfg.diange.sc_min_price_cny ?? 30) === amt
                            ? "border-amber-300/60 bg-amber-400/25 canto-ink-amber"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-amber-300/35"
                        }`}
                      >
                        ¥{amt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
                    <span>跳过权限 / 冷却 / 单人上限</span>
                    <input
                      type="checkbox"
                      checked={cfg.diange.sc_bypass_limits !== false}
                      onChange={(e) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, sc_bypass_limits: e.target.checked },
                        }))
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
                    <span>多条 SC 按金额从高到低排</span>
                    <input
                      type="checkbox"
                      checked={cfg.diange.sc_sort_by_price !== false}
                      onChange={(e) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, sc_sort_by_price: e.target.checked },
                        }))
                      }
                      className="accent-amber-400"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
                    <span>立即切歌播放</span>
                    <input
                      type="checkbox"
                      checked={Boolean(cfg.diange.sc_skip_current_playing)}
                      onChange={(e) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, sc_skip_current_playing: e.target.checked },
                        }))
                      }
                      className="accent-amber-400"
                    />
                  </label>
                </div>
              </>
            )}
          </div>

          {/* Album Request Section */}
          <div className="space-y-3 rounded-2xl border border-sky-400/25 bg-gradient-to-br from-sky-500/[0.08] via-indigo-500/[0.04] to-transparent p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold canto-ink-sky">点播整张专辑</div>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-sky-300/30 bg-[var(--canto-surface)] px-3 py-1.5 text-xs font-medium canto-ink-sky">
                <input
                  type="checkbox"
                  checked={cfg.diange.album_enabled !== false}
                  onChange={(e) =>
                    updateCfg((latest) => ({
                      ...latest,
                      diange: { ...latest.diange, album_enabled: e.target.checked },
                    }))
                  }
                  className="accent-sky-400"
                />
                开启
              </label>
            </div>

            {cfg.diange.album_enabled !== false && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">点专辑指令（| 分隔）</label>
                    <DraftTextInput
                      value={cfg.diange.album_commands ?? "点专辑|点播专辑"}
                      onCommit={(next) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, album_commands: next },
                        }))
                      }
                      placeholder="点专辑|点播专辑"
                      className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-sky-300/50"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">大航海最低门槛</label>
                    <select
                      value={cfg.diange.album_min_guard_level ?? 3}
                      onChange={(e) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: {
                            ...latest.diange,
                            album_min_guard_level: Number(e.target.value) || 3,
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-sky-300/50"
                    >
                      <option value={3}>舰长及以上</option>
                      <option value={2}>提督及以上</option>
                      <option value={1}>仅限总督</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">
                      单张专辑曲数上限（0 = 无上限）
                    </label>
                    <DraftIntInput
                      min={0}
                      max={200}
                      value={cfg.diange.album_max_tracks ?? 0}
                      onCommit={(n) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, album_max_tracks: n },
                        }))
                      }
                      className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 font-mono text-xs text-[var(--canto-ink)] outline-none focus:border-sky-300/50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
                    <span>允许房管使用点专辑</span>
                    <input
                      type="checkbox"
                      checked={cfg.diange.album_allow_admin !== false}
                      onChange={(e) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, album_allow_admin: e.target.checked },
                        }))
                      }
                      className="accent-sky-400"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
                    <span>允许醒目留言 SC 点专辑</span>
                    <input
                      type="checkbox"
                      checked={cfg.diange.album_sc_enabled !== false}
                      onChange={(e) =>
                        updateCfg((latest) => ({
                          ...latest,
                          diange: { ...latest.diange, album_sc_enabled: e.target.checked },
                        }))
                      }
                      className="accent-sky-400"
                    />
                  </label>
                </div>

                {cfg.diange.album_sc_enabled !== false && (
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-[var(--canto-ink-secondary)]">SC 点专辑最低金额 (¥)</label>
                      <DraftIntInput
                        min={1}
                        max={10000}
                        value={cfg.diange.album_sc_min_price_cny ?? 100}
                        onCommit={(n) =>
                          updateCfg((latest) => ({
                            ...latest,
                            diange: { ...latest.diange, album_sc_min_price_cny: n },
                          }))
                        }
                        className="w-24 rounded-xl border border-sky-300/30 bg-[var(--canto-surface)] px-3 py-1.5 font-mono text-xs canto-ink-sky outline-none focus:border-sky-300"
                      />
                      <span className="font-mono text-[11px] canto-ink-sky">
                        = {(cfg.diange.album_sc_min_price_cny ?? 100) * 10} 电池
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[50, 100, 138, 200].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() =>
                            updateCfg((latest) => ({
                              ...latest,
                              diange: { ...latest.diange, album_sc_min_price_cny: amt },
                            }))
                          }
                          className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition-colors ${
                            (cfg.diange.album_sc_min_price_cny ?? 100) === amt
                              ? "border-sky-300/60 bg-sky-400/25 canto-ink-sky"
                              : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-sky-300/35"
                          }`}
                        >
                          ¥{amt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Fan Medal Gate */}
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">指定粉丝牌名称</label>
              <DraftTextInput
                value={cfg.diange.medal_name}
                onCommit={(next) =>
                  updateCfg((latest) => ({ ...latest, diange: { ...latest.diange, medal_name: next } }))
                }
                placeholder="留空表示不限粉丝牌名称"
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">粉丝牌最低等级</label>
              <DraftIntInput
                min={0}
                max={40}
                value={cfg.diange.medal_min_level}
                onCommit={(n) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, medal_min_level: n },
                  }))
                }
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 font-mono text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
          </div>
        </div>

        {/* Blacklist Manager */}
        <div className="glass-panel flex flex-col rounded-3xl p-6 xl:col-span-5">
          <div className="mb-4 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-rose-400" />
            <h2 className="text-base font-bold text-[var(--canto-ink)]">黑名单管理 ({snapshot.blacklist.length})</h2>
          </div>

          <div className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex gap-2">
              <select
                value={blKind}
                onChange={(e) => setBlKind(e.target.value as BlacklistKind)}
                className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-2 text-xs text-[var(--canto-ink)] outline-none"
              >
                <option value="keyword">关键词</option>
                <option value="title">歌名</option>
                <option value="bvid">BV号</option>
                <option value="user_uid">用户 UID</option>
              </select>
              <input
                value={blValue}
                onChange={(e) => setBlValue(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void addBlacklist()}
                placeholder="输入屏蔽值..."
                className="min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-rose-400/40"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={blReason}
                onChange={(e) => setBlReason(e.target.value)}
                placeholder="备注原因（可选）"
                className="min-w-[120px] flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-xs text-[var(--canto-ink)] outline-none"
              />
              <label className="flex cursor-pointer items-center gap-1 text-xs text-[var(--canto-ink-secondary)]">
                <input
                  type="checkbox"
                  checked={blExact}
                  onChange={(e) => setBlExact(e.target.checked)}
                  className="accent-rose-400"
                />
                精确匹配
              </label>
              <button
                onClick={() => void addBlacklist()}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-500/80 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
              >
                <Plus className="h-3.5 w-3.5" /> 添加
              </button>
            </div>
            {blError && (
              <div className="rounded-xl border border-rose-400/35 bg-rose-500/15 px-2.5 py-1.5 text-[11px] canto-ink-rose">
                {blError}
              </div>
            )}
          </div>

          <div className="mt-4 flex-1 space-y-2 overflow-y-auto">
            {snapshot.blacklist.length === 0 ? (
              <div className="flex h-40 flex-col items-center justify-center text-xs text-[var(--canto-ink-muted)]">
                <Ban className="mb-2 h-7 w-7 opacity-40" />
                黑名单为空
              </div>
            ) : (
              snapshot.blacklist.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] canto-ink-rose">
                        {BLACKLIST_KIND_LABELS[entry.kind] ?? entry.kind}
                      </span>
                      <span className="truncate font-medium text-[var(--canto-ink)]">{entry.value}</span>
                    </div>
                    {entry.reason && (
                      <div className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-secondary)]">{entry.reason}</div>
                    )}
                  </div>
                  <button
                    onClick={() => fireflyApi.removeBlacklist(entry.id).catch(() => {})}
                    className="rounded-lg p-1.5 text-[var(--canto-ink-secondary)] hover:bg-rose-500/15 hover:canto-ink-rose"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Developer Live-Diagnostic Account */}
      <div className="glass-panel rounded-3xl border border-amber-400/25 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 canto-ink-amber" />
              <h2 className="text-sm font-bold text-[var(--canto-ink)]">开发者调试账号</h2>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  devPrivEnabled
                    ? "border-amber-400/35 bg-amber-400/15 canto-ink-amber"
                    : "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {devPrivEnabled ? "已开启" : "已关闭"}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--canto-ink-secondary)]">
              开启后，开发者账号（B站 UID: 8628183）可在直播间发送弹幕协助排查问题，可随时关闭。
            </p>
            {devPrivEnabled && snapshot.developer_priority_override && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-violet-400/25 bg-violet-500/[0.08] px-3 py-1.5 text-[11px] canto-ink-violet">
                <span>
                  当前测试身份：
                  <strong className="ml-1 canto-ink-amber">
                    {({
                      developer: "开发者",
                      host: "主播",
                      gift: "SC 插队",
                      admin: "房管",
                      governor: "总督",
                      admiral: "提督",
                      captain: "舰长",
                      medal: "粉丝牌",
                      normal: "普通观众",
                    } as Record<string, string>)[snapshot.developer_priority_override] ?? "开发者"}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => fireflyApi.resetDeveloperPriority().catch(() => {})}
                  className="ml-auto rounded-lg border border-violet-300/40 bg-violet-500/20 px-2 py-0.5 text-[10px] font-medium canto-ink-violet hover:bg-violet-500/35"
                >
                  恢复默认
                </button>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {devPrivEnabled ? (
              <button
                onClick={() =>
                  updateCfg((latest) => ({
                    ...latest,
                    privileged_uids: [],
                    privilege_notice_acknowledged: true,
                  }))
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-1.5 text-xs font-semibold canto-ink-rose hover:bg-rose-500/25"
              >
                关闭
              </button>
            ) : (
              <button
                onClick={() =>
                  updateCfg((latest) => ({
                    ...latest,
                    privileged_uids: ["8628183"],
                  }))
                }
                className="rounded-xl border border-amber-300/35 bg-amber-400/15 px-3.5 py-1.5 text-xs font-medium canto-ink-amber hover:bg-amber-400/25"
              >
                开启
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
