import React, { useState } from "react";
import { Radio, Sparkles, Trash2 } from "lucide-react";
import type { StageSnapshot } from "../../types";
import { useChatFeedStream } from "../danmaku/chatFeedStore";
import { DanmakuFeedList, type DanmakuFilterTab } from "../danmaku/DanmakuFeedList";
import { formatMilliCny } from "../danmaku/formatMoney";
import { SuperChatTickerBar } from "../danmaku/SuperChatTickerBar";

export interface RemoteDanmakuTabProps {
  snapshot: StageSnapshot;
  isActive: boolean;
  remoteFetch: (path: string, init?: RequestInit) => Promise<Response>;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

/**
 * Lazy-loaded Mobile / iPad PWA Live Danmaku Assistant tab (`04 弹幕`).
 * - Connects to isolated `GET /ws/chat` ONLY while this tab is visible (`isActive === true`),
 *   saving mobile battery & network bandwidth while browsing Stage / Search / Archive / Darkroom.
 * - Uses existing Tier 1 `POST /api/chat/clear` and `POST /api/chat/mock` via authenticated `remoteFetch`.
 */
export const RemoteDanmakuTab: React.FC<RemoteDanmakuTabProps> = ({
  snapshot,
  isActive,
  remoteFetch,
  onToast,
}) => {
  const [filter, setFilter] = useState<DanmakuFilterTab>("all");
  const serverPort = snapshot.config.server_port || 29580;
  const { state: feed, wsStatus } = useChatFeedStream(isActive, serverPort);

  const confirmedText =
    feed.sessionStats.confirmed_spend_milli_cny > 0
      ? formatMilliCny(feed.sessionStats.confirmed_spend_milli_cny)
      : null;
  const estText =
    (feed.sessionStats.douyin_diamonds_total ?? 0) > 0
      ? `${(feed.sessionStats.douyin_diamonds_total ?? 0).toLocaleString()} 钻 · 约 ${formatMilliCny(feed.sessionStats.estimated_spend_milli_cny)}`
      : feed.sessionStats.estimated_spend_milli_cny > 0
        ? `约 ${formatMilliCny(feed.sessionStats.estimated_spend_milli_cny)}`
        : null;

  const handleClear = async () => {
    try {
      const res = await remoteFetch("/api/chat/clear", { method: "POST" });
      if (res.ok) {
        onToast("info", "已清空弹幕显示", "本场礼金统计不受影响");
      }
    } catch {
      onToast("error", "清空失败", "请检查与电脑的连接");
    }
  };

  const handleBurstDemo = async () => {
    try {
      const res = await remoteFetch("/api/chat/mock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "burst" }),
      });
      if (res.ok) {
        onToast("success", "已触发模拟演练", "发送 12 条弹幕、SC、盲盒与上舰信号");
      }
    } catch {
      onToast("error", "模拟触发失败", "请检查遥控配对连接");
    }
  };

  return (
    <section className="mx-auto flex h-[calc(100dvh-13.2rem)] min-h-[420px] w-full max-w-2xl flex-col overflow-hidden rounded-[24px] border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface-1)]/88 shadow-[0_18px_46px_rgba(0,0,0,0.32)] backdrop-blur-2xl">
      {/* Compact Broadcast Telemetry Header */}
      <div className="shrink-0 space-y-2 border-b border-[var(--canto-hairline)] px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                wsStatus === "connected"
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                  : "bg-amber-400"
              }`}
            />
            <span className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
              实时弹幕姬
            </span>
            {(feed.roomState.bilibili_online != null &&
              feed.roomState.douyin_online != null) ? (
              <span
                title="各平台在线人数简单相加，不代表跨平台去重"
                className="canto-mono inline-flex items-center gap-1 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)]"
              >
                <Radio className="h-2.5 w-2.5 text-emerald-400" />
                B站 {feed.roomState.bilibili_online} · 抖音 {feed.roomState.douyin_online}
              </span>
            ) : feed.roomState.online_rank_count != null ? (
              <span className="canto-mono inline-flex items-center gap-0.5 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                <Radio className="h-2.5 w-2.5 text-emerald-400" />
                {feed.roomState.online_rank_count}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleBurstDemo()}
              title="发送 12 条模拟演练信号"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--canto-ink-secondary)] active:scale-95"
            >
              <Sparkles className="h-3 w-3 text-[var(--canto-accent)]" />
              演练
            </button>
            <button
              type="button"
              onClick={() => void handleClear()}
              title="清空当前弹幕显示"
              className="flex h-7 w-7 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-muted)] active:scale-95"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Filter Pills + Audience-Side Session Counter */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] p-0.5">
            {(
              [
                { id: "all", label: "全部" },
                { id: "chat", label: "纯弹幕" },
                { id: "paid", label: "礼金/SC" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  filter === tab.id
                    ? "bg-[var(--canto-accent)] font-semibold text-[var(--canto-text-on-accent)]"
                    : "text-[var(--canto-ink-muted)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="canto-mono flex items-center gap-2 text-[10.5px] text-[var(--canto-ink-muted)]">
            <span>弹幕 {feed.sessionStats.danmaku_count}</span>
            {confirmedText && (
              <span className="font-semibold text-[var(--canto-accent)]">
                实付 {confirmedText}
              </span>
            )}
            {estText && <span className="text-sky-400">{estText}</span>}
          </div>
        </div>
      </div>

      {/* Active SC Countdown Bar */}
      <SuperChatTickerBar
        activeSuperChats={feed.activeSuperChats}
        serverPort={serverPort}
        compact
      />

      {/* Touch-Friendly Scrollable Feed */}
      <DanmakuFeedList
        items={feed.items}
        latestTicker={feed.latestTicker}
        serverPort={serverPort}
        filter={filter}
        showAvatar={feed.config.show_avatar}
        showMedal={feed.config.show_medal}
        showTimestamp={feed.config.show_timestamp}
        animateEmots={feed.config.animate_bilibili_emots}
        fontScale={Math.max(0.95, Math.min(1.25, feed.config.font_scale))}
        variant="rack"
        emptyHint="连接直播间后，弹幕、SC、礼物与上舰将在此实时同步；也可点右上角「演练」体验"
      />
    </section>
  );
};
