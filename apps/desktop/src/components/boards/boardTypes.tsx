import React from "react";
import type {
  NowPlaying,
  ObsSourceParam,
  OverlayConfig,
  PlayerStatus,
  QueueItem,
} from "../../types";
import type { CoverPalette } from "../../utils/coverColor";
import type { BoardAudioState } from "./useBoardAudio";

export interface SongBoardProps {
  status: PlayerStatus;
  nowPlaying?: NowPlaying | null;
  queue: QueueItem[];
  overlay: OverlayConfig;
  coverPalette: CoverPalette | null;
  coverAmbientEnabled: boolean;
  resolvedCoverUrl?: string;
  badge: { label: string; color: string } | null;
  requesterName: string;
  boardTitle: string;
  boardFontFamily?: string;
  marqueeText: string;
  showMarquee: boolean;
  marqueeSpeed: number;
  marqueeFontSize: number;
  showEmbeddedLyrics: boolean;
  queueAutoScroll: boolean;
  animOn: boolean;
  accent: string;
  radius: string;
  cardWidth: number;
  fontScale: number;
  titleFontScale: number;
  pct: number;
  fs: (basePx: number) => string;
  isLiveObs: boolean;
  demoClockLoop: boolean;
  serverPort: number;
  stageSource: ObsSourceParam;
  audioRef: React.MutableRefObject<BoardAudioState>;
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "").replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(245, 185, 95, ${alpha})`;
}

const CLASSICAL_NUMERALS = ["壹", "贰", "叁", "肆", "伍", "陆", "柒", "捌", "玖", "拾"];

export function formatClassicalRank(rankIdx: number): string {
  if (rankIdx >= 0 && rankIdx < CLASSICAL_NUMERALS.length) {
    return CLASSICAL_NUMERALS[rankIdx];
  }
  return String(rankIdx + 1).padStart(2, "0");
}

export function formatVinylSideTrack(rankIdx: number): string {
  const side = rankIdx < 5 ? "A" : "B";
  const num = (rankIdx % 5) + 1;
  return `${side}${num}`;
}

export interface BoardQueueScrollerProps {
  queue: QueueItem[];
  maxVisible: number;
  autoScroll: boolean;
  estRowPx: number;
  gapClassName?: string;
  renderRow: (item: QueueItem, rankIdx: number, keyPrefix: string) => React.ReactNode;
}

/**
 * Shared seamless infinite vertical scroller when queue length exceeds `maxVisible`.
 * Renders two back-to-back copies with soft vertical mask fade so OBS boards never jump.
 */
export const BoardQueueScroller: React.FC<BoardQueueScrollerProps> = ({
  queue,
  maxVisible,
  autoScroll,
  estRowPx,
  gapClassName = "gap-1.5",
  renderRow,
}) => {
  const safeMax = Math.max(1, maxVisible);
  const shouldScroll = autoScroll && queue.length > safeMax;
  const visible = queue.slice(0, safeMax);
  const maxH = Math.max(52, safeMax * estRowPx);
  const durationSecs = Math.max(9, Math.round(queue.length * 2.7));

  if (!shouldScroll) {
    return (
      <div className={`flex flex-col ${gapClassName}`}>
        {visible.map((item, idx) => renderRow(item, idx, "s"))}
      </div>
    );
  }

  return (
    <div
      className="firefly-queue-mask relative overflow-hidden"
      style={{ maxHeight: `${maxH}px` }}
    >
      <div
        className="firefly-queue-scroll-track"
        style={{ animationDuration: `${durationSecs}s` }}
      >
        <div className={`flex flex-col pb-1.5 ${gapClassName}`}>
          {queue.map((item, idx) => renderRow(item, idx, "a"))}
        </div>
        <div className={`flex flex-col pb-1.5 ${gapClassName}`} aria-hidden="true">
          {queue.map((item, idx) => renderRow(item, idx, "b"))}
        </div>
      </div>
    </div>
  );
};

export interface BoardMarqueeStripProps {
  text: string;
  speedSecs: number;
  fontSizePx: number;
  className?: string;
  style?: React.CSSProperties;
  prefix?: React.ReactNode;
}

export const BoardMarqueeStrip: React.FC<BoardMarqueeStripProps> = ({
  text,
  speedSecs,
  fontSizePx,
  className = "",
  style,
  prefix,
}) => {
  if (!text) return null;
  return (
    <div
      className={`relative flex items-center gap-2 overflow-hidden ${className}`}
      style={style}
    >
      {prefix}
      <div className="min-w-0 flex-1 overflow-hidden">
        <div
          className="firefly-marquee-track"
          style={{
            animationDuration: `${Math.max(8, speedSecs)}s`,
            fontSize: `${fontSizePx}px`,
          }}
        >
          <span className="pr-14">{text}</span>
          <span className="pr-14" aria-hidden="true">
            {text}
          </span>
        </div>
      </div>
    </div>
  );
};
