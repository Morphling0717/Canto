import React from "react";
import { Film, Music2, Sparkles } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { MiniSpectrumBars } from "../SpectrumStage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * 01. 晨雾琉璃 · Glass Atelier (`theme === "glass"`)
 * Upgraded flagship optical frosted-glass bento architecture:
 * - Layered specular optical glass frame with 1px top-left refraction rim & periodic light-sheen sweep
 * - Full-bleed softened cover refraction glow inside glass shell (CEF/OBS alpha-clean)
 * - Liquid-glass progress track with luminous refraction droplet tip
 * - Depth-stepped floating frosted queue slats (Row #01 bright focus halo)
 */
export const BoardGlass: React.FC<SongBoardProps> = ({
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
  const primaryGlow = coverAmbientEnabled && coverPalette ? coverPalette.primary : accent;
  const secondaryGlow =
    coverAmbientEnabled && coverPalette ? coverPalette.secondary : "#94a3b8";
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(14 * fontScale * 1.55 + 24);

  const renderQueueRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-3 py-2 transition-colors ${
          animOn ? "canto-board-stagger" : ""
        }`}
        style={{
          fontSize: fs(13.5),
          animationDelay: `${Math.min(rankIdx, 6) * 45}ms`,
          backgroundColor: isNext ? "rgba(255, 255, 255, 0.11)" : "rgba(255, 255, 255, 0.055)",
          borderColor: isNext ? hexToRgba(primaryGlow, 0.36) : "rgba(255, 255, 255, 0.09)",
          boxShadow: isNext ? "inset 0 1px 0 rgba(255,255,255,0.22)" : undefined,
        }}
      >
        {isNext && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-1.5 left-1 w-[3px] rounded-full"
            style={{
              backgroundColor: primaryGlow,
              boxShadow: `0 0 8px ${hexToRgba(primaryGlow, 0.75)}`,
            }}
          />
        )}
        <span
          className={`shrink-0 font-mono font-bold tabular-nums ${isNext ? "pl-1.5" : ""}`}
          style={{
            color: isNext ? primaryGlow : "rgba(226, 232, 240, 0.6)",
            fontSize: fs(12),
            minWidth: "24px",
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0 text-sky-300" />
        )}
        {prio && (
          <span
            className={`shrink-0 rounded-full border px-1.5 py-0.5 font-medium ${prio.className}`}
            style={{ fontSize: fs(10) }}
          >
            {prio.shortLabel}
          </span>
        )}
        <span
          className={`min-w-0 flex-1 truncate ${
            isNext ? "font-semibold text-white" : "font-medium text-slate-100/90"
          }`}
        >
          {item.media.title}
        </span>
        {overlay.show_requester && item.requester.name.trim() && (
          <span
            className="ml-auto max-w-[110px] shrink-0 truncate rounded-full bg-white/[0.06] px-2 py-0.5 text-slate-200/80"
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
      className="relative select-none text-slate-100"
      style={{
        width: `${cardWidth}px`,
        opacity: overlay.opacity ?? 0.92,
        fontFamily: boardFontFamily,
      }}
    >
      <div
        className={`relative overflow-hidden border p-4 transition-all duration-500 ${
          isLiveObs
            ? "bg-gradient-to-br from-[#121826]/78 via-[#0e1420]/74 to-[#101522]/80"
            : "bg-gradient-to-br from-[#131a29]/66 via-[#0f1522]/60 to-[#111726]/68 backdrop-blur-2xl"
        }`}
        style={{
          borderRadius: radius,
          borderColor: "rgba(255, 255, 255, 0.24)",
          boxShadow: isLiveObs
            ? `inset 0 1px 0 rgba(255,255,255,0.32), inset 1px 0 0 rgba(255,255,255,0.14)`
            : `0 16px 44px -14px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.32), inset 1px 0 0 rgba(255,255,255,0.14)`,
        }}
      >
        {/* Optical cover refraction layer clipped cleanly inside glass shell */}
        {coverAmbientEnabled && coverPalette && (
          <>
            <div
              className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full opacity-30 blur-3xl transition-colors duration-700"
              style={{ backgroundColor: coverPalette.primary }}
            />
            <div
              className="pointer-events-none absolute -bottom-20 -right-14 h-52 w-52 rounded-full opacity-22 blur-3xl transition-colors duration-700"
              style={{ backgroundColor: coverPalette.secondary }}
            />
          </>
        )}

        {/* Top-left subtle specular frost gradient */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(135deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.03) 34%, transparent 62%)",
          }}
        />

        {/* Periodic diagonal optical glass light-sheen sweep */}
        {animOn && (
          <div
            aria-hidden="true"
            className="canto-glass-sheen pointer-events-none absolute inset-y-0 -left-1/2 w-1/2"
            style={{
              background:
                "linear-gradient(105deg, transparent 20%, rgba(255,255,255,0.11) 50%, transparent 80%)",
            }}
          />
        )}

        {/* Header Strip (hidden if user blanks boardTitle) */}
        {boardTitle && (
          <div className="relative mb-3 flex items-center justify-between gap-3 border-b border-white/15 pb-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0" style={{ color: primaryGlow }} />
              <div
                className="truncate font-bold tracking-wide text-white"
                style={{
                  fontSize: fs(20 * titleFontScale),
                  lineHeight: 1.2,
                  textShadow: `0 1px 12px ${hexToRgba(primaryGlow, 0.35)}`,
                }}
              >
                {boardTitle}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {isPlaying && animOn && (
                <div className="rounded-full border border-white/15 bg-white/[0.07] px-2 py-1">
                  <MiniSpectrumBars
                    accent={primaryGlow}
                    isPlaying={isPlaying}
                    isLiveObs={isLiveObs}
                    serverPort={serverPort}
                    stageSource={stageSource}
                  />
                </div>
              )}
              {overlay.show_queue && (
                <span
                  className="canto-mono rounded-full border border-white/18 bg-white/[0.08] px-2.5 py-0.5 font-semibold text-white/90"
                  style={{ fontSize: fs(11) }}
                >
                  {queue.length} 首
                </span>
              )}
            </div>
          </div>
        )}

        {/* Inner Optical Bento Hero Card */}
        <div
          className="relative overflow-hidden rounded-2xl border border-white/16 bg-white/[0.065] p-3.5"
          style={{
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.22)",
          }}
        >
          {nowPlaying ? (
            <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
              <div className="flex items-center gap-3.5">
                {/* Framed Optical Cover Jewel */}
                <div className="relative h-[78px] w-[78px] shrink-0">
                  {animOn && isPlaying && (
                    <div
                      aria-hidden="true"
                      className="animate-stage-breathe pointer-events-none absolute -inset-1 rounded-[18px] opacity-55 blur-md"
                      style={{
                        background: `linear-gradient(135deg, ${primaryGlow}, ${secondaryGlow})`,
                      }}
                    />
                  )}
                  <div className="relative h-full w-full overflow-hidden rounded-2xl border border-white/28 bg-slate-900/80 shadow-inner">
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-white/60">
                          <Music2 className="h-8 w-8" />
                        </div>
                      }
                    />
                  </div>
                </div>

                {/* Metadata Stack */}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {badge && (
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 font-medium ${badge.color}`}
                        style={{ fontSize: fs(10.5) }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {nowPlaying.effective_mode === "video_stage" && (
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-300/40 bg-sky-400/20 px-2 py-0.5 font-medium text-sky-100"
                        style={{ fontSize: fs(10.5) }}
                      >
                        <Film className="h-3 w-3" /> 视频源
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
                          className={`shrink-0 rounded-full border px-2 py-0.5 ${prio.className}`}
                          style={{ fontSize: fs(10.5) }}
                        >
                          {prio.label}
                        </span>
                      );
                    })()}
                    {overlay.show_requester && requesterName && (
                      <span
                        className="truncate text-slate-200/85"
                        style={{ fontSize: fs(11.5) }}
                      >
                        · {requesterName}
                      </span>
                    )}
                  </div>
                  <div
                    className="mt-1 truncate font-bold tracking-tight text-white"
                    style={{ fontSize: fs(18.5), lineHeight: 1.28 }}
                  >
                    {nowPlaying.item.media.title}
                  </div>
                  <div className="truncate text-slate-200/78" style={{ fontSize: fs(13) }}>
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </div>
                </div>
              </div>

              {/* Liquid Glass Progress Track + Luminous Droplet Tip */}
              <div className="mt-3 flex items-center gap-2.5">
                <span
                  className="canto-mono shrink-0 text-slate-200/80"
                  style={{ fontSize: fs(11.5) }}
                >
                  {formatTime(nowPlaying.position_secs)}
                </span>
                <div className="relative h-[6px] flex-1 rounded-full bg-white/16">
                  <div
                    className="relative h-full rounded-full transition-[width] duration-300"
                    style={{
                      width: `${pct}%`,
                      backgroundImage: `linear-gradient(90deg, ${hexToRgba(primaryGlow, 0.78)}, #ffffff)`,
                    }}
                  >
                    <span
                      className="absolute -right-1 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-white"
                      style={{
                        boxShadow: `0 0 10px ${primaryGlow}, 0 0 4px #ffffff`,
                      }}
                    />
                  </div>
                </div>
                <span
                  className="canto-mono shrink-0 text-slate-300/75"
                  style={{ fontSize: fs(11.5) }}
                >
                  {formatTime(nowPlaying.duration_secs)}
                </span>
              </div>

              {/* Embedded Optical Frosted Lyric Pill (gracefully collapses when disabled) */}
              {hasLyrics && nowPlaying.lyric_now && (
                <div className="mt-3 rounded-xl border border-white/14 bg-black/22 px-3.5 py-2 text-center">
                  <div
                    className="truncate font-semibold tracking-wide text-white"
                    style={{
                      fontSize: fs(15.5),
                      textShadow: `0 0 14px ${hexToRgba(primaryGlow, 0.55)}`,
                    }}
                  >
                    {nowPlaying.lyric_now.now.text || "♪ 间奏中 ♪"}
                  </div>
                  {overlay.show_translation &&
                    nowPlaying.lyric_now.now.text.trim() &&
                    nowPlaying.lyric_trans?.text && (
                      <div
                        className="mt-0.5 truncate text-slate-200/80"
                        style={{ fontSize: fs(12.5) }}
                      >
                        {nowPlaying.lyric_trans.text}
                      </div>
                    )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3.5 py-1.5 text-slate-200">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-white/10">
                <Music2 className="h-6 w-6 text-white/80" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-white" style={{ fontSize: fs(16.5) }}>
                  等待弹幕点歌中...
                </div>
                <div className="mt-0.5 text-slate-300/80" style={{ fontSize: fs(12.5) }}>
                  发送「点歌 歌名」或「点视频 BV号」即刻上屏
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Depth-Stepped Floating Frosted Queue Slats */}
        {overlay.show_queue && (
          <div className="relative mt-3">
            <div
              className="mb-1.5 flex items-center justify-between px-0.5 text-slate-200/80"
              style={{ fontSize: fs(12) }}
            >
              <span className="font-medium tracking-wide">
                UP NEXT · 待播序列
                {queueAutoScroll && queue.length > maxVisible ? " · 巡航" : ""}
              </span>
              <span className="canto-mono opacity-80">{queue.length} 项</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="rounded-xl border border-dashed border-white/15 bg-white/[0.03] py-2.5 text-center text-slate-300/75"
                style={{ fontSize: fs(12.5) }}
              >
                队列空空如也，发弹幕点一首吧 ♪
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                renderRow={renderQueueRow}
              />
            )}
          </div>
        )}

        {/* Frosted Bottom Command Marquee */}
        {showMarquee && marqueeText && (
          <BoardMarqueeStrip
            text={marqueeText}
            speedSecs={marqueeSpeed}
            fontSizePx={marqueeFontSize}
            className="mt-3 rounded-xl border border-white/14 bg-white/[0.06] px-3 py-1.5 text-slate-100/90"
            prefix={
              <span
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-slate-950"
                style={{ backgroundColor: primaryGlow }}
              >
                CMD
              </span>
            }
          />
        )}
      </div>
    </div>
  );
};
