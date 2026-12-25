import React from "react";
import { Film, Music2 } from "lucide-react";
import { CoverImage } from "../../../CoverImage";
import { formatTime, getPriorityBadge, type QueueItem } from "../../../../types";
import { AssetSlot } from "../../../danmaku/platform/primitives/AssetSlot";
import { BoardMarqueeStrip, BoardQueueScroller, BoardScrollText, BoardSongTitle, type SongBoardProps } from "../../boardTypes";
import "../coutureBoards.css";

export const AstralBoardRenderer: React.FC<SongBoardProps> = ({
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
  const coverRadius = resolveCoverRadius("2px");

  const renderRow = (item: QueueItem, rankIdx: number, keyPrefix: string) => {
    const isNext = rankIdx === 0;
    const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
    return (
      <div
        key={`${keyPrefix}-${item.id}-${rankIdx}`}
        className={`cb-astral-row ${isNext ? "cb-astral-row-next" : ""}`}
        style={{
          fontSize: fsQueue(13.5),
          ...(resolvedCfg.card_bg_opacity < 0.99
            ? {
                background:
                  resolvedCfg.card_bg_opacity <= 0.02
                    ? "transparent"
                    : `rgba(14, 18, 36, ${(resolvedCfg.card_bg_opacity * (isNext ? 0.95 : 0.92)).toFixed(2)})`,
                borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
              }
            : undefined),
        }}
      >
        <span
          style={{
            padding: "1px 7px",
            clipPath: "polygon(0 0, calc(100% - 5px) 0, 100% 100%, 0 100%)",
            background: isNext
              ? "linear-gradient(90deg, #fbbf24, #fef08a)"
              : "linear-gradient(90deg, #818cf8, #c7d2fe)",
            color: "#070912",
            fontFamily: "ui-monospace, monospace",
            fontWeight: 900,
            fontSize: fsQueue(11),
            flexShrink: 0,
          }}
        >
          {String(rankIdx + 1).padStart(2, "0")}
        </span>
        {item.playback_mode === "video_stage" && (
          <Film className="h-3.5 w-3.5 shrink-0" style={{ color: "#a5b4fc" }} />
        )}
        {prio && (
          <span
            style={{
              padding: "1px 6px",
              background: "rgba(38, 25, 8, 0.95)",
              border: "1px solid #fbbf24",
              color: "#fde68a",
              fontSize: fsQueue(10),
              fontWeight: 800,
              fontFamily: "ui-monospace, Microsoft YaHei UI, monospace",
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
            color: isNext ? "#fef3c7" : "#f8fafc",
            fontWeight: isNext ? Math.min(900, resolvedCfg.font_weight + 100) : resolvedCfg.font_weight,
          }}
        >
          {item.media.title}
        </BoardScrollText>
        {overlay.show_requester && item.requester.name.trim() && (
          <BoardScrollText
            animOn={animOn}
            className="max-w-[140px] shrink-0"
            style={{ fontSize: fsQueue(11.5), color: "#94a3b8", fontFamily: "ui-monospace, Microsoft YaHei UI, monospace" }}
          >
            {item.requester.name}
          </BoardScrollText>
        )}
      </div>
    );
  };

  return (
    <div
      className="cb-root"
      data-canto-couture-board="astral"
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={resolvedCfg.show_ornaments ? "on" : "off"}
      data-canto-color-mode={resolvedCfg.color_mode}
      style={{ width: `${cardWidth}px`, ...coutureCssVars, ...boardTextStyle, color: "#f8fafc" }}
    >
      {bgOp > 0.01 && (
        <div className="cb-layer-bg cb-astral-bg" style={{ opacity: bgOp }} aria-hidden="true" />
      )}
      {showFrame && (
        <>
          {/* Aspect-Ratio-Independent True-45° Chamfered Observatory Frame (zero stretching at any W/H) */}
          <div className="cb-layer-frame cb-astral-frame" style={{ opacity: frameOp }} aria-hidden="true">
            {/* Straight outer perimeter rails */}
            <div style={{ position: "absolute", top: 0, left: "16px", right: "16px", height: "1.6px", background: "linear-gradient(90deg, #e2e8f0, var(--couture-accent, #818cf8) 35%, transparent 38%, transparent 62%, var(--couture-accent, #818cf8) 65%, #e2e8f0)" }} />
            <div style={{ position: "absolute", bottom: 0, left: "16px", right: "16px", height: "1.6px", background: "linear-gradient(90deg, var(--couture-accent, #818cf8), #cbd5e1 50%, #6366f1)" }} />
            <div style={{ position: "absolute", left: 0, top: "16px", bottom: "16px", width: "1.6px", background: "linear-gradient(180deg, #e2e8f0, var(--couture-accent, #818cf8) 55%, #6366f1)" }} />
            <div style={{ position: "absolute", right: 0, top: "16px", bottom: "16px", width: "1.6px", background: "linear-gradient(180deg, #e2e8f0, var(--couture-accent, #818cf8) 55%, #6366f1)" }} />
            {/* Inner technical hairline rails */}
            <div style={{ position: "absolute", top: "6px", left: "19px", right: "19px", height: "1px", background: "rgba(224, 231, 255, 0.32)" }} />
            <div style={{ position: "absolute", bottom: "6px", left: "19px", right: "19px", height: "1px", background: "rgba(224, 231, 255, 0.32)" }} />
            <div style={{ position: "absolute", left: "6px", top: "19px", bottom: "19px", width: "1px", background: "rgba(165, 180, 252, 0.28)" }} />
            <div style={{ position: "absolute", right: "6px", top: "19px", bottom: "19px", width: "1px", background: "rgba(165, 180, 252, 0.28)" }} />
            {/* 4 Fixed-Size Unstretched 45° Corner Chamfers */}
            {(
              [
                { top: 0, left: 0, transform: undefined },
                { top: 0, right: 0, transform: "scaleX(-1)" },
                { bottom: 0, left: 0, transform: "scaleY(-1)" },
                { bottom: 0, right: 0, transform: "scale(-1, -1)" },
              ] as const
            ).map((c, idx) => (
              <svg
                key={idx}
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                style={{ position: "absolute", ...c }}
              >
                <path d="M 0.8 16.5 L 16.5 0.8" stroke="#cbd5e1" strokeWidth="1.6" />
                <path d="M 6.2 19.2 L 19.2 6.2" stroke="rgba(224, 231, 255, 0.34)" strokeWidth="1" />
              </svg>
            ))}
          </div>
          <div className="cb-layer-ornaments" style={{ opacity: frameOp }} aria-hidden="true">
            {showOrnaments && (
              <>
                <div className="cb-astral-top-cluster">
                  <svg width="16" height="18" viewBox="0 0 18 20" fill="none" aria-hidden="true">
                    <path d="M 14 2 A 8 8 0 1 0 14 18 A 6 6 0 1 1 14 2 Z" fill="#e2e8f0" fillOpacity="0.92" />
                  </svg>
                  <AssetSlot
                    src="./danmaku-assets/astral/astral-eclipse-emblem.png"
                    alt=""
                    width={560}
                    height={186}
                    className="cb-astral-crest canto-amb-is-eclipse"
                  />
                  <svg width="16" height="18" viewBox="0 0 18 20" fill="none" style={{ transform: "scaleX(-1)" }} aria-hidden="true">
                    <path d="M 14 2 A 8 8 0 1 0 14 18 A 6 6 0 1 1 14 2 Z" fill="#e2e8f0" fillOpacity="0.92" />
                  </svg>
                </div>
                {/* Mid-rail 4-point celestial crosshairs */}
                <svg width="14" height="14" viewBox="0 0 14 14" className="canto-amb-is-twinkle" style={{ position: "absolute", left: "11px", top: "50%", transform: "translateY(-50%)" }} aria-hidden="true">
                  <path d="M7 0 L8.5 5.5 L14 7 L8.5 8.5 L7 14 L5.5 8.5 L0 7 L5.5 5.5 Z" fill="#f8fafc" />
                </svg>
                <svg width="14" height="14" viewBox="0 0 14 14" className="canto-amb-is-twinkle" style={{ position: "absolute", right: "11px", top: "50%", transform: "translateY(-50%)" }} aria-hidden="true">
                  <path d="M7 0 L8.5 5.5 L14 7 L8.5 8.5 L7 14 L5.5 8.5 L0 7 L5.5 5.5 Z" fill="#f8fafc" />
                </svg>
                <AssetSlot
                  src="./danmaku-assets/astral/astral-moon-phases.svg"
                  alt=""
                  className="cb-astral-moons canto-amb-is-grid canto-ornament-hue-target"
                />
              </>
            )}
            {resolvedCfg.show_board_header && boardTitle && (
              <div
                className="cb-astral-header"
                style={{ fontSize: fsTitle(11.5), fontFamily: boardFontFamily || undefined }}
              >
                <span style={{ color: "var(--couture-accent, #818cf8)" }}>✦</span>
                <span>{boardTitle}</span>
                <span style={{ color: "var(--couture-accent, #818cf8)" }}>✦</span>
              </div>
            )}
          </div>
        </>
      )}

      <div
        className="cb-layer-content"
        style={{
          padding: hasShellBounds
            ? `${Math.round(102 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px ${Math.round(52 * resolvedCfg.card_padding)}px ${Math.round(36 * resolvedCfg.card_padding)}px`
            : `${Math.round(12 * resolvedCfg.card_padding)}px`,
          opacity: resolvedCfg.text_opacity,
        }}
      >
        {/* Editorial Tabbed Obsidian Now-Playing Deck */}
        {resolvedCfg.show_now_playing && (
        <div>
          {resolvedCfg.show_badges && (
            <div className="flex items-stretch gap-1" style={{ marginBottom: "-1px", position: "relative", zIndex: 5 }}>
              <span
                style={{
                  padding: "2px 12px",
                  clipPath: "polygon(0 0, calc(100% - 7px) 0, 100% 100%, 0 100%)",
                  background: "linear-gradient(90deg, #fbbf24, #fef08a)",
                  color: "#1c1004",
                  fontFamily: "ui-monospace, Microsoft YaHei UI, monospace",
                  fontWeight: 900,
                  fontSize: fsMeta(10.5),
                }}
              >
                ◐ NOW PLAYING
              </span>
              {badge && (
                <span
                  style={{
                    padding: "2px 8px",
                    background: "rgba(11, 15, 29, 0.96)",
                    border: "1px solid rgba(165, 180, 252, 0.6)",
                    color: "#e0e7ff",
                    fontSize: fsMeta(10.5),
                    fontWeight: 700,
                  }}
                >
                  {badge.label}
                </span>
              )}
              {overlay.show_requester && requesterName && (
                <BoardScrollText
                  animOn={animOn}
                  className="max-w-[200px]"
                  style={{
                    padding: "2px 8px",
                    background: "rgba(11, 15, 29, 0.94)",
                    border: "1px solid rgba(148, 163, 184, 0.45)",
                    color: "#cbd5e1",
                    fontSize: fsMeta(10.5),
                  }}
                >
                  REQ // {requesterName}
                </BoardScrollText>
              )}
            </div>
          )}

          <div
            className={`cb-astral-hero ${animOn ? "animate-track-enter" : ""}`}
            style={
              resolvedCfg.card_bg_opacity < 0.99
                ? {
                    background:
                      resolvedCfg.card_bg_opacity <= 0.02
                        ? "transparent"
                        : `linear-gradient(112deg, rgba(16, 20, 42, ${(0.96 * resolvedCfg.card_bg_opacity).toFixed(2)}), rgba(8, 11, 24, ${(0.97 * resolvedCfg.card_bg_opacity).toFixed(2)}))`,
                    borderColor: resolvedCfg.card_bg_opacity <= 0.02 ? "transparent" : undefined,
                  }
                : undefined
            }
          >
            <AssetSlot
              src="./danmaku-assets/astral/astral-constellation-grid.svg"
              alt=""
              style={{
                position: "absolute",
                right: 0,
                top: 0,
                height: "100%",
                width: "190px",
                objectFit: "cover",
                opacity: 0.65,
                pointerEvents: "none",
              }}
            />
            {nowPlaying ? (
              <div className="relative z-10 flex items-center gap-3.5">
                {resolvedCfg.show_cover && (
                  <div
                    className="relative shrink-0 overflow-hidden"
                    style={{
                      width: `${coverSizePx}px`,
                      height: `${coverSizePx}px`,
                      borderRadius: coverRadius,
                      border: "1.4px solid rgba(251, 191, 36, 0.8)",
                      backgroundColor: "rgba(8, 11, 24, 0.96)",
                    }}
                  >
                    <CoverImage
                      src={resolvedCoverUrl}
                      alt={nowPlaying.item.media.title}
                      className="h-full w-full object-cover"
                      serverPort={serverPort}
                      fallback={
                        <div className="flex h-full w-full items-center justify-center text-indigo-300">
                          <Music2 className="h-7 w-7" />
                        </div>
                      }
                    />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <BoardSongTitle
                    text={nowPlaying.item.media.title}
                    animOn={animOn}
                    style={{
                      fontSize: fsSong(18.5),
                      color: "#ffffff",
                      lineHeight: resolvedCfg.line_height,
                      fontWeight: Math.min(900, resolvedCfg.font_weight + 100),
                    }}
                  />
                  <BoardScrollText animOn={animOn} className="w-full" style={{ fontSize: fsMeta(13), color: "#a5b4fc" }}>
                    {nowPlaying.item.media.artist || "未知歌手"}
                  </BoardScrollText>
                  {resolvedCfg.show_progress && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#cbd5e1" }}>
                        {formatTime(nowPlaying.position_secs)}
                      </span>
                      <div className="relative h-[3px] flex-1 bg-slate-700/70">
                        <div
                          className="relative h-full transition-[width] duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundImage: "linear-gradient(90deg, var(--couture-accent, #818cf8), #e2e8f0, #fbbf24)",
                          }}
                        />
                      </div>
                      <span className="canto-mono shrink-0" style={{ fontSize: fsMeta(11), color: "#94a3b8" }}>
                        {formatTime(nowPlaying.duration_secs)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="relative z-10 flex items-center gap-3 py-2">
                <AssetSlot
                  src="./danmaku-assets/astral/astral-comet-gem.png"
                  alt=""
                  width={210}
                  height={240}
                  style={{ width: "36px", height: "42px", objectFit: "contain" }}
                />
                <div>
                  <div className="font-bold" style={{ fontSize: fsSong(16.5), color: "#f8fafc" }}>
                    月蚀星仪观测待命...
                  </div>
                  <div style={{ fontSize: fsMeta(12), color: "#94a3b8" }}>
                    发送「点歌 歌名」锁定下一颗星轨坐标
                  </div>
                </div>
              </div>
            )}

            {hasLyrics && nowPlaying?.lyric_now && (
              <div
                className="relative z-10 mt-2.5 border-l-2 px-3 py-1.5"
                style={{
                  borderLeftColor: "var(--couture-accent, #818cf8)",
                  background: "rgba(6, 9, 20, 0.78)",
                }}
              >
                <div className="whitespace-normal break-words font-bold" style={{ fontSize: fsLyric(15), color: "#ffffff" }}>
                  {nowPlaying.lyric_now.now.text || "◐ 轨道间奏 ◐"}
                </div>
                {overlay.show_translation && nowPlaying.lyric_trans?.text && (
                  <div className="whitespace-normal break-words" style={{ fontSize: fsLyric(12), color: "#cbd5e1" }}>
                    {nowPlaying.lyric_trans.text}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        )}

        {/* Ephemeris Queue */}
        {overlay.show_queue && (
          <div className="mt-3">
            <div
              className="canto-mono mb-1.5 flex items-center justify-between"
              style={{ fontSize: fsMeta(11), color: "#94a3b8" }}
            >
              <span>✦ EPHEMERIS QUEUE // 星轨序列</span>
              <span style={{ color: "#e0e7ff", fontWeight: 800 }}>{queue.length} TRACKS</span>
            </div>
            {queue.length === 0 ? (
              <div className="py-2 text-center" style={{ fontSize: fsQueue(12.5), color: "#94a3b8" }}>
                星图空轨待命 · 发弹幕点歌 ✦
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

        {/* Telemetry Marquee (normal flow — scales cleanly up to 36px!) */}
        {showMarquee && (
          <div className="cb-astral-telemetry">
            <div className="min-w-0 flex-1 overflow-hidden">
              {marqueeText ? (
                <BoardMarqueeStrip
                  text={marqueeText}
                  speedSecs={marqueeSpeed}
                  fontSizePx={marqueeFontSize}
                  className="w-full"
                  style={{ color: "#e2e8f0" }}
                  prefix={<span style={{ color: "#a5b4fc" }}>☾</span>}
                />
              ) : (
                <BoardScrollText animOn={animOn} className="w-full">
                  ☾ ASTRAL OBSERVATORY // {isPlaying ? "ORBIT LOCKED" : "STANDBY"}
                </BoardScrollText>
              )}
            </div>
            <span style={{ color: "#a5b4fc", flexShrink: 0 }}>
              {isPlaying ? "00°E · LIVE" : "00°E · SYNC"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
