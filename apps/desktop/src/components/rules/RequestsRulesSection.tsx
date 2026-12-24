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
            <h2 className="text-base font-bold text-[var(--canto-ink)]">点歌 / 点视频规则与防搞事策略</h2>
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
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">BV 点视频出画面指令（| 分隔）</label>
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
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">观众撤回点歌指令（| 分隔）</label>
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
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">视频画面音频输出位置（避免双重回声）</label>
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
                <option value="obs_overlay">OBS 浏览器源出声（推荐直播使用）</option>
                <option value="desktop_preview">桌面端审片窗出声（无 OBS 调试用）</option>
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
            <label className="mb-1.5 block text-xs text-[var(--canto-ink-secondary)]">观众点播自动播放策略</label>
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
              <option value="auto_all">全部自动播放（歌曲与视频均按队列连续播放）</option>
              <option value="audio_only_auto">
                仅歌曲自动播放 · 视频暂存待看（自动略过视频留在点歌台，等主播点击再看）
              </option>
              <option value="manual_all">
                全部不自动播放（仅入队：点击歌曲复制歌名自搜 / 点击 BV 直跳浏览器）
              </option>
            </select>
          </div>

          {/* Toggles */}
          <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
            {[
              {
                label: "启用点歌优先权分级插队（房管/总督/提督/舰长/灯牌自动排位）",
                checked: cfg.diange.guard_priority_insert,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, guard_priority_insert: v },
                  })),
              },
              {
                label: "抖音 V / V年 会员享舰长/提督级点歌插队（画面仍原样显示 V 会员）",
                checked: cfg.diange.douyin_vip_as_guard !== false,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, douyin_vip_as_guard: v },
                  })),
              },
              {
                label: "发「点歌 BV...」也默认出视频画面",
                checked: cfg.diange.default_bv_video_mode,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, default_bv_video_mode: v },
                  })),
              },
              {
                label: "有人点歌时立即跳过空闲 BGM",
                checked: cfg.diange.skip_idle_on_request,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, skip_idle_on_request: v },
                  })),
              },
              {
                label: "队列去重（禁止重复点同一首歌）",
                checked: cfg.diange.dedupe_in_queue,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, dedupe_in_queue: v },
                  })),
              },
              {
                label: "允许所有观众点歌（关闭则仅限舰长/粉丝牌）",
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
                label: "开播检测到实际时长超限立即跳过",
                checked: cfg.diange.skip_on_play_exceed,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, skip_on_play_exceed: v },
                  })),
              },
              {
                label: "播中到达上限时长自动强切 (SkipOnReach)",
                checked: cfg.diange.skip_on_reach_exceed,
                onChange: (v: boolean) =>
                  updateCfg((latest) => ({
                    ...latest,
                    diange: { ...latest.diange, skip_on_reach_exceed: v },
                  })),
              },
              {
                label: "允许大航海（舰长/提督/总督）点歌",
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

          {/* 8-Tier Priority Hierarchy Overview */}
          <div className="space-y-2.5 rounded-2xl border border-violet-400/25 bg-gradient-to-br from-violet-500/[0.08] via-sky-500/[0.04] to-transparent p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold canto-ink-violet">
                👑 点歌优先权分级梯队
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  cfg.diange.guard_priority_insert
                    ? "canto-tone-emerald"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {cfg.diange.guard_priority_insert ? "分级插队已生效" : "分级插队已关闭（观众均按先后顺序）"}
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
                { label: "粉丝团灯牌粉丝", cls: "canto-tone-emerald" },
                { label: "无粉丝牌用户", cls: "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]" },
              ].map((tier, idx, arr) => (
                <React.Fragment key={tier.label}>
                  <span className={`rounded-lg border px-2 py-0.5 font-medium ${tier.cls}`}>
                    {tier.label}
                  </span>
                  {idx < arr.length - 1 && <span className="font-bold text-[var(--canto-ink-muted)]">＞</span>}
                </React.Fragment>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
              高优先级自动排在低优先级之前，同等级内严格按先来后到排队；「粉丝团灯牌粉丝」自动识别本直播间已点亮的粉丝牌（佩戴其他主播牌子或灰牌视作无粉丝牌）。
            </p>
          </div>

          {/* SC SuperChat Priority Jump Section */}
          <div className="space-y-3 rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-500/[0.08] via-orange-500/[0.04] to-transparent p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold canto-ink-amber">
                  <span>✨ SC 醒目留言点歌插队</span>
                  <span className="rounded-full border border-amber-300/35 bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium canto-ink-amber">
                    高于房管/大航海/粉丝团（低于开发者与主播）
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                  观众发送达到门槛金额的 SC（含「点歌 / 点视频 / 点W歌」等指令）自动插队置顶；若该曲已在队列中则自动为老板提权置顶。
                </p>
              </div>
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
                开启 SC 点歌插队
              </label>
            </div>

            {cfg.diange.sc_priority_insert !== false && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-[var(--canto-ink-secondary)]">SC 插队最低金额 (¥)</label>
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
                    <span>多条 SC 按金额高到低排</span>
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
                    <span>SC 立即切当前歌直接播</span>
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
                <p className="text-[11px] canto-ink-amber">
                  小技巧：关闭「允许所有观众点歌」与「允许大航海点歌」并保留「跳过权限」，即可一键切换为「仅限 SC 点歌」模式；黑名单与时长上限仍会保障直播安全。
                </p>
              </>
            )}
          </div>

          {/* Captain+ / Admin / SC Album Request Pool Section */}
          <div className="space-y-3 rounded-2xl border border-sky-400/25 bg-gradient-to-br from-sky-500/[0.08] via-indigo-500/[0.04] to-transparent p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold canto-ink-sky">
                  <span>💿 大航海 / 房管 / SC 点专辑（无点播背景专辑池）</span>
                  <span className="rounded-full border border-sky-300/35 bg-sky-400/15 px-2 py-0.5 text-[10px] font-medium canto-ink-sky">
                    有人点歌自动断点暂停 · 播完无爆音续播
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                  专辑收录于独立背景池（不占用普通点歌队列上限），无人点歌时优先连播；一旦收到新点歌立即保存当前秒数让位，点歌队列播完后自动从断点续播。
                </p>
              </div>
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
                开启点专辑功能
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
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">粉丝牌门禁名称（关闭所有人点歌时生效）</label>
              <DraftTextInput
                value={cfg.diange.medal_name}
                onCommit={(next) =>
                  updateCfg((latest) => ({ ...latest, diange: { ...latest.diange, medal_name: next } }))
                }
                placeholder="例如：萤火（留空表示不限粉丝牌）"
                className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-amber-300/40"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--canto-ink-secondary)]">粉丝牌最低等级要求</label>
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
                        {entry.kind}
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

      {/* Disclosed Developer Live-Diagnostic Account Notice & Revoke Control */}
      <div className="glass-panel rounded-3xl border border-amber-400/25 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 canto-ink-amber" />
              <h2 className="text-base font-bold text-[var(--canto-ink)]">开发者调试与诊断账号说明</h2>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  devPrivEnabled
                    ? "border-amber-400/35 bg-amber-400/15 canto-ink-amber"
                    : "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {devPrivEnabled ? "已启用 · UID: 8628183" : "已移除（未启用）"}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--canto-ink-secondary)]">
              <span className="font-semibold canto-ink-amber">【透明告知】</span>
              为便于开发者进行跨直播间实机联调与故障诊断，本软件默认将开发者 B站调试账号{" "}
              <code className="rounded bg-amber-400/15 px-1.5 py-0.5 font-mono canto-ink-amber">
                UID: 8628183
              </code>{" "}
              纳入本地诊断权限范围；该账号发送弹幕时默认具备完整功能验证能力，包括：
              <strong className="text-[var(--canto-ink)]">
                跳过常规门禁/冷却/单人上限/时长限制、最高优先级（主播级）优先入队、直接切歌、以及房管级弹幕调音量
              </strong>
              。
            </p>
            <p className="mt-1 text-[11px] text-[var(--canto-ink-secondary)]">
              安全边界与自主权：该配置仅在本机 歌匣（Canto）点歌规则引擎内生效，绝不修改 B站账号或系统设置，且不支持添加其他任意账号；主播可随时一键移除 UID 8628183，移除后即刻完全失效。
            </p>
            {devPrivEnabled && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-violet-400/25 bg-violet-500/[0.08] px-3 py-2 text-[11px] canto-ink-violet">
                <span>
                  当前点歌优先度档位：
                  <strong className="ml-1 canto-ink-amber">
                    {({
                      developer: "开发者（默认最高）",
                      host: "主播",
                      gift: "SC 插队",
                      admin: "房管",
                      governor: "总督",
                      admiral: "提督",
                      captain: "舰长",
                      medal: "灯牌粉丝",
                      normal: "无粉丝（普通观众）",
                    } as Record<string, string>)[
                      snapshot.developer_priority_override ?? "developer"
                    ] ?? "开发者"}
                  </strong>
                </span>
                <span className="text-[var(--canto-ink-secondary)]">
                  · 弹幕指令：<code className="rounded bg-[var(--canto-surface)] px-1 canto-ink-violet">优先度 开发者|主播|SC|房管|总督|提督|舰长|灯牌|无粉丝</code>
                </span>
                {snapshot.developer_priority_override && (
                  <button
                    type="button"
                    onClick={() => fireflyApi.resetDeveloperPriority().catch(() => {})}
                    className="ml-auto rounded-lg border border-violet-300/40 bg-violet-500/20 px-2 py-0.5 text-[10px] font-medium canto-ink-violet hover:bg-violet-500/35"
                  >
                    恢复默认
                  </button>
                )}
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
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold canto-ink-rose hover:bg-rose-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" /> 移除调试账号 (8628183)
              </button>
            ) : (
              <button
                onClick={() =>
                  updateCfg((latest) => ({
                    ...latest,
                    privileged_uids: ["8628183"],
                  }))
                }
                className="rounded-xl border border-amber-300/35 bg-amber-400/15 px-3.5 py-2 text-xs font-medium canto-ink-amber hover:bg-amber-400/25"
              >
                重新启用调试账号 (8628183)
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
