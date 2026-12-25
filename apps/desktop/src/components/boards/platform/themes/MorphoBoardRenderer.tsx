import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import { BoardMarqueeStrip, BoardQueueScroller, BoardScrollText, BoardSongTitle, type SongBoardProps } from "../../boardTypes";
import "../coutureBoards.css";

export const MorphoBoardRenderer: React.FC<SongBoardProps> = ({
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
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const bgOp = resolvedCfg.bg_opacity;
  const showFrame = resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const frameOp = showFrame ? resolvedCfg.frame_opacity : 0;
  const showOrnaments = showFrame && resolvedCfg.show_ornaments;
  const hasShellBounds = showFrame || bgOp > 0.01;
  const coverRadius = resolveCoverRadius("50%");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-morpho-row ${isNext ? "cb-morpho-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(26, 22, 58, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.9 : 0.82)).toFixed(2)})`,
                borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        {isNext ? (
          <AssetSlot
            src="./danmaku-assets/morpho/morpho-butterfly-mini.png"
            alt=""
            width={193}
            height={200}
            style={{ width: "22px", height: "22px", objectFit: "contain", flexShrink: 0 }}
          />
        ) : (
          <span
            style={{
              width: "22px",
              textAlign: "center",
              fontFamily: "ui-monospace, monospace",
              fontWeight: 800,
              fontSize: fsQueue(11.5),
              color: "#a5f3fc",
              flexShrink: 0,
            }}
          >
            {String(rankIdx + 1).padStart(2, "0")}
          </span>
        )}
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#67e8f9" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 7px",
              borderRadius: "999px",
              background: "linear-gradient(135deg, rgba(192,132,252,0.3), rgba(20,18,48,0.92))",
              border: "1px solid rgba(253, 230, 138, 0.8)",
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
            color: isNext ? "#ffffff" : "#e0e7ff",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#bae6fd" }}
          >
            ✦ {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="morpho"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#f0f9ff" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-morpho-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <div className="cb-layer-frame cb-morpho-frame" style={{ opacity: frameOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
          {resolvedCfg.show_board_header && boardTitle && (
            <div className="cb-morpho-top-cluster">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="canto-amb-is-twinkle">
                <path d="M8 0 L9.8 6.2 L16 8 L9.8 9.8 L8 16 L6.2 9.8 L0 8 L6.2 6.2 Z" fill="#ffffff" />
              </svg>
              <div className="cb-morpho-title-pill" style={{ fontSize: fsTitle(13.5) }}>
                <span style={{ color: "var(--couture-secondary, #67e8f9)" }}>✦</span>
                <span>{boardTitle}</span>
                <span style={{ color: "var(--couture-accent, #c084fc)", fontSize: "10.5px" }}>
                  {isPlaying ? "· LIVE" : "· IDLE"}
                </span>
              </div>
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" className="canto-amb-is-twinkle">
                <path d="M8 0 L9.8 6.2 L16 8 L9.8 9.8 L8 16 L6.2 9.8 L0 8 L6.2 6.2 Z" fill="#ffffff" />
              </svg>
            </div>
          )}
          {showOrnaments && (
            <>
              <span
                className="cb-morpho-rail-gem canto-amb-is-twinkle"
                style={{ left: "14px", background: "#bae6fd" }}
              />
              <span
                className="cb-morpho-rail-gem canto-amb-is-twinkle"
                style={{ right: "14px", background: "#e9d5ff" }}
              />
              <AssetSlot
                src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
                alt=""
                width={320}
                height={310}
                className="cb-morpho-bf-tl canto-amb-is-butterfly-hero"
              />
              <AssetSlot
                src="./danmaku-assets/morpho/morpho-butterfly-hero.png"
                alt=""
                width={320}
                height={310}
                className="cb-morpho-bf-br canto-amb-is-butterfly-mini"
              />
              <AssetSlot
                src="./danmaku-assets/morpho/moon-pearl-garland.svg"
                alt=""
                className="cb-morpho-garland canto-amb-is-twinkle canto-ornament-hue-target"
              />
            </>
          )}
        </div>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(54 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px ${Math.round(46 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {/* Starlight Sanctuary Hero */}
        {resolvedCfg.show_now_playing && (
        <div
          className={`cb-morpho-hero ${animOn ? "animate-track-enter" : ""}`}
          style={
            resolvedCfg.card_bg_opacity < 0.99
              ? {
                  background:
                    resolvedCfg.card_bg_opacity <= 0.02
                      ? "transparent"
                      : `linear-gradient(125deg, rgba(36, 28, 76, ${(0.88 * resolvedCfg.card_bg_opacity).toFixed(2)}), rgba(16, 18, 44, ${(0.92 * resolvedCfg.card_bg_opacity).toFixed(2)}))`,
                  borderColor:
                    resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
                  boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
                }
              : undefined
          }
        >
          {resolvedCfg.show_ornaments && (
            <AssetSlot
              src="./danmaku-assets/morpho/starlight-crescent.svg"
              alt=""
              style={{
                position: "absolute",
                right: "10px",
                top: "10px",
                width: "14px",
                height: "36px",
                opacity: 0.85,
                pointerEvents: "none",
              }}
            />
          )}
          {nowPlaying ? (
            <div className="flex items-center gap-3.5">
              {resolvedCfg.show_cover && (
                <div
                  className="relative shrink-0 overflow-hidden"
                  style={{
                    width: `${coverSizePx}px`,
                    height: `${coverSizePx}px`,
                    borderRadius: coverRadius,
                    border: "1.8px solid rgba(186, 230, 253, 0.82)",
                    boxShadow: "0 0 12px rgba(103, 232, 249, 0.35)",
                    backgroundColor: "rgba(16, 16, 40, 0.9)",
                  }}
                >
                  <CoverImage
                    src={resolvedCoverUrl}
                    alt={nowPlaying.item.media.title}
                    className="h-full w-full object-cover"
                    serverPort={serverPort}
                    fallback={
                      <div className="flex h-full w-full items-center justify-center text-sky-200">
                        <Music2 className="h-8 w-8" />
                      </div>
                    }
                  />
                </div>
              )}
              <div className="min-w-0 flex-1 pr-4">
                {resolvedCfg.show_badges && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      style={{
                        padding: "1px 8px",
                        borderRadius: "999px",
                        background: "linear-gradient(135deg, rgba(103,232,249,0.24), rgba(192,132,252,0.3))",
                        border: "1px solid rgba(186, 230, 253, 0.78)",
                        color: "#e0f2fe",
                        fontSize: fsMeta(10.5),
                        fontWeight: 800,
                      }}
                    >
                      ✦ 星蝶演艺
                    </span>
                    {badge && (
                      <span
                        style={{
                          padding: "1px 7px",
                          borderRadius: "999px",
                          background: "rgba(22, 20, 54, 0.9)",
                          border: "1px solid rgba(192, 132, 252, 0.55)",
                          color: "#e9d5ff",
                          fontSize: fsMeta(10.5),
                          fontWeight: 700,
                        }}
                      >
                        {badge.label}
                      </span>
                    )}
                    {overlay.show_requester && requesterName && (
                      <BoardScrollText animOn={animOn} className="max-w-full" style={{ fontSize: fsMeta(11.5), color: "#bae6fd" }}>
                        点播 · {requesterName}
                      </BoardScrollText>
                    )}
                  </div>
                )}
                <BoardSongTitle
                  text={nowPlaying.item.media.title}
                  animOn={animOn}
                  className="mt-1"
                  style={{
                    fontSize: fsSong(19),
                    color: "#ffffff",
                    lineHeight: resolvedCfg.line_height,
                    fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                  }}
                />
                <BoardScrollText animOn={animOn} className="w-full" style={{ fontSize: fsMeta(13), color: "#c4b5fd" }}>
                  {nowPlaying.item.media.artist || "未知歌手"}
                </BoardScrollText>
                {resolvedCfg.show_progress && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#bae6fd" }}>
                      {formatTime(nowPlaying.position_secs)}
                    </span>
                    <div className="relative h-[4px] flex-1 rounded-full bg-white/15">
                      <div
                        className="relative h-full rounded-full transition-[width] duration-300"
                        style={{
                          width: `${pct}%`,
                          backgroundImage: "linear-gradient(90deg, var(--couture-accent, #c084fc), var(--couture-secondary, #67e8f9))",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="absolute -right-1.5 top-1/2 -translate-y-1/2 text-[10px] leading-none text-cyan-200"
                        >
                          ◆
                        </span>
                      </div>
                    </div>
                    <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#c4b5fd" }}>
                      {formatTime(nowPlaying.duration_secs)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3 py-2">
              <AssetSlot
                src="./danmaku-assets/morpho/morpho-butterfly-mini.png"
                alt=""
                width={193}
                height={200}
                style={{ width: "44px", height: "44px", objectFit: "contain" }}
              />
              <div>
                <div className="font-bold" style={{ fontSize: fsSong(16.5), color: "#f0f9ff" }}>
                  星蝶圣殿静候佳音...
                </div>
                <div style={{ fontSize: fsMeta(12), color: "#bae6fd" }}>
                  发送「点歌 歌名」唤醒下一抹蝶影流光
                </div>
              </div>
            </div>
          )}

          {hasLyrics && nowPlaying?.lyric_now && (
            <div
              className="mt-2.5 rounded-lg border-l-2 px-3 py-1.5"
              style={{
                borderLeftColor: "var(--couture-secondary, #67e8f9)",
                background: "rgba(14, 14, 38, 0.72)",
              }}
            >
              <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(15), color: "#ffffff" }}>
                {nowPlaying.lyric_now.now.text || "✦ 间奏流光 ✦"}
              </div>
              {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                <div className="whitespace-normal break-words" style={{ fontSize: fsLyric(12), color: "#bae6fd" }}>
                  {nowPlaying.lyric_trans.text}
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {/* Sanctuary Queue */}
        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#bae6fd" }}
            >
              <span>✦ SANCTUARY QUEUE // 星蝶待播</span>
              <span style={{ color: "#e9d5ff", fontWeight: 800 }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center" style={{ fontSize: fsQueue(12.5), color: "#bae6fd" }}>
                星月清辉待客来 · 发送弹幕点歌 ✦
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

        {/* Starlight Marquee */}
        {showMarquee && marqueeText && (
          <div className="mt-3 pr-8">
            <BoardMarqueeStrip
              text={marqueeText}
              speedSecs={marqueeSpeed}
              fontSizePx={marqueeFontSize}
              className="rounded-full border px-3 py-1"
              style={{
                borderColor: "rgba(186, 230, 253, 0.56)",
                background: "rgba(18, 18, 48, 0.92)",
                color: "#e0f2fe",
              }}
              prefix={<span style={{ color: "#67e8f9" }}>✦</span>}
            />
          </div>
        )}
      </div>
    </div>
  );
};
