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

/**
 * 04. 星轨声景台 · Orbital Kinetic (`theme === "firefly"`)
 * Signature Canto sculptural soundstage board:
 * - Full-canvas HiDPI Canvas 2D orbital stardust & beat-triggered radial ripples behind cover
 * - Broadcast crosshair telemetry header (`CH-01 // LIVE`) + sculptural asymmetric monolith hero
 * - Star-cursor progress filament (`01:34 ━━━━✦━━━━ 04:21`)
 * - Vertical luminous timeline spine queue (`◉ → ○ → ○`) with comet-tail VIP priority highlights
 */
export const BoardOrbital: React.FC<SongBoardProps> = ({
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
  demoClockLoop,
  serverPort,
  audioRef,
}) => {
  const isPlaying = status === "playing";
  const primaryGlow = coverAmbientEnabled && coverPalette ? coverPalette.primary : accent;
  const secondaryGlow =
    coverAmbientEnabled && coverPalette ? coverPalette.secondary : "#63c7ff";
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(14 * fontScale * 1.55 + 24);

  const renderTimelineRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny);
    const hasComet = isNext || Boolean(prio);

    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`relative flex items-center gap-3 py-1.5 pl-6 pr-2.5 ${
          animOn ? "canto-board-stagger" : ""
        }`}
        style={{
          fontSize: fs(13.5),
          animationDelay: `${Math.min(rankIdx, 6) * 45}ms`,
          borderRadius: "10px",
          background: hasComet
            ? `linear-gradient(90deg, ${hexToRgba(
                prio ? "#f472b6" : primaryGlow,
                isNext ? 0.16 : 0.13,
              )} 0%, rgba(255,255,255,0.02) 72%, transparent 100%)`
            : undefined,
        }}
      >
        {/* Vertical Luminous Timeline Spine Segment */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-[10px] top-0 w-px"
          style={{
            background: `linear-gradient(180deg, ${hexToRgba(primaryGlow, 0.35)}, ${hexToRgba(
              secondaryGlow,
              0.15,
            )})`,
          }}
        />

        {/* Node Orb (`◉` for NEXT, `○` for queued) */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-[5.5px] top-1/2 flex h-[10px] w-[10px] -translate-y-1/2 items-center justify-center rounded-full border"
          style={{
            borderColor: isNext ? primaryGlow : hexToRgba(primaryGlow, 0.45),
            backgroundColor: isNext ? hexToRgba(primaryGlow, 0.25) : "#0a0e1a",
            boxShadow: isNext ? `0 0 10px ${primaryGlow}` : undefined,
          }}
        >
          {isNext && (
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "#ffffff" }}
            />
          )}
        </span>

        <span
          className="canto-mono w-5 shrink-0 font-bold"
          style={{
            color: isNext ? primaryGlow : "#64748b",
            fontSize: fs(11.5),
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>

        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0 text-sky-400" />
        )}

        {prio && (
          <span
            className={`shrink-0 rounded-full border px-1.5 py-0.5 font-semibold ${prio.className}`}
            style={{ fontSize: fs(9.5) }}
          >
            {prio.shortLabel}
          </span>
        )}

        <span
          className={`min-w-0 flex-1 truncate ${
            isNext ? "font-semibold text-white" : "font-medium text-slate-200/85"
          }`}
        >
          {item.media.title}
        </span>

        {overlay.show_requester && item.requester.name.trim() && (
          <span
            className="ml-auto max-w-[106px] shrink-0 truncate text-slate-400"
            style={{ fontSize: fs(11.5) }}
          >
            {item.requester.name}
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
        opacity: overlay.opacity ?? 0.93,
        fontFamily: boardFontFamily,
      }}
    >
      <div
        className={`relative overflow-hidden border p-4.5 transition-all duration-500 ${
          isLiveObs
            ? "bg-gradient-to-b from-[#0b0e1b]/92 via-[#090c17]/94 to-[#070a13]/95"
            : "bg-gradient-to-b from-[#0c101e]/88 via-[#090c18]/90 to-[#070a14]/92 backdrop-blur-xl"
        }`}
        style={{
          borderRadius: radius,
          borderColor: hexToRgba(primaryGlow, 0.3),
          boxShadow: isLiveObs
            ? `inset 0 1px 0 rgba(255,255,255,0.1)`
            : `0 18px 46px -14px rgba(0,0,0,0.72), inset 0 1px 0 rgba(255,255,255,0.1)`,
        }}
      >
        {/* Canvas 2D Real-Time Orbital Stardust & Beat Radial Ripples */}
        <BoardFxCanvas
          mode="orbital"
          primary={primaryGlow}
          secondary={secondaryGlow}
          isPlaying={isPlaying}
          animOn={animOn}
          demoClockLoop={demoClockLoop}
          audioRef={audioRef}
        />

        {/* Soft Ambient Nebula Wash */}
        {coverAmbientEnabled && coverPalette && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-14 -top-14 h-52 w-52 rounded-full opacity-20 blur-3xl transition-colors duration-700"
            style={{ backgroundColor: coverPalette.secondary }}
          />
        )}

        {/* Broadcast Crosshair Header (hidden only if user blanks boardTitle, keeping compact live pill) */}
        {boardTitle && (
          <div className="relative z-10 mb-3.5 flex items-center justify-between gap-2 border-b border-white/10 pb-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="canto-mono text-[10px] tracking-[0.2em] text-slate-400">
                + CH-01
              </span>
              <span className="h-3 w-px bg-white/15" />
              <span
                className="truncate font-extrabold tracking-wide"
                style={{
                  color: primaryGlow,
                  fontSize: fs(20 * titleFontScale),
                  lineHeight: 1.18,
                  textShadow: `0 0 18px ${hexToRgba(primaryGlow, 0.35)}`,
                }}
              >
                {boardTitle}
              </span>
            </div>
            <span className="canto-mono inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-2 py-0.5 text-[10px] tracking-widest text-slate-300">
              <span
                className={`h-1.5 w-1.5 rounded-full ${isPlaying && animOn ? "animate-pulse" : ""}`}
                style={{
                  backgroundColor: isPlaying ? primaryGlow : "#64748b",
                  boxShadow: isPlaying ? `0 0 8px ${primaryGlow}` : undefined,
                }}
              />
              {isPlaying ? "ORBIT LIVE" : "STANDBY"}
            </span>
          </div>
        )}

        {/* Asymmetric Floating Monolith Hero */}
        <div className="relative z-10">
          {nowPlaying ? (
            <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
              <div className="flex items-center gap-4">
                {/* Orbital Monolith Cover with Corner Frame Crosshairs */}
                <div className="relative h-[86px] w-[86px] shrink-0">
                  {/* Subtle glowing orbital ring around monolith */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-1.5 rounded-2xl border opacity-45"
                    style={{
                      borderColor: hexToRgba(primaryGlow, 0.48),
                    }}
                  />
                  <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/20 bg-slate-900 shadow-lg">
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-slate-400">
                          <Music2 className="h-8 w-8" />
                        </div>
                      }
                    />
                  </div>
                </div>

                {/* High-Tension Sculptural Typography */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {badge && (
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 font-medium ${badge.color}`}
                        style={{ fontSize: fs(10.5) }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {nowPlaying.effective_mode === "video_stage" && (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-sky-400/40 bg-sky-500/20 px-1.5 py-0.5 font-medium text-sky-200"
                        style={{ fontSize: fs(10.5) }}
                      >
                        <Film className="h-3 w-3" /> 独立视频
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
                          className={`shrink-0 rounded border px-1.5 py-0.5 ${prio.className}`}
                          style={{ fontSize: fs(10.5) }}
                        >
                          {prio.label}
                        </span>
                      );
                    })()}
                    {overlay.show_requester && requesterName && (
                      <span className="truncate text-slate-300/85" style={{ fontSize: fs(11.5) }}>
                        点播 · {requesterName}
                      </span>
                    )}
                  </div>

                  <div
                    className="mt-1 truncate font-extrabold tracking-tight text-white"
                    style={{ fontSize: fs(19.5), lineHeight: 1.25 }}
                  >
                    {nowPlaying.item.media.title}
                  </div>
                  <div className="truncate text-slate-300/80" style={{ fontSize: fs(13.5) }}>
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </div>

                  {/* Star-Cursor Orbital Progress Filament */}
                  <div className="mt-2.5 flex items-center gap-2">
                    <span
                      className="canto-mono shrink-0 text-slate-400"
                      style={{ fontSize: fs(11) }}
                    >
                      {formatTime(nowPlaying.position_secs)}
                    </span>
                    <div className="relative h-[3px] flex-1 rounded-full bg-white/14">
                      <div
                        className="relative h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundImage: `linear-gradient(90deg, ${secondaryGlow}, ${primaryGlow})`,
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="absolute -right-1.5 top-1/2 -translate-y-1/2 text-[10px] leading-none text-white"
                          style={{
                            textShadow: `0 0 8px ${primaryGlow}`,
                          }}
                        >
                          ✦
                        </span>
                      </div>
                    </div>
                    <span
                      className="canto-mono shrink-0 text-slate-400"
                      style={{ fontSize: fs(11) }}
                    >
                      {formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Optional Sculptural Embedded Lyrics Block */}
              {hasLyrics && nowPlaying.lyric_now && (
                <div
                  className="mt-3.5 rounded-r-xl border-l-2 bg-white/[0.04] px-3.5 py-2"
                  style={{ borderLeftColor: primaryGlow }}
                >
                  <div
                    className="truncate font-bold tracking-wide"
                    style={{
                      color: "#ffffff",
                      fontSize: fs(16),
                      textShadow: `0 0 14px ${hexToRgba(primaryGlow, 0.55)}`,
                    }}
                  >
                    {nowPlaying.lyric_now.now.text || "♪ 间奏中 ♪"}
                  </div>
                  {overlay.show_translation &&
                    nowPlaying.lyric_now.now.text.trim() &&
                    nowPlaying.lyric_trans?.text && (
                      <div
                        className="mt-0.5 truncate text-slate-300/85"
                        style={{ fontSize: fs(12.5) }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                  {nowPlaying.lyric_now.next[0]?.text && (
                    <div
                      className="mt-0.5 truncate text-slate-400/80"
                      style={{ fontSize: fs(11.5) }}
                    >
                      ↳ {nowPlaying.lyric_now.next[0].text}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3.5 py-2">
              <div
                className="flex h-16 w-16 items-center justify-center rounded-xl border bg-white/[0.04]"
                style={{ borderColor: hexToRgba(primaryGlow, 0.35) }}
              >
                <Music2 className="h-7 w-7" style={{ color: primaryGlow }} />
              </div>
              <div>
                <div className="font-bold text-white" style={{ fontSize: fs(17) }}>
                  星轨舞台待命中...
                </div>
                <div className="mt-0.5 text-slate-400" style={{ fontSize: fs(12.5) }}>
                  发送「点歌 歌名」或「点视频 BV号」点亮舞台
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Depth-Cascade Luminous Timeline Queue */}
        {overlay.show_queue && (
          <div className="relative z-10 mt-3.5 border-t border-white/10 pt-2.5">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between text-slate-400"
              style={{ fontSize: fs(11) }}
            >
              <span>ORBIT QUEUE // 待播星轨</span>
              <span style={{ color: primaryGlow }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center text-slate-400" style={{ fontSize: fs(12.5) }}>
                星轨虚位以待 · 发弹幕点一首吧 ✦
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                gapClassName="gap-1"
                renderRow={renderTimelineRow}
              />
            )}
          </div>
        )}

        {/* Starlight Command Marquee */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="relative z-10 mt-3 rounded-lg border border-white/10 bg-black/35 px-3 py-1.5 text-slate-200/90"
            prefix={
              <span className="shrink-0 text-xs" style={{ color: primaryGlow }}>
                ✦
              </span>
            }
          />
        )}
      </div>
    </div>
  );
};
