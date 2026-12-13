import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { BoardFxCanvas } from "./BoardFxCanvas";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

const CHAMFER_CLIP =
  "polygon(18px 0, 100% 0, 100% calc(100% - 18px), calc(100% - 18px) 100%, 0 100%, 0 18px)";
const LED_CELLS = 24;

/**
 * 05. 赛博战术仪 · Cyber HUD (`theme === "cyber"`)
 * 45° chamfered mecha telemetry HUD terminal:
 * - Industrial polygon chamfer chassis with neon corner slashes & crisp scanline grid
 * - Live embedded Canvas 2D fluorescent oscilloscope driven by Rust 32-band FFT
 * - Cover targeting reticle (`⌈ ⌉ ⌊ ⌋`) + animated laser scanline sweep
 * - 24-cell segmented neon LED progress matrix + RGB chroma-split track-swap entrance
 * - Hex-indexed data-matrix queue with diagonal hazard-stripe VIP highlights + terminal prompt
 */
export const BoardCyberHud: React.FC<SongBoardProps> = ({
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
  cardWidth,
  fontScale,
  titleFontScale,
  pct,
  fs,
  isLiveObs,
  demoClockLoop,
  serverPort,
  audioRef,
}) => {
  const isPlaying = status === "playing";
  const cyan = accent || "#22d3ee";
  const magenta =
    coverAmbientEnabled && coverPalette?.secondary ? coverPalette.secondary : "#f472b6";
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(13.5 * fontScale * 1.5 + 22);
  const litCells = Math.round((Math.max(0, Math.min(100, pct)) / 100) * LED_CELLS);

  const renderMatrixRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny);
    const hazardStyle = prio
      ? {
          backgroundImage: `repeating-linear-gradient(-45deg, ${hexToRgba(
            magenta,
            0.16,
          )} 0px, ${hexToRgba(magenta, 0.16)} 6px, rgba(6,11,24,0.4) 6px, rgba(6,11,24,0.4) 12px)`,
        }
      : undefined;

    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="relative flex items-center gap-2 border px-2.5 py-1.5"
        style={{
          fontSize: fs(13),
          borderColor: prio
            ? hexToRgba(magenta, 0.45)
            : isNext
            ? hexToRgba(cyan, 0.5)
            : hexToRgba(cyan, 0.14),
          backgroundColor: isNext ? hexToRgba(cyan, 0.12) : "rgba(6, 12, 26, 0.55)",
          ...hazardStyle,
        }}
      >
        <span
          aria-hidden="true"
          className="h-3.5 w-[2.5px] shrink-0"
          style={{
            backgroundColor: prio ? magenta : isNext ? cyan : hexToRgba(cyan, 0.35),
          }}
        />
        <span
          className="canto-mono shrink-0 font-bold"
          style={{
            color: isNext ? cyan : "#64748b",
            fontSize: fs(11),
          }}
        >
          [{String(rankIdx + 1).padStart(2, "0")}]
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
        )}
        {prio && (
          <span
            className="canto-mono shrink-0 border px-1 py-0 text-[9.5px] font-bold uppercase"
            style={{
              borderColor: hexToRgba(magenta, 0.65),
              backgroundColor: hexToRgba(magenta, 0.2),
              color: "#fdf2f8",
            }}
          >
            {prio.shortLabel}
          </span>
        )}
        <span
          className={`min-w-0 flex-1 truncate ${
            isNext ? "font-bold text-white" : "font-medium text-slate-200/90"
          }`}
        >
          {item.media.title}
        </span>
        {overlay.show_requester && item.requester.name.trim() && (
          <span
            className="canto-mono ml-auto max-w-[100px] shrink-0 truncate text-cyan-200/70"
            style={{ fontSize: fs(11) }}
          >
            @{item.requester.name}
          </span>
        )}
      </div>
    );
  };

  return (
    <div
      className="relative select-none text-slate-100"
      style={{
        width: `${cardWidth}px`,
        opacity: overlay.opacity ?? 0.94,
        fontFamily: boardFontFamily,
      }}
    >
      {/* Outer Neon Border Wrapper matching 45° Chamfered Silhouette */}
      <div
        className="relative p-[1.5px]"
        style={{
          clipPath: CHAMFER_CLIP,
          background: `linear-gradient(135deg, ${cyan} 0%, ${hexToRgba(cyan, 0.38)} 45%, ${hexToRgba(
            magenta,
            0.55,
          )} 100%)`,
        }}
      >
        <div
          className={`relative overflow-hidden p-4 ${
            isLiveObs
              ? "bg-[#060a16]/94"
              : "bg-[#060a16]/90 backdrop-blur-xl"
          }`}
          style={{ clipPath: CHAMFER_CLIP }}
        >
          {/* Subtle HUD Scanline Texture */}
          <div className="cyber-scanlines pointer-events-none absolute inset-0 opacity-55" />

          {/* Top Tactical Telemetry Header + Embedded Real-Time Canvas 2D Oscilloscope */}
          <div className="relative z-10 mb-3 flex items-center justify-between gap-2.5 border-b border-cyan-400/25 pb-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className="canto-mono shrink-0 border px-1.5 py-0.5 text-[9.5px] font-bold tracking-widest"
                style={{
                  borderColor: hexToRgba(cyan, 0.55),
                  backgroundColor: hexToRgba(cyan, 0.14),
                  color: cyan,
                }}
              >
                SYS.CANTO
              </span>
              {boardTitle && (
                <div
                  className="truncate font-extrabold tracking-wider text-white"
                  style={{
                    fontSize: fs(17.5 * titleFontScale),
                    lineHeight: 1.15,
                    textShadow: `0 0 12px ${hexToRgba(cyan, 0.5)}`,
                  }}
                >
                  {boardTitle}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {/* Live 32-Band Fluorescent Oscilloscope */}
              <div
                className="relative h-[26px] w-[104px] overflow-hidden border bg-black/55"
                style={{ borderColor: hexToRgba(cyan, 0.32) }}
              >
                <BoardFxCanvas
                  mode="cyber_scope"
                  primary={cyan}
                  secondary={magenta}
                  isPlaying={isPlaying}
                  animOn={animOn}
                  demoClockLoop={demoClockLoop}
                  audioRef={audioRef}
                />
              </div>
              {overlay.show_queue && (
                <span
                  className="canto-mono border px-1.5 py-0.5 font-bold"
                  style={{
                    borderColor: hexToRgba(magenta, 0.45),
                    color: magenta,
                    fontSize: fs(10.5),
                  }}
                >
                  Q:{String(queue.length).padStart(2, "0")}
                </span>
              )}
            </div>
          </div>

          {/* Scanner Reticle Hero */}
          <div className="relative z-10">
            {nowPlaying ? (
              <div
                key={nowPlaying.item.id}
                className={animOn ? "canto-cyber-glitch-in" : ""}
              >
                <div className="flex items-center gap-3.5">
                  {/* Cover Inside 4-Bracket HUD Targeting Reticle + Sweeping Laser Line */}
                  <div className="relative h-[84px] w-[84px] shrink-0 p-1">
                    {/* 4 Corner HUD Brackets */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute left-0 top-0 h-2.5 w-2.5 border-l-2 border-t-2"
                      style={{ borderColor: cyan }}
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute right-0 top-0 h-2.5 w-2.5 border-r-2 border-t-2"
                      style={{ borderColor: cyan }}
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-0 h-2.5 w-2.5 border-b-2 border-l-2"
                      style={{ borderColor: magenta }}
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 right-0 h-2.5 w-2.5 border-b-2 border-r-2"
                      style={{ borderColor: magenta }}
                    />

                    <div className="relative h-full w-full overflow-hidden border border-cyan-400/30 bg-slate-950">
                      <CoverImage
                        src={resolvedCoverUrl}
                        alt={nowPlaying.item.media.title}
                        className="h-full w-full object-cover"
                        serverPort={serverPort}
                        fallback={
                          <div className="flex h-full w-full items-center justify-center text-cyan-400/60">
                            <Music2 className="h-7 w-7" />
                          </div>
                        }
                      />
                      {/* Animated Laser Scanner Beam */}
                      {animOn && isPlaying && (
                        <div
                          aria-hidden="true"
                          className="canto-cyber-scan pointer-events-none absolute inset-x-0 h-[2px]"
                          style={{
                            background: `linear-gradient(90deg, transparent, ${cyan}, #ffffff, ${cyan}, transparent)`,
                            boxShadow: `0 0 10px ${cyan}`,
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {/* Tactical Metadata Readout + 24-Cell Segmented LED Progress Bar */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {badge && (
                        <span
                          className="canto-mono shrink-0 border px-1.5 py-[1px] font-semibold"
                          style={{
                            borderColor: hexToRgba(cyan, 0.45),
                            backgroundColor: hexToRgba(cyan, 0.12),
                            color: "#cffafe",
                            fontSize: fs(10),
                          }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {nowPlaying.effective_mode === "video_stage" && (
                        <span
                          className="canto-mono inline-flex shrink-0 items-center gap-1 border border-fuchsia-400/50 bg-fuchsia-500/20 px-1.5 py-[1px] text-fuchsia-200"
                          style={{ fontSize: fs(10) }}
                        >
                          <Film className="h-3 w-3" /> VIDEO_CH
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
                            className="canto-mono shrink-0 border px-1.5 py-[1px] font-bold"
                            style={{
                              borderColor: hexToRgba(magenta, 0.65),
                              backgroundColor: hexToRgba(magenta, 0.2),
                              color: "#fdf2f8",
                              fontSize: fs(10),
                            }}
                          >
                            {prio.label}
                          </span>
                        );
                      })()}
                      {overlay.show_requester && requesterName && (
                        <span
                          className="canto-mono truncate text-cyan-200/80"
                          style={{ fontSize: fs(11) }}
                        >
                          REQ://{requesterName}
                        </span>
                      )}
                    </div>

                    <div
                      className="mt-1 truncate font-black tracking-wide text-white"
                      style={{
                        fontSize: fs(18.5),
                        lineHeight: 1.24,
                        textShadow: `0 0 10px ${hexToRgba(cyan, 0.3)}`,
                      }}
                    >
                      {nowPlaying.item.media.title}
                    </div>
                    <div
                      className="canto-mono truncate text-slate-300/80"
                      style={{ fontSize: fs(12.5) }}
                    >
                      ARTIST // {nowPlaying.item.media.artist || "UNKNOWN"}
                    </div>

                    {/* 24-Cell Segmented LED Progress Matrix */}
                    <div className="mt-2.5 flex items-center gap-2">
                      <div className="grid flex-1 gap-[2px]"
                        style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
                        {Array.from({ length: LED_CELLS }, (_, idx) => {
                          const lit = idx < litCells;
                          const isHead = idx === Math.max(0, litCells - 1) && litCells > 0;
                          return (
                            <span
                              key={idx}
                              className="h-[6px] transition-colors duration-150"
                              style={{
                                backgroundColor: isHead
                                  ? "#ffffff"
                                  : lit
                                  ? idx > LED_CELLS * 0.72
                                    ? magenta
                                    : cyan
                                  : "rgba(148, 163, 184, 0.16)",
                                boxShadow: isHead
                                  ? `0 0 8px ${cyan}`
                                  : lit
                                  ? `0 0 4px ${hexToRgba(cyan, 0.45)}`
                                  : undefined,
                              }}
                            />
                          );
                        })}
                      </div>
                      <span
                        className="canto-mono shrink-0 text-cyan-200/90"
                        style={{ fontSize: fs(11) }}
                      >
                        {formatTime(nowPlaying.position_secs)}/{formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Optional HUD Embedded Lyric Channel */}
                {hasLyrics && nowPlaying.lyric_now && (
                  <div
                    className="mt-3 border bg-black/50 px-3 py-1.5"
                    style={{ borderColor: hexToRgba(cyan, 0.3) }}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="canto-mono shrink-0 text-[10px] font-bold"
                        style={{ color: magenta }}
                      >
                        LYRIC›
                      </span>
                      <span
                        className="min-w-0 flex-1 truncate font-bold text-white"
                        style={{
                          fontSize: fs(15),
                          textShadow: `0 0 10px ${hexToRgba(cyan, 0.5)}`,
                        }}
                      >
                        {nowPlaying.lyric_now.now.text || "[ INSTRUMENTAL ]"}
                      </span>
                    </div>
                    {overlay.show_translation &&
                      nowPlaying.lyric_now.now.text.trim() &&
                      nowPlaying.lyric_trans?.text && (
                        <div
                          className="mt-0.5 truncate pl-12 text-cyan-100/75"
                          style={{ fontSize: fs(12) }}
                        >
                          {nowPlaying.lyric_trans.text}
                        </div>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-3 py-2">
                <div
                  className="flex h-14 w-14 items-center justify-center border bg-black/45"
                  style={{ borderColor: hexToRgba(cyan, 0.4) }}
                >
                  <Music2 className="h-6 w-6" style={{ color: cyan }} />
                </div>
                <div>
                  <div className="canto-mono font-bold text-white" style={{ fontSize: fs(16) }}>
                    SIGNAL_IDLE // 等待指令接入
                  </div>
                  <div className="canto-mono mt-0.5 text-cyan-200/70" style={{ fontSize: fs(12) }}>
                    INPUT: 点歌 &lt;歌名&gt; | 点视频 &lt;BV号&gt;
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Hex-Indexed Data-Matrix Queue */}
          {overlay.show_queue && (
            <div className="relative z-10 mt-3 border-t border-cyan-400/22 pt-2.5">
              <div
                className="canto-mono mb-1.5 flex items-center justify-between text-cyan-200/75"
                style={{ fontSize: fs(10.5) }}
              >
                <span>QUEUE_MATRIX // 待播数据栈</span>
                <span>{queue.length} ENTRIES</span>
              </div>
              {queue.length === 0 ? (
                <div
                  className="canto-mono border border-dashed border-cyan-400/25 py-2 text-center text-cyan-200/60"
                  style={{ fontSize: fs(11.5) }}
                >
                  [ BUFFER EMPTY · 等待弹幕写入 ]
                </div>
              ) : (
                <BoardQueueScroller
                  queue={queue}
                  maxVisible={maxVisible}
                  autoScroll={queueAutoScroll}
                  estRowPx={estRowPx}
                  gapClassName="gap-1"
                  renderRow={renderMatrixRow}
                />
              )}
            </div>
          )}

          {/* Terminal Prompt Command Marquee with Blinking Block Cursor */}
          {showMarquee && marqueeText && (
            <BoardMarqueeStrip
              text={marqueeText}
              speedSecs={marqueeSpeed}
              fontSizePx={marqueeFontSize}
              className="canto-mono relative z-10 mt-3 border bg-black/60 px-2.5 py-1.5 text-cyan-100/90"
              style={{ borderColor: hexToRgba(cyan, 0.28) }}
              prefix={
                <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-bold">
                  <span style={{ color: cyan }}>&gt;</span>
                  <span
                    className="canto-cursor-blink inline-block h-3 w-1.5"
                    style={{ backgroundColor: magenta }}
                  />
                </span>
              }
            />
          )}
        </div>
      </div>
    </div>
  );
};
