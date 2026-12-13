import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../types";
import { BoardFxCanvas } from "./BoardFxCanvas";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  formatClassicalRank,
  hexToRgba,
  type SongBoardProps,
} from "./boardTypes";

/**
 * 06. 宣纸花笺 · Ink & Blossom (`theme === "sakura"`)
 * East-Asian editorial scroll & poetry playbill architecture:
 * - Left vertical-rl serif calligraphy masthead column + handcrafted vermilion seal stamp
 * - Right Moon-Gate (`月洞窗`) circular gold-filigree cover + brushed ink-wash progress line
 * - Optional `「 ... 」` poem-couplet serif lyrics (gracefully collapses when OFF)
 * - Classical Chinese numeral (`壹 贰 叁`) dotted-leader songbill (`曲名 ······ 点歌人`)
 * - HiDPI Canvas 2D 3D-tumbling Sakura petals + warm gold ink flecks
 */
export const BoardInkBlossom: React.FC<SongBoardProps> = ({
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
  const blossom = accent || "#f472b6";
  const gold = "#f6c977";
  const sealRed = "#d9465f";
  const washGlow = coverAmbientEnabled && coverPalette ? coverPalette.primary : blossom;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(13.5 * fontScale * 1.55 + 18);
  const serifStack = boardFontFamily || "var(--canto-font-serif)";

  const renderPlaybillRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className="flex items-center gap-1.5 rounded-lg px-2 py-1"
        style={{
          fontSize: fs(13.5),
          backgroundColor: isNext ? hexToRgba(blossom, 0.13) : "transparent",
        }}
      >
        <span
          className="shrink-0 font-semibold"
          style={{
            fontFamily: serifStack,
            color: isNext ? gold : hexToRgba(blossom, 0.78),
            fontSize: fs(12),
          }}
        >
          〔{formatClassicalRank(rankIdx)}〕
        </span>

        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0 text-rose-300" />
        )}

        {prio && (
          <span
            className="shrink-0 rounded-sm border px-1 py-0 text-[9.5px] font-semibold text-[#fff5f6]"
            style={{
              borderColor: hexToRgba(gold, 0.55),
              backgroundColor: hexToRgba(sealRed, 0.78),
            }}
          >
            {prio.shortLabel}
          </span>
        )}

        <span
          className={`max-w-[56%] shrink truncate ${
            isNext ? "font-bold text-[#fff8f4]" : "font-medium text-[#f1e4e6]/90"
          }`}
          style={{ fontFamily: serifStack }}
        >
          {item.media.title}
        </span>

        {/* Classical Dotted Leader Line */}
        <span
          aria-hidden="true"
          className="mx-1.5 min-w-[16px] flex-1 translate-y-[1px] border-b border-dotted border-rose-200/40"
        />

        {overlay.show_requester && item.requester.name.trim() && (
          <span
            className="max-w-[96px] shrink-0 truncate text-[#d8bcc4]"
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
      className="relative select-none text-[#fbf2f3]"
      style={{
        width: `${cardWidth}px`,
        opacity: overlay.opacity ?? 0.94,
        fontFamily: boardFontFamily,
      }}
    >
      <div
        className={`relative overflow-hidden border transition-all duration-500 ${
          isLiveObs
            ? "bg-gradient-to-br from-[#23141f]/93 via-[#1a101a]/94 to-[#140d17]/95"
            : "bg-gradient-to-br from-[#241520]/88 via-[#1b111b]/90 to-[#150e18]/92 backdrop-blur-xl"
        }`}
        style={{
          borderRadius: radius,
          borderColor: hexToRgba(blossom, 0.34),
          boxShadow: isLiveObs
            ? `inset 0 1px 0 rgba(255,228,236,0.16)`
            : `0 18px 46px -14px rgba(0,0,0,0.68), inset 0 1px 0 rgba(255,228,236,0.16)`,
        }}
      >
        {/* Subtle Washi Ink-Wash Watercolor Bloom */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full opacity-22 blur-3xl transition-colors duration-700"
          style={{ backgroundColor: washGlow }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 left-12 h-44 w-44 rounded-full opacity-16 blur-3xl"
          style={{ backgroundColor: gold }}
        />

        {/* Canvas 2D 3D-Tumbling Sakura Petals & Warm Gold Ink Flecks */}
        <BoardFxCanvas
          mode="sakura_petals"
          primary={blossom}
          secondary={gold}
          isPlaying={isPlaying}
          animOn={animOn}
          demoClockLoop={demoClockLoop}
          audioRef={audioRef}
        />

        {/* Two-Zone Asymmetric Editorial Composition */}
        <div className="relative z-10 flex items-stretch">
          {/* LEFT VERTICAL SPINE: Vermilion Seal Stamp + vertical-rl Calligraphy Title */}
          <div className="relative flex w-[54px] shrink-0 flex-col items-center justify-between bg-black/22 px-2 py-4">
            {/* Handcrafted Vermilion Seal (`歌匣`) */}
            <div
              className="flex h-8 w-8 shrink-0 flex-col items-center justify-center rounded-[5px] border text-[10px] font-bold leading-none shadow-sm"
              style={{
                backgroundColor: sealRed,
                borderColor: hexToRgba(gold, 0.65),
                color: "#fff7ed",
                fontFamily: serifStack,
              }}
              aria-hidden="true"
            >
              <span>歌</span>
              <span>匣</span>
            </div>

            {/* Vertical-RL Serif Calligraphy Masthead */}
            <div
              className="my-2 max-h-[210px] overflow-hidden text-center font-bold tracking-[0.22em]"
              style={{
                writingMode: "vertical-rl",
                fontFamily: serifStack,
                fontSize: fs(14.5 * Math.min(1.25, titleFontScale)),
                color: boardTitle ? "#fde9ee" : "rgba(246, 201, 119, 0.55)",
                textShadow: `0 0 12px ${hexToRgba(blossom, 0.35)}`,
              }}
            >
              {boardTitle || "曲目花笺"}
            </div>

            {/* Bottom Queue Count Seal */}
            <div className="flex flex-col items-center gap-1">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor: isPlaying ? gold : hexToRgba(blossom, 0.45),
                  boxShadow: isPlaying ? `0 0 8px ${gold}` : undefined,
                }}
              />
              {overlay.show_queue && (
                <span
                  className="canto-mono text-[9.5px] font-semibold"
                  style={{ color: hexToRgba(gold, 0.85) }}
                >
                  {String(queue.length).padStart(2, "0")}
                </span>
              )}
            </div>

            {/* Brushed Vertical Gold Hairline Divider */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-3 right-0 w-px"
              style={{
                background: `linear-gradient(180deg, transparent, ${hexToRgba(
                  gold,
                  0.48,
                )} 25%, ${hexToRgba(blossom, 0.4)} 75%, transparent)`,
              }}
            />
          </div>

          {/* RIGHT POETRY & SONGBILL STAGE */}
          <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
            {/* Hero: Moon-Gate Circular Cover + Serif Metadata + Brushed Ink Progress */}
            {nowPlaying ? (
              <div key={nowPlaying.item.id} className={animOn ? "animate-track-enter" : ""}>
                <div className="flex items-center gap-3.5">
                  {/* Moon-Gate (`月洞窗`) Gold-Filigree Circular Cover */}
                  <div
                    className="relative h-[80px] w-[80px] shrink-0 rounded-full p-[2.5px]"
                    style={{
                      background: `conic-gradient(from 40deg, ${gold}, ${blossom}, ${hexToRgba(
                        gold,
                        0.4,
                      )}, ${blossom}, ${gold})`,
                    }}
                  >
                    <div className="h-full w-full overflow-hidden rounded-full border-2 border-[#1b111b] bg-[#170e18]">
                      <CoverImage
                        src={resolvedCoverUrl}
                        alt={nowPlaying.item.media.title}
                        className="h-full w-full object-cover"
                        serverPort={serverPort}
                        fallback={
                          <div className="flex h-full w-full items-center justify-center text-rose-200/60">
                            <Music2 className="h-7 w-7" />
                          </div>
                        }
                      />
                    </div>
                  </div>

                  {/* Editorial Serif Track Details */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {badge && (
                        <span
                          className={`shrink-0 rounded-full border px-2 py-[1px] font-medium ${badge.color}`}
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
                            className="shrink-0 rounded-sm border px-1.5 py-[1px] font-semibold text-[#fff5f6]"
                            style={{
                              borderColor: hexToRgba(gold, 0.55),
                              backgroundColor: hexToRgba(sealRed, 0.78),
                              fontSize: fs(10),
                            }}
                          >
                            {prio.label}
                          </span>
                        );
                      })()}
                      {overlay.show_requester && requesterName && (
                        <span className="truncate text-[#debcc7]" style={{ fontSize: fs(11.5) }}>
                          点赠 · {requesterName}
                        </span>
                      )}
                    </div>

                    <div
                      className="mt-1 truncate font-bold tracking-wide text-[#fff8f5]"
                      style={{
                        fontFamily: serifStack,
                        fontSize: fs(19),
                        lineHeight: 1.28,
                      }}
                    >
                      {nowPlaying.item.media.title}
                    </div>
                    <div
                      className="truncate text-[#d9bbc5]"
                      style={{ fontFamily: serifStack, fontSize: fs(13) }}
                    >
                      {nowPlaying.item.media.artist || "佚名"}
                    </div>

                    {/* Brushed Ink-Gold Progress Line + Blossom Drop Tip */}
                    <div className="mt-2.5 flex items-center gap-2">
                      <span
                        className="canto-mono shrink-0 text-[#c9a8b4]"
                        style={{ fontSize: fs(10.5) }}
                      >
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div className="relative h-[2.5px] flex-1 rounded-full bg-rose-100/15">
                        <div
                          className="relative h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundImage: `linear-gradient(90deg, ${blossom}, ${gold})`,
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="absolute -right-1 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full"
                            style={{
                              backgroundColor: gold,
                              boxShadow: `0 0 8px ${gold}`,
                            }}
                          />
                        </div>
                      </div>
                      <span
                        className="canto-mono shrink-0 text-[#c9a8b4]"
                        style={{ fontSize: fs(10.5) }}
                      >
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Optional Poem-Couplet Embedded Lyrics (`「 ... 」`) */}
                {hasLyrics && nowPlaying.lyric_now && (
                  <div
                    className="mt-3 rounded-xl border px-3.5 py-2 text-center"
                    style={{
                      borderColor: hexToRgba(gold, 0.25),
                      backgroundColor: "rgba(255, 236, 240, 0.045)",
                    }}
                  >
                    <div
                      className="truncate font-semibold tracking-wider"
                      style={{
                        fontFamily: serifStack,
                        color: "#fff4eb",
                        fontSize: fs(15.5),
                        textShadow: `0 0 12px ${hexToRgba(blossom, 0.45)}`,
                      }}
                    >
                      「 {nowPlaying.lyric_now.now.text || "间奏余韵"} 」
                    </div>
                    {overlay.show_translation &&
                      nowPlaying.lyric_now.now.text.trim() &&
                      nowPlaying.lyric_trans?.text && (
                        <div
                          className="mt-0.5 truncate text-[#dec0cb]"
                          style={{ fontSize: fs(12) }}
                        >
                          {nowPlaying.lyric_trans.text}
                        </div>
                      )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-3.5 py-2">
                <div
                  className="flex h-16 w-16 items-center justify-center rounded-full border bg-rose-200/8"
                  style={{ borderColor: hexToRgba(gold, 0.4) }}
                >
                  <Music2 className="h-6 w-6" style={{ color: blossom }} />
                </div>
                <div>
                  <div
                    className="font-bold text-[#fff5f2]"
                    style={{ fontFamily: serifStack, fontSize: fs(17) }}
                  >
                    花笺候音 · 静待点歌
                  </div>
                  <div className="mt-0.5 text-[#cfaeb9]" style={{ fontSize: fs(12) }}>
                    发送「点歌 歌名」即可落笔入单
                  </div>
                </div>
              </div>
            )}

            {/* Classical Dotted-Leader Program Bill (`曲目单`) */}
            {overlay.show_queue && (
              <div className="mt-3 border-t border-rose-200/14 pt-2.5">
                <div
                  className="mb-1.5 flex items-center justify-between px-1 text-[#d4b3be]"
                  style={{ fontFamily: serifStack, fontSize: fs(12) }}
                >
                  <span>曲目单 · 即将演艺</span>
                  <span style={{ color: gold }}>待演 {queue.length} 曲</span>
                </div>
                {queue.length === 0 ? (
                  <div
                    className="py-2 text-center text-[#c29eab]"
                    style={{ fontFamily: serifStack, fontSize: fs(12.5) }}
                  >
                    曲单尚虚 · 敬请弹幕落笔 ✿
                  </div>
                ) : (
                  <BoardQueueScroller
                    queue={queue}
                    maxVisible={maxVisible}
                    autoScroll={queueAutoScroll}
                    estRowPx={estRowPx}
                    gapClassName="gap-0.5"
                    renderRow={renderPlaybillRow}
                  />
                )}
              </div>
            )}

            {/* Poetry Command Marquee */}
            {showMarquee && marqueeText && (
              <BoardMarqueeStrip
                text={marqueeText}
                speedSecs={marqueeSpeed}
                fontSizePx={marqueeFontSize}
                className="mt-2.5 rounded-lg border border-rose-200/14 bg-black/28 px-2.5 py-1.5 text-[#f2dce2]"
                prefix={
                  <span
                    className="shrink-0 text-[10.5px] font-semibold"
                    style={{ fontFamily: serifStack, color: gold }}
                  >
                    花笺 ▸
                  </span>
                }
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
