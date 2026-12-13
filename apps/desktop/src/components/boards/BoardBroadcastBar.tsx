import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { BoardFxCanvas } from "./BoardFxCanvas";
import {
  BoardMarqueeStrip,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * 03. 演播流光带 · Broadcast Ribbon (`theme === "bar"`)
 * Ultra-slim horizontal broadcast/gaming lower-third dock:
 * - Left 360° SVG circular progress ring hugging the album cover + LIVE jewel
 * - Center dual-track stage with embedded Canvas 2D mirrored micro-waveform
 * - Horizontal conveyor pill queue (NEVER stacks tall vertically!)
 * - Cleanly adapts whether embedded lyrics are ON or OFF with zero empty rows
 */
export const BoardBroadcastBar: React.FC<SongBoardProps> = ({
  status,
  nowPlaying,
  queue,
  overlay,
  coverPalette,
  coverAmbientEnabled,
  resolvedCoverUrl,
  badge,
  requesterName,
  boardTitle,
  boardFontFamily,
  marqueeText,
  showMarquee,
  marqueeSpeed,
  marqueeFontSize,
  showEmbeddedLyrics,
  queueAutoScroll,
  animOn,
  accent,
  radius,
  cardWidth,
  titleFontScale,
  pct,
  fs,
  isLiveObs,
  demoClockLoop,
  serverPort,
  audioRef,
}) => {
  const isPlaying = status === "playing";
  const barWidth = Math.max(cardWidth, 640);
  const primaryGlow = coverAmbientEnabled && coverPalette ? coverPalette.primary : accent;
  const secondaryGlow =
    coverAmbientEnabled && coverPalette ? coverPalette.secondary : "#38bdf8";

  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now?.now.text);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const showQueueStrip = overlay.show_queue && queue.length > 0;
  const shouldScrollHorizontal = queueAutoScroll && queue.length > Math.min(3, maxVisible);
  const conveyorItems = shouldScrollHorizontal ? queue : queue.slice(0, maxVisible);
  const conveyorDuration = Math.max(12, queue.length * 4);

  // SVG Circular Progress Ring geometry (r=27, circumference=169.65)
  const ringR = 27;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - Math.max(0, Math.min(100, pct)) / 100);

  const renderQueuePill = (item: QueueItem, idx: number, keyPrefix: string) => {
    const isNext = idx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny);
    return (
      <span
        key={`${keyPrefix}-${item.id}-${idx}`}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5"
        style={{
          fontSize: fs(11.5),
          borderColor: isNext ? hexToRgba(primaryGlow, 0.5) : "rgba(255,255,255,0.12)",
          backgroundColor: isNext ? hexToRgba(primaryGlow, 0.16) : "rgba(255,255,255,0.05)",
        }}
      >
        <span
          className="canto-mono font-bold"
          style={{ color: isNext ? primaryGlow : "#94a3b8", fontSize: fs(10.5) }}
        >
          {String(idx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3 w-3 shrink-0 text-sky-300" />
        )}
        {prio && (
          <span
            className={`rounded-full border px-1 py-0 text-[9px] font-semibold ${prio.className}`}
          >
            {prio.shortLabel}
          </span>
        )}
        <span className="max-w-[140px] truncate font-medium text-white">{item.media.title}</span>
        {overlay.show_requester && item.requester.name.trim() && (
          <span className="max-w-[70px] truncate text-slate-400" style={{ fontSize: fs(10.5) }}>
            · {item.requester.name}
          </span>
        )}
      </span>
    );
  };

  const renderConveyorRow = (compactInline: boolean) => (
    <div
      className={`flex items-center gap-2 overflow-hidden ${
        compactInline ? "mt-1" : "mt-2 border-t border-white/10 pt-1.5"
      }`}
    >
      <span
        className="canto-mono shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wider"
        style={{
          borderColor: hexToRgba(primaryGlow, 0.42),
          backgroundColor: hexToRgba(primaryGlow, 0.14),
          color: primaryGlow,
        }}
      >
        NEXT {queue.length}
      </span>
      <div className="min-w-0 flex-1 overflow-hidden">
        {shouldScrollHorizontal ? (
          <div
            className="firefly-marquee-track gap-2"
            style={{ animationDuration: `${conveyorDuration}s` }}
          >
            <div className="flex shrink-0 items-center gap-2 pr-4">
              {conveyorItems.map((item, idx) => renderQueuePill(item, idx, "a"))}
            </div>
            <div className="flex shrink-0 items-center gap-2 pr-4" aria-hidden="true">
              {conveyorItems.map((item, idx) => renderQueuePill(item, idx, "b"))}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 overflow-hidden">
            {conveyorItems.map((item, idx) => renderQueuePill(item, idx, "s"))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className="relative select-none text-slate-100"
      style={{
        width: `${barWidth}px`,
        opacity: overlay.opacity ?? 0.93,
        fontFamily: boardFontFamily,
      }}
    >
      <div
        className={`relative overflow-hidden border px-4 pb-3 pt-2.5 transition-all duration-500 ${
          isLiveObs
            ? "bg-[#0a0e18]/90 border-white/18"
            : "bg-[#0a0e18]/84 border-white/18 backdrop-blur-xl"
        }`}
        style={{
          borderRadius: radius,
          borderColor: hexToRgba(primaryGlow, 0.3),
          boxShadow: isLiveObs
            ? `inset 0 1px 0 rgba(255,255,255,0.12)`
            : `0 14px 36px -12px rgba(0,0,0,0.68), inset 0 1px 0 rgba(255,255,255,0.12)`,
        }}
      >
        {/* Subtle horizontal cover glow */}
        {coverAmbientEnabled && coverPalette && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-8 top-0 h-28 w-44 rounded-full opacity-28 blur-3xl transition-colors duration-700"
            style={{ backgroundColor: coverPalette.primary }}
          />
        )}

        {/* Primary Horizontal Row: Circular Ring Cover + Center Stage + Waveform + Timecode */}
        <div
          key={nowPlaying?.item.id ?? "idle"}
          className={`relative flex items-center gap-3.5 ${animOn ? "animate-track-enter" : ""}`}
        >
          {/* Circular Cover Wrapped in 360° Conic SVG Progress Ring */}
          <div className="relative flex h-[60px] w-[60px] shrink-0 items-center justify-center">
            <svg
              viewBox="0 0 60 60"
              className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="30"
                cy="30"
                r={ringR}
                fill="none"
                stroke="rgba(255,255,255,0.14)"
                strokeWidth="2.5"
              />
              {nowPlaying && (
                <circle
                  cx="30"
                  cy="30"
                  r={ringR}
                  fill="none"
                  stroke={primaryGlow}
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringOffset}
                  className="transition-[stroke-dashoffset] duration-300"
                />
              )}
            </svg>
            <div className="h-[48px] w-[48px] overflow-hidden rounded-full border border-white/15 bg-slate-900">
              <CoverImage
                src={resolvedCoverUrl}
                alt={nowPlaying?.item.media.title || ""}
                className="h-full w-full object-cover"
                serverPort={serverPort}
                fallback={
                  <div className="flex h-full w-full items-center justify-center text-slate-400">
                    <Music2 className="h-5 w-5" />
                  </div>
                }
              />
            </div>
            {/* Pulsing LIVE jewel */}
            <span
              className={`absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full border border-[#0a0e18] ${
                isPlaying && animOn ? "animate-pulse" : ""
              }`}
              style={{
                backgroundColor: isPlaying ? primaryGlow : "#64748b",
                boxShadow: isPlaying ? `0 0 8px ${primaryGlow}` : undefined,
              }}
            />
          </div>

          {/* Center Dual-Track Readout */}
          <div className="min-w-0 flex-1 overflow-hidden">
            {/* Top Track Line */}
            <div className="flex min-w-0 items-center gap-2">
              {boardTitle && (
                <span
                  className="max-w-[24%] shrink truncate rounded-md border px-2 py-0.5 font-bold tracking-wide"
                  style={{
                    borderColor: hexToRgba(primaryGlow, 0.38),
                    backgroundColor: hexToRgba(primaryGlow, 0.14),
                    color: primaryGlow,
                    fontSize: fs(12 * Math.min(1.35, titleFontScale)),
                  }}
                >
                  {boardTitle}
                </span>
              )}
              {badge && (
                <span
                  className={`shrink-0 rounded border px-1.5 py-0.5 font-medium ${badge.color}`}
                  style={{ fontSize: fs(10.5) }}
                >
                  {badge.label}
                </span>
              )}
              <span
                className="min-w-[90px] flex-1 truncate font-bold text-white"
                style={{ fontSize: fs(16.5) }}
              >
                {nowPlaying ? nowPlaying.item.media.title : "等待弹幕点歌中..."}
              </span>
              {nowPlaying?.item.media.artist && (
                <span
                  className="max-w-[20%] shrink truncate text-slate-300/80"
                  style={{ fontSize: fs(12.5) }}
                >
                  · {nowPlaying.item.media.artist}
                </span>
              )}
              {overlay.show_requester && nowPlaying && requesterName && (
                <span
                  className="max-w-[100px] shrink truncate rounded-full bg-white/[0.08] px-2 py-0.5 text-slate-200"
                  style={{ fontSize: fs(11) }}
                >
                  {requesterName}
                </span>
              )}
            </div>

            {/* Bottom Track Line: Synced Lyrics (if ON) OR Inline Horizontal Queue Conveyor (if Lyrics OFF!) */}
            {hasLyrics && nowPlaying?.lyric_now ? (
              <div className="mt-1 flex items-center gap-2.5 truncate" style={{ fontSize: fs(13.5) }}>
                <span
                  className="truncate font-semibold"
                  style={{
                    color: primaryGlow,
                    textShadow: `0 0 10px ${hexToRgba(primaryGlow, 0.45)}`,
                  }}
                >
                  ♪ {nowPlaying.lyric_now.now.text}
                </span>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <span className="truncate text-slate-300/80" style={{ fontSize: fs(12) }}>
                    · {nowPlaying.lyric_trans.text}
                  </span>
                )}
              </div>
            ) : showQueueStrip ? (
              renderConveyorRow(true)
            ) : (
              <div className="mt-1 truncate text-slate-400" style={{ fontSize: fs(12) }}>
                {overlay.show_queue
                  ? "待播队列空置 · 发送「点歌 歌名」即刻加入"
                  : nowPlaying?.item.media.album || "歌匣 · Canto 演播流光带"}
              </div>
            )}
          </div>

          {/* Right: Live Canvas 2D Micro-Waveform + Timecode */}
          <div className="flex shrink-0 flex-col items-end gap-1">
            <div className="relative h-[22px] w-[76px] overflow-hidden">
              <BoardFxCanvas
                mode="bar_wave"
                primary={primaryGlow}
                secondary={secondaryGlow}
                isPlaying={isPlaying}
                animOn={animOn}
                demoClockLoop={demoClockLoop}
                audioRef={audioRef}
              />
            </div>
            {nowPlaying && (
              <div
                className="canto-mono text-slate-300/90"
                style={{ fontSize: fs(11.5) }}
              >
                {formatTime(nowPlaying.position_secs)} / {formatTime(nowPlaying.duration_secs)}
              </div>
            )}
          </div>
        </div>

        {/* Dedicated Slim Conveyor Strip when BOTH Lyrics AND Queue are active */}
        {hasLyrics && showQueueStrip && renderConveyorRow(false)}

        {/* Slim Command Ticker */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="mt-2 border-t border-white/10 pt-1.5 text-slate-300/90"
            prefix={
              <span
                className="canto-mono shrink-0 text-[10px] font-bold tracking-widest"
                style={{ color: primaryGlow }}
              >
                LIVE ▸
              </span>
            }
          />
        )}

        {/* Bottom Razor-Sharp Laser Progress Lip */}
        {nowPlaying && (
          <div className="absolute inset-x-0 bottom-0 h-[2.5px] bg-white/10">
            <div
              className="relative h-full transition-[width] duration-300"
              style={{
                width: `${pct}%`,
                backgroundImage: `linear-gradient(90deg, ${hexToRgba(primaryGlow, 0.55)}, ${primaryGlow}, #ffffff)`,
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
