import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  Filter,
  MessageSquareText,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import {
  resolveDanmakuConfig,
  type AppConfig,
  type DanmakuAssistantConfig,
  type DanmakuEnterMode,
  type StageSnapshot,
} from "../../types";
import { getActionShortcutLabel } from "../../utils/shortcuts";
import { useChatFeedStream } from "../danmaku/chatFeedStore";
import {
  MAX_TTS_QUEUE,
  danmakuTtsController,
  formatSessionRecapText,
  useDanmakuTtsSnapshot,
} from "../danmaku/danmakuTts";
import { formatMilliCny } from "../danmaku/formatMoney";
import { DraftIntInput, type UpdateCfgFn } from "./RulesShared";

interface DanmakuRulesSectionProps {
  snapshot: StageSnapshot;
  cfg: AppConfig;
  updateCfg: UpdateCfgFn;
}

const GIFT_THRESHOLD_PRESETS_CNY = [0, 1, 5, 10, 50] as const;
const TTS_GIFT_PRESETS_CNY = [0, 1, 5, 10, 30] as const;

const ENTER_MODES: ReadonlyArray<{ id: DanmakuEnterMode; label: string }> = [
  { id: "off", label: "关闭" },
  { id: "ticker", label: "底部滚条" },
  { id: "guard_only", label: "仅大航海" },
  { id: "all", label: "全部入流" },
];

export const DanmakuRulesSection: React.FC<DanmakuRulesSectionProps> = ({
  snapshot,
  cfg,
  updateCfg,
}) => {
  const dm = resolveDanmakuConfig(cfg.danmaku);
  const { state: feed, wsStatus } = useChatFeedStream(true, cfg.server_port || 29580);
  const ttsSnap = useDanmakuTtsSnapshot();

  const [kwInput, setKwInput] = useState("");
  const [uidInput, setUidInput] = useState("");
  const [copiedRecap, setCopiedRecap] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Keep voice list synced with current config whenever this settings card mounts
  useEffect(() => {
    danmakuTtsController.syncConfig(dm, cfg.server_port || 29580);
    danmakuTtsController.refreshVoices(true);
  }, [cfg.server_port, dm.tts_enabled, dm.tts_voice_uri]);

  const patchDanmaku = (patch: Partial<DanmakuAssistantConfig>) => {
    updateCfg((latest) => ({
      ...latest,
      danmaku: {
        ...resolveDanmakuConfig(latest.danmaku),
        ...patch,
      },
    }));
  };

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 2400);
  };

  const handleAddKeywords = () => {
    const parts = kwInput
      .split(/[,，\n\r]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s.length <= 128);
    if (parts.length === 0) return;
    const existingLower = new Set(dm.blocked_keywords.map((k) => k.toLowerCase()));
    const merged = [...dm.blocked_keywords];
    let added = 0;
    for (const p of parts) {
      if (!existingLower.has(p.toLowerCase()) && merged.length < 256) {
        existingLower.add(p.toLowerCase());
        merged.push(p);
        added += 1;
      }
    }
    setKwInput("");
    if (added > 0) {
      patchDanmaku({ blocked_keywords: merged });
      flashNotice(`已添加 ${added} 个弹幕屏蔽词`);
    }
  };

  const handleRemoveKeyword = (kw: string) => {
    patchDanmaku({
      blocked_keywords: dm.blocked_keywords.filter((k) => k !== kw),
    });
  };

  const handleAddUids = () => {
    const parts = uidInput
      .split(/[,，\s\n\r]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s.length <= 64);
    if (parts.length === 0) return;
    const existingLower = new Set(dm.blocked_uids.map((u) => u.toLowerCase()));
    const merged = [...dm.blocked_uids];
    let added = 0;
    for (const p of parts) {
      if (!existingLower.has(p.toLowerCase()) && merged.length < 256) {
        existingLower.add(p.toLowerCase());
        merged.push(p);
        added += 1;
      }
    }
    setUidInput("");
    if (added > 0) {
      patchDanmaku({ blocked_uids: merged });
      flashNotice(`已拉黑 ${added} 个观众 UID`);
    }
  };

  const handleRemoveUid = (uid: string) => {
    patchDanmaku({
      blocked_uids: dm.blocked_uids.filter((u) => u !== uid),
    });
  };

  const handleCopyRecap = () => {
    const text = formatSessionRecapText(
      feed.sessionStats,
      feed.roomState.room_id ?? snapshot.room_id,
    );
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedRecap(true);
    window.setTimeout(() => setCopiedRecap(false), 1800);
  };

  const handleResetStats = async () => {
    try {
      await fireflyApi.resetChatStats();
      flashNotice("已重置本场互动小计（可见弹幕不受影响）");
    } catch {
      flashNotice("重置失败，请稍后重试");
    }
  };

  const handleBurstDemo = async () => {
    try {
      await fireflyApi.injectMockChatEvent("burst");
      flashNotice("已注入 12 条模拟演练信号（含盲盒/SC/上舰/红包）");
    } catch {
      flashNotice("注入演练信号失败");
    }
  };

  const scToggleTts = getActionShortcutLabel(cfg, "toggle_danmaku_tts");
  const scSkipTts = getActionShortcutLabel(cfg, "skip_danmaku_tts");
  const stats = feed.sessionStats;
  const minGiftYuan = Math.round((dm.min_gift_milli_cny || 0) / 1000);
  const ttsMinGiftYuan = Math.round((dm.tts_min_gift_milli_cny || 0) / 1000);

  return (
    <div className="space-y-5">
      {/* 1. SESSION INTERACTION RECAP CARD (4-Tier Monetary Clarity · Zero Viewer-Detail Disk Persistence) */}
      <section className="glass-panel min-w-0 space-y-4 rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquareText className="h-4 w-4 canto-ink-amber" />
              <h2 className="text-base font-bold text-[var(--canto-ink)]">
                本场弹幕与互动小计
              </h2>
              <span
                className={`canto-mono inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                  wsStatus === "connected"
                    ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-400"
                    : "border-amber-400/30 bg-amber-500/10 text-amber-400"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    wsStatus === "connected" ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                {wsStatus === "connected" ? "LIVE /ws/chat" : "重连中"}
              </span>
              <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                独立于 300 条展示缓冲 · 仅内存聚合 · 不落盘存观众明细
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--canto-ink-secondary)]">
              严格按「已核验实付 / 估算 / 免费银瓜子 / 未知新币种」四档分列统计；所有金额均为观众侧支出，绝非主播分成后实际收益。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleBurstDemo()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-xs font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)]/50 hover:text-[var(--canto-ink)]"
            >
              <Sparkles className="h-3.5 w-3.5 canto-ink-amber" />
              演练 12 连信号
            </button>
            <button
              type="button"
              onClick={handleCopyRecap}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-xs font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
            >
              {copiedRecap ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  已复制脱敏汇总
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制脱敏汇总
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleResetStats()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-400 transition-colors hover:bg-rose-500/15"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置本场小计
            </button>
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-400">
            {notice}
          </div>
        )}

        {/* 4-Tier Monetary Clarity Grid */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-[var(--canto-accent)]/30 bg-[var(--canto-accent-soft)]/50 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--canto-ink-secondary)]">
              <span>已核验观众实付</span>
              <span className="canto-mono rounded bg-[var(--canto-accent)]/20 px-1.5 py-0.5 text-[9.5px] font-bold text-[var(--canto-accent)]">
                VERIFIED
              </span>
            </div>
            <div className="canto-mono mt-1.5 text-2xl font-bold tracking-tight text-[var(--canto-accent)]">
              {formatMilliCny(stats.confirmed_spend_milli_cny)}
            </div>
            <div className="mt-1 text-[10.5px] text-[var(--canto-ink-muted)]">
              仅计已实付核验金瓜子/SC/上舰（非主播收益）
            </div>
          </div>

          <div className="rounded-2xl border border-sky-400/25 bg-sky-500/10 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--canto-ink-secondary)]">
              <span>
                {(stats.douyin_diamonds_total ?? 0) > 0
                  ? "抖音钻数 / 估算参考"
                  : "未实付核验估算"}
              </span>
              <span className="canto-mono rounded bg-sky-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-sky-400">
                ESTIMATED
              </span>
            </div>
            <div className="canto-mono mt-1.5 text-2xl font-bold tracking-tight text-sky-400">
              {(stats.douyin_diamonds_total ?? 0) > 0 ? (
                <>
                  {(stats.douyin_diamonds_total ?? 0).toLocaleString()}
                  <span className="ml-1 text-xs font-normal text-sky-300/80">钻</span>
                  <span className="ml-2 text-sm font-semibold">
                    约 {formatMilliCny(stats.estimated_spend_milli_cny)}
                  </span>
                </>
              ) : stats.estimated_spend_milli_cny > 0 ? (
                `约 ${formatMilliCny(stats.estimated_spend_milli_cny)}`
              ) : (
                "¥0"
              )}
            </div>
            <div className="mt-1 text-[10.5px] text-[var(--canto-ink-muted)]">
              {(stats.douyin_diamonds_total ?? 0) > 0
                ? "按公开换算参考（10 钻 ≈ ¥1.00），不等同于确认现金或主播实得，绝不混入实付总额"
                : "红包/目录折算等估算值，绝不混入实付总额"}
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--canto-ink-secondary)]">
              <span>免费银瓜子礼物</span>
              <span className="canto-mono rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)]">
                FREE
              </span>
            </div>
            <div className="canto-mono mt-1.5 text-2xl font-bold tracking-tight text-[var(--canto-ink)]">
              {stats.free_coin_total.toLocaleString()}
              <span className="ml-1 text-xs font-normal text-[var(--canto-ink-muted)]">银瓜子</span>
            </div>
            <div className="mt-1 text-[10.5px] text-[var(--canto-ink-muted)]">
              共 {stats.free_gift_count} 笔免费礼物，永不折算人民币
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--canto-ink-secondary)]">
              <span>盲盒盈亏 / 未知币种</span>
              <span className="canto-mono rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)]">
                BLIND · SAFE
              </span>
            </div>
            <div
              className={`canto-mono mt-1.5 text-2xl font-bold tracking-tight ${
                stats.blind_box_net_profit_milli_cny > 0
                  ? "text-emerald-400"
                  : stats.blind_box_net_profit_milli_cny < 0
                    ? "text-rose-400"
                    : "text-[var(--canto-ink)]"
              }`}
            >
              {stats.blind_box_net_profit_milli_cny > 0
                ? `赚 ${formatMilliCny(stats.blind_box_net_profit_milli_cny)}`
                : stats.blind_box_net_profit_milli_cny < 0
                  ? `亏 ${formatMilliCny(Math.abs(stats.blind_box_net_profit_milli_cny))}`
                  : "¥0"}
            </div>
            <div className="mt-1 text-[10.5px] text-[var(--canto-ink-muted)]">
              未知/新币种隔离：{stats.unknown_currency_gift_count} 笔
            </div>
          </div>
        </div>

        {/* 8-Metric Compact Interaction Strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
          {[
            { label: "弹幕", value: stats.danmaku_count },
            { label: "付费礼物", value: stats.paid_gift_count },
            { label: "免费礼物", value: stats.free_gift_count },
            { label: "醒目留言", value: stats.super_chat_count },
            { label: "大航海", value: stats.guard_count },
            { label: "电池红包", value: stats.red_pocket_count },
            { label: "进房人次", value: stats.enter_count },
            { label: "点赞提醒", value: stats.like_click_count },
          ].map((m) => (
            <div
              key={m.label}
              className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-center"
            >
              <div className="text-[10.5px] text-[var(--canto-ink-muted)]">{m.label}</div>
              <div className="canto-mono mt-0.5 text-sm font-bold text-[var(--canto-ink)]">
                {m.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. TWO-COLUMN DECK: LEFT = OFFLINE LOCAL TTS, RIGHT = FINE-GRAINED FILTERS & BLOCKLISTS */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* LEFT 6 COLS: OFFLINE LOCAL WINDOWS TTS */}
        <section className="glass-panel min-w-0 space-y-4 rounded-3xl p-5 sm:p-6 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Volume2 className="h-4 w-4 canto-ink-amber" />
              <h2 className="text-base font-bold text-[var(--canto-ink)]">
                本地离线语音播报（TTS）
              </h2>
            </div>
            <button
              type="button"
              onClick={() => patchDanmaku({ tts_enabled: !dm.tts_enabled })}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-semibold transition-all ${
                dm.tts_enabled
                  ? "border-[var(--canto-accent)] bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  dm.tts_enabled ? "bg-current" : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              {dm.tts_enabled ? "已开启离线播报" : "开启离线播报"}
            </button>
          </div>

          {/* T15 Strict Offline Voice Availability Banner */}
          <div
            className={`flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs ${
              ttsSnap.availability === "ready"
                ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-400"
                : "border-amber-400/35 bg-amber-500/10 text-amber-300"
            }`}
          >
            {ttsSnap.availability === "ready" ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-semibold">
                {ttsSnap.availability === "ready"
                  ? "纯离线本机语音已就绪（断网可用 · 已屏蔽云端音色）"
                  : "离线中文语音降级提示（T15 安全保护）"}
              </div>
              <div className="opacity-90 leading-relaxed">{ttsSnap.availabilityDetail}</div>
              {ttsSnap.lastError && (
                <div className="pt-0.5 text-rose-400">{ttsSnap.lastError}</div>
              )}
            </div>
          </div>

          {/* Offline Voice Picker + Quick Transport Controls */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-[var(--canto-ink-secondary)]">
                本机离线音色（仅列出系统本地语音包，共 {ttsSnap.localVoices.length} 个）
              </label>
              <button
                type="button"
                onClick={() => danmakuTtsController.refreshVoices(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[11px] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              >
                <RefreshCw className="h-3 w-3" />
                刷新音色
              </button>
            </div>
            <select
              value={dm.tts_voice_uri}
              onChange={(e) => patchDanmaku({ tts_voice_uri: e.target.value })}
              className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
            >
              <option value="">自动选择本机离线中文音色（推荐）</option>
              {ttsSnap.localVoices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} ({v.lang}) · 离线
                </option>
              ))}
            </select>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  const ok = danmakuTtsController.speakTest();
                  if (ok) flashNotice("正在用本机离线语音试听播报...");
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
              >
                <Play className="h-3.5 w-3.5" />
                试听离线语音
              </button>
              <button
                type="button"
                onClick={() => danmakuTtsController.skipCurrent()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-xs font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              >
                <SkipForward className="h-3.5 w-3.5" />
                跳过当前{scSkipTts ? ` (${scSkipTts})` : ""}
              </button>
              <button
                type="button"
                onClick={() => danmakuTtsController.toggleSessionMuted()}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  ttsSnap.sessionMuted
                    ? "border-amber-400/40 bg-amber-500/15 text-amber-300"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {ttsSnap.sessionMuted ? (
                  <>
                    <VolumeX className="h-3.5 w-3.5" />
                    已临时静音（点此恢复）
                  </>
                ) : (
                  <>
                    <VolumeX className="h-3.5 w-3.5" />
                    一键静音{scToggleTts ? ` (${scToggleTts})` : ""}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Live Queue Status Strip (Max 5 · SC/Guard Preemption) */}
          <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="canto-mono text-[10.5px] font-semibold text-[var(--canto-ink-secondary)]">
                队列 {ttsSnap.queue.length}/{MAX_TTS_QUEUE}（SC / 上舰高优插队）
              </span>
              <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                已播 {ttsSnap.spokenCount} · 溢丢 {ttsSnap.droppedCount}
              </span>
            </div>
            <div className="mt-1.5 truncate text-[11.5px] text-[var(--canto-ink)]">
              {ttsSnap.speaking
                ? `正在朗读：${ttsSnap.speaking.text}`
                : ttsSnap.sessionMuted
                  ? "播报已临时静音（清空队列且断开朗读）"
                  : dm.tts_enabled
                    ? "待命中：收到新弹幕 / SC / 上舰后自动排队播报（不回放历史积压）"
                    : "未开启实时播报（可点击上方「试听离线语音」先测音色）"}
            </div>
          </div>

          {/* Rate / Volume / Max Chars Sliders */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--canto-ink-secondary)]">语速</span>
                <span className="canto-mono font-semibold text-[var(--canto-ink)]">
                  {dm.tts_rate.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={1.8}
                step={0.05}
                value={dm.tts_rate}
                onChange={(e) => patchDanmaku({ tts_rate: Number(e.target.value) })}
                className="mt-2 w-full accent-[var(--canto-accent)]"
              />
            </div>

            <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--canto-ink-secondary)]">音量</span>
                <span className="canto-mono font-semibold text-[var(--canto-ink)]">
                  {Math.round(dm.tts_volume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={dm.tts_volume}
                onChange={(e) => patchDanmaku({ tts_volume: Number(e.target.value) })}
                className="mt-2 w-full accent-[var(--canto-accent)]"
              />
            </div>

            <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--canto-ink-secondary)]">单条字数上限</span>
                <span className="canto-mono font-semibold text-[var(--canto-ink)]">
                  {dm.tts_max_chars} 字
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={140}
                step={5}
                value={dm.tts_max_chars}
                onChange={(e) => patchDanmaku({ tts_max_chars: Number(e.target.value) })}
                className="mt-2 w-full accent-[var(--canto-accent)]"
              />
            </div>
          </div>

          {/* TTS Category Toggles + Min Gift Spend */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(
              [
                {
                  key: "tts_read_super_chat",
                  label: "SC 醒目留言（最高优）",
                  val: dm.tts_read_super_chat,
                },
                {
                  key: "tts_read_guard",
                  label: "大航海 / 上舰（最高优）",
                  val: dm.tts_read_guard,
                },
                {
                  key: "tts_read_gifts",
                  label: "付费礼物与盲盒（高优）",
                  val: dm.tts_read_gifts,
                },
                {
                  key: "tts_read_danmaku",
                  label: "普通聊天弹幕",
                  val: dm.tts_read_danmaku,
                },
                {
                  key: "tts_read_username",
                  label: "朗读观众昵称前缀",
                  val: dm.tts_read_username,
                },
              ] as const
            ).map((row) => (
              <button
                key={row.key}
                type="button"
                onClick={() => patchDanmaku({ [row.key]: !row.val })}
                className="flex items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-xs transition-colors hover:border-[var(--canto-hairline-strong)]"
              >
                <span className="text-[var(--canto-ink-secondary)]">{row.label}</span>
                <span
                  className={`canto-mono rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    row.val
                      ? "bg-[var(--canto-accent)]/20 text-[var(--canto-accent)]"
                      : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {row.val ? "ON" : "OFF"}
                </span>
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="text-xs text-[var(--canto-ink-secondary)]">
              付费礼物语音播报最低门槛（防小礼物刷屏念稿，当前：
              <span className="canto-mono font-semibold text-[var(--canto-ink)]">
                {ttsMinGiftYuan > 0 ? `¥${ttsMinGiftYuan}` : "全部付费礼物"}
              </span>
              ）
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {TTS_GIFT_PRESETS_CNY.map((yuan) => {
                const active = dm.tts_min_gift_milli_cny === yuan * 1000;
                return (
                  <button
                    key={yuan}
                    type="button"
                    onClick={() => patchDanmaku({ tts_min_gift_milli_cny: yuan * 1000 })}
                    className={`canto-mono rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {yuan === 0 ? "全部" : `≥ ¥${yuan}`}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* RIGHT 6 COLS: FINE-GRAINED FILTERS, THRESHOLDS & BLOCKLISTS */}
        <section className="glass-panel min-w-0 space-y-4 rounded-3xl p-5 sm:p-6 xl:col-span-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Filter className="h-4 w-4 canto-ink-amber" />
              <h2 className="text-base font-bold text-[var(--canto-ink)]">
                弹幕过滤、屏蔽词与黑名单
              </h2>
            </div>
            <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
              实时同步悬浮窗 / OBS / Spout2
            </span>
          </div>

          {/* Anti-Noise Filter Switches */}
          <div className="space-y-2">
            {(
              [
                {
                  key: "hide_lottery_danmaku",
                  title: "隐藏抽奖 / 红包 / 节奏风暴口令弹幕",
                  desc: "自动过滤平台自带的抽奖、红包与节奏风暴口令，不干扰正常聊天",
                  val: dm.hide_lottery_danmaku,
                },
                {
                  key: "hide_song_commands",
                  title: "隐藏「点歌 / 切歌 / 调音」指令弹幕",
                  desc: "只把指令交给歌匣点歌引擎执行，不再把弹幕区刷成一长串点歌命令",
                  val: dm.hide_song_commands,
                },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => patchDanmaku({ [item.key]: !item.val })}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--canto-hairline-strong)]"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--canto-ink)]">{item.title}</div>
                  <div className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                    {item.desc}
                  </div>
                </div>
                <span
                  className={`canto-mono shrink-0 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                    item.val
                      ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                      : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {item.val ? "ON" : "OFF"}
                </span>
              </button>
            ))}
          </div>

          {/* Min Paid Gift Display Threshold */}
          <div className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-[var(--canto-ink)]">
                  付费礼物最低上屏金额门槛
                </div>
                <div className="text-[10.5px] text-[var(--canto-ink-muted)]">
                  低于此金额的付费礼物仅隐藏显示，仍会精确计入本场实付小计
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-[var(--canto-ink-muted)]">¥</span>
                <DraftIntInput
                  value={minGiftYuan}
                  min={0}
                  max={100000}
                  onCommit={(yuan) => patchDanmaku({ min_gift_milli_cny: yuan * 1000 })}
                  className="canto-mono w-20 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-1 text-right text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {GIFT_THRESHOLD_PRESETS_CNY.map((yuan) => {
                const active = dm.min_gift_milli_cny === yuan * 1000;
                return (
                  <button
                    key={yuan}
                    type="button"
                    onClick={() => patchDanmaku({ min_gift_milli_cny: yuan * 1000 })}
                    className={`canto-mono rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {yuan === 0 ? "全部显示 (¥0)" : `≥ ¥${yuan}`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Blocked Keywords */}
          <div className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[var(--canto-ink)]">
                弹幕屏蔽词（{dm.blocked_keywords.length}/256）
              </div>
              {dm.blocked_keywords.length > 0 && (
                <button
                  type="button"
                  onClick={() => patchDanmaku({ blocked_keywords: [] })}
                  className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:underline"
                >
                  <Trash2 className="h-3 w-3" />
                  清空
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                value={kwInput}
                onChange={(e) => setKwInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddKeywords();
                  }
                }}
                placeholder="输入屏蔽词，支持逗号分隔批量添加（回车确认）"
                className="min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 py-1.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              />
              <button
                type="button"
                onClick={handleAddKeywords}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
              >
                <Plus className="h-3.5 w-3.5" />
                添加
              </button>
            </div>
            {dm.blocked_keywords.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {dm.blocked_keywords.map((kw) => (
                  <span
                    key={kw}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-0.5 text-[11px] text-[var(--canto-ink)]"
                  >
                    <span>{kw}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveKeyword(kw)}
                      aria-label={`移除屏蔽词 ${kw}`}
                      className="rounded-full p-0.5 text-[var(--canto-ink-muted)] hover:text-rose-400"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-[var(--canto-ink-muted)]">
                暂无弹幕屏蔽词；命中屏蔽词的普通弹幕与 SC 将不会上屏也不会触发语音播报。
              </div>
            )}
          </div>

          {/* Blocked UIDs */}
          <div className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
                <Ban className="h-3.5 w-3.5 text-rose-400" />
                <span>弹幕黑名单 UID（{dm.blocked_uids.length}/256）</span>
              </div>
              {dm.blocked_uids.length > 0 && (
                <button
                  type="button"
                  onClick={() => patchDanmaku({ blocked_uids: [] })}
                  className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:underline"
                >
                  <Trash2 className="h-3 w-3" />
                  全部解封
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                value={uidInput}
                onChange={(e) => setUidInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddUids();
                  }
                }}
                placeholder="输入 B 站 UID（或在导播舱弹幕行点屏蔽图标一键加入）"
                className="canto-mono min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 py-1.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              />
              <button
                type="button"
                onClick={handleAddUids}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/20"
              >
                <Plus className="h-3.5 w-3.5" />
                拉黑
              </button>
            </div>
            {dm.blocked_uids.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {dm.blocked_uids.map((uid) => (
                  <span
                    key={uid}
                    className="canto-mono inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] text-rose-300"
                  >
                    <span>UID {uid}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveUid(uid)}
                      aria-label={`解封 UID ${uid}`}
                      className="rounded-full p-0.5 opacity-75 hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-[var(--canto-ink-muted)]">
                暂无黑名单 UID；拉黑后该用户的弹幕、进房、礼物与 SC 均不会在弹幕姬显示。
              </div>
            )}
          </div>

          {/* Quick Enter & Animated Emoticon Resurrection Row */}
          <div className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--canto-ink-secondary)]">
                进房欢迎提示
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {ENTER_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => patchDanmaku({ enter_mode: m.id })}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      dm.enter_mode === m.id
                        ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                        : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--canto-hairline)] pt-2">
              <span className="text-xs font-medium text-[var(--canto-ink-secondary)]">
                还原 B 站动态装扮 / 收藏集 / 充电动态表情包
              </span>
              <button
                type="button"
                onClick={() =>
                  patchDanmaku({
                    animate_bilibili_emots: dm.animate_bilibili_emots === false,
                  })
                }
                className={`rounded-lg px-3 py-1 text-[11px] font-semibold transition-colors ${
                  dm.animate_bilibili_emots !== false
                    ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                    : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {dm.animate_bilibili_emots !== false ? "已开启（自动动图）" : "已关闭（保持静态）"}
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--canto-hairline)] pt-2">
              <span className="text-xs font-medium text-[var(--canto-ink-secondary)]">
                Spout2 (Shoost) 输出定格动态表情为静态帧
              </span>
              <button
                type="button"
                onClick={() =>
                  patchDanmaku({
                    spout_freeze_stickers: !dm.spout_freeze_stickers,
                  })
                }
                className={`rounded-lg px-3 py-1 text-[11px] font-semibold transition-colors ${
                  dm.spout_freeze_stickers
                    ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                    : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {dm.spout_freeze_stickers ? "已开启（静态省性能）" : "已关闭（默认 60fps 动图）"}
              </button>
            </div>
            {isTauriRuntime() && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--canto-hairline)] pt-2">
                <span className="text-xs font-medium text-[var(--canto-ink-secondary)]">
                  本房舰长表情本地自定义动图目录（custom-emotes/）
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      fireflyApi.openCustomEmotesDir().catch(() => {});
                    }}
                    className="rounded-lg bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  >
                    打开目录
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      fireflyApi.reloadCustomEmotes().catch(() => {});
                    }}
                    className="rounded-lg bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  >
                    刷新生效
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
