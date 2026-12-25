import React from "react";
import type {
  NowPlaying,
  ObsSourceParam,
  OverlayConfig,
  PlayerStatus,
  QueueItem,
  ResolvedOverlayBoardConfig,
} from "../../types";
import type { CoverPalette } from "../../utils/coverColor";
import { OverflowAutoScroller } from "../danmaku/platform/primitives/OverflowAutoScroller";
import { themeRgba, type CantoSurfaceTokens } from "../theme/cantoThemeSuites";
import type { BoardAudioState } from "./useBoardAudio";

export interface SongBoardProps {
  status: PlayerStatus;
  nowPlaying?: NowPlaying | null;
  queue: QueueItem[];
  overlay: OverlayConfig;
  resolvedCfg: ResolvedOverlayBoardConfig;
  tokens: CantoSurfaceTokens;
  coutureCssVars: React.CSSProperties;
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
  ambientOn: boolean;
  showFxCanvas: boolean;
  accent: string;
  radius: string;
  cardWidth: number;
  fontScale: number;
  titleFontScale: number;
  coverSizePx: number;
  resolveCoverRadius: (themeDefaultRadius: string) => string;
  pct: number;
  fs: (basePx: number) => string;
  fsTitle: (basePx: number) => string;
  fsSong: (basePx: number) => string;
  fsMeta: (basePx: number) => string;
  fsQueue: (basePx: number) => string;
  fsLyric: (basePx: number) => string;
  boardTextStyle: React.CSSProperties;
  isLiveObs: boolean;
  demoClockLoop: boolean;
  serverPort: number;
  stageSource: ObsSourceParam;
  audioRef: React.MutableRefObject<BoardAudioState>;
}

/**
 * Zero-truncation Song Title display for Song Boards:
 * Renders normally when it fits; gently auto-scrolls horizontally (`OverflowAutoScroller`)
 * when ultra-long titles exceed the available header width, and wraps cleanly when animations are off.
 */
export const BoardSongTitle: React.FC<{
  text: string;
  className?: string;
  style?: React.CSSProperties;
  animOn?: boolean;
}> = ({ text, className = "", style, animOn = true }) => (
  <OverflowAutoScroller
    axis="x"
    disabled={!animOn}
    className={`min-w-0 w-full ${className}`}
    style={style}
  >
    <span>{text}</span>
  </OverflowAutoScroller>
);

/**
 * Zero-truncation inline text lane (artists, requesters, queue titles, headers).
 * Automatically scrolls smoothly when wider than its slot; wraps when animations are disabled.
 */
export const BoardScrollText: React.FC<{
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  animOn?: boolean;
}> = ({ children, className = "", style, animOn = true }) => (
  <OverflowAutoScroller
    axis="x"
    disabled={!animOn}
    className={`min-w-0 ${className}`}
    style={style}
  >
    <span className="inline-flex items-center gap-1">{children}</span>
  </OverflowAutoScroller>
);

export function hexToRgba(hex: string, alpha: number): string {
  return themeRgba(hex, alpha, "245, 185, 95");
}

/**
 * Computes contrast-safe inline style for provider/priority badges on light surfaces
 * (`playbill`, light `custom_card`) while letting dark themes use Tailwind utility classes.
 */
export function getAdaptiveBadgeProps(
  darkClassName: string,
  tokens: CantoSurfaceTokens,
  accentOverride?: string,
): { className: string; style?: React.CSSProperties } {
  if (!tokens.isLight) {
    return { className: darkClassName };
  }
  const tint = accentOverride || tokens.accent;
  return {
    className: "",
    style: {
      backgroundColor: themeRgba(tint, 0.14),
      borderColor: themeRgba(tint, 0.42),
      color: tokens.textPrimary,
    },
  };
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
  /** Optional upper cap for compact horizontal strips so legacy large slider values never clip or blow out bars */
  maxFontSizePx?: number;
  className?: string;
  style?: React.CSSProperties;
  prefix?: React.ReactNode;
}

export const BoardMarqueeStrip: React.FC<BoardMarqueeStripProps> = ({
  text,
  speedSecs,
  fontSizePx,
  maxFontSizePx = 42,
  className = "",
  style,
  prefix,
}) => {
  if (!text) return null;
  const clampedSize = Math.max(9.5, Math.min(maxFontSizePx, fontSizePx));
  const edgeMask =
    "linear-gradient(90deg, transparent 0%, #000 14px, #000 calc(100% - 14px), transparent 100%)";
  return (
    <div
      className={`relative flex items-center gap-2 overflow-hidden ${className}`}
      data-canto-part="marquee-strip"
      style={style}
    >
      {prefix}
      <div
        className="min-w-0 flex-1 overflow-hidden"
        style={{
          maskImage: edgeMask,
          WebkitMaskImage: edgeMask,
        }}
      >
        <div
          className="firefly-marquee-track"
          data-canto-part="marquee-track"
          style={{
            animationDuration: `${Math.max(8, speedSecs)}s`,
            fontSize: `${clampedSize}px`,
            lineHeight: 1.35,
          }}
        >
          <span className="px-3 pr-14">{text}</span>
          <span className="px-3 pr-14" aria-hidden="true">
            {text}
          </span>
        </div>
      </div>
    </div>
  );
};
