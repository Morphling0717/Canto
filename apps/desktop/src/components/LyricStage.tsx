import React, { useEffect, useMemo, useRef, useState } from "react";
import { ScaledStageBox } from "./ScaledStageBox";
import { LyricPlaqueSkin } from "./lyrics/LyricPlaqueSkin";
import { LyricStageFxCanvas } from "./lyrics/LyricStageFxCanvas";
import { MiniHiFiTurntable } from "./lyrics/MiniHiFiTurntable";
import {
  buildTextShadow,
  createEmptyFrontier,
  hexToRgba,
  LyricWordTrack,
  mixHex,
  type LyricFrontierState,
} from "./lyrics/LyricWordTrack";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
  type SyncClockState,
} from "../utils/lyricSyncClock";
import { useSpectrumStreamRef } from "../utils/useSpectrumStream";
import {
  formatTime,
  normalizeLyricsStyleAndMotion,
  type LyricLine,
  type Lyrics,
  type LyricsWidgetConfig,
  type NowPlaying,
  type ObsSourceParam,
  type PlayerStatus,
} from "../types";

export interface TeleprompterOptions {
  /** Number of previous lines to show in desktop teleprompter (0..2, default 0) */
  prevCount?: number;
  /** Number of upcoming lines to show in desktop teleprompter (0..2, default 2) */
  nextCount?: number;
}

export interface LyricStageProps {
  status: PlayerStatus;
  nowPlaying?: NowPlaying | null;
  lyricsCfg: LyricsWidgetConfig;
  lyricOffsetMs?: number;
  videoPlaybackRate?: number;
  isLiveObs?: boolean;
  /** True when rendering inside the standalone Tauri floating teleprompter window */
  isDesktopTeleprompter?: boolean;
  /** Independent line-preview overrides when `isDesktopTeleprompter` is true */
  teleprompter?: TeleprompterOptions;
  /** In OverlayStudio demo preview, loop a synthetic 60fps karaoke clock so effects animate live */
  demoClockLoop?: boolean;
  /** Optional custom font stack computed by caller */
  fontFamily?: string;
  /** Legacy fallback className (superseded by LyricPlaqueSkin) */
  surfaceClassName?: string;
  /** OKLab cover-extracted primary accent color when `color_mode === "cover_auto"` */
  coverAccent?: string | null;
  /** OKLab cover-extracted secondary companion color when `color_mode === "cover_auto"` */
  coverSecondary?: string | null;
  /** Optional resolved album cover image URL for K-10 vinyl_marquee turntable */
  resolvedCoverUrl?: string | null;
  /** Local Rust backend port for `/ws/spectrum` audio-reactive FX */
  serverPort?: number;
  /** Bound audio/stage source (`auto` | `internal` | `wesing`) */
  stageSource?: ObsSourceParam;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function lineDisplayStart(line: LyricLine): number {
  const w0 = line.words?.[0];
  if (w0 && Number.isFinite(w0.start) && w0.start >= 0) {
    return Math.min(w0.start, line.time);
  }
  return line.time;
}

function findActiveIndex(lines: LyricLine[], t: number): number {
  if (!lines.length || !Number.isFinite(t)) return -1;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lineDisplayStart(lines[mid]) <= t) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo === 0) {
    return lineDisplayStart(lines[0]) <= t + 0.15 ? 0 : -1;
  }
  return lo - 1;
}

function findAlignedAuxLine(
  aux: Lyrics | undefined,
  primaryLines: LyricLine[],
  activeIdx: number,
): LyricLine | null {
  if (!aux || !aux.lines.length || activeIdx < 0 || activeIdx >= primaryLines.length) {
    return null;
  }
  const nowTime = primaryLines[activeIdx].time;
  const maxTol = 0.5;
  const prevTol =
    activeIdx > 0
      ? Math.min(Math.max(0, nowTime - primaryLines[activeIdx - 1].time) * 0.45, maxTol)
      : maxTol;
  const nextTol =
    activeIdx + 1 < primaryLines.length
      ? Math.min(Math.max(0, primaryLines[activeIdx + 1].time - nowTime) * 0.45, maxTol)
      : maxTol;

  const minT = nowTime - prevTol;
  const maxT = nowTime + nextTol;

  let lo = 0;
  let hi = aux.lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (aux.lines[mid].time < minT) lo = mid + 1;
    else hi = mid;
  }

  let best: LyricLine | null = null;
  let bestDist = Infinity;
  for (let i = lo; i < aux.lines.length; i++) {
    const cand = aux.lines[i];
    if (cand.time > maxT) break;
    if (!cand.text.trim()) continue;
    const dist = Math.abs(cand.time - nowTime);
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  return best;
}

/**
 * 60fps interpolated playback clock hook:
 * Smoothly extrapolates between 4Hz ProgressTicks via requestAnimationFrame while playing,
 * freezes immediately when paused, snaps cleanly on track changes / seeks, and supports
 * looping demo preview in OverlayStudio.
 */
export function useInterpolatedPosition(
  trackId: string | null,
  anchorPos: number,
  duration: number,
  isPlaying: boolean,
  playbackRate: number,
  lyricOffsetMs: number,
  demoClockLoop: boolean,
  demoSpan: { start: number; end: number } | null,
  anchorAtMs?: number,
): number {
  const clockRef = useRef<SyncClockState>(
    createSyncClockState(trackId, anchorPos, duration, isPlaying, playbackRate),
  );
  const [livePos, setLivePos] = useState(anchorPos);

  useEffect(() => {
    const nextPos = ingestClockTick(
      clockRef.current,
      {
        trackKey: trackId,
        positionSecs: anchorPos,
        positionAtMs: anchorAtMs,
        durationSecs: duration,
        playing: isPlaying,
        rate: playbackRate,
      },
      performance.now(),
      Date.now(),
    );
    setLivePos(nextPos);
  }, [trackId, anchorPos, anchorAtMs, duration, isPlaying, playbackRate]);

  useEffect(() => {
    if (demoClockLoop && demoSpan && demoSpan.end > demoSpan.start) {
      let rafId = 0;
      const spanDur = demoSpan.end - demoSpan.start + 0.9;
      const startPerf = performance.now();
      const tick = (now: number) => {
        const elapsed = ((now - startPerf) / 1000) % spanDur;
        setLivePos(demoSpan.start + Math.min(elapsed, demoSpan.end - demoSpan.start + 0.3));
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

    if (!isPlaying || !trackId) {
      return;
    }

    let rafId = 0;
    let lastRafPerf = performance.now();
    clockRef.current.lastFramePerf = lastRafPerf;

    const advance = (now: number) => {
      const next = advanceClockFrame(clockRef.current, now);
      setLivePos((prev) => (Math.abs(next - prev) < 1e-4 ? prev : next));
    };

    const tick = (now: number) => {
      lastRafPerf = now;
      advance(now);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    const fallbackTimer = window.setInterval(() => {
      const now = performance.now();
      if (now - lastRafPerf > 90) {
        advance(now);
      }
    }, 50);

    return () => {
      cancelAnimationFrame(rafId);
      window.clearInterval(fallbackTimer);
    };
  }, [isPlaying, trackId, duration, playbackRate, demoClockLoop, demoSpan?.start, demoSpan?.end]);

  return Math.max(0, livePos + lyricOffsetMs / 1000);
}

/**
 * CH-03 Standalone Karaoke Lyric Stage:
 * - Axis 1 (K-01..K-10): 10 architecturally distinct spatial compositions + 60fps Canvas 2D FX
 * - Axis 2 (`word_motion`): 8 orthogonal word-by-word motion styles (never locked to layout)
 * - Axis 3 (`theme` + decoupled `text_opacity` / `bg_opacity` / `stage_fx_intensity` + full custom colors)
 */
export const LyricStage: React.FC<LyricStageProps> = ({
  status,
  nowPlaying,
  lyricsCfg,
  lyricOffsetMs = 0,
  videoPlaybackRate = 1.0,
  isLiveObs = false,
  isDesktopTeleprompter = false,
  teleprompter,
  demoClockLoop = false,
  fontFamily,
  coverAccent,
  coverSecondary,
  resolvedCoverUrl,
  serverPort = 29580,
  stageSource = "auto",
}) => {
  const stageRootRef = useRef<HTMLDivElement | null>(null);
  const vinylDiscRef = useRef<HTMLDivElement | null>(null);
  const vinylAnchorRef = useRef<{ cx: number; cy: number; radius: number } | null>(null);
  const frontierRef = useRef<LyricFrontierState>(createEmptyFrontier());
  const prevKeyRef = useRef<string>("");
  const prevTextRef = useRef<string>("");
  const lineSeqRef = useRef<number>(1);
  const [exitedLine, setExitedLine] = useState<{ key: string; text: string } | null>(null);

  const { effectStyle, wordMotion } = useMemo(
    () => normalizeLyricsStyleAndMotion(lyricsCfg),
    [lyricsCfg.effect_style, lyricsCfg.word_motion],
  );

  const lTheme = isDesktopTeleprompter ? "transparent" : lyricsCfg.theme || "transparent";
  const isLightPlaque = lTheme === "playbill" && (lyricsCfg.bg_opacity ?? 0.78) > 0.35;

  const colorMode = lyricsCfg.color_mode || "custom";
  const lAccent =
    colorMode === "cover_auto" && coverAccent ? coverAccent : lyricsCfg.accent_color || "#f5b95f";
  const lSecondary =
    colorMode === "cover_auto" && coverSecondary
      ? coverSecondary
      : lyricsCfg.accent_secondary_color?.trim()
        ? lyricsCfg.accent_secondary_color.trim()
        : mixHex(lAccent, "#ffffff", 0.42);
  const lUnfilled = lyricsCfg.unfilled_color?.trim()
    ? lyricsCfg.unfilled_color.trim()
    : isLightPlaque
      ? "rgba(42, 33, 24, 0.56)"
      : "rgba(241, 245, 249, 0.62)";
  const lText = lyricsCfg.text_color || (isLightPlaque ? "#2c231a" : "#ffffff");
  const lRoma = lyricsCfg.roma_color?.trim()
    ? lyricsCfg.roma_color.trim()
    : mixHex(lAccent, isLightPlaque ? "#5a3d1a" : "#e2f2ff", 0.36);
  const lStrokeColor = lyricsCfg.stroke_color?.trim() || "#000000";

  // Decoupled independent opacities!
  const textOpacity = clamp(lyricsCfg.text_opacity ?? 1.0, 0.2, 1.0);
  const bgOpacity = isDesktopTeleprompter ? 0 : clamp(lyricsCfg.bg_opacity ?? 0.78, 0.0, 1.0);
  const stageFxIntensity = isDesktopTeleprompter
    ? 0
    : clamp(lyricsCfg.stage_fx_intensity ?? 1.0, 0.0, 1.8);
  const audioReactive = lyricsCfg.audio_reactive !== false;

  const backdropBlur = Math.round(clamp(lyricsCfg.backdrop_blur ?? 12, 0, 24));
  const cardPadding = clamp(lyricsCfg.card_padding ?? 1.0, 0.6, 1.6);
  const cornerRadius = Math.round(clamp(lyricsCfg.corner_radius ?? 18, 0, 48));
  const lScale = clamp(lyricsCfg.scale ?? 1.0, 0.5, 2.0);
  const lFontScale = clamp(lyricsCfg.font_scale ?? 1.2, 0.65, 2.4);
  const subFontScale = clamp(lyricsCfg.sub_font_scale ?? 0.85, 0.55, 1.35);
  const letterSpacing = clamp(lyricsCfg.letter_spacing ?? 1.0, -2, 16);
  const lineHeight = clamp(lyricsCfg.line_height ?? 1.45, 1.0, 2.2);
  const contextLineGap = Math.round(clamp(lyricsCfg.context_line_gap ?? 6, 0, 24));
  const fontWeight = Math.round(clamp(lyricsCfg.font_weight ?? 800, 300, 900));
  const strokeWidth = clamp(lyricsCfg.stroke_width ?? 2.0, 0, 6);
  const textShadowStrength = clamp(lyricsCfg.text_shadow_strength ?? 0.85, 0, 1.5);
  const activeGlow = lyricsCfg.active_glow !== false;
  const glowIntensity = clamp(lyricsCfg.glow_intensity ?? 1.0, 0, 2.0);
  const motionIntensity = clamp(lyricsCfg.motion_intensity ?? 1.0, 0.2, 1.8);
  const enableAnimations = lyricsCfg.enable_animations !== false;
  const showPrevNext = isDesktopTeleprompter ? true : lyricsCfg.show_prev_next !== false;
  const showTranslation = lyricsCfg.show_translation !== false;
  const showRoma = lyricsCfg.show_roma !== false;
  const showFurigana = lyricsCfg.show_furigana !== false;
  const align = (
    lyricsCfg.align === "left" || lyricsCfg.align === "right" ? lyricsCfg.align : "center"
  ) as "left" | "center" | "right";

  const isVerticalLayout = effectStyle === "vertical_scroll" && !isDesktopTeleprompter;
  const lWidth = isVerticalLayout
    ? Math.round(clamp(Math.min(lyricsCfg.width ?? 780, 460), 320, 520))
    : Math.round(clamp(lyricsCfg.width ?? 780, 360, 1400));

  const mainFontPx = Math.round(28 * lFontScale);
  const subFontPx = Math.max(11, Math.round(15 * lFontScale * subFontScale));
  const romaFontPx = Math.max(10, Math.round(13.5 * lFontScale * subFontScale));
  const contextFontPx = Math.max(12, Math.round(17 * lFontScale * Math.max(0.75, subFontScale)));

  const { primaryTrack, transTrack, romaTrack } = useMemo(() => {
    const list = nowPlaying?.lyrics ?? [];
    const primary = list.find((t) => t.lang !== "trans" && t.lang !== "roma" && t.lines.length > 0);
    const trans = list.find((t) => t.lang === "trans" && t.lines.length > 0);
    const roma = list.find((t) => t.lang === "roma" && t.lines.length > 0);
    return { primaryTrack: primary, transTrack: trans, romaTrack: roma };
  }, [nowPlaying?.lyrics]);

  const primaryLines = primaryTrack?.lines ?? [];
  const hasFullLines = primaryLines.length > 0;
  const trackId = nowPlaying?.item.id ?? null;
  const isPlaying = status === "playing";
  const effectiveRate = nowPlaying?.effective_mode === "video_stage" ? videoPlaybackRate : 1.0;

  // Compute demo loop span across 3-4 lines so K-03 Duet / K-02 Ghost Exit / K-01 Glitch animate smoothly in Darkroom!
  const demoSpan = useMemo(() => {
    if (!demoClockLoop || !hasFullLines) return null;
    const baseIdx = Math.max(
      0,
      Math.min(primaryLines.length - 1, nowPlaying?.lyric_now?.index ?? 0),
    );
    const startLine = primaryLines[baseIdx];
    const endIdx = Math.min(primaryLines.length - 1, baseIdx + 2);
    const endLine = primaryLines[endIdx];
    const start = lineDisplayStart(startLine);
    const endWords = endLine.words ?? [];
    const lastWord = endWords[endWords.length - 1];
    const end = lastWord
      ? lastWord.start + Math.max(0.35, lastWord.duration)
      : endLine.end_time ?? endLine.time + 3.6;
    return { start, end: Math.max(start + 3.5, end) };
  }, [demoClockLoop, hasFullLines, primaryLines, nowPlaying?.lyric_now?.index]);

  const combinedLyricOffsetMs = clamp(
    lyricOffsetMs + (nowPlaying?.track_lyric_offset_ms ?? 0),
    -10000,
    10000,
  );

  const livePos = useInterpolatedPosition(
    trackId,
    nowPlaying?.position_secs ?? 0,
    nowPlaying?.duration_secs ?? 0,
    isPlaying,
    effectiveRate,
    combinedLyricOffsetMs,
    demoClockLoop,
    demoSpan,
    nowPlaying?.position_at_ms,
  );

  // Live Rust `/ws/spectrum` subscription (shared zero-rerender mutable ref)
  const { frameRef: spectrumFrameRef, lastRecvPerfRef } = useSpectrumStreamRef(
    audioReactive && stageFxIntensity > 0.01 && !isDesktopTeleprompter,
    serverPort,
    stageSource,
  );

  // Resolve active, prev, next, translation, and roma lines
  const activeIdx = hasFullLines ? findActiveIndex(primaryLines, livePos) : -1;
  const activeLine: LyricLine | null =
    hasFullLines && activeIdx >= 0
      ? primaryLines[activeIdx]
      : nowPlaying?.lyric_now?.now ?? null;

  const prev1: LyricLine | null =
    hasFullLines && activeIdx > 0
      ? primaryLines[activeIdx - 1]
      : nowPlaying?.lyric_now?.prev?.[nowPlaying.lyric_now.prev.length - 1] ?? null;
  const prev2: LyricLine | null =
    hasFullLines && activeIdx > 1
      ? primaryLines[activeIdx - 2]
      : nowPlaying?.lyric_now?.prev && nowPlaying.lyric_now.prev.length >= 2
        ? nowPlaying.lyric_now.prev[nowPlaying.lyric_now.prev.length - 2]
        : null;
  const next1: LyricLine | null =
    hasFullLines && activeIdx >= 0 && activeIdx + 1 < primaryLines.length
      ? primaryLines[activeIdx + 1]
      : nowPlaying?.lyric_now?.next?.[0] ?? null;
  const next2: LyricLine | null =
    hasFullLines && activeIdx >= 0 && activeIdx + 2 < primaryLines.length
      ? primaryLines[activeIdx + 2]
      : nowPlaying?.lyric_now?.next?.[1] ?? null;

  const transLine: LyricLine | null =
    hasFullLines && activeIdx >= 0
      ? findAlignedAuxLine(transTrack, primaryLines, activeIdx)
      : nowPlaying?.lyric_trans ?? null;
  const romaLine: LyricLine | null =
    hasFullLines && activeIdx >= 0
      ? findAlignedAuxLine(romaTrack, primaryLines, activeIdx)
      : nowPlaying?.lyric_roma ?? null;

  const activeLineKey = activeLine
    ? `${trackId ?? "demo"}:${activeIdx}:${activeLine.time.toFixed(2)}`
    : "idle";

  // Track line transitions for Canvas 2D shockwaves/slashes & K-02 ghost-exit float-up
  useEffect(() => {
    if (activeLineKey !== prevKeyRef.current) {
      if (prevTextRef.current && prevKeyRef.current && prevKeyRef.current !== "idle") {
        setExitedLine({ key: `${prevKeyRef.current}-${lineSeqRef.current}`, text: prevTextRef.current });
      }
      prevKeyRef.current = activeLineKey;
      prevTextRef.current = activeLine?.text ?? "";
      lineSeqRef.current += 1;
    }
  }, [activeLineKey, activeLine?.text]);

  useEffect(() => {
    if (!exitedLine) return;
    const t = window.setTimeout(() => setExitedLine(null), 540);
    return () => window.clearTimeout(t);
  }, [exitedLine]);

  // Measure K-10 vinyl disc exact center relative to stageRootRef so 360° sound ring locks pixel-perfectly
  useEffect(() => {
    if (effectStyle !== "vinyl_marquee") {
      vinylAnchorRef.current = null;
      return;
    }
    const measureVinyl = () => {
      const rootEl = stageRootRef.current;
      const discEl = vinylDiscRef.current;
      if (!rootEl || !discEl) return;
      const rr = rootEl.getBoundingClientRect();
      const dr = discEl.getBoundingClientRect();
      if (rr.width <= 0 || rr.height <= 0 || dr.width <= 0) return;
      const invX = rootEl.offsetWidth > 0 ? rootEl.offsetWidth / rr.width : 1;
      const invY = rootEl.offsetHeight > 0 ? rootEl.offsetHeight / rr.height : 1;
      vinylAnchorRef.current = {
        cx: (dr.left + dr.width * 0.5 - rr.left) * invX,
        cy: (dr.top + dr.height * 0.5 - rr.top) * invY,
        radius: (dr.width * 0.5) * invX,
      };
    };
    measureVinyl();
    const rafId = window.requestAnimationFrame(measureVinyl);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && stageRootRef.current) {
      ro = new ResizeObserver(measureVinyl);
      ro.observe(stageRootRef.current);
      if (vinylDiscRef.current) ro.observe(vinylDiscRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [effectStyle, lTheme, cardPadding, lWidth, lFontScale, activeLineKey]);

  // Compute overall line progress 0..1
  const lineProgress = useMemo(() => {
    if (!activeLine) return 0;
    const words = activeLine.words ?? [];
    if (words.length > 0) {
      const s0 = words[0].start;
      const last = words[words.length - 1];
      const e0 = last.start + Math.max(0.15, last.duration);
      return clamp((livePos - s0) / Math.max(0.25, e0 - s0), 0, 1);
    }
    const nextStart = next1 ? lineDisplayStart(next1) : activeLine.end_time ?? activeLine.time + 4.0;
    const dur = Math.max(0.6, nextStart - activeLine.time);
    return clamp((livePos - activeLine.time) / dur, 0, 1);
  }, [activeLine, livePos, next1]);

  const songTitle = nowPlaying?.item.media.title || "歌匣 · 实时舞台";
  const songArtist = nowPlaying?.item.media.artist || "";
  const durationSecs = nowPlaying?.duration_secs ?? 0;
  const songPct = durationSecs > 0 ? clamp((livePos / durationSecs) * 100, 0, 100) : lineProgress * 100;

  // Empty / idle handling
  if (!activeLine) {
    if (isLiveObs || isDesktopTeleprompter) {
      return null;
    }
    return (
      <ScaledStageBox widthPx={lWidth} scale={lScale} fitViewport={false}>
        <div style={{ width: `${lWidth}px`, fontFamily }}>
          <LyricPlaqueSkin
            theme={lTheme}
            accentColor={lAccent}
            secondaryColor={lSecondary}
            bgColor={lyricsCfg.bg_color}
            bgOpacity={bgOpacity}
            backdropBlur={backdropBlur}
            cornerRadius={cornerRadius}
            cardPadding={cardPadding}
            enableAnimations={enableAnimations}
            isLiveObs={isLiveObs}
            align={align}
          >
            <div
              className="py-6 text-center text-sm"
              style={{ color: lText, opacity: textOpacity * 0.65 }}
            >
              播放歌曲或开启演示数据后，这里将实时呈现 60fps 逐字舞台歌词
            </div>
          </LyricPlaqueSkin>
        </div>
      </ScaledStageBox>
    );
  }

  const subShadow = buildTextShadow(lStrokeColor, textShadowStrength * 0.85);
  const auxStrokeCss =
    strokeWidth > 0.05 ? `${Math.max(0.5, strokeWidth * 0.55).toFixed(1)}px ${lStrokeColor}` : "0px transparent";
  const contextColor = isLightPlaque ? "rgba(42, 33, 24, 0.55)" : hexToRgba(lText, 0.52);

  // Shared roma + translation sub-tracks renderer
  const renderRomaTrack = (overrideAlign?: "left" | "center" | "right", compact = false) => {
    if (!showRoma || !romaLine || !romaLine.text.trim()) return null;
    const romaWords = romaLine.roma_words ?? romaLine.words ?? [];
    const targetAlign = overrideAlign ?? align;
    return (
      <div
        className="leading-snug"
        style={{
          fontSize: `${compact ? Math.max(10, romaFontPx - 1) : romaFontPx}px`,
          textAlign: targetAlign,
          letterSpacing: `${Math.max(0, letterSpacing * 0.45)}px`,
          paintOrder: "stroke fill",
          WebkitTextStroke: auxStrokeCss,
          textShadow: subShadow,
        }}
      >
        {romaWords.length > 0 ? (
          romaWords.map((rw, idx) => {
            const p = clamp((livePos - rw.start) / Math.max(0.06, rw.duration || 0.2), 0, 1);
            return (
              <span
                key={idx}
                style={{
                  color: p > 0.15 ? lRoma : hexToRgba(lRoma, 0.55),
                  transition: "color 120ms linear",
                }}
              >
                {rw.text}
              </span>
            );
          })
        ) : (
          <span style={{ color: lRoma, opacity: 0.88 }}>{romaLine.text}</span>
        )}
      </div>
    );
  };

  const renderTransTrack = (
    overrideAlign?: "left" | "center" | "right",
    extraStyle?: React.CSSProperties,
  ) => {
    if (!showTranslation || !transLine || !transLine.text.trim()) return null;
    return (
      <div
        className="leading-snug"
        style={{
          fontSize: `${subFontPx}px`,
          fontWeight: Math.min(600, Math.max(400, fontWeight - 200)),
          color: hexToRgba(lText, 0.88),
          textAlign: overrideAlign ?? align,
          letterSpacing: `${Math.max(0, letterSpacing * 0.4)}px`,
          paintOrder: "stroke fill",
          WebkitTextStroke: auxStrokeCss,
          textShadow: subShadow,
          ...extraStyle,
        }}
      >
        {transLine.text}
      </div>
    );
  };

  const renderContextText = (
    line: LyricLine | null,
    opacityMul: number,
    overrideAlign?: "left" | "center" | "right",
    extraStyle?: React.CSSProperties,
  ) => {
    if (!line || !line.text.trim()) return null;
    return (
      <div
        className="truncate leading-snug transition-all duration-300"
        style={{
          fontSize: `${contextFontPx}px`,
          fontWeight: Math.max(400, fontWeight - 200),
          color: contextColor,
          opacity: opacityMul,
          textAlign: overrideAlign ?? align,
          letterSpacing: `${Math.max(0, letterSpacing * 0.5)}px`,
          paintOrder: "stroke fill",
          WebkitTextStroke: auxStrokeCss,
          textShadow: subShadow,
          ...extraStyle,
        }}
      >
        {line.text}
      </div>
    );
  };

  const sharedWordProps = {
    line: activeLine,
    lineKey: activeLineKey,
    lineSeq: lineSeqRef.current,
    positionSecs: livePos,
    lineProgress,
    wordMotion,
    accentColor: lAccent,
    secondaryColor: lSecondary,
    unfilledColor: lUnfilled,
    romaColor: lRoma,
    strokeColor: lStrokeColor,
    strokeWidth,
    textShadowStrength,
    activeGlow,
    glowIntensity,
    motionIntensity,
    enableAnimations,
    showFurigana,
    fontSizePx: mainFontPx,
    fontWeight,
    letterSpacingPx: letterSpacing,
    lineHeight,
    stageRootRef,
    frontierRef,
    drivesFrontier: true,
  };

  // =========================================================================
  // TELEPROMPTER FAST PATH (Always clean multi-line readability)
  // =========================================================================
  if (isDesktopTeleprompter) {
    const pCount = teleprompter?.prevCount ?? 0;
    const nCount = teleprompter?.nextCount ?? 2;
    return (
      <div
        ref={stageRootRef}
        className="relative w-full select-none"
        style={{ fontFamily, opacity: textOpacity }}
      >
        <div className="flex flex-col" style={{ gap: `${contextLineGap}px` }}>
          {pCount >= 2 && renderContextText(prev2, 0.45)}
          {pCount >= 1 && renderContextText(prev1, 0.7)}
          <LyricWordTrack {...sharedWordProps} align={align} drivesFrontier={false} />
          {renderRomaTrack(align)}
          {renderTransTrack(align)}
          {nCount >= 1 && renderContextText(next1, 0.76)}
          {nCount >= 2 && renderContextText(next2, 0.48)}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 10 BOLD, ARCHITECTURALLY DISTINCT STAGE COMPOSITIONS (K-01..K-10)
  // =========================================================================
  const renderStageComposition = () => {
    switch (effectStyle) {
      // K-01: 蓝闪舞台 (Blue Morpho Stage Main)
      case "morpho_stage": {
        return (
          <div className="relative flex flex-col pt-9 pb-3" style={{ gap: `${Math.max(4, contextLineGap)}px` }}>
            {/* Minimal architectural top telemetry bar */}
            {stageFxIntensity > 0.01 && (
              <div
                className="canto-mono flex items-center justify-between px-3 text-[10px] tracking-[0.16em]"
                style={{ color: hexToRgba(lAccent, 0.78) }}
              >
                <span className="max-w-[60%] truncate uppercase">
                  {songTitle}
                  {songArtist ? ` // ${songArtist}` : ""}
                </span>
                <span className="tabular-nums opacity-85">
                  {formatTime(livePos)}
                  {durationSecs > 0 ? ` / ${formatTime(durationSecs)}` : ""}
                </span>
              </div>
            )}

            {/* Main lyric with line-switch cyan/magenta RGB glitch ghosts */}
            <div className="relative px-4 pt-3 pb-2">
              {enableAnimations && stageFxIntensity > 0.01 && (
                <>
                  <div
                    key={`ga-${lineSeqRef.current}`}
                    aria-hidden="true"
                    className="canto-lyric-rgb-glitch pointer-events-none absolute inset-x-4 top-3 select-none break-words"
                    style={{
                      fontSize: `${mainFontPx}px`,
                      fontWeight,
                      lineHeight,
                      letterSpacing: `${letterSpacing}px`,
                      textAlign: align,
                      color: "#00fff9",
                      mixBlendMode: "screen",
                    }}
                  >
                    {activeLine.text}
                  </div>
                  <div
                    key={`gb-${lineSeqRef.current}`}
                    aria-hidden="true"
                    className="canto-lyric-rgb-glitch pointer-events-none absolute inset-x-4 top-3 select-none break-words"
                    style={{
                      fontSize: `${mainFontPx}px`,
                      fontWeight,
                      lineHeight,
                      letterSpacing: `${letterSpacing}px`,
                      textAlign: align,
                      color: "#ff00c1",
                      mixBlendMode: "screen",
                      animationDelay: "35ms",
                    }}
                  >
                    {activeLine.text}
                  </div>
                </>
              )}
              <LyricWordTrack {...sharedWordProps} align={align} />
            </div>

            <div className="flex flex-col gap-1 px-4 pt-2">
              {renderRomaTrack(align)}
              {renderTransTrack(align)}
              {showPrevNext && renderContextText(next1, 0.56)}
            </div>
          </div>
        );
      }

      // K-02: 蝶影逐字 (Blue Morpho Origami Drift + Floating Ghost Exit)
      case "morpho_drift": {
        return (
          <div className="relative flex flex-col pt-12 pb-4" style={{ gap: `${Math.max(4, contextLineGap)}px` }}>
            {/* Exiting ghost lyric drifting upward */}
            {enableAnimations && exitedLine && (
              <div
                key={exitedLine.key}
                aria-hidden="true"
                className="canto-lyric-ghost-exit pointer-events-none absolute inset-x-4 top-4 truncate"
                style={{
                  fontSize: `${Math.round(mainFontPx * 0.74)}px`,
                  fontWeight: Math.max(500, fontWeight - 100),
                  color: hexToRgba(lAccent, 0.72),
                  textAlign: align,
                  letterSpacing: `${letterSpacing * 0.7}px`,
                }}
              >
                {exitedLine.text}
              </div>
            )}

            <div className="px-4 py-1">
              <LyricWordTrack {...sharedWordProps} align={align} />
            </div>

            <div className="flex flex-col gap-1 px-4 pt-2">
              {renderRomaTrack(align)}
              {renderTransTrack(align)}
              {showPrevNext && renderContextText(next1, 0.52)}
            </div>
          </div>
        );
      }

      // K-03: 双行接唱 (Interleaved Upper-Left / Lower-Right Broadcast KTV Duet)
      case "ktv_duet": {
        const isEvenActive = Math.max(0, activeIdx) % 2 === 0;
        const upperLine = isEvenActive ? activeLine : next1;
        const lowerLine = isEvenActive ? next1 : activeLine;

        return (
          <div className="relative flex flex-col py-2" style={{ gap: `${Math.max(10, contextLineGap + 6)}px` }}>
            {/* Upper-Left Lane */}
            <div className="flex flex-col items-start pr-12">
              {isEvenActive ? (
                <>
                  <LyricWordTrack {...sharedWordProps} align="left" />
                  <div className="mt-1 flex flex-col gap-0.5">
                    {renderRomaTrack("left", true)}
                    {renderTransTrack("left")}
                  </div>
                </>
              ) : (
                <div
                  className="max-w-full truncate"
                  style={{
                    fontSize: `${Math.round(mainFontPx * 0.84)}px`,
                    fontWeight: Math.max(500, fontWeight - 100),
                    color: lUnfilled,
                    opacity: 0.62,
                    letterSpacing: `${letterSpacing}px`,
                    paintOrder: "stroke fill",
                    WebkitTextStroke: auxStrokeCss,
                    textShadow: subShadow,
                  }}
                >
                  {upperLine?.text || ""}
                </div>
              )}
            </div>

            {/* Lower-Right Lane */}
            <div className="flex flex-col items-end pl-12">
              {!isEvenActive ? (
                <>
                  <LyricWordTrack {...sharedWordProps} align="right" />
                  <div className="mt-1 flex flex-col items-end gap-0.5">
                    {renderRomaTrack("right", true)}
                    {renderTransTrack("right")}
                  </div>
                </>
              ) : (
                <div
                  className="max-w-full truncate"
                  style={{
                    fontSize: `${Math.round(mainFontPx * 0.84)}px`,
                    fontWeight: Math.max(500, fontWeight - 100),
                    color: lUnfilled,
                    opacity: 0.62,
                    letterSpacing: `${letterSpacing}px`,
                    paintOrder: "stroke fill",
                    WebkitTextStroke: auxStrokeCss,
                    textShadow: subShadow,
                  }}
                >
                  {lowerLine?.text || ""}
                </div>
              )}
            </div>
          </div>
        );
      }

      // K-04: 竖排诗笺 (True Vertical Calligraphy Scroll `writing-mode: vertical-rl`)
      case "vertical_scroll": {
        const scrollMaxH = Math.round(clamp(380 * Math.max(0.85, lFontScale * 0.82), 300, 560));
        return (
          <div
            className="relative flex flex-row-reverse items-start justify-center gap-4 px-3 py-4"
            style={{ minHeight: `${Math.min(scrollMaxH, 340)}px`, maxHeight: `${scrollMaxH}px` }}
          >
            {/* Rightmost: Previous faded vertical column */}
            {showPrevNext && prev1 && prev1.text.trim() && (
              <div
                className="overflow-hidden"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 36}px`,
                  fontSize: `${contextFontPx}px`,
                  fontWeight: Math.max(400, fontWeight - 200),
                  color: contextColor,
                  opacity: 0.56,
                  letterSpacing: `${Math.max(1, letterSpacing * 0.8)}px`,
                  textShadow: subShadow,
                }}
              >
                {prev1.text}
              </div>
            )}

            {/* Center Hero: Active Vertical Calligraphy Track (sweeps top -> bottom!) */}
            <div className="flex shrink-0 items-start" style={{ maxHeight: `${scrollMaxH - 28}px` }}>
              <LyricWordTrack
                {...sharedWordProps}
                vertical={true}
                letterSpacingPx={Math.max(1.5, letterSpacing)}
                lineHeight={Math.max(1.3, lineHeight)}
              />
            </div>

            {/* Translation Vertical Sub-Column */}
            {showTranslation && transLine && transLine.text.trim() && (
              <div
                className="overflow-hidden pt-5"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 52}px`,
                  fontSize: `${subFontPx}px`,
                  color: hexToRgba(lText, 0.82),
                  letterSpacing: `${Math.max(0.5, letterSpacing * 0.5)}px`,
                  textShadow: subShadow,
                  WebkitTextStroke: auxStrokeCss,
                  paintOrder: "stroke fill",
                }}
              >
                {transLine.text}
              </div>
            )}

            {/* Next Vertical Whisper Column */}
            {showPrevNext && next1 && next1.text.trim() && (
              <div
                className="overflow-hidden pt-3"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 44}px`,
                  fontSize: `${contextFontPx}px`,
                  fontWeight: Math.max(400, fontWeight - 200),
                  color: contextColor,
                  opacity: 0.62,
                  letterSpacing: `${Math.max(1, letterSpacing * 0.75)}px`,
                  textShadow: subShadow,
                }}
              >
                {next1.text}
              </div>
            )}

            {/* Far Left: Traditional Vertical Title Colophon & Seal Stamp */}
            <div className="flex shrink-0 flex-col items-center gap-2.5 self-end pb-1 pl-1">
              <span
                className="rounded-[4px] border px-1 py-0.5 text-[10px] font-bold leading-none"
                style={{
                  borderColor: hexToRgba(lAccent, 0.8),
                  backgroundColor: hexToRgba(lAccent, 0.2),
                  color: lAccent,
                }}
              >
                歌
              </span>
              <div
                className="max-h-[160px] overflow-hidden text-[11px] tracking-[0.22em]"
                style={{
                  writingMode: "vertical-rl",
                  color: hexToRgba(lText, 0.68),
                  textShadow: subShadow,
                }}
              >
                {songTitle}
              </div>
            </div>
          </div>
        );
      }

      // K-05: 杂志分栏 (Asymmetric Editorial Magazine Split + Giant Track Index)
      case "editorial_split": {
        const lineNum = String(Math.max(1, activeIdx + 1)).padStart(2, "0");
        return (
          <div className="relative grid grid-cols-[minmax(0,1.45fr)_1px_minmax(0,0.95fr)] items-center gap-4 pl-6 pr-2 py-2.5">
            {/* Left Primary Headline Column */}
            <div className="relative flex min-w-0 flex-col gap-1.5">
              <div className="flex items-baseline gap-2.5">
                <span
                  className="canto-mono shrink-0 text-[22px] font-bold leading-none tracking-tighter"
                  style={{ color: hexToRgba(lAccent, 0.72) }}
                >
                  {lineNum}
                </span>
                <span
                  className="canto-mono truncate text-[9.5px] uppercase tracking-[0.18em]"
                  style={{ color: hexToRgba(lText, 0.52) }}
                >
                  {songTitle}
                </span>
              </div>
              <LyricWordTrack {...sharedWordProps} align="left" />
              {renderRomaTrack("left", true)}
            </div>

            {/* Center Architectural Divider */}
            <div
              aria-hidden="true"
              className="h-full min-h-[64px] w-[1px]"
              style={{
                backgroundImage: `linear-gradient(180deg, transparent, ${hexToRgba(lAccent, 0.65)}, transparent)`,
              }}
            />

            {/* Right Editorial Companion Rail */}
            <div className="flex min-w-0 flex-col justify-center gap-1.5">
              <div
                className="canto-mono text-[9px] uppercase tracking-[0.2em]"
                style={{ color: hexToRgba(lSecondary, 0.72) }}
              >
                {songArtist || "CANTO EDITORIAL"}
              </div>
              {renderTransTrack("left", { fontStyle: "italic" })}
              {showPrevNext && next1 && (
                <div className="mt-1 border-t border-white/10 pt-1">
                  {renderContextText(next1, 0.64, "left")}
                </div>
              )}
            </div>
          </div>
        );
      }

      // K-06: 剧场宽幕 (2.35:1 Widescreen Cinema Subtitle + Timecode Progress Needle)
      case "cinema_scope": {
        return (
          <div className="relative flex flex-col px-5 py-3.5" style={{ gap: `${Math.max(4, contextLineGap)}px` }}>
            {showPrevNext && renderContextText(prev1, 0.45)}
            <div className="py-1">
              <LyricWordTrack
                {...sharedWordProps}
                align={align}
                letterSpacingPx={letterSpacing + 0.8}
              />
            </div>
            {renderRomaTrack(align)}
            {renderTransTrack(align)}
            {showPrevNext && renderContextText(next1, 0.5)}

            {/* Widescreen Timecode & Micro Progress Needle */}
            <div className="mt-1.5 flex items-center gap-3 pt-1">
              <span
                className="canto-mono shrink-0 text-[9.5px] tabular-nums tracking-wider"
                style={{ color: hexToRgba(lText, 0.6) }}
              >
                {formatTime(livePos)}
              </span>
              <div className="relative h-[2px] flex-1 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${songPct.toFixed(1)}%`,
                    backgroundImage: `linear-gradient(90deg, ${lAccent}, ${lSecondary})`,
                  }}
                />
              </div>
              <span
                className="canto-mono max-w-[160px] shrink-0 truncate text-[9.5px] tracking-wider"
                style={{ color: hexToRgba(lAccent, 0.78) }}
              >
                {songTitle}
              </span>
            </div>
          </div>
        );
      }

      // K-07: 声波地平 (Active Lyric Above Real FFT Bezier Horizon + Reflected Translation Below)
      case "waveform_horizon": {
        return (
          <div className="relative flex flex-col px-4 py-2">
            {/* Upper Sky: Active Lyric & Roma */}
            <div className="flex flex-col gap-1 pb-2">
              {showPrevNext && renderContextText(prev1, 0.42)}
              <LyricWordTrack {...sharedWordProps} align={align} />
              {renderRomaTrack(align, true)}
            </div>

            {/* Dedicated 44px Acoustic Horizon Band (painted live by LyricStageFxCanvas) */}
            <div
              aria-hidden="true"
              className="relative my-0.5 flex h-[38px] items-center justify-center"
            >
              <div
                className="h-[1px] w-full opacity-35"
                style={{
                  backgroundImage: `linear-gradient(90deg, transparent, ${lAccent}, transparent)`,
                }}
              />
            </div>

            {/* Lower Water Reflection: Translation & Upcoming */}
            <div className="flex flex-col gap-0.5 pt-1">
              {renderTransTrack(align)}
              {showPrevNext && renderContextText(next1, 0.56)}
            </div>
          </div>
        );
      }

      // K-08: 景深阶梯 (5-Line 3D Perspective Depth Theater + Volumetric Spotlights)
      case "depth_cascade": {
        const depthStepGap = Math.max(4, contextLineGap);
        return (
          <div
            className="relative flex flex-col px-4 py-3"
            style={{ gap: `${depthStepGap}px`, perspective: "820px" }}
          >
            {renderContextText(prev2, 0.26, align, {
              transform: "scale(0.84) rotateX(12deg)",
              filter: enableAnimations ? "blur(1.4px)" : undefined,
            })}
            {renderContextText(prev1, 0.5, align, {
              transform: "scale(0.92) rotateX(6deg)",
              filter: enableAnimations ? "blur(0.6px)" : undefined,
            })}
            <div className="py-1" style={{ transform: "translateZ(12px)" }}>
              <LyricWordTrack {...sharedWordProps} align={align} />
              <div className="mt-1 flex flex-col gap-0.5">
                {renderRomaTrack(align)}
                {renderTransTrack(align)}
              </div>
            </div>
            {renderContextText(next1, 0.54, align, {
              transform: "scale(0.92) rotateX(-6deg)",
              filter: enableAnimations ? "blur(0.5px)" : undefined,
            })}
            {renderContextText(next2, 0.28, align, {
              transform: "scale(0.84) rotateX(-12deg)",
              filter: enableAnimations ? "blur(1.3px)" : undefined,
            })}
          </div>
        );
      }

      // K-09: 斜切律动 (-2.5° Kinetic Slant + Giant Offset Watermark Echo)
      case "kinetic_slant": {
        const watermarkPx = Math.round(mainFontPx * 1.72);
        const slantPadY = Math.max(22, Math.round(watermarkPx * 0.28));
        return (
          <div
            className="relative overflow-visible px-7"
            style={{ paddingTop: `${slantPadY}px`, paddingBottom: `${slantPadY}px` }}
          >
            {/* Giant offset translucent echo watermark — single clean transform (no Tailwind
                `-translate-y-1/2` double-stack) + soft horizontal edge mask (no hard `truncate` clipping) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -inset-y-5 flex items-center select-none"
              style={{
                justifyContent:
                  align === "left"
                    ? "flex-start"
                    : align === "right"
                    ? "flex-end"
                    : "center",
                maskImage:
                  "linear-gradient(90deg, transparent 0%, black 7%, black 93%, transparent 100%)",
                WebkitMaskImage:
                  "linear-gradient(90deg, transparent 0%, black 7%, black 93%, transparent 100%)",
              }}
            >
              <span
                className="whitespace-nowrap font-black uppercase leading-none"
                style={{
                  fontSize: `${watermarkPx}px`,
                  color: hexToRgba(lAccent, 0.12),
                  letterSpacing: `${letterSpacing + 3}px`,
                  transform: "translate3d(14px, -2%, 0) skewX(-9deg) rotate(-2.5deg)",
                }}
              >
                {activeLine.text}
              </span>
            </div>

            <div
              key={`slant-${lineSeqRef.current}`}
              className={`relative flex flex-col ${enableAnimations ? "canto-lyric-slant-enter" : ""}`}
              style={{
                gap: `${Math.max(4, contextLineGap)}px`,
                transform: "skewX(-5deg) rotate(-2deg)",
              }}
            >
              <LyricWordTrack {...sharedWordProps} align={align} />
              <div className="flex flex-col gap-0.5 pl-2">
                {renderRomaTrack(align)}
                {renderTransTrack(align)}
                {showPrevNext && renderContextText(next1, 0.52)}
              </div>
            </div>
          </div>
        );
      }

      // K-10: 黑胶唱针 (Flagship Hi-Fi Precision Turntable + Right Dual-Track Lyrics)
      case "vinyl_marquee": {
        const spinning = isPlaying || demoClockLoop;
        return (
          <div className="relative flex items-center gap-5 px-4 py-3">
            {/* Left Flagship Hi-Fi Turntable Bay */}
            <MiniHiFiTurntable
              coverUrl={resolvedCoverUrl}
              accentColor={lAccent}
              secondaryColor={lSecondary}
              isPlaying={spinning}
              enableAnimations={enableAnimations}
              discRef={vinylDiscRef}
            />

            {/* Subtle Vertical Studio Hairline Divider */}
            <div
              aria-hidden="true"
              className="my-2 w-[1px] shrink-0 self-stretch"
              style={{
                background: `linear-gradient(180deg, transparent, ${hexToRgba(lAccent, 0.32)} 28%, ${hexToRgba(lSecondary, 0.24)} 72%, transparent)`,
              }}
            />

            {/* Right Lyric Rail */}
            <div className="flex min-w-0 flex-1 flex-col" style={{ gap: `${Math.max(4, contextLineGap)}px` }}>
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: spinning ? lAccent : "rgba(160,150,140,0.45)",
                    boxShadow: spinning ? `0 0 8px ${hexToRgba(lAccent, 0.8)}` : undefined,
                  }}
                />
                <span
                  className="canto-mono shrink-0 text-[9px] uppercase tracking-[0.18em]"
                  style={{ color: hexToRgba(lAccent, 0.72) }}
                >
                  33⅓ RPM
                </span>
                <span
                  className="canto-mono truncate text-[10px] tracking-[0.1em]"
                  style={{ color: hexToRgba(lText, 0.72) }}
                >
                  {songTitle}
                  {songArtist ? ` · ${songArtist}` : ""}
                </span>
              </div>
              <LyricWordTrack {...sharedWordProps} align="left" />
              {renderRomaTrack("left", true)}
              {renderTransTrack("left")}
              {showPrevNext && renderContextText(next1, 0.52, "left")}
            </div>
          </div>
        );
      }
    }
  };

  return (
    <ScaledStageBox
      widthPx={lWidth}
      scale={lScale}
      fitViewport={isLiveObs}
      stableRefHeightPx={isVerticalLayout ? 520 : 250}
      viewportPadding={28}
    >
      <div
        ref={stageRootRef}
        className="relative select-none"
        style={{ width: `${lWidth}px`, fontFamily }}
      >
        <LyricPlaqueSkin
          theme={lTheme}
          accentColor={lAccent}
          secondaryColor={lSecondary}
          bgColor={lyricsCfg.bg_color}
          bgOpacity={bgOpacity}
          backdropBlur={backdropBlur}
          cornerRadius={cornerRadius}
          cardPadding={cardPadding}
          enableAnimations={enableAnimations}
          isLiveObs={isLiveObs}
          align={align}
        >
          {/* Independent typography opacity wrapper (never affects plaque bgOpacity!) */}
          <div className="relative z-20" style={{ opacity: textOpacity }}>
            {renderStageComposition()}
          </div>
        </LyricPlaqueSkin>

        {/* 60fps Hardware-Accelerated Canvas 2D Live Stage FX Layer */}
        <LyricStageFxCanvas
          effectStyle={effectStyle}
          accentColor={lAccent}
          secondaryColor={lSecondary}
          stageFxIntensity={stageFxIntensity}
          glowIntensity={glowIntensity}
          audioReactive={audioReactive}
          isPlayingOrDemo={isPlaying || demoClockLoop}
          frontierRef={frontierRef}
          spectrumFrameRef={spectrumFrameRef}
          lastSpectrumPerfRef={lastRecvPerfRef}
          vinylAnchorRef={vinylAnchorRef}
          layerClassName={
            effectStyle === "depth_cascade" ||
            effectStyle === "waveform_horizon" ||
            effectStyle === "editorial_split" ||
            effectStyle === "vinyl_marquee"
              ? "z-[5]"
              : "z-30"
          }
        />
      </div>
    </ScaledStageBox>
  );
};
