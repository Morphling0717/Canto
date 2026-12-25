import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import {
  BoardMarqueeStrip,
  BoardQueueScroller,
  BoardScrollText,
  BoardSongTitle,
  formatClassicalRank,
  type SongBoardProps,
} from "../../boardTypes";
import "../coutureBoards.css";

export const SakuraBoardRenderer: React.FC<SongBoardProps> = ({
  status,
  nowPlaying,
  queue,
  overlay,
  resolvedCfg,
  coutureCssVars,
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
  ambientOn,
  cardWidth,
  fontScale,
  coverSizePx,
  resolveCoverRadius,
  pct,
  fsTitle,
  fsSong,
  fsMeta,
  fsQueue,
  fsLyric,
  boardTextStyle,
  serverPort,
}) => {
  const isPlaying = status === "playing";
  const maxVisible = Math.max(1, overlay.max_visible_queue || 5);
  const estRowPx = Math.round(
    14 * fontScale * resolvedCfg.queue_font_scale * Math.max(1.25, resolvedCfg.line_height) +
      20 * resolvedCfg.card_padding,
  );
  const heroTransparent = resolvedCfg.card_bg_opacity <= 0.35;
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const bgOp = resolvedCfg.bg_opacity;
  const showFrame = resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const frameOp = showFrame ? resolvedCfg.frame_opacity : 0;
  const showOrnaments = showFrame && resolvedCfg.show_ornaments;
  const hasShellBounds = showFrame || bgOp > 0.01;
  const coverRadius = resolveCoverRadius("4px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-sakura-row ${isNext ? "cb-sakura-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(46, 16, 36, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.94 : 0.9)).toFixed(2)})`,
                borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            width: "22px",
            height: "22px",
            borderRadius: "2px",
            display: "grid",
            placeItems: "center",
            background: isNext ? "#be123c" : "#881337",
            border: `1px solid ${isNext ? "#fde68a" : "rgba(253, 164, 175, 0.7)"}`,
            color: isNext ? "#fef3c7" : "#fff7f2",
            fontFamily: "Songti SC, SimSun, serif",
            fontWeight: 900,
            fontSize: fsQueue(11.5),
            flexShrink: 0,
          }}
        >
          {formatClassicalRank(rankIdx)}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#fde68a" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: "2px",
              background: "#be123c",
              border: "1px solid #fde68a",
              color: "#fef3c7",
              fontSize: fsQueue(10),
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            {prio.shortLabel}
          </span>
        )}
        <BoardScrollText
          animOn={animOn}
          className="flex-1"
          style={{
            color: isNext ? "#fef3c7" : "#fff7f2",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#fbcfe8" }}
          >
            ❀ {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="sakura"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#fff7f2" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-sakura-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <>
          <div className="cb-layer-frame cb-sakura-frame" style={{ opacity: frameOp }} aria-hidden="true" />
          <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
            {/* Aspect-Independent Top & Bottom Crimson-Gold Scroll Dowel Rods */}
            <div className="cb-sakura-dowel" style={{ top: "18px" }} />
            <div className="cb-sakura-dowel" style={{ bottom: "18px" }} />
            {showOrnaments && (
              <>
                {/* 4 Fixed-Size Unstretched Classical Hui-Pattern (回纹) Corner Brackets */}
                {(
                  [
                    { top: "28px", left: "26px", transform: undefined },
                    { top: "28px", right: "26px", transform: "scaleX(-1)" },
                    { bottom: "28px", left: "26px", transform: "scaleY(-1)" },
                    { bottom: "28px", right: "26px", transform: "scale(-1, -1)" },
                  ] as const
                ).map((pos, idx) => (
                  <svg
                    key={idx}
                    width="26"
                    height="26"
                    viewBox="0 0 26 26"
                    fill="none"
                    style={{ position: "absolute", ...pos }}
                  >
                    <path d="M 1 25 H 12 V 12 H 25 V 1" stroke="#fde68a" strokeWidth="1.35" strokeLinecap="square" />
                    <rect x="4" y="4" width="6" height="6" stroke="#fda4af" strokeWidth="1" />
                  </svg>
                ))}
                {/* Side Center Vermilion Diamond Lattice Medallions */}
                <svg width="12" height="18" viewBox="0 0 12 18" fill="none" style={{ position: "absolute", left: "14px", top: "50%", transform: "translateY(-50%)" }} aria-hidden="true">
                  <path d="M6 1 L11 9 L6 17 L1 9 Z" fill="#e11d48" stroke="#fde68a" strokeWidth="1" />
                </svg>
                <svg width="12" height="18" viewBox="0 0 12 18" fill="none" style={{ position: "absolute", right: "14px", top: "50%", transform: "translateY(-50%)" }} aria-hidden="true">
                  <path d="M6 1 L11 9 L6 17 L1 9 Z" fill="#e11d48" stroke="#fde68a" strokeWidth="1" />
                </svg>
                <AssetSlot
                  src="./danmaku-assets/sakura/sakura-branch-hero.png"
                  alt=""
                  width={360}
                  height={260}
                  className="cb-sakura-branch canto-amb-is-branch"
                />
                <span className="canto-amb-petal canto-amb-petal-1" style={{ top: "40px", right: "42px" }} />
                <span className="canto-amb-petal canto-amb-petal-2" style={{ top: "54px", right: "72px" }} />
                <span className="canto-amb-petal canto-amb-petal-3" style={{ top: "46px", right: "98px" }} />
              </>
            )}
            {resolvedCfg.show_board_header && boardTitle && (
              <div
                className="cb-sakura-plaque"
                style={{ fontSize: fsTitle(12.5), fontFamily: boardFontFamily || undefined }}
              >
                <span
                  style={{
                    width: "15px",
                    height: "15px",
                    borderRadius: "2px",
                    background: "#be123c",
                    border: "1px solid #fde68a",
                    display: "grid",
                    placeItems: "center",
                    fontSize: "9.5px",
                    letterSpacing: 0,
                  }}
                >
                  曲
                </span>
                <span>{boardTitle}</span>
                <span
                  style={{
                    width: "15px",
                    height: "15px",
                    borderRadius: "2px",
                    background: "#be123c",
                    border: "1px solid #fde68a",
                    display: "grid",
                    placeItems: "center",
                    fontSize: "9.5px",
                    letterSpacing: 0,
                  }}
                >
                  目
                </span>
              </div>
            )}
          </div>
        </>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(72 * resolvedCfg.card_padding)}px ${Math.round(38 * resolvedCfg.card_padding)}px ${Math.round(40 * resolvedCfg.card_padding)}px ${Math.round(38 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {/* Imperial Gold-Flecked Ivory Xuan-Paper Now-Playing Edict */}
        {resolvedCfg.show_now_playing && (
        <div
          className={`cb-sakura-xuan-hero ${animOn ? "animate-track-enter" : ""}`}
          style={
            resolvedCfg.card_bg_opacity < 0.99
              ? {
                  background:
                    resolvedCfg.card_bg_opacity <= 0.02
                      ? "transparent"
                      : `linear-gradient(118deg, rgba(255, 250, 240, ${(0.98 * resolvedCfg.card_bg_opacity).toFixed(2)}) 0%, rgba(254, 242, 236, ${(0.97 * resolvedCfg.card_bg_opacity).toFixed(2)}) 100%)`,
                  borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
                  boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
                }
              : undefined
          }
        >
          <AssetSlot
            src="./danmaku-assets/sakura/sakura-gold-dust.svg"
            alt=""
            style={{
              position: "absolute",
              right: 0,
              top: 0,
              height: "100%",
              width: "185px",
              objectFit: "cover",
              opacity: 0.5,
              pointerEvents: "none",
            }}
          />
          {resolvedCfg.show_ornaments && (
            <AssetSlot
              src="./danmaku-assets/sakura/sakura-fan-crest.png"
              alt=""
              width={300}
              height={257}
              className="canto-ornament-hue-target"
              style={{
                position: "absolute",
                right: "10px",
                top: "8px",
                width: "36px",
                height: "auto",
                opacity: 0.92,
                pointerEvents: "none",
              }}
            />
          )}
          {nowPlaying ? (
            <div className="relative z-10 flex items-center gap-3.5">
              {resolvedCfg.show_cover && (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{
                    width: `${coverSizePx}px`,
                    height: `${coverSizePx}px`,
                    borderRadius: coverRadius,
                    border: "1.6px solid #b91c1c",
                    boxShadow: "0 3px 8px rgba(76, 5, 25, 0.24)",
                    backgroundColor: "#fef2ec",
                  }}
                >
                  <CoverImage
                    src={resolvedCoverUrl}
                    alt={nowPlaying.item.media.title}
                    className="h-full w-full object-cover"
                    serverPort={serverPort}
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-rose-900">
                        <Music2 className="h-7 w-7" />
                      </div>
                    }
                  />
                </div>
              )}
              <div className="min-w-0 flex-1 pr-9">
                {resolvedCfg.show_badges && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      style={{
                        padding: "1px 8px",
                        borderRadius: "2px",
                        background: "#be123c",
                        border: "1px solid #fde68a",
                        color: "#fef3c7",
                        fontSize: fsMeta(10.5),
                        fontWeight: 800,
                      }}
                    >
                      御笺 · 现唱
                    </span>
                    {badge && (
                      <span
                        style={{
                          padding: "1px 7px",
                          borderRadius: "2px",
                          background: "rgba(185, 28, 28, 0.12)",
                          border: "1px solid rgba(185, 28, 28, 0.45)",
                          color: "#7f1d1d",
                          fontSize: fsMeta(10.5),
                          fontWeight: 800,
                        }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {overlay.show_requester && requesterName && (
                      <BoardScrollText animOn={animOn} className="max-w-full" style={{ fontSize: fsMeta(11.5), color: "#9f1239", fontWeight: 700, textShadow: "none" }}>
                        点曲 · {requesterName}
                      </BoardScrollText>
                    )}
                  </div>
                )}
                <BoardSongTitle
                  text={nowPlaying.item.media.title}
                  animOn={animOn}
                  className="mt-1"
                  style={{
                    fontSize: fsSong(18.5),
                    color: heroTransparent ? "#fff7f2" : "#3b0a18",
                    lineHeight: resolvedCfg.line_height,
                    fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                    textShadow: heroTransparent ? undefined : "none",
                  }}
                />
                <BoardScrollText
                  animOn={animOn}
                  className="w-full"
                  style={{
                    fontSize: fsMeta(13),
                    color: heroTransparent ? "#fbcfe8" : "#7f1d1d",
                    fontWeight: resolvedCfg.font_weight,
                    textShadow: heroTransparent ? undefined : "none",
                  }}
                >
                  {nowPlaying.item.media.artist || "未知歌手"}
                </BoardScrollText>
                {resolvedCfg.show_progress && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#7f1d1d", fontWeight: 700, textShadow: "none" }}>
                      {formatTime(nowPlaying.position_secs)}
                    </span>
                    <div className="relative h-[4px] flex-1 rounded-full bg-rose-950/18">
                      <div
                        className="relative h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundImage: "linear-gradient(90deg, #b91c1c, #f59e0b)",
                        }}
                      />
                    </div>
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#9f1239", textShadow: "none" }}>
                      {formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="relative z-10 py-2">
              <div className="font-extrabold" style={{ fontSize: fsSong(16.5), color: "#3b0a18", textShadow: "none" }}>
                宣纸花笺静候题曲...
              </div>
              <div style={{ fontSize: fsMeta(12), color: "#7f1d1d", textShadow: "none" }}>
                发送「点歌 歌名」落笔今宵第一首雅曲
              </div>
            </div>
          )}

          {hasLyrics && nowPlaying?.lyric_now && (
            <div
              className="relative z-10 mt-2 rounded border-l-2 px-2.5 py-1"
              style={{
                borderLeftColor: "#be123c",
                background: "rgba(185, 28, 28, 0.08)",
              }}
            >
              <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(14.5), color: "#3b0a18", textShadow: "none" }}>
                {nowPlaying.lyric_now.now.text || "❀ 间奏落樱 ❀"}
              </div>
              {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                <div className="whitespace-normal break-words" style={{ fontSize: fsLyric(11.5), color: "#7f1d1d", textShadow: "none" }}>
                  {nowPlaying.lyric_trans.text}
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {/* Classical Xuan-Paper Queue */}
        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#fde68a" }}
            >
              <span>❀ 雅集曲目单 // 待唱花笺</span>
              <span style={{ color: "#fff7f2", fontWeight: 800 }}>{queue.length} 曲</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center" style={{ fontSize: fsQueue(12.5), color: "#fbcfe8" }}>
                花笺留白待客题 · 发送弹幕点歌 ❀
              </div>
            ) : (
              <BoardQueueScroller
                queue={queue}
                maxVisible={maxVisible}
                autoScroll={queueAutoScroll}
                estRowPx={estRowPx}
                gapClassName="gap-1.5"
                renderRow={renderRow}
              />
            )}
          </div>
        )}

        {/* Handscroll Marquee Footer (normal flow — scales cleanly up to 36px!) */}
        {showMarquee && (
          <div className="cb-sakura-footer">
            <div className="min-w-0 flex-1 overflow-hidden">
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  style={{ color: "#fff1f2" }}
                  prefix={<span style={{ color: "#fde68a" }}>❀</span>}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full text-[10px] font-bold text-rose-50">
                  ❀ 宣纸花笺 · {isPlaying ? "雅乐奏响" : "静候佳音"}
                </BoardScrollText>
              )}
            </div>
            <span
              style={{
                fontSize: "10px",
                fontWeight: 800,
                fontFamily: boardFontFamily || "Songti SC, Georgia, serif",
                color: "#fde68a",
                flexShrink: 0,
              }}
            >
              {isPlaying ? "雅集 · 启" : "候曲中"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
