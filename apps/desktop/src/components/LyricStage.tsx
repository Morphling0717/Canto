import React, { useEffect, useMemo, useRef, useState } from "react";
import { ScaledStageBox } from "./ScaledStageBox";
import { LyricPlaqueSkin } from "./lyrics/LyricPlaqueSkin";
import { LyricStageFxCanvas } from "./lyrics/LyricStageFxCanvas";
import { MiniHiFiTurntable } from "./lyrics/MiniHiFiTurntable";
import { OverflowAutoScroller } from "./danmaku/platform/primitives/OverflowAutoScroller";
import {
  CantoStageFxHost,
  useSharedStageFx,
  type CantoStageFxHandle,
} from "./theme/CantoStageFxHost";
import {
  computeRelativeLuminance,
  getThemeSuiteMeta,
  hexToRgbTuple,
  isExternalCantoThemeId,
  isLightSurface,
  normalizeCantoThemeId,
  normalizeFxQuality,
} from "./theme/cantoThemeSuites";
import { isCoutureSuiteTheme } from "./lyrics/platform/lyricsThemeContract";
import { hasCustomPackTopCrest, useExternalThemePack } from "./theme/externalThemePacks";
import {
  buildTextShadow,
  createEmptyFrontier,
  hexToRgba,
  LyricWordTrack,
  mixHex,
  type LyricFrontierState,
} from "./lyrics/LyricWordTrack";
import {
  findActiveIndex,
  findAlignedAuxLine,
  lineDisplayStart,
  useInterpolatedPosition,
} from "../utils/lyricHelpers";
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

export { useInterpolatedPosition };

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
  const horizonBandRef = useRef<HTMLDivElement | null>(null);
  const horizonAnchorYRef = useRef<number | null>(null);
  const frontierRef = useRef<LyricFrontierState>(createEmptyFrontier());
  const localFxRef = useRef<CantoStageFxHandle | null>(null);
  const sharedFx = useSharedStageFx();
  const prevKeyRef = useRef<string>("");
  const prevTrackIdRef = useRef<string | null>(null);
  const prevTextRef = useRef<string>("");
  const lineSeqRef = useRef<number>(1);
  const [exitedLine, setExitedLine] = useState<{ key: string; text: string } | null>(null);

  const { effectStyle, wordMotion } = useMemo(
    () => normalizeLyricsStyleAndMotion(lyricsCfg),
    [lyricsCfg.effect_style, lyricsCfg.word_motion],
  );

  const lTheme = isDesktopTeleprompter
    ? "morpho"
    : normalizeCantoThemeId(lyricsCfg.theme, "morpho");
  const extPack = useExternalThemePack(lTheme, serverPort);
  const themeMeta = getThemeSuiteMeta(lTheme);
  const fxQuality = normalizeFxQuality(lyricsCfg.fx_quality);
  const bgOpacity = isDesktopTeleprompter ? 0 : clamp(lyricsCfg.bg_opacity ?? 0.78, 0.0, 1.0);
  const isHollowSurface = !isDesktopTeleprompter && bgOpacity <= 0.12;
  const showStageFrame =
    !isDesktopTeleprompter &&
    lyricsCfg.show_stage_frame !== false &&
    clamp(lyricsCfg.frame_opacity ?? 0.95, 0.0, 1.0) > 0.01;
  const frameOpacity = isDesktopTeleprompter ? 0 : clamp(lyricsCfg.frame_opacity ?? 0.95, 0.0, 1.0);
  const showOrnaments = !isDesktopTeleprompter && lyricsCfg.show_ornaments !== false;
  const ornamentScale = clamp(lyricsCfg.ornament_scale ?? 1.0, 0.6, 1.4);
  const showStageHeader = !isDesktopTeleprompter && Boolean(lyricsCfg.show_stage_header);
  const stageTitle = (lyricsCfg.stage_title ?? "").trim();
  const ambientMotionEnabled = lyricsCfg.ambient_motion_enabled !== false;
  const ornamentHueSync = Boolean(lyricsCfg.ornament_hue_sync);
  const isLightPlaque =
    bgOpacity > 0.35 && isLightSurface(lTheme, lyricsCfg.bg_color);

  const colorMode = lTheme === "simple" ? "custom" : "theme_native";
  const lAccent =
    colorMode === "theme_native"
      ? isLightPlaque
        ? lTheme === "pastel"
          ? "#be185d"
          : "#8f1d32"
        : themeMeta.accent
      : lyricsCfg.accent_color || themeMeta.accent;
  const lSecondary =
    colorMode === "theme_native"
      ? isLightPlaque
        ? lTheme === "pastel"
          ? "#0284c7"
          : "#b45309"
        : themeMeta.secondary
      : lyricsCfg.accent_secondary_color?.trim()
        ? lyricsCfg.accent_secondary_color.trim()
        : mixHex(lAccent, "#ffffff", 0.42);

  // Auto-contrast guard: prevent unreadable dark ink saved from light themes on dark couture shells (and vice versa)
  const rawUnfilled = (lyricsCfg.unfilled_color || "").trim();
  const rawUnfilledLum =
    rawUnfilled && hexToRgbTuple(rawUnfilled) ? computeRelativeLuminance(rawUnfilled) : null;
  const isUnfilledUnreadable =
    rawUnfilledLum !== null &&
    ((!isLightPlaque && rawUnfilledLum < 0.16) || (isLightPlaque && rawUnfilledLum > 0.76));
  // Use OPAQUE muted ink for unfilled karaoke text so `paint-order: stroke fill` never bleeds dark outline through!
  const lUnfilled =
    colorMode === "custom" && rawUnfilled && !isUnfilledUnreadable
      ? rawUnfilled
      : isLightPlaque
        ? "#5c4d3e"
        : "#dbe5f3";

  const rawText = (lyricsCfg.text_color || "").trim();
  const rawTextLum = rawText && hexToRgbTuple(rawText) ? computeRelativeLuminance(rawText) : null;
  const isTextUnreadable =
    rawTextLum !== null &&
    ((!isLightPlaque && rawTextLum < 0.24) || (isLightPlaque && rawTextLum > 0.68));
  const lText =
    colorMode === "custom" && rawText && !isTextUnreadable
      ? rawText
      : isLightPlaque
        ? "#2c231a"
        : "#ffffff";

  const lRoma =
    colorMode === "custom" && lyricsCfg.roma_color?.trim()
      ? lyricsCfg.roma_color.trim()
      : mixHex(lAccent, isLightPlaque ? "#5a3d1a" : "#e2f2ff", 0.36);
  const lStrokeColor =
    (colorMode === "custom" && lyricsCfg.stroke_color?.trim()) ||
    (isLightPlaque ? "#ffffff" : "#000000");

  // Decoupled independent opacities & hollow-frame Couture awareness!
  const textOpacity = clamp(lyricsCfg.text_opacity ?? 1.0, 0.2, 1.0);
  const isCoutureFramed =
    !isDesktopTeleprompter &&
    (showStageFrame || bgOpacity > 0.01) &&
    (isCoutureSuiteTheme(lTheme) || isExternalCantoThemeId(lTheme));
  const stageFxIntensity = isDesktopTeleprompter
    ? 0
    : clamp(lyricsCfg.stage_fx_intensity ?? 1.0, 0.0, 1.8);
  const audioReactive = lyricsCfg.audio_reactive !== false;

  const backdropBlur = 0;
  const cardPadding = clamp(lyricsCfg.card_padding ?? 1.0, 0.6, 1.6);
  const cornerRadius = Math.round(clamp(lyricsCfg.corner_radius ?? 18, 0, 48));
  const lScale = clamp(lyricsCfg.scale ?? 1.0, 0.5, 2.0);
  const lFontScale = clamp(lyricsCfg.font_scale ?? 1.2, 0.65, 2.4);
  const subFontScale = clamp(lyricsCfg.sub_font_scale ?? 0.85, 0.55, 1.5);
  const transFontScale = clamp(lyricsCfg.trans_font_scale ?? subFontScale, 0.55, 1.5);
  const romaFontScale = clamp(lyricsCfg.roma_font_scale ?? subFontScale, 0.55, 1.5);
  const contextFontScale = clamp(
    lyricsCfg.context_font_scale ?? Math.max(0.75, subFontScale),
    0.55,
    1.5,
  );
  const letterSpacing = clamp(lyricsCfg.letter_spacing ?? 1.0, -2, 16);
  const lineHeight = clamp(lyricsCfg.line_height ?? 1.45, 1.0, 2.2);
  const contextLineGap = Math.round(clamp(lyricsCfg.context_line_gap ?? 6, 0, 24));
  const fontWeight = Math.round(clamp(lyricsCfg.font_weight ?? 800, 300, 900));
  const strokeWidth = clamp(lyricsCfg.stroke_width ?? 2.0, 0, 6);
  const textShadowStrength = clamp(lyricsCfg.text_shadow_strength ?? 0.85, 0, 1.5);
  const activeGlow = lyricsCfg.active_glow !== false;
  const glowIntensity =
    clamp(lyricsCfg.glow_intensity ?? 1.0, 0, 2.0) * (isLightPlaque ? 0.28 : 1.0);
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
    ? Math.round(clamp(lyricsCfg.width ?? 780, 320, 1200))
    : Math.round(clamp(lyricsCfg.width ?? 780, 360, 1400));

  const mainFontPx = Math.round(28 * lFontScale);
  const subFontPx = Math.max(13, Math.round(15.5 * lFontScale * transFontScale));
  const romaFontPx = Math.max(12, Math.round(13.8 * lFontScale * romaFontScale));
  const contextFontPx = Math.max(13.5, Math.round(17 * lFontScale * contextFontScale));
  const coverPaletteObj =
    coverAccent && coverSecondary ? { primary: coverAccent, secondary: coverSecondary } : null;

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

  // Publish zero-JS throttled audio-reactive CSS custom properties (`--canto-audio-level`, `--canto-audio-bass`)
  // onto `stageRootRef` so declarative v2 theme pack CSS can drive breathing glows & rims!
  useEffect(() => {
    const el = stageRootRef.current;
    if (!el) return;
    if (!audioReactive || isDesktopTeleprompter || (!isPlaying && !demoClockLoop)) {
      el.style.setProperty("--canto-audio-level", "0");
      el.style.setProperty("--canto-audio-bass", "0");
      return;
    }
    const id = window.setInterval(() => {
      const fr = spectrumFrameRef.current;
      const fresh = performance.now() - lastRecvPerfRef.current < 450;
      let lvl = fresh && fr ? Math.max(0, Math.min(1, fr.rms * 2.2)) : 0;
      let bass = fresh && fr ? Math.max(0, Math.min(1, fr.bass ?? lvl)) : 0;
      if (!fresh && demoClockLoop) {
        const t = performance.now() * 0.004;
        lvl = 0.28 + 0.22 * Math.sin(t);
        bass = 0.32 + 0.28 * Math.max(0, Math.sin(t * 1.4));
      }
      el.style.setProperty("--canto-audio-level", lvl.toFixed(3));
      el.style.setProperty("--canto-audio-bass", bass.toFixed(3));
    }, 36);
    return () => {
      window.clearInterval(id);
      el.style.setProperty("--canto-audio-level", "0");
      el.style.setProperty("--canto-audio-bass", "0");
    };
  }, [audioReactive, isDesktopTeleprompter, isPlaying, demoClockLoop, spectrumFrameRef, lastRecvPerfRef]);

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

  // Track line transitions for Canvas 2D shockwaves/slashes, K-02 ghost-exit, & subtle demand-driven theme FX bursts
  useEffect(() => {
    const trackChanged = Boolean(trackId && prevTrackIdRef.current && prevTrackIdRef.current !== trackId);
    prevTrackIdRef.current = trackId;

    if (activeLineKey !== prevKeyRef.current) {
      if (prevTextRef.current && prevKeyRef.current && prevKeyRef.current !== "idle") {
        setExitedLine({ key: `${prevKeyRef.current}-${lineSeqRef.current}`, text: prevTextRef.current });
      }
      prevKeyRef.current = activeLineKey;
      prevTextRef.current = activeLine?.text ?? "";
      lineSeqRef.current += 1;

      const isCouture =
        lTheme === "nocturne" ||
        lTheme === "astral" ||
        lTheme === "morpho" ||
        lTheme === "velvet_lace" ||
        lTheme === "sakura" ||
        lTheme === "cyber";
      if (
        !isDesktopTeleprompter &&
        enableAnimations &&
        stageFxIntensity > 0.05 &&
        fxQuality !== "minimal" &&
        (trackChanged || (isCouture && lineSeqRef.current % 3 === 0))
      ) {
        const payload = {
          id: `lyric-${lineSeqRef.current}`,
          theme: lTheme,
          accent: lAccent,
          secondary: lSecondary,
          priority: (trackChanged ? "normal" : "low") as "normal" | "low",
          intensity: Math.min(1.15, (trackChanged ? 0.85 : 0.55) * stageFxIntensity),
          originX: align === "left" ? 0.25 : align === "right" ? 0.75 : 0.5,
          originY: 0.5,
          coalesceKey: `lyric:${lTheme}`,
        };
        if (sharedFx) {
          sharedFx.submitBurst(payload);
        } else {
          localFxRef.current?.triggerBurst(payload);
        }
      }
    }
  }, [
    activeLineKey,
    activeLine?.text,
    trackId,
    lTheme,
    lAccent,
    lSecondary,
    align,
    enableAnimations,
    stageFxIntensity,
    fxQuality,
    isDesktopTeleprompter,
    sharedFx,
  ]);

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

  // Measure K-07 waveform_horizon dedicated acoustic band exact center Y so FFT wave never cuts across roma text
  useEffect(() => {
    if (effectStyle !== "waveform_horizon") {
      horizonAnchorYRef.current = null;
      return;
    }
    const measureHorizon = () => {
      const rootEl = stageRootRef.current;
      const bandEl = horizonBandRef.current;
      if (!rootEl || !bandEl) return;
      const rr = rootEl.getBoundingClientRect();
      const br = bandEl.getBoundingClientRect();
      if (rr.height <= 0 || br.height <= 0) return;
      const invY = rootEl.offsetHeight > 0 ? rootEl.offsetHeight / rr.height : 1;
      horizonAnchorYRef.current = (br.top + br.height * 0.5 - rr.top) * invY;
    };
    measureHorizon();
    const rafId = window.requestAnimationFrame(measureHorizon);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && stageRootRef.current) {
      ro = new ResizeObserver(measureHorizon);
      ro.observe(stageRootRef.current);
      if (horizonBandRef.current) ro.observe(horizonBandRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [effectStyle, lTheme, cardPadding, lWidth, lFontScale, showRoma, showPrevNext, activeLineKey]);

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
            frameBorderColor={lyricsCfg.frame_border_color}
            colorMode={colorMode}
            coverPalette={coverPaletteObj}
            bgOpacity={bgOpacity}
            showStageFrame={showStageFrame}
            frameOpacity={frameOpacity}
            showOrnaments={showOrnaments}
            ornamentScale={ornamentScale}
            showStageHeader={showStageHeader}
            stageTitle={stageTitle}
            ambientMotionEnabled={ambientMotionEnabled}
            ornamentHueSync={ornamentHueSync}
            backdropBlur={backdropBlur}
            cornerRadius={cornerRadius}
            cardPadding={cardPadding}
            enableAnimations={enableAnimations}
            isLiveObs={isLiveObs}
            align={align}
            orientation={isVerticalLayout ? "portrait" : "landscape"}
            layoutId={effectStyle}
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
    strokeWidth > 0.05
      ? `${(strokeWidth * 0.85).toFixed(2)}px ${lStrokeColor}`
      : "0px transparent";
  const auxFontWeight = Math.max(400, Math.min(800, fontWeight - 100));
  const contextColor = isLightPlaque
    ? "#4a3c2f"
    : isHollowSurface
      ? "#e2e8f0"
      : "#cbd5e1";

  // Shared roma + translation sub-tracks renderer
  const renderRomaTrack = (overrideAlign?: "left" | "center" | "right", compact = false) => {
    if (!showRoma || !romaLine || !romaLine.text.trim()) return null;
    const romaWords = romaLine.roma_words ?? romaLine.words ?? [];
    const targetAlign = overrideAlign ?? align;
    return (
      <div
        className="leading-snug"
        style={{
          fontSize: `${compact ? Math.max(11.5, romaFontPx - 0.5) : romaFontPx}px`,
          fontWeight: auxFontWeight,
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
                  color: p > 0.15 ? lRoma : isLightPlaque ? "#6b5848" : "#cbd5e1",
                  transition: "color 120ms linear",
                }}
              >
                {rw.text}
              </span>
            );
          })
        ) : (
          <span style={{ color: lRoma }}>{romaLine.text}</span>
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
          fontWeight: auxFontWeight,
          color: lText,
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
    const safeOp = isHollowSurface ? Math.max(0.84, opacityMul) : Math.max(0.58, opacityMul);
    return (
      <div
        className="whitespace-normal break-words leading-snug transition-all duration-300"
        style={{
          fontSize: `${contextFontPx}px`,
          fontWeight: auxFontWeight,
          color: contextColor,
          opacity: safeOp,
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
          <div className="relative flex flex-col pt-3 pb-2" style={{ gap: `${Math.max(4, contextLineGap)}px` }}>
            {/* Minimal architectural top telemetry bar */}
            {stageFxIntensity > 0.01 && (
              <div
                className="canto-mono flex items-center justify-between gap-2 px-3 text-[11.5px] font-semibold tracking-[0.14em]"
                style={{
                  color: isLightPlaque ? contextColor : lAccent,
                  paintOrder: "stroke fill",
                  WebkitTextStroke: auxStrokeCss,
                  textShadow: subShadow,
                }}
              >
                <OverflowAutoScroller
                  axis="x"
                  disabled={!enableAnimations}
                  className="min-w-0 flex-1 uppercase"
                >
                  <span>
                    {songTitle}
                    {songArtist ? ` // ${songArtist}` : ""}
                  </span>
                </OverflowAutoScroller>
                <span className="shrink-0 tabular-nums opacity-85">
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
          <div className="relative flex flex-col pt-7 pb-3" style={{ gap: `${Math.max(4, contextLineGap)}px` }}>
            {/* Exiting ghost lyric drifting upward */}
            {enableAnimations && exitedLine && (
              <div
                key={exitedLine.key}
                aria-hidden="true"
                className="canto-lyric-ghost-exit pointer-events-none absolute inset-x-4 top-4 whitespace-normal break-words"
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
                  className="max-w-full whitespace-normal break-words"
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
                  className="max-w-full whitespace-normal break-words text-right"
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
        const scrollMaxH = Math.round(clamp(430 * Math.max(0.9, lFontScale * 0.84), 380, 560));
        const vMainPx =
          activeLine.text.length > 18
            ? Math.max(20, Math.round(mainFontPx * 0.8))
            : Math.round(mainFontPx * 0.92);
        const vSubPx = Math.max(12, Math.round(subFontPx * 0.88));
        const vContextPx = Math.max(12, Math.round(contextFontPx * 0.86));
        return (
          <div
            className={`relative flex max-w-full flex-row-reverse items-start justify-center gap-2.5 ${
              isCoutureFramed ? "px-2 pt-5 pb-3" : "px-2 py-3"
            }`}
            style={{ minHeight: `${Math.min(scrollMaxH, 360)}px` }}
          >
            {/* Rightmost: Previous faded vertical column */}
            {showPrevNext && prev1 && prev1.text.trim() && (
              <div
                className="overflow-visible"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 24}px`,
                  overflowWrap: "anywhere",
                  fontSize: `${vContextPx}px`,
                  fontWeight: Math.max(400, fontWeight - 200),
                  color: contextColor,
                  opacity: 0.62,
                  letterSpacing: `${Math.max(0.5, letterSpacing * 0.6)}px`,
                  textShadow: subShadow,
                }}
              >
                {prev1.text}
              </div>
            )}

            {/* Center Hero: Active Vertical Calligraphy Track (sweeps top -> bottom!) */}
            <div className="flex shrink-0 items-start" style={{ maxHeight: `${scrollMaxH - 18}px` }}>
              <LyricWordTrack
                {...sharedWordProps}
                fontSizePx={vMainPx}
                vertical={true}
                letterSpacingPx={Math.max(1, letterSpacing * 0.8)}
                lineHeight={lineHeight}
              />
            </div>

            {/* Roma Vertical Sub-Column */}
            {showRoma && romaLine && romaLine.text.trim() && (
              <div
                className="overflow-visible pt-2"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 30}px`,
                  overflowWrap: "anywhere",
                  fontSize: `${Math.max(11.5, Math.round(romaFontPx * 0.88))}px`,
                  fontWeight: auxFontWeight,
                  color: lRoma,
                  letterSpacing: `${Math.max(0.5, letterSpacing * 0.4)}px`,
                  textShadow: subShadow,
                  WebkitTextStroke: auxStrokeCss,
                  paintOrder: "stroke fill",
                }}
              >
                {romaLine.text}
              </div>
            )}

            {/* Translation Vertical Sub-Column */}
            {showTranslation && transLine && transLine.text.trim() && (
              <div
                className="overflow-visible pt-3"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 36}px`,
                  overflowWrap: "anywhere",
                  fontSize: `${vSubPx}px`,
                  color: hexToRgba(lText, 0.84),
                  letterSpacing: `${Math.max(0.5, letterSpacing * 0.4)}px`,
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
                className="overflow-visible pt-2"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                  maxHeight: `${scrollMaxH - 30}px`,
                  overflowWrap: "anywhere",
                  fontSize: `${vContextPx}px`,
                  fontWeight: Math.max(400, fontWeight - 200),
                  color: contextColor,
                  opacity: 0.66,
                  letterSpacing: `${Math.max(0.5, letterSpacing * 0.6)}px`,
                  textShadow: subShadow,
                }}
              >
                {next1.text}
              </div>
            )}

            {/* Far Left: Traditional Vertical Title Colophon & Seal Stamp */}
            <div className="flex shrink-0 flex-col items-center gap-2 self-end pb-1">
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
              {enableAnimations ? (
                <OverflowAutoScroller
                  axis="y"
                  disabled={false}
                  style={{ maxHeight: "160px" }}
                >
                  <div
                    className="whitespace-nowrap text-[10.5px] tracking-[0.18em]"
                    style={{
                      writingMode: "vertical-rl",
                      color: hexToRgba(lText, 0.72),
                      textShadow: subShadow,
                    }}
                  >
                    {songTitle}
                  </div>
                </OverflowAutoScroller>
              ) : (
                <div
                  className="overflow-visible text-[10.5px] tracking-[0.18em]"
                  style={{
                    writingMode: "vertical-rl",
                    maxHeight: `${scrollMaxH - 72}px`,
                    overflowWrap: "anywhere",
                    color: hexToRgba(lText, 0.72),
                    textShadow: subShadow,
                  }}
                >
                  {songTitle}
                </div>
              )}
            </div>
          </div>
        );
      }

      // K-05: 杂志分栏 (Asymmetric Editorial Magazine Split + Giant Track Index)
      case "editorial_split": {
        const lineNum = String(Math.max(1, activeIdx + 1)).padStart(2, "0");
        return (
          <div
            className={`relative grid grid-cols-[minmax(0,1.45fr)_1px_minmax(0,0.95fr)] items-center gap-4 py-2.5 ${
              isCoutureFramed ? "pl-8 pr-3" : "pl-6 pr-2"
            }`}
          >
            {/* Left Primary Headline Column */}
            <div className="relative flex min-w-0 flex-col gap-1.5">
              <div className="flex items-baseline gap-2.5">
                <span
                  className="canto-mono shrink-0 text-[22px] font-bold leading-none tracking-tighter"
                  style={{ color: hexToRgba(lAccent, 0.72) }}
                >
                  {lineNum}
                </span>
                <OverflowAutoScroller
                  axis="x"
                  disabled={!enableAnimations}
                  className="canto-mono min-w-0 flex-1 text-[11.5px] font-semibold uppercase tracking-[0.14em]"
                  style={{
                    color: contextColor,
                    paintOrder: "stroke fill",
                    WebkitTextStroke: auxStrokeCss,
                    textShadow: subShadow,
                  }}
                >
                  <span>{songTitle}</span>
                </OverflowAutoScroller>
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
                className="canto-mono text-[11px] font-semibold uppercase tracking-[0.16em]"
                style={{
                  color: lSecondary,
                  paintOrder: "stroke fill",
                  WebkitTextStroke: auxStrokeCss,
                  textShadow: subShadow,
                }}
              >
                {songArtist || "CANTO EDITORIAL"}
              </div>
              {renderTransTrack("left", { fontStyle: "italic" })}
              {showPrevNext && next1 && (
                <div
                  className="mt-1 border-t pt-1"
                  style={{
                    borderColor: isLightPlaque
                      ? "rgba(42, 33, 24, 0.16)"
                      : "rgba(255, 255, 255, 0.12)",
                  }}
                >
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
                className="canto-mono shrink-0 text-[11.5px] font-semibold tabular-nums tracking-wider"
                style={{
                  color: contextColor,
                  paintOrder: "stroke fill",
                  WebkitTextStroke: auxStrokeCss,
                  textShadow: subShadow,
                }}
              >
                {formatTime(livePos)}
              </span>
              <div
                className="relative h-[2.5px] flex-1 overflow-hidden rounded-full"
                style={{
                  backgroundColor: isLightPlaque
                    ? "rgba(42, 33, 24, 0.22)"
                    : "rgba(255, 255, 255, 0.22)",
                }}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${songPct.toFixed(1)}%`,
                    backgroundImage: `linear-gradient(90deg, ${lAccent}, ${lSecondary})`,
                  }}
                />
              </div>
              <OverflowAutoScroller
                axis="x"
                disabled={!enableAnimations}
                className="canto-mono max-w-[240px] shrink-0 text-[11.5px] font-semibold tracking-wider"
                style={{
                  color: lAccent,
                  paintOrder: "stroke fill",
                  WebkitTextStroke: auxStrokeCss,
                  textShadow: subShadow,
                }}
              >
                <span>{songTitle}</span>
              </OverflowAutoScroller>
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

            {/* Dedicated 40px Acoustic Horizon Band (painted live by LyricStageFxCanvas locked to center Y) */}
            <div
              ref={horizonBandRef}
              aria-hidden="true"
              className="relative my-0.5 flex h-[40px] items-center justify-center"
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
            {showPrevNext &&
              renderContextText(prev2, 0.26, align, {
                transform: "scale(0.84) rotateX(12deg)",
                filter: enableAnimations ? "blur(1.4px)" : undefined,
              })}
            {showPrevNext &&
              renderContextText(prev1, 0.5, align, {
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
            {showPrevNext &&
              renderContextText(next1, 0.54, align, {
                transform: "scale(0.92) rotateX(-6deg)",
                filter: enableAnimations ? "blur(0.5px)" : undefined,
              })}
            {showPrevNext &&
              renderContextText(next2, 0.28, align, {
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
            className="relative overflow-hidden px-7"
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
                  className="canto-mono shrink-0 text-[11px] font-bold uppercase tracking-[0.14em]"
                  style={{
                    color: lAccent,
                    paintOrder: "stroke fill",
                    WebkitTextStroke: auxStrokeCss,
                    textShadow: subShadow,
                  }}
                >
                  33⅓ RPM
                </span>
                <OverflowAutoScroller
                  axis="x"
                  disabled={!enableAnimations}
                  className="canto-mono min-w-0 flex-1 text-[11.5px] font-semibold tracking-[0.08em]"
                  style={{
                    color: contextColor,
                    paintOrder: "stroke fill",
                    WebkitTextStroke: auxStrokeCss,
                    textShadow: subShadow,
                  }}
                >
                  <span>
                    {songTitle}
                    {songArtist ? ` · ${songArtist}` : ""}
                  </span>
                </OverflowAutoScroller>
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
        data-canto-lyric-effect={effectStyle}
        data-canto-playing={isPlaying ? "true" : "false"}
        style={{ width: `${lWidth}px`, fontFamily }}
      >
        <LyricPlaqueSkin
          theme={lTheme}
          accentColor={lAccent}
          secondaryColor={lSecondary}
          bgColor={lyricsCfg.bg_color}
          frameBorderColor={lyricsCfg.frame_border_color}
          colorMode={colorMode}
          coverPalette={coverPaletteObj}
          bgOpacity={bgOpacity}
          showStageFrame={showStageFrame}
          frameOpacity={frameOpacity}
          showOrnaments={showOrnaments}
          ornamentScale={ornamentScale}
          showStageHeader={showStageHeader}
          stageTitle={stageTitle}
          ambientMotionEnabled={ambientMotionEnabled}
          ornamentHueSync={ornamentHueSync}
          backdropBlur={backdropBlur}
          cornerRadius={cornerRadius}
          cardPadding={cardPadding}
          enableAnimations={enableAnimations}
          isLiveObs={isLiveObs}
          align={align}
          orientation={isVerticalLayout ? "portrait" : "landscape"}
          layoutId={effectStyle}
        >
          {/* Independent typography opacity wrapper (never affects plaque bgOpacity!) */}
          <div className="relative z-20" style={{ opacity: textOpacity }}>
            {renderStageComposition()}
          </div>
        </LyricPlaqueSkin>

        {/* Demand-driven PixiJS 8 / Canvas 2D theme accent FX layer (0 WebGL contexts until triggered; skipped when shared StageFxProvider exists) */}
        {!sharedFx && !isDesktopTeleprompter && (
          <CantoStageFxHost
            hostRef={localFxRef}
            theme={lTheme}
            quality={fxQuality}
            enabled={enableAnimations && stageFxIntensity > 0.02}
            fxIntensity={stageFxIntensity}
            className="z-[25]"
          />
        )}

        {/* 60fps Hardware-Accelerated Canvas 2D Live Stage FX Layer */}
        <LyricStageFxCanvas
          effectStyle={effectStyle}
          accentColor={lAccent}
          secondaryColor={lSecondary}
          stageFxIntensity={stageFxIntensity}
          glowIntensity={glowIntensity}
          audioReactive={audioReactive}
          isPlayingOrDemo={isPlaying || demoClockLoop}
          isCoutureSurface={isCoutureFramed}
          suppressCenterCrestEmblem={
            (showStageFrame &&
              showOrnaments &&
              (lTheme === "nocturne" ||
                lTheme === "astral" ||
                lTheme === "cyber" ||
                lTheme === "playbill")) ||
            hasCustomPackTopCrest(extPack, "lyrics", {
              orientation: isVerticalLayout ? "portrait" : "landscape",
              layoutId: effectStyle,
            })
          }
          frontierRef={frontierRef}
          spectrumFrameRef={spectrumFrameRef}
          lastSpectrumPerfRef={lastRecvPerfRef}
          vinylAnchorRef={vinylAnchorRef}
          horizonAnchorYRef={horizonAnchorYRef}
          layerClassName={
            effectStyle === "depth_cascade" ||
            effectStyle === "waveform_horizon" ||
            effectStyle === "editorial_split" ||
            effectStyle === "vinyl_marquee"
              ? "z-[12]"
              : "z-30"
          }
        />
      </div>
    </ScaledStageBox>
  );
};
