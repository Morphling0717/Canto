import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import type { ChatFeedItem } from "../../types";
import { DanmakuItemRow } from "./DanmakuItemRow";

export type DanmakuFilterTab = "all" | "chat" | "paid";

interface DanmakuFeedListProps {
  items: ChatFeedItem[];
  latestTicker?: ChatFeedItem | null;
  serverPort: number;
  filter?: DanmakuFilterTab;
  showAvatar?: boolean;
  showMedal?: boolean;
  showTimestamp?: boolean;
  animateEmots?: boolean;
  fontScale?: number;
  variant?: "floating" | "rack";
  emptyHint?: string;
  onCopyText?: (text: string) => void;
  onBlockUid?: (uid: string, name: string) => void;
}

export const DanmakuFeedList: React.FC<DanmakuFeedListProps> = ({
  items,
  latestTicker,
  serverPort,
  filter = "all",
  showAvatar = true,
  showMedal = true,
  showTimestamp = true,
  animateEmots = true,
  fontScale = 1,
  variant = "floating",
  emptyHint = "等待直播间实时弹幕与礼物信号…",
  onCopyText,
  onBlockUid,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const prevLastSeqRef = useRef<number>(0);

  const filteredItems = useMemo(() => {
    if (filter === "all") return items;
    if (filter === "chat") {
      return items.filter(
        (it) => it.kind === "danmaku" || it.kind === "super_chat" || it.kind === "system_notice",
      );
    }
    // "paid": paid gifts, SC, guard, red pocket
    return items.filter(
      (it) =>
        it.kind === "super_chat" ||
        it.kind === "guard" ||
        it.kind === "red_pocket" ||
        (it.kind === "gift" && it.money.currency_status !== "free"),
    );
  }, [items, filter]);

  const lastSeq = filteredItems.length > 0 ? filteredItems[filteredItems.length - 1].seq : 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (!paused) {
      el.scrollTop = el.scrollHeight;
      setUnreadCount(0);
    } else if (lastSeq > prevLastSeqRef.current) {
      setUnreadCount((c) => Math.min(999, c + 1));
    }
    prevLastSeqRef.current = lastSeq;
  }, [lastSeq, filteredItems.length, paused]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distFromBottom <= 28) {
      if (paused) {
        setPaused(false);
        setUnreadCount(0);
      }
    } else if (!paused) {
      setPaused(true);
    }
  };

  const jumpToBottom = () => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    setPaused(false);
    setUnreadCount(0);
  };

  const tickerText = useMemo(() => {
    if (!latestTicker) return null;
    if (latestTicker.kind === "interact") {
      const name = latestTicker.user?.name || "观众";
      if (latestTicker.action === "share") return `${name} 分享了直播间`;
      if (latestTicker.action === "special_follow") return `${name} 特别关注了主播`;
      if (latestTicker.action === "follow" || latestTicker.action === "mutual_follow") {
        return `${name} 关注了主播`;
      }
      return `${name} 进入了直播间`;
    }
    if (latestTicker.kind === "like") {
      return `♥ ${latestTicker.user?.name || "观众"} ${latestTicker.like_text || "为主播点赞了"}`;
    }
    if (latestTicker.kind === "entry_effect") {
      return latestTicker.copy_writing.replace(/<%|%>/g, "");
    }
    return null;
  }, [latestTicker]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 py-2 [scrollbar-width:thin]"
      >
        {filteredItems.length === 0 ? (
          <div className="flex h-full min-h-[140px] flex-col items-center justify-center px-4 text-center text-xs opacity-60">
            <div>{emptyHint}</div>
          </div>
        ) : (
          filteredItems.map((item) => (
            <DanmakuItemRow
              key={item.id}
              item={item}
              serverPort={serverPort}
              showAvatar={showAvatar}
              showMedal={showMedal}
              showTimestamp={showTimestamp}
              animateEmots={animateEmots}
              fontScale={fontScale}
              variant={variant}
              onCopyText={onCopyText}
              onBlockUid={onBlockUid}
            />
          ))
        )}
      </div>

      {/* Scroll-Pause Floating Jump-to-Bottom Pill */}
      {paused && (
        <button
          type="button"
          onClick={jumpToBottom}
          className="absolute bottom-8 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-amber-400 px-3 py-1 text-[11px] font-bold text-black shadow-lg transition-transform hover:scale-105"
        >
          <ArrowDown className="h-3 w-3" />
          回到底部{unreadCount > 0 ? ` (${unreadCount} 条新消息)` : ""}
        </button>
      )}

      {/* Subtle Low-Priority Enter / Like Ticker Strip (never evicts real chat, never truncates!) */}
      {tickerText && (
        <div
          className={`shrink-0 break-words border-t px-2.5 py-1.5 text-[12px] font-medium leading-snug ${
            variant === "floating"
              ? "border-white/15 bg-black/35 text-white/85"
              : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
          }`}
        >
          {tickerText}
        </div>
      )}
    </div>
  );
};
