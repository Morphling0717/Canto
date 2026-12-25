import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { LyricLine, LyricWordMotion } from "../../types";

export interface LyricFrontierState {
  /** Frontier X inside stageRootRef container (px) */
  x: number;
  /** Frontier Y inside stageRootRef container (px) */
  y: number;
  /** Overall line progress 0..1 */
  progress: number;
  /** True when an active line is currently advancing */
  active: boolean;
  /** Monotonic counter incremented when lyric line changes */
  lineSeq: number;
  /** True for vertical-rl writing mode (K-04) */
  vertical: boolean;
  /** Measured active line bounding box relative to stageRootRef */
  lineX: number;
  lineY: number;
  lineW: number;
  lineH: number;
}

export function createEmptyFrontier(): LyricFrontierState {
  return {
    x: 0,
    y: 0,
    progress: 0,
    active: false,
    lineSeq: 0,
    vertical: false,
    lineX: 0,
    lineY: 0,
    lineW: 0,
    lineH: 0,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  } else if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return null;
}

export function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return `rgba(255, 255, 255, ${alpha})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

export function mixHex(hexA: string, hexB: string, ratio: number): string {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  if (!a || !b) return hexA;
  const t = clamp(ratio, 0, 1);
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${bl.toString(16).padStart(2, "0")}`;
}

export function buildTextShadow(
  strokeColor: string,
  shadowStrength: number,
  extra?: string,
): string | undefined {
  const parts: string[] = [];
  if (extra) parts.push(extra);
  if (shadowStrength > 0.01) {
    const a1 = clamp(0.86 * shadowStrength, 0, 0.96).toFixed(2);
    const a2 = clamp(0.55 * shadowStrength, 0, 0.85).toFixed(2);
    const blur1 = Math.round(10 * shadowStrength);
    const blur2 = Math.round(22 * shadowStrength);
    parts.push(`0 2px ${blur1}px ${hexToRgba(strokeColor, Number(a1))}`);
    parts.push(`0 4px ${blur2}px ${hexToRgba(strokeColor, Number(a2))}`);
  }
  return parts.length > 0 ? parts.join(", ") : "none";
}

/** Blue Morpho FlickerText opacity envelope ([0, 1, 0.25, 1, 0.48, 1]) */
function flickerEnvelope(localP: number): number {
  if (localP <= 0) return 0.55;
  if (localP >= 0.42) return 1;
  const p = localP / 0.42;
  if (p < 0.18) return 0.55 + (p / 0.18) * 0.45;
  if (p < 0.34) return 0.32;
  if (p < 0.54) return 1;
  if (p < 0.72) return 0.56;
  return 0.56 + ((p - 0.72) / 0.28) * 0.44;
}

interface RenderPiece {
  key: string;
  text: string;
  ruby?: string | null;
  start: number;
  duration: number;
}

/**
 * Fuse word-level karaoke timings (`line.words`) with Japanese `<ruby>` furigana segments
 * (`line.furigana`) so multi-kanji ruby annotations highlight seamlessly at 60fps.
 */
function buildRenderPieces(
  line: LyricLine,
  showFurigana: boolean,
): { pieces: RenderPiece[]; hasWordTimings: boolean } {
  const words = line.words ?? [];
  const furi = showFurigana ? line.furigana ?? [] : [];

  if (furi.length > 0 && words.length > 0) {
    const charWordMap: Array<{ start: number; end: number; wordIdx: number }> = [];
    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi];
      const wEnd = w.start + Math.max(0.03, w.duration);
      for (const _ch of Array.from(w.text)) {
        charWordMap.push({ start: w.start, end: wEnd, wordIdx: wi });
      }
    }

    const wordsJoined = words.map((w) => w.text).join("");
    const furiJoined = furi.map((s) => s.text).join("");
    const leadTrim = wordsJoined.length - wordsJoined.trimStart().length;

    if (
      charWordMap.length > 0 &&
      wordsJoined.trim() === furiJoined.trim() &&
      charWordMap.length >= leadTrim
    ) {
      let cursor = Array.from(wordsJoined.slice(0, leadTrim)).length;
      const pieces: RenderPiece[] = [];
      for (let si = 0; si < furi.length; si++) {
        const seg = furi[si];
        const segLen = Array.from(seg.text).length;
        if (segLen === 0) continue;

        if (seg.ruby) {
          const first = charWordMap[Math.min(cursor, charWordMap.length - 1)];
          const last = charWordMap[Math.min(cursor + segLen - 1, charWordMap.length - 1)];
          pieces.push({
            key: `f-${si}`,
            text: seg.text,
            ruby: seg.ruby,
            start: first.start,
            duration: Math.max(0.05, last.end - first.start),
          });
          cursor += segLen;
        } else {
          let rem = segLen;
          let segCharOffset = 0;
          const segChars = Array.from(seg.text);
          while (rem > 0 && cursor < charWordMap.length) {
            const wi = charWordMap[cursor].wordIdx;
            let run = 1;
            while (
              run < rem &&
              cursor + run < charWordMap.length &&
              charWordMap[cursor + run].wordIdx === wi
            ) {
              run++;
            }
            const subText = segChars.slice(segCharOffset, segCharOffset + run).join("");
            const w = words[wi];
            pieces.push({
              key: `p-${si}-${cursor}`,
              text: subText,
              start: w.start,
              duration: Math.max(0.03, w.duration),
            });
            cursor += run;
            segCharOffset += run;
            rem -= run;
          }
          if (rem > 0) {
            const tail = segChars.slice(segCharOffset).join("");
            const lastW = words[words.length - 1];
            pieces.push({
              key: `pt-${si}`,
              text: tail,
              start: lastW.start,
              duration: Math.max(0.05, lastW.duration),
            });
          }
        }
      }
      if (pieces.length > 0) {
        return { pieces, hasWordTimings: true };
      }
    }
  }

  if (furi.length > 0) {
    const dur = Math.max(0.6, (line.end_time ?? line.time + 3) - line.time);
    return {
      pieces: furi.map((seg, i) => ({
        key: `fo-${i}`,
        text: seg.text,
        ruby: seg.ruby,
        start: line.time,
        duration: dur,
      })),
      hasWordTimings: false,
    };
  }

  if (words.length > 0) {
    return {
      pieces: words.map((w, i) => ({
        key: `w-${i}`,
        text: w.text,
        start: w.start,
        duration: Math.max(0.03, w.duration),
      })),
      hasWordTimings: true,
    };
  }

  return { pieces: [], hasWordTimings: false };
}

interface WordRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LyricWordTrackProps {
  line: LyricLine;
  lineKey: string;
  lineSeq: number;
  positionSecs: number;
  lineProgress: number;
  wordMotion: LyricWordMotion;
  accentColor: string;
  secondaryColor: string;
  unfilledColor: string;
  romaColor: string;
  strokeColor: string;
  strokeWidth: number;
  textShadowStrength: number;
  activeGlow: boolean;
  glowIntensity: number;
  motionIntensity: number;
  enableAnimations: boolean;
  showFurigana: boolean;
  fontSizePx: number;
  fontWeight: number;
  letterSpacingPx: number;
  lineHeight: number;
  vertical?: boolean;
  align?: "left" | "center" | "right";
  stageRootRef?: React.RefObject<HTMLDivElement | null>;
  frontierRef?: React.MutableRefObject<LyricFrontierState>;
  drivesFrontier?: boolean;
  className?: string;
}

/**
 * Decoupled 60fps word-by-word lyric track supporting all 8 `LyricWordMotion` styles,
 * both horizontal & vertical (`vertical-rl`) writing modes, character-fused Japanese `<ruby>`
 * furigana, and zero-reflow cached coordinate projection into `frontierRef` for Canvas 2D FX.
 */
export const LyricWordTrack: React.FC<LyricWordTrackProps> = ({
  line,
  lineKey,
  lineSeq,
  positionSecs,
  lineProgress,
  wordMotion,
  accentColor,
  secondaryColor,
  unfilledColor,
  romaColor,
  strokeColor,
  strokeWidth,
  textShadowStrength,
  activeGlow,
  glowIntensity,
  motionIntensity,
  enableAnimations,
  showFurigana,
  fontSizePx,
  fontWeight,
  letterSpacingPx,
  lineHeight,
  vertical = false,
  align = "center",
  stageRootRef,
  frontierRef,
  drivesFrontier = false,
  className = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pieceSpanRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const cachedRectsRef = useRef<WordRect[]>([]);
  const cachedLineBoxRef = useRef<WordRect>({ x: 0, y: 0, w: 0, h: 0 });

  const { pieces, hasWordTimings } = useMemo(
    () => buildRenderPieces(line, showFurigana),
    [line, showFurigana],
  );

  // Measure glyph bounding boxes relative to `stageRootRef` ONLY when line or typography layout changes
  useLayoutEffect(() => {
    if (!drivesFrontier || !stageRootRef || !frontierRef) return;

    const measure = () => {
      const rootEl = stageRootRef.current;
      const lineEl = containerRef.current;
      if (!rootEl || !lineEl) return;

      const rootRect = rootEl.getBoundingClientRect();
      if (rootRect.width <= 0 || rootRect.height <= 0) return;

      const scaleX = rootEl.offsetWidth > 0 ? rootRect.width / rootEl.offsetWidth : 1;
      const scaleY = rootEl.offsetHeight > 0 ? rootRect.height / rootEl.offsetHeight : 1;
      const invX = scaleX > 0.05 ? 1 / scaleX : 1;
      const invY = scaleY > 0.05 ? 1 / scaleY : 1;

      const lRect = lineEl.getBoundingClientRect();
      cachedLineBoxRef.current = {
        x: (lRect.left - rootRect.left) * invX,
        y: (lRect.top - rootRect.top) * invY,
        w: lRect.width * invX,
        h: lRect.height * invY,
      };

      const rects: WordRect[] = [];
      for (let i = 0; i < pieces.length; i++) {
        const el = pieceSpanRefs.current[i];
        if (!el) {
          rects.push(cachedLineBoxRef.current);
          continue;
        }
        const wr = el.getBoundingClientRect();
        rects.push({
          x: (wr.left - rootRect.left) * invX,
          y: (wr.top - rootRect.top) * invY,
          w: wr.width * invX,
          h: wr.height * invY,
        });
      }
      cachedRectsRef.current = rects;
    };

    measure();
    const rafId = window.requestAnimationFrame(measure);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      ro = new ResizeObserver(measure);
      ro.observe(containerRef.current);
      if (stageRootRef.current) ro.observe(stageRootRef.current);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [
    drivesFrontier,
    stageRootRef,
    frontierRef,
    lineKey,
    pieces.length,
    fontSizePx,
    fontWeight,
    letterSpacingPx,
    lineHeight,
    vertical,
    align,
    showFurigana,
  ]);

  // Project live 60fps frontier coordinates mathematically from cached rects (0 DOM reflows!)
  useEffect(() => {
    if (!drivesFrontier || !frontierRef) return;
    const lb = cachedLineBoxRef.current;
    let fx = vertical ? lb.x + lb.w * 0.5 : lb.x + lb.w * clamp(lineProgress, 0, 1);
    let fy = vertical ? lb.y + lb.h * clamp(lineProgress, 0, 1) : lb.y + lb.h * 0.5;
    const isActive = lb.w > 2 && lb.h > 2;

    if (hasWordTimings && cachedRectsRef.current.length === pieces.length) {
      let matched = false;
      for (let i = 0; i < pieces.length; i++) {
        const w = pieces[i];
        const dur = Math.max(0.05, w.duration || 0.2);
        const rawP = (positionSecs - w.start) / dur;
        const r = cachedRectsRef.current[i];
        if (rawP >= 0 && rawP <= 1) {
          fx = vertical ? r.x + r.w * 0.5 : r.x + r.w * rawP;
          fy = vertical ? r.y + r.h * rawP : r.y + r.h * 0.5;
          matched = true;
          break;
        } else if (rawP > 1) {
          fx = vertical ? r.x + r.w * 0.5 : r.x + r.w;
          fy = vertical ? r.y + r.h : r.y + r.h * 0.5;
          matched = true;
        }
      }
      if (!matched && cachedRectsRef.current.length > 0) {
        const first = cachedRectsRef.current[0];
        fx = vertical ? first.x + first.w * 0.5 : first.x;
        fy = vertical ? first.y : first.y + first.h * 0.5;
      }
    }

    frontierRef.current = {
      x: fx,
      y: fy,
      progress: clamp(lineProgress, 0, 1),
      active: isActive,
      lineSeq,
      vertical,
      lineX: lb.x,
      lineY: lb.y,
      lineW: lb.w,
      lineH: lb.h,
    };
  }, [drivesFrontier, frontierRef, hasWordTimings, pieces, positionSecs, lineProgress, lineSeq, vertical]);

  const rubyFontSize = Math.max(11, Math.round(fontSizePx * 0.38));
  const effGlow = activeGlow ? clamp(glowIntensity, 0, 2.0) : 0;
  const effMotion = enableAnimations ? clamp(motionIntensity, 0.2, 1.8) : 0;
  const gradAngle = vertical ? "180deg" : "90deg";
  const strokeCss = strokeWidth > 0.05 ? `${strokeWidth}px ${strokeColor}` : "0px transparent";
  const outerBackingStrokeCss =
    strokeWidth > 0.05
      ? `${Math.min(12, strokeWidth * 1.85).toFixed(2)}px ${strokeColor}`
      : "0px transparent";
  const rubyStrokeCss =
    strokeWidth > 0.05
      ? `${Math.min(4.5, strokeWidth * 0.85).toFixed(2)}px ${strokeColor}`
      : "0px transparent";
  const baseShadow = buildTextShadow(strokeColor, textShadowStrength);
  const neonCore = mixHex(secondaryColor, "#ffffff", 0.55);

  const renderPieceContent = (
    seg: { text: string; ruby?: string | null },
    isPendingPiece: boolean,
    isBackingStrokeLayer: boolean,
  ) =>
    seg.ruby ? (
      <ruby className="inline-ruby">
        {seg.text}
        <rt
          style={{
            fontSize: `${rubyFontSize}px`,
            color: isBackingStrokeLayer ? "transparent" : romaColor,
            opacity: isBackingStrokeLayer ? 0 : isPendingPiece ? 0.72 : 0.98,
            fontWeight: 600,
            lineHeight: 1.05,
            WebkitTextFillColor: isBackingStrokeLayer ? "transparent" : romaColor,
            paintOrder: "stroke fill",
            WebkitTextStroke: isBackingStrokeLayer ? "0px transparent" : rubyStrokeCss,
            textShadow: isBackingStrokeLayer ? "none" : baseShadow,
          }}
        >
          {seg.ruby}
        </rt>
      </ruby>
    ) : (
      seg.text
    );

  const lineBaseStyle: React.CSSProperties = {
    fontSize: `${fontSizePx}px`,
    fontWeight,
    lineHeight,
    letterSpacing: `${letterSpacingPx}px`,
    paintOrder: "stroke fill",
    WebkitTextStroke: strokeCss,
    ...(vertical
      ? {
          writingMode: "vertical-rl",
          textOrientation: "mixed",
        }
      : {
          textAlign: align,
        }),
  };

  if (!hasWordTimings) {
    const p = clamp(lineProgress, 0, 1);
    const pct = (p * 100).toFixed(1);
    const featherEnd = Math.min(100, p * 100 + 8).toFixed(1);

    let textStyle: React.CSSProperties = {
      ...lineBaseStyle,
      color: accentColor,
      textShadow: buildTextShadow(
        strokeColor,
        textShadowStrength,
        effGlow > 0.02
          ? `0 0 ${Math.round(14 * effGlow)}px ${hexToRgba(accentColor, clamp(0.55 * effGlow, 0, 0.9))}`
          : undefined,
      ),
    };

    if (wordMotion === "sweep" && enableAnimations) {
      const gradFillStyle: React.CSSProperties = {
        backgroundImage: `linear-gradient(${gradAngle}, ${accentColor} 0%, ${secondaryColor} ${pct}%, ${unfilledColor} ${featherEnd}%, ${unfilledColor} 100%)`,
        WebkitBackgroundClip: "text",
        WebkitTextFillColor: "transparent",
        WebkitTextStroke: "0px transparent",
        filter:
          effGlow > 0.02
            ? `drop-shadow(0 0 ${Math.round(9 * effGlow)}px ${hexToRgba(accentColor, clamp(0.45 * effGlow, 0, 0.85))})`
            : undefined,
      };
      const renderNodes = (backing: boolean) =>
        pieces.length > 0
          ? pieces.map((seg) => (
              <React.Fragment key={`${backing ? "b" : "f"}-${seg.key}`}>
                {renderPieceContent(seg, false, backing)}
              </React.Fragment>
            ))
          : line.text;

      return (
        <div
          ref={containerRef}
          className={`relative ${vertical ? "inline-block" : "break-words"} ${className}`}
          style={{
            ...lineBaseStyle,
            WebkitTextStroke: "0px transparent",
          }}
        >
          {strokeWidth > 0.05 || textShadowStrength > 0.01 ? (
            <span
              aria-hidden="true"
              className="pointer-events-none select-none"
              style={{
                position: "absolute",
                inset: 0,
                zIndex: 0,
                color: strokeColor,
                paintOrder: "stroke fill",
                WebkitTextStroke: outerBackingStrokeCss,
                textShadow: baseShadow,
              }}
            >
              {renderNodes(true)}
            </span>
          ) : null}
          <span className="relative z-[1]" style={gradFillStyle}>
            {renderNodes(false)}
          </span>
        </div>
      );
    } else if (wordMotion === "neon") {
      textStyle = {
        ...lineBaseStyle,
        color: neonCore,
        textShadow: buildTextShadow(
          strokeColor,
          textShadowStrength * 0.7,
          `0 0 ${Math.round(8 * Math.max(0.5, effGlow))}px ${accentColor}, 0 0 ${Math.round(22 * Math.max(0.5, effGlow))}px ${hexToRgba(secondaryColor, 0.85)}`,
        ),
      };
    } else if (wordMotion === "flicker" && enableAnimations) {
      const alpha = flickerEnvelope(p * 1.4);
      textStyle = {
        ...lineBaseStyle,
        color: accentColor,
        opacity: alpha,
        textShadow: buildTextShadow(
          strokeColor,
          textShadowStrength,
          p < 0.25
            ? `-2px 0 0 rgba(0,255,249,0.75), 2px 0 0 rgba(255,0,193,0.75)`
            : effGlow > 0.02
              ? `0 0 ${Math.round(12 * effGlow)}px ${hexToRgba(accentColor, 0.55)}`
              : undefined,
        ),
      };
    } else if (wordMotion === "focus" && enableAnimations && p < 0.16) {
      const blur = ((1 - p / 0.16) * 2.2 * effMotion).toFixed(2);
      textStyle = {
        ...lineBaseStyle,
        color: accentColor,
        filter: `blur(${blur}px)`,
        textShadow: baseShadow,
      };
    }

    return (
      <div
        ref={containerRef}
        className={`relative ${vertical ? "inline-block" : "break-words"} ${className}`}
        style={textStyle}
      >
        {pieces.length > 0
          ? pieces.map((seg) =>
              seg.ruby ? (
                <ruby key={seg.key} className="inline-ruby">
                  {seg.text}
                  <rt
                    style={{
                      fontSize: `${rubyFontSize}px`,
                      color: romaColor,
                      opacity: 0.92,
                      fontWeight: 500,
                      lineHeight: 1.05,
                      WebkitTextFillColor: romaColor,
                      WebkitTextStroke: "0px transparent",
                    }}
                  >
                    {seg.ruby}
                  </rt>
                </ruby>
              ) : (
                <React.Fragment key={seg.key}>{seg.text}</React.Fragment>
              ),
            )
          : line.text}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`relative ${vertical ? "inline-block" : "break-words"} ${className}`}
      style={lineBaseStyle}
    >
      {pieces.map((w, idx) => {
        const dur = Math.max(0.05, w.duration || 0.2);
        const rawP = (positionSecs - w.start) / dur;
        const p = clamp(rawP, 0, 1);
        const isCurrent = rawP >= 0 && rawP <= 1;
        const isSung = rawP > 1;
        const isPending = rawP < 0;
        const arch = isCurrent ? Math.sin(p * Math.PI) : 0;

        const spanStyle: React.CSSProperties = {
          display: "inline-block",
          whiteSpace: "pre-wrap",
          position: "relative",
          paintOrder: "stroke fill",
          WebkitTextStroke: strokeCss,
          transition: wordMotion === "none" ? "color 90ms linear" : undefined,
        };
        let dualGradientImage: string | null = null;
        let dualGradientFilter: string | undefined;

        const activeGlowFilter =
          effGlow > 0.02
            ? `drop-shadow(0 0 ${Math.round((8 + 10 * arch) * effGlow)}px ${hexToRgba(accentColor, clamp((0.45 + 0.35 * arch) * effGlow, 0, 0.92))})`
            : undefined;

        switch (wordMotion) {
          case "sweep": {
            const pct = (p * 100).toFixed(1);
            const feather = Math.min(100, p * 100 + 12).toFixed(1);
            if (isSung) {
              dualGradientImage = `linear-gradient(${gradAngle}, ${accentColor}, ${secondaryColor})`;
              dualGradientFilter =
                effGlow > 0.02
                  ? `drop-shadow(0 0 ${Math.round(7 * effGlow)}px ${hexToRgba(accentColor, clamp(0.38 * effGlow, 0, 0.78))})`
                  : undefined;
            } else if (isCurrent) {
              dualGradientImage = `linear-gradient(${gradAngle}, ${accentColor} 0%, ${secondaryColor} ${pct}%, ${unfilledColor} ${feather}%, ${unfilledColor} 100%)`;
              dualGradientFilter = activeGlowFilter;
            } else {
              spanStyle.color = unfilledColor;
              spanStyle.textShadow = baseShadow;
            }
            break;
          }

          case "bounce": {
            const lift = arch * 9 * effMotion;
            const scale = 1 + arch * 0.1 * effMotion;
            const tilt = isCurrent
              ? Math.sin(p * Math.PI * 1.5) * (idx % 2 === 0 ? -2.2 : 2.2) * effMotion
              : 0;
            spanStyle.transform = vertical
              ? `translate3d(${lift.toFixed(2)}px, 0, 0) scale(${scale.toFixed(3)})`
              : `translate3d(0, ${(-lift).toFixed(2)}px, 0) scale(${scale.toFixed(3)}) rotate(${tilt.toFixed(2)}deg)`;
            if (isSung || isCurrent) {
              const pct = (p * 100).toFixed(1);
              dualGradientImage = isSung
                ? `linear-gradient(${gradAngle}, ${accentColor}, ${secondaryColor})`
                : `linear-gradient(${gradAngle}, ${accentColor} 0%, ${secondaryColor} ${pct}%, ${unfilledColor} ${Math.min(100, p * 100 + 10).toFixed(1)}%)`;
              dualGradientFilter = activeGlowFilter;
            } else {
              spanStyle.color = unfilledColor;
              spanStyle.textShadow = baseShadow;
            }
            break;
          }

          case "float": {
            const drift = arch * 6.5 * effMotion;
            const scale = 1 + arch * 0.055 * effMotion;
            spanStyle.transform = vertical
              ? `translate3d(${drift.toFixed(2)}px, 0, 0) scale(${scale.toFixed(3)})`
              : `translate3d(0, ${(-drift).toFixed(2)}px, 0) scale(${scale.toFixed(3)})`;
            if (isSung) {
              spanStyle.color = mixHex(accentColor, secondaryColor, 0.35);
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength,
                effGlow > 0.02
                  ? `0 0 ${Math.round(10 * effGlow)}px ${hexToRgba(accentColor, clamp(0.45 * effGlow, 0, 0.82))}`
                  : undefined,
              );
            } else if (isCurrent) {
              spanStyle.color = mixHex(unfilledColor, secondaryColor, clamp(p * 1.25, 0, 1));
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength,
                effGlow > 0.02
                  ? `0 0 ${Math.round(18 * effGlow)}px ${hexToRgba(accentColor, clamp(0.72 * effGlow, 0, 0.95))}`
                  : undefined,
              );
            } else {
              spanStyle.color = unfilledColor;
              spanStyle.opacity = 0.72;
              spanStyle.textShadow = baseShadow;
            }
            break;
          }

          case "focus": {
            const blurPx = isPending
              ? 2.1 * effMotion
              : isCurrent
                ? (1 - p) * 2.1 * effMotion
                : 0;
            const scale = isPending ? 0.965 : isCurrent ? 0.965 + 0.045 * p : 1;
            const alpha = isPending ? 0.44 : isCurrent ? 0.44 + 0.56 * p : 1;
            spanStyle.transform = `scale(${scale.toFixed(3)})`;
            spanStyle.opacity = alpha;
            const filters: string[] = [];
            if (blurPx > 0.08) filters.push(`blur(${blurPx.toFixed(2)}px)`);
            if (isCurrent && activeGlowFilter) filters.push(activeGlowFilter);
            if (filters.length) spanStyle.filter = filters.join(" ");
            spanStyle.color = isSung
              ? mixHex(accentColor, secondaryColor, 0.25)
              : isCurrent
                ? mixHex(unfilledColor, accentColor, p)
                : unfilledColor;
            spanStyle.textShadow = baseShadow;
            break;
          }

          case "ink": {
            const bloomBlur = isCurrent ? (1 - p) * 2.4 * effMotion : 0;
            const inkScale = isCurrent ? 1 + (1 - p) * 0.09 * effMotion : 1;
            spanStyle.transform = `scale(${inkScale.toFixed(3)})`;
            if (isPending) {
              spanStyle.color = unfilledColor;
              spanStyle.opacity = 0.34;
              spanStyle.textShadow = baseShadow;
            } else if (isCurrent) {
              spanStyle.color = mixHex(unfilledColor, accentColor, clamp(p * 1.25, 0, 1));
              spanStyle.opacity = 0.42 + 0.58 * p;
              spanStyle.filter =
                bloomBlur > 0.08
                  ? `blur(${bloomBlur.toFixed(2)}px)${activeGlowFilter ? ` ${activeGlowFilter}` : ""}`
                  : activeGlowFilter;
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength,
                `0 0 ${Math.round(14 * (1 - p) + 8 * effGlow)}px ${hexToRgba(accentColor, 0.6)}`,
              );
            } else {
              spanStyle.color = accentColor;
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength,
                effGlow > 0.02
                  ? `0 0 ${Math.round(6 * effGlow)}px ${hexToRgba(accentColor, 0.32)}`
                  : undefined,
              );
            }
            break;
          }

          case "neon": {
            if (isSung || isCurrent) {
              const boost = isCurrent ? 1 + arch * 0.5 : 0.8;
              spanStyle.color = neonCore;
              spanStyle.transform = isCurrent
                ? `scale(${(1 + arch * 0.04 * effMotion).toFixed(3)})`
                : undefined;
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength * 0.55,
                effGlow > 0.02
                  ? `0 0 ${Math.round(6 * effGlow * boost)}px ${accentColor}, 0 0 ${Math.round(18 * effGlow * boost)}px ${hexToRgba(accentColor, 0.9)}, 0 0 ${Math.round(32 * effGlow * boost)}px ${hexToRgba(secondaryColor, 0.65)}`
                  : undefined,
              );
            } else {
              spanStyle.color = unfilledColor;
              spanStyle.opacity = 0.62;
              spanStyle.textShadow = baseShadow;
            }
            break;
          }

          case "flicker": {
            if (isCurrent) {
              const env = enableAnimations ? flickerEnvelope(p) : 1;
              const splitPx = p < 0.36 ? (1 - p / 0.36) * 3.2 * effMotion : 0;
              spanStyle.color = p < 0.28 ? neonCore : accentColor;
              spanStyle.opacity = env;
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength * 0.75,
                splitPx > 0.2
                  ? `${(-splitPx).toFixed(1)}px 0 0 rgba(0,255,249,0.85), ${splitPx.toFixed(1)}px 0 0 rgba(255,0,193,0.85)${effGlow > 0.02 ? `, 0 0 ${Math.round(14 * effGlow)}px ${accentColor}` : ""}`
                  : effGlow > 0.02
                    ? `0 0 ${Math.round(12 * effGlow)}px ${hexToRgba(accentColor, 0.65)}`
                    : undefined,
              );
            } else if (isSung) {
              spanStyle.color = accentColor;
              spanStyle.textShadow = buildTextShadow(
                strokeColor,
                textShadowStrength,
                effGlow > 0.02
                  ? `0 0 ${Math.round(8 * effGlow)}px ${hexToRgba(accentColor, 0.42)}`
                  : undefined,
              );
            } else {
              spanStyle.color = unfilledColor;
              spanStyle.opacity = 0.58;
              spanStyle.textShadow = baseShadow;
            }
            break;
          }

          case "none":
          default: {
            spanStyle.color = isSung || isCurrent ? accentColor : unfilledColor;
            spanStyle.textShadow = buildTextShadow(
              strokeColor,
              textShadowStrength,
              (isSung || isCurrent) && effGlow > 0.02
                ? `0 0 ${Math.round(8 * effGlow)}px ${hexToRgba(accentColor, clamp(0.35 * effGlow, 0, 0.72))}`
                : undefined,
            );
            break;
          }
        }

        if (dualGradientImage) {
          const outerDualStyle: React.CSSProperties = {
            display: "inline-block",
            whiteSpace: "pre-wrap",
            position: "relative",
            transform: spanStyle.transform,
            WebkitTextStroke: "0px transparent",
          };
          return (
            <span
              key={w.key}
              ref={(el) => {
                pieceSpanRefs.current[idx] = el;
              }}
              style={outerDualStyle}
            >
              {strokeWidth > 0.05 || textShadowStrength > 0.01 ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none select-none"
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 0,
                    color: strokeColor,
                    paintOrder: "stroke fill",
                    WebkitTextStroke: outerBackingStrokeCss,
                    textShadow: baseShadow,
                  }}
                >
                  {renderPieceContent(w, isPending, true)}
                </span>
              ) : null}
              <span
                className="relative z-[1]"
                style={{
                  backgroundImage: dualGradientImage,
                  WebkitBackgroundClip: "text",
                  WebkitTextFillColor: "transparent",
                  WebkitTextStroke: "0px transparent",
                  filter: dualGradientFilter,
                }}
              >
                {renderPieceContent(w, isPending, false)}
              </span>
            </span>
          );
        }

        const innerNode = renderPieceContent(w, isPending, false);

        return (
          <span
            key={w.key}
            ref={(el) => {
              pieceSpanRefs.current[idx] = el;
            }}
            style={spanStyle}
          >
            {innerNode}
          </span>
        );
      })}
    </div>
  );
};
