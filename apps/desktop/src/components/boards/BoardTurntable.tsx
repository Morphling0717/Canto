import React from "react";
import { Disc3, Film } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { MiniSpectrumBars } from "../SpectrumStage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  formatVinylSideTrack,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * 02. 黑胶唱盘台 · Turntable Deck (`theme === "vinyl"`)
 * Asymmetrical dual-column Hi-Fi mechanical turntable console:
 * - Left Platter Bay: 152px grooved vinyl LP with stationary specular cone + 33⅓ RPM spin
 *   + articulated S-curved metallic tonearm that physically drops onto groove on play & parks on pause
 * - Right Sleeve Rack: Warm brushed-brass track plaque + optional cream liner-note lyrics
 *   + A1/A2 vinyl sleeve rack (dynamically balances vertical height whether lyrics are ON or OFF!)
 * - Full-width amber VFD vacuum-fluorescent command ticker at base
 */
export const BoardTurntable: React.FC<SongBoardProps> = ({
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
  fontScale,
  titleFontScale,
  pct,
  fs,
  isLiveObs,
  serverPort,
  stageSource,
}) => {
  const isPlaying = status === "playing";
  const deckWidth = Math.max(cardWidth, 580);
  const brass = accent || "#fb923c";
  const glowColor = coverAmbientEnabled && coverPalette ? coverPalette.primary : brass;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(13.5 * fontScale * 1.5 + 20);

  const renderSleeveRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
        style={{
          fontSize: fs(13),
          backgroundColor: isNext ? hexToRgba(brass, 0.14) : "rgba(255, 244, 230, 0.035)",
          borderColor: isNext ? hexToRgba(brass, 0.42) : "rgba(245, 214, 178, 0.1)",
        }}
      >
        <span
          className="canto-mono shrink-0 rounded px-1 py-0.5 text-[10px] font-bold"
          style={{
            backgroundColor: isNext ? brass : "rgba(245, 214, 178, 0.1)",
            color: isNext ? "#1a120d" : "#d6c3ae",
          }}
        >
          {formatVinylSideTrack(rankIdx)}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0 text-amber-300" />
        )}
        {prio && (
          <span
            className={`shrink-0 rounded border px-1 py-[1px] font-medium ${prio.className}`}
            style={{ fontSize: fs(9.5) }}
          >
            {prio.shortLabel}
          </span>
        )}
        <span
          className={`min-w-0 flex-1 truncate ${
            isNext ? "font-semibold text-[#fff7ec]" : "text-[#e7dacb]"
          }`}
        >
          {item.media.title}
        </span>
        {overlay.show_requester && item.requester.name.trim() && (
          <span
            className="ml-auto max-w-[92px] shrink-0 truncate text-[#b8a28c]"
            style={{ fontSize: fs(11) }}
          >
            {item.requester.name}
          </span>
        )}
      </div>
    );
  };

  return (
    <div
      className="relative select-none text-[#f7ede2]"
      style={{
        width: `${deckWidth}px`,
        opacity: overlay.opacity ?? 0.94,
        fontFamily: boardFontFamily,
      }}
    >
      <div
        className={`relative overflow-hidden border transition-all duration-500 ${
          isLiveObs
            ? "bg-gradient-to-br from-[#1c1512]/94 via-[#140f0d]/95 to-[#18120f]/94"
            : "bg-gradient-to-br from-[#1d1612]/92 via-[#15100e]/92 to-[#19130f]/92 backdrop-blur-xl"
        }`}
        style={{
          borderRadius: radius,
          borderColor: hexToRgba(brass, 0.34),
          boxShadow: isLiveObs
            ? `inset 0 1px 0 rgba(255,228,196,0.16)`
            : `0 18px 46px -14px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,228,196,0.16)`,
        }}
      >
        {/* Warm walnut & brass subtle lighting bloom */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full opacity-22 blur-3xl transition-colors duration-700"
          style={{ backgroundColor: glowColor }}
        />

        {/* Main Asymmetrical Two-Column Turntable Console */}
        <div className="relative flex items-stretch">
          {/* LEFT COLUMN: Precision Mechanical Platter & Articulated S-Tonearm */}
          <div className="relative flex w-[212px] shrink-0 flex-col items-center justify-between border-r border-[#f5d6b2]/12 bg-black/26 px-3.5 py-3.5">
            {/* Stroboscope Speed & On-Air Telemetry */}
            <div className="flex w-full items-center justify-between text-[10px]">
              <span className="canto-mono inline-flex items-center gap-1.5 tracking-widest text-[#cbb69e]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isPlaying && animOn ? "animate-pulse" : ""}`}
                  style={{
                    backgroundColor: isPlaying ? brass : "#78716c",
                    boxShadow: isPlaying ? `0 0 8px ${brass}` : undefined,
                  }}
                />
                33⅓ RPM
              </span>
              <span
                className="canto-mono rounded border px-1.5 py-[1px] text-[9px] font-semibold tracking-wider"
                style={{
                  borderColor: hexToRgba(brass, isPlaying ? 0.5 : 0.2),
                  color: isPlaying ? brass : "#8c7a69",
                  backgroundColor: isPlaying ? hexToRgba(brass, 0.12) : "transparent",
                }}
              >
                {isPlaying ? "ON AIR" : "PARKED"}
              </span>
            </div>

            {/* 152px Grooved LP Disc + Stationary Light Reflection + S-Tonearm */}
            <div className="relative my-2.5 flex h-[156px] w-[172px] items-center justify-start pl-1">
              {/* Machined Aluminum Platter Rim */}
              <div
                className="relative h-[148px] w-[148px] rounded-full p-[3px]"
                style={{
                  background:
                    "linear-gradient(145deg, rgba(255,232,204,0.28), rgba(20,14,10,0.95) 55%, rgba(255,214,170,0.18))",
                  boxShadow: "0 6px 20px rgba(0,0,0,0.65)",
                }}
              >
                {/* Spinning Vinyl Record */}
                <div
                  className="canto-turntable-spin relative h-full w-full overflow-hidden rounded-full bg-[#0d0b0a]"
                  style={{
                    animationPlayState: isPlaying && animOn ? "running" : "paused",
                  }}
                >
                  {/* Concentric SVG Micro-Grooves */}
                  <svg
                    viewBox="0 0 160 160"
                    className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
                    aria-hidden="true"
                  >
                    {[72, 67, 62, 57, 52, 47, 42, 37].map((r) => (
                      <circle
                        key={r}
                        cx="80"
                        cy="80"
                        r={r}
                        fill="none"
                        stroke="rgba(255, 232, 204, 0.18)"
                        strokeWidth={r === 57 ? 0.9 : 0.5}
                      />
                    ))}
                  </svg>

                  {/* Rotating Center Album Label */}
                  <div className="absolute left-1/2 top-1/2 h-[66px] w-[66px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border-2 border-[#f5d6b2]/30 bg-[#1a1310]">
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying?.item.media.title || ""}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-amber-200/55">
                          <Disc3 className="h-8 w-8" />
                        </div>
                      }
                    />
                  </div>
                </div>

                {/* Stationary Diagonal Vinyl Specular Reflection Cone (never spins -> hyper-real!) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-[3px] rounded-full"
                  style={{
                    background:
                      "conic-gradient(from 32deg, rgba(255,244,230,0.22) 0deg, transparent 36deg, transparent 178deg, rgba(255,244,230,0.16) 208deg, transparent 248deg)",
                  }}
                />

                {/* Machined Brass Center Spindle Pin */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#140e0b] bg-gradient-to-br from-[#fde68a] to-[#b45309] shadow"
                />
              </div>

              {/* Articulated Metallic S-Curved Tonearm (physically swings onto vinyl on play!) */}
              <svg
                viewBox="0 0 64 140"
                className="pointer-events-none absolute -right-1 -top-1 h-[142px] w-[62px] overflow-visible transition-transform duration-700 ease-out"
                style={{
                  transformOrigin: "44px 20px",
                  transform: isPlaying ? "rotate(22deg)" : "rotate(-3deg)",
                }}
                aria-hidden="true"
              >
                {/* Gimbal Base & Counterweight */}
                <circle cx="44" cy="20" r="11" fill="#261d18" stroke="rgba(245,214,178,0.4)" strokeWidth="1.4" />
                <circle cx="44" cy="20" r="5" fill={brass} opacity="0.85" />
                <rect x="40" y="3" width="8" height="10" rx="2" fill="#9a826c" />
                {/* S-Curved Brushed Aluminum Tube */}
                <path
                  d="M44 20 C 44 58, 38 78, 31 98 C 28 106, 25 112, 22 118"
                  fill="none"
                  stroke="#e7d6c4"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
                {/* Headshell & Glowing Cartridge Stylus LED */}
                <rect
                  x="15"
                  y="114"
                  width="12"
                  height="18"
                  rx="2.5"
                  transform="rotate(24 21 123)"
                  fill="#2d231d"
                  stroke={brass}
                  strokeWidth="1.2"
                />
                <circle
                  cx="19"
                  cy="127"
                  r="2.2"
                  fill={isPlaying ? brass : "#78716c"}
                />
              </svg>
            </div>

            {/* Platter Brass Progress Strip & Timecode */}
            <div className="w-full">
              <div className="relative h-[4px] w-full overflow-hidden rounded-full bg-[#f5d6b2]/14">
                <div
                  className="h-full rounded-full transition-[width] duration-300"
                  style={{
                    width: `${pct}%`,
                    backgroundImage: `linear-gradient(90deg, ${hexToRgba(brass, 0.7)}, #fef3c7)`,
                  }}
                />
              </div>
              <div
                className="canto-mono mt-1.5 flex justify-between text-[#bfa891]"
                style={{ fontSize: fs(10.5) }}
              >
                <span>{nowPlaying ? formatTime(nowPlaying.position_secs) : "00:00"}</span>
                <span>{nowPlaying ? formatTime(nowPlaying.duration_secs) : "--:--"}</span>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Editorial Brass Header + Track Plaque + Optional Liner-Note Lyrics + Sleeve Rack */}
          <div className="relative flex min-w-0 flex-1 flex-col justify-between gap-2.5 p-4">
            <div>
              {/* Optional Board Title Header */}
              {boardTitle && (
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#f5d6b2]/15 pb-1.5">
                  <div
                    className="canto-serif truncate font-bold tracking-wider"
                    style={{
                      color: brass,
                      fontSize: fs(17 * titleFontScale),
                      lineHeight: 1.2,
                    }}
                  >
                    {boardTitle}
                  </div>
                  {isPlaying && animOn && (
                    <MiniSpectrumBars
                      accent={brass}
                      isPlaying={isPlaying}
                      isLiveObs={isLiveObs}
                      serverPort={serverPort}
                      stageSource={stageSource}
                    />
                  )}
                </div>
              )}

              {/* Active Track Brass Plaque */}
              {nowPlaying ? (
                <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {badge && (
                      <span
                        className={`shrink-0 rounded border px-1.5 py-[1px] font-medium ${badge.color}`}
                        style={{ fontSize: fs(10) }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {(() => {
                      const prio = getPriorityBadge(
                        nowPlaying.item.priority,
                        nowPlaying.item.sc_price_cny,
                      );
                      if (!prio) return null;
                      return (
                        <span
                          className={`shrink-0 rounded border px-1.5 py-[1px] ${prio.className}`}
                          style={{ fontSize: fs(10) }}
                        >
                          {prio.label}
                        </span>
                      );
                    })()}
                    {overlay.show_requester && requesterName && (
                      <span className="truncate text-[#ccb7a0]" style={{ fontSize: fs(11.5) }}>
                        点播：{requesterName}
                      </span>
                    )}
                  </div>
                  <div
                    className="canto-serif mt-1 truncate font-bold text-[#fff8ef]"
                    style={{ fontSize: fs(18.5), lineHeight: 1.28 }}
                  >
                    {nowPlaying.item.media.title}
                  </div>
                  <div className="truncate text-[#c5b09a]" style={{ fontSize: fs(13) }}>
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </div>
                </div>
              ) : (
                <div className="py-1">
                  <div
                    className="canto-serif font-bold text-[#fff5e8]"
                    style={{ fontSize: fs(17) }}
                  >
                    唱针待命 · 等待点播入盘
                  </div>
                  <div className="mt-0.5 text-[#b59f88]" style={{ fontSize: fs(12) }}>
                    发弹幕「点歌 歌名」即可放入黑胶唱机
                  </div>
                </div>
              )}

              {/* Optional Warm Liner-Note Lyrics Strip */}
              {hasLyrics && nowPlaying?.lyric_now && (
                <div
                  className="mt-2.5 rounded-lg border px-3 py-1.5"
                  style={{
                    borderColor: hexToRgba(brass, 0.28),
                    backgroundColor: "rgba(255, 237, 213, 0.06)",
                  }}
                >
                  <div
                    className="truncate font-semibold"
                    style={{ color: "#fde68a", fontSize: fs(14) }}
                  >
                    ♪ {nowPlaying.lyric_now.now.text || "间奏中"}
                  </div>
                  {overlay.show_translation &&
                    nowPlaying.lyric_now.now.text.trim() &&
                    nowPlaying.lyric_trans?.text && (
                      <div
                        className="mt-0.5 truncate text-[#d8c4ae]"
                        style={{ fontSize: fs(12) }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                </div>
              )}
            </div>

            {/* Vinyl Sleeve Queue Rack (expands gracefully when lyrics are OFF so left/right stay balanced!) */}
            {overlay.show_queue && (
              <div className="flex flex-1 flex-col justify-end border-t border-[#f5d6b2]/12 pt-2">
                <div
                  className="canto-mono mb-1.5 flex items-center justify-between text-[#b8a28b]"
                  style={{ fontSize: fs(11) }}
                >
                  <span>SIDE B · 待播唱片架</span>
                  <span>{queue.length} TRACKS</span>
                </div>
                {queue.length === 0 ? (
                  <div className="py-2 text-center text-[#a38d77]" style={{ fontSize: fs(12) }}>
                    唱片架空置中 · 欢迎点播
                  </div>
                ) : (
                  <BoardQueueScroller
                    queue={queue}
                    maxVisible={maxVisible}
                    autoScroll={queueAutoScroll}
                    estRowPx={estRowPx}
                    gapClassName="gap-1"
                    renderRow={renderSleeveRow}
                  />
                )}
              </div>
            )}
          </div>
        </div>

        {/* Full-Width Vintage Amber VFD Vacuum Fluorescent Command Strip */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="border-t border-[#f5d6b2]/16 bg-[#0d0907]/88 px-3.5 py-1.5 text-[#fcd9a4]"
            prefix={
              <span
                className="canto-mono shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-bold tracking-widest"
                style={{
                  borderColor: hexToRgba(brass, 0.45),
                  color: brass,
                  backgroundColor: hexToRgba(brass, 0.12),
                }}
              >
                VFD
              </span>
            }
          />
        )}
      </div>
    </div>
  );
};
