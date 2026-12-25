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
  type SongBoardProps,
} from "../../boardTypes";
import "../coutureBoards.css";

export const PastelBoardRenderer: React.FC<SongBoardProps> = ({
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
  const hasLyrics = Boolean(showEmbeddedLyrics && nowPlaying?.lyric_now);
  const bgOp = resolvedCfg.bg_opacity;
  const showFrame = resolvedCfg.show_stage_frame && resolvedCfg.frame_opacity > 0.01;
  const frameOp = showFrame ? resolvedCfg.frame_opacity : 0;
  const showOrnaments = showFrame && resolvedCfg.show_ornaments;
  const hasShellBounds = showFrame || bgOp > 0.01;
  const coverRadius = resolveCoverRadius("14px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-pastel-row ${isNext ? "cb-pastel-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(255, 250, 253, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.98 : 0.94)).toFixed(2)})`,
                borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            minWidth: "24px",
            height: "22px",
            padding: "0 5px",
            borderRadius: "999px",
            display: "grid",
            placeItems: "center",
            background: isNext ? "linear-gradient(90deg, #ec4899, #38bdf8)" : "#fff0f7",
            border: `1.2px solid ${isNext ? "#ffffff" : "#f472b6"}`,
            color: isNext ? "#ffffff" : "#9d174d",
            fontWeight: 900,
            fontSize: fsQueue(11),
            flexShrink: 0,
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#ec4899" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 7px",
              borderRadius: "999px",
              background: "#ec4899",
              color: "#ffffff",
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
            color: isNext ? "#831843" : "#3b2434",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
            textShadow: "none",
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#9d174d", fontWeight: 700, textShadow: "none" }}
          >
            ✿ {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="pastel"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#3b2434" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-pastel-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <>
          <div className="cb-layer-frame cb-pastel-frame" style={{ opacity: frameOp }} aria-hidden="true" />
          <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
            {showOrnaments && (
              <>
                <AssetSlot
                  src="./danmaku-assets/pastel/pastel-sugar-bell.png"
                  alt=""
                  width={164}
                  height={320}
                  className="cb-pastel-bell canto-amb-is-sugar"
                />
                <AssetSlot
                  src="./danmaku-assets/pastel/pastel-ribbon-bow.png"
                  alt=""
                  width={320}
                  height={305}
                  className="cb-pastel-bow canto-amb-is-bow-tr"
                />
                <AssetSlot
                  src="./danmaku-assets/pastel/pastel-lace-scallop.svg"
                  alt=""
                  className="cb-pastel-lace canto-amb-is-lace"
                />
                <span className="canto-amb-bubble canto-amb-bubble-1" style={{ bottom: "32px", left: "24%" }} />
                <span className="canto-amb-bubble canto-amb-bubble-2" style={{ bottom: "34px", right: "26%" }} />
              </>
            )}
            {resolvedCfg.show_board_header && boardTitle && (
              <div
                className="cb-pastel-plaque"
                style={{ fontSize: fsTitle(12.5), fontFamily: boardFontFamily || undefined }}
              >
                <span style={{ color: "#ec4899" }}>♡</span>
                <span>{boardTitle}</span>
                <span style={{ color: "#38bdf8" }}>✦</span>
              </div>
            )}
          </div>
        </>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(68 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px ${Math.round(40 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {resolvedCfg.show_now_playing && (
          <div
            className={`cb-pastel-hero ${animOn ? "animate-track-enter" : ""}`}
            style={
              resolvedCfg.card_bg_opacity < 0.99
                ? {
                    background:
                      resolvedCfg.card_bg_opacity <= 0.02
                        ? "transparent"
                        : `linear-gradient(125deg, rgba(255, 250, 253, ${(0.98 * resolvedCfg.card_bg_opacity).toFixed(2)}) 0%, rgba(240, 249, 255, ${(0.96 * resolvedCfg.card_bg_opacity).toFixed(2)}) 100%)`,
                    borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
                    boxShadow: resolvedCfg.card_bg_opacity <= 0.02 ? "none" : undefined,
                  }
                : undefined
            }
          >
            {resolvedCfg.show_ornaments && (
              <AssetSlot
                src="./danmaku-assets/pastel/pastel-teapot-seal.png"
                alt=""
                width={300}
                height={241}
                className="canto-ornament-hue-target"
                style={{
                  position: "absolute",
                  right: "8px",
                  top: "8px",
                  width: "40px",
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
                      border: "2px solid #f472b6",
                      boxShadow: "0 3px 10px rgba(236, 72, 153, 0.22)",
                      backgroundColor: "#fff0f7",
                    }}
                  >
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-pink-500">
                          <Music2 className="h-7 w-7" />
                        </div>
                      }
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  {resolvedCfg.show_badges && (
                    <div className="flex flex-wrap items-center gap-1.5 pr-10">
                      <span
                        style={{
                          padding: "1px 9px",
                          borderRadius: "999px",
                          background: "linear-gradient(90deg, #ec4899, #38bdf8)",
                          color: "#ffffff",
                          fontSize: fsMeta(10.5),
                          fontWeight: 800,
                        }}
                      >
                        ♡ 茶会现唱
                      </span>
                      {badge && (
                        <span
                          style={{
                            padding: "1px 8px",
                            borderRadius: "999px",
                            background: "#e0f2fe",
                            border: "1px solid #7dd3fc",
                            color: "#0369a1",
                            fontSize: fsMeta(10.5),
                            fontWeight: 800,
                          }}
                        >
                          {badge.label}
                        </span>
                      )}
                      {overlay.show_requester && requesterName && (
                        <BoardScrollText
                          animOn={animOn}
                          className="max-w-full"
                          style={{ fontSize: fsMeta(11.5), color: "#9d174d", fontWeight: 700, textShadow: "none" }}
                        >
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
                      color: "#3b2434",
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                      textShadow: "none",
                    }}
                  />
                  <BoardScrollText
                    animOn={animOn}
                    className="w-full"
                    style={{ fontSize: fsMeta(13), color: "#7b516e", fontWeight: 600, textShadow: "none" }}
                  >
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </BoardScrollText>
                  {resolvedCfg.show_progress && (
                    <div className="mt-2 flex items-center gap-2">
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(11), color: "#7b516e", fontWeight: 700, textShadow: "none" }}
                      >
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div className="relative h-[5px] flex-1 rounded-full bg-pink-200/75">
                        <div
                          className="relative h-full rounded-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundImage: "linear-gradient(90deg, #ec4899, #38bdf8)",
                          }}
                        />
                      </div>
                      <span
                        className="canto-mono shrink-0"
                        style={{ fontSize: fsMeta(11), color: "#0369a1", textShadow: "none" }}
                      >
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="relative z-10 py-2">
                <div className="font-extrabold" style={{ fontSize: fsSong(16.5), color: "#3b2434", textShadow: "none" }}>
                  云朵茶会 · 等待开唱...
                </div>
                <div style={{ fontSize: fsMeta(12), color: "#7b516e", textShadow: "none" }}>
                  发送「点歌 歌名」为下午茶点亮第一首旋律 ♡
                </div>
              </div>
            )}

            {hasLyrics && nowPlaying?.lyric_now && (
              <div
                className="relative z-10 mt-2 rounded-xl border px-3 py-1"
                style={{
                  borderColor: "rgba(244, 114, 182, 0.45)",
                  background: "rgba(255, 255, 255, 0.85)",
                }}
              >
                <div
                  className="whitespace-normal break-words font-bold"
                  style={{ fontSize: fsLyric(14.5), color: "#3b2434", textShadow: "none" }}
                >
                  {nowPlaying.lyric_now.now.text || "✿ 甜蜜间奏中 ✿"}
                </div>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <div
                    className="whitespace-normal break-words"
                    style={{ fontSize: fsLyric(11.5), color: "#7b516e", textShadow: "none" }}
                  >
                    {nowPlaying.lyric_trans.text}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#9d174d", fontWeight: 800, textShadow: "none" }}
            >
              <span>✿ TEA PARTY MENU // 甜点歌单</span>
              <span style={{ color: "#0284c7" }}>{queue.length} SONGS</span>
            </div>
            {queue.length === 0 ? (
              <div
                className="py-2 text-center"
                style={{ fontSize: fsQueue(12.5), color: "#7b516e", textShadow: "none" }}
              >
                茶点歌单还空着哦 · 发送弹幕点歌 ♡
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

        {/* Pastel Tea Party Command Marquee (normal flow — scales cleanly up to 36px!) */}
        {showMarquee && (
          <div className="cb-pastel-footer">
            <div className="min-w-0 flex-1 overflow-hidden">
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  style={{ color: "#5b1f4c" }}
                  prefix={<span style={{ color: "#ec4899" }}>✿</span>}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full text-[10px] font-bold text-pink-800">
                  ✿ CLOUD TEA PARTY · {isPlaying ? "SWEET MELODY" : "TEA BREAK"}
                </BoardScrollText>
              )}
            </div>
            <span
              style={{
                fontSize: "10px",
                fontWeight: 900,
                color: "#0284c7",
                flexShrink: 0,
              }}
            >
              {isPlaying ? "♪ LIVE" : "IDLE"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
