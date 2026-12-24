import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useInterpolatedPosition } from "../../utils/lyricHelpers";
import type { LyricLine, Lyrics, NowPlaying, PlayerStatus } from "../../types";
import {
  hexToRgba,
  type ActiveWordAnchor,
  type TeleprompterPalette,
  type TeleprompterPrefs,
} from "./teleprompterTypes";
import type { TeleprompterAudioState } from "./useTeleprompterSpectrum";

export interface TeleprompterStageProps {
  status: PlayerStatus;
  nowPlaying?: NowPlaying | null;
  prefs: TeleprompterPrefs;
  palette: TeleprompterPalette;
  lyricOffsetMs?: number;
  videoPlaybackRate?: number;
  strokeWidth?: number;
  fontFamily?: string;
  audioRef: React.MutableRefObject<TeleprompterAudioState>;
  anchorRef: React.MutableRefObject<ActiveWordAnchor>;
}

interface RenderPiece {
  key: string;
  text: string;
  ruby?: string | null;
  start: number;
  duration: number;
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

function buildTextOutlineShadow(strokeWidth: number, glow?: string): string {
  const sw = clamp(Math.round(strokeWidth), 1, 5);
  const parts = [
    `0 2px ${Math.max(5, sw * 4)}px rgba(0, 0, 0, 0.94)`,
    `0 0 ${Math.max(2, sw * 1.4)}px rgba(0, 0, 0, 0.98)`,
    `${sw * 0.65}px ${sw * 0.65}px 0 rgba(0, 0, 0, 0.88)`,
    `${-sw * 0.65}px ${-sw * 0.65}px 0 rgba(0, 0, 0, 0.88)`,
    `${sw * 0.65}px ${-sw * 0.65}px 0 rgba(0, 0, 0, 0.82)`,
    `${-sw * 0.65}px ${sw * 0.65}px 0 rgba(0, 0, 0, 0.82)`,
  ];
  if (glow) {
    parts.push(glow);
  }
  return parts.join(", ");
}

function buildFilterOutline(strokeWidth: number, extraGlow?: string): string {
  const sw = clamp(Math.round(strokeWidth), 1, 5);
  const px = Math.max(1, sw * 0.72);
  const parts = [
    `drop-shadow(0 ${px}px ${Math.max(3, sw * 1.6)}px rgba(0,0,0,0.95))`,
    `drop-shadow(0 0 ${Math.max(1.2, sw * 0.7)}px rgba(0,0,0,0.98))`,
    `drop-shadow(${px * 0.6}px 0 0 rgba(0,0,0,0.85))`,
    `drop-shadow(${-px * 0.6}px 0 0 rgba(0,0,0,0.85))`,
  ];
  if (extraGlow) {
    parts.push(extraGlow);
  }
  return parts.join(" ");
}

/**
 * Canto Live Kinetic Teleprompter Stage
 * - 60fps word-level + furigana kinetic typography across 5 original presets
 * - Continuity line-roll animation + active-word screen coordinate emission into Canvas 2D FX
 * - Singer Breath & Downbeat Cue Bar (`呼吸进唱引信`) + instrumental interlude countdown
 */
export const TeleprompterStage: React.FC<TeleprompterStageProps> = ({
  status,
  nowPlaying,
  prefs,
  palette,
  lyricOffsetMs = 0,
  videoPlaybackRate = 1,
  strokeWidth = 2,
  fontFamily,
  audioRef,
  anchorRef,
}) => {
  const isPlaying = status === "playing";
  const trackId = nowPlaying?.item.id ?? null;
  const duration = nowPlaying?.item.media.duration_secs ?? 0;

  const combinedLyricOffsetMs = Math.max(
    -10000,
    Math.min(10000, lyricOffsetMs + (nowPlaying?.track_lyric_offset_ms ?? 0)),
  );

  const lyricTime = useInterpolatedPosition(
    trackId,
    nowPlaying?.position_secs ?? 0,
    duration,
    isPlaying,
    videoPlaybackRate,
    combinedLyricOffsetMs,
    false,
    null,
    nowPlaying?.position_at_ms,
  );

  const { primaryTrack, transTrack, romaTrack } = useMemo(() => {
    const list = nowPlaying?.lyrics ?? [];
    const primary = list.find((t) => t.lang !== "trans" && t.lang !== "roma" && t.lines.length > 0);
    const trans = list.find((t) => t.lang === "trans" && t.lines.length > 0);
    const roma = list.find((t) => t.lang === "roma" && t.lines.length > 0);
    return { primaryTrack: primary, transTrack: trans, romaTrack: roma };
  }, [nowPlaying?.lyrics]);

  const primaryLines = primaryTrack?.lines ?? [];
  const activeIdx = primaryLines.length > 0 ? findActiveIndex(primaryLines, lyricTime) : -1;

  // Resolve current, previous, and upcoming lines independently of OBS viewer toggles
  const curLine: LyricLine | null =
    activeIdx >= 0 && activeIdx < primaryLines.length
      ? primaryLines[activeIdx]
      : nowPlaying?.lyric_now?.now.text
      ? nowPlaying.lyric_now.now
      : null;

  const prevLine: LyricLine | null =
    prefs.showPrev && activeIdx > 0
      ? primaryLines[activeIdx - 1]
      : prefs.showPrev && activeIdx < 0 && (nowPlaying?.lyric_now?.prev?.length ?? 0) > 0
      ? nowPlaying!.lyric_now!.prev[nowPlaying!.lyric_now!.prev.length - 1] ?? null
      : null;

  const upcomingLines: LyricLine[] = useMemo(() => {
    if (prefs.nextLines <= 0) return [];
    const out: LyricLine[] = [];
    if (primaryLines.length > 0) {
      const start = activeIdx >= 0 ? activeIdx + 1 : 0;
      for (let i = start; i < primaryLines.length && out.length < prefs.nextLines; i++) {
        const cand = primaryLines[i];
        if (cand && cand.text.trim()) {
          out.push(cand);
        }
      }
      return out;
    }
    const ctxNext = nowPlaying?.lyric_now?.next ?? [];
    for (let i = 0; i < ctxNext.length && out.length < prefs.nextLines; i++) {
      if (ctxNext[i]?.text.trim()) {
        out.push(ctxNext[i]);
      }
    }
    return out;
  }, [primaryLines, activeIdx, prefs.nextLines, nowPlaying?.lyric_now?.next]);

  const curText = (curLine?.text ?? "").trim();

  // Detect instrumental gap: either before first line (`activeIdx === -1`) or after a long pause past `end_time`
  const nextFirst = upcomingLines[0] ?? null;
  const remainToNext = nextFirst ? nextFirst.time - lyricTime : Infinity;

  const isInterlude = useMemo(() => {
    if (!primaryLines.length) return false;
    if (!curText && Boolean(nextFirst)) return true;
    if (curLine && nextFirst) {
      const curEnd =
        curLine.end_time ??
        (curLine.words?.length
          ? curLine.words[curLine.words.length - 1].start +
            curLine.words[curLine.words.length - 1].duration
          : null);
      if (curEnd !== null && lyricTime - curEnd > 2.4 && remainToNext > 1.0) {
        return true;
      }
    }
    return false;
  }, [primaryLines.length, curText, nextFirst, curLine, lyricTime, remainToNext]);

  const transLine = useMemo(() => {
    if (!prefs.showTranslation || isInterlude) return null;
    const fromTrack = findAlignedAuxLine(transTrack, primaryLines, activeIdx);
    if (fromTrack?.text.trim()) return fromTrack.text.trim();
    return null;
  }, [prefs.showTranslation, isInterlude, transTrack, primaryLines, activeIdx]);

  const romaLine = useMemo(() => {
    if (!prefs.showRoma || isInterlude) return null;
    const fromTrack = findAlignedAuxLine(romaTrack, primaryLines, activeIdx);
    if (fromTrack?.text.trim()) return fromTrack.text.trim();
    if (curLine?.roma_words?.length) {
      const joined = curLine.roma_words.map((w) => w.text).join("").trim();
      if (joined) return joined;
    }
    return null;
  }, [prefs.showRoma, isInterlude, romaTrack, primaryLines, activeIdx, curLine]);

  const renderData = useMemo(() => {
    if (!curLine || !curText || isInterlude) {
      return { pieces: [] as RenderPiece[], hasWordTimings: false };
    }
    return buildRenderPieces(curLine, prefs.showFurigana);
  }, [curLine, curText, isInterlude, prefs.showFurigana]);

  // Compute active word index & 0..1 progress
  const activePieceState = useMemo(() => {
    const { pieces, hasWordTimings } = renderData;
    if (pieces.length === 0) {
      if (!curLine || !curText || isInterlude) {
        return { activePieceIdx: -1, progress: 0 };
      }
      const nextT =
        activeIdx >= 0 && activeIdx + 1 < primaryLines.length
          ? primaryLines[activeIdx + 1].time
          : curLine.time + 3.8;
      const span = Math.max(0.8, Math.min(8, (curLine.end_time ?? nextT) - curLine.time));
      return {
        activePieceIdx: 0,
        progress: clamp((lyricTime - curLine.time) / span, 0, 1),
      };
    }

    if (!hasWordTimings) {
      const nextT =
        activeIdx >= 0 && activeIdx + 1 < primaryLines.length
          ? primaryLines[activeIdx + 1].time
          : (curLine?.time ?? 0) + 3.5;
      const start = curLine?.time ?? 0;
      const span = Math.max(0.8, Math.min(8, (curLine?.end_time ?? nextT) - start));
      return {
        activePieceIdx: 0,
        progress: clamp((lyricTime - start) / span, 0, 1),
      };
    }

    let activePieceIdx = -1;
    let progress = 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const end = p.start + Math.max(0.04, p.duration);
      if (lyricTime >= p.start && lyricTime <= end) {
        activePieceIdx = i;
        progress = clamp((lyricTime - p.start) / Math.max(0.04, p.duration), 0, 1);
        break;
      }
      if (lyricTime > end) {
        activePieceIdx = i;
        progress = 1;
      }
    }
    if (activePieceIdx < 0 && pieces.length > 0 && lyricTime >= pieces[0].start - 0.12) {
      activePieceIdx = 0;
      progress = 0.05;
    }
    return { activePieceIdx, progress };
  }, [renderData, curLine, curText, isInterlude, activeIdx, primaryLines, lyricTime]);

  const activeLineElRef = useRef<HTMLDivElement | null>(null);
  const singleLineSpanRef = useRef<HTMLSpanElement | null>(null);
  const pieceSpanRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const cachedLineRectRef = useRef<{ left: number; top: number; bottom: number; width: number; height: number } | null>(null);
  const cachedPieceRectsRef = useRef<Array<{ left: number; top: number; width: number; height: number }>>([]);
  const lastTrackedKeyRef = useRef({ lineKey: "", wordKey: "" });

  const activeLineKey = curLine
    ? `${trackId ?? "none"}:${activeIdx}:${curLine.time.toFixed(2)}`
    : `${trackId ?? "none"}:idle`;
  const activeWordKey = `${activeLineKey}:${activePieceState.activePieceIdx}`;

  // Measure line & per-syllable geometry ONLY when line or typography/viewport changes (0Hz reflows!)
  useLayoutEffect(() => {
    const lineEl = activeLineElRef.current;
    if (!lineEl || !curText || isInterlude) {
      cachedLineRectRef.current = null;
      cachedPieceRectsRef.current = [];
      return;
    }

    const measure = () => {
      const lr = lineEl.getBoundingClientRect();
      cachedLineRectRef.current = {
        left: lr.left,
        top: lr.top,
        bottom: lr.bottom,
        width: lr.width,
        height: lr.height,
      };
      const rects: Array<{ left: number; top: number; width: number; height: number }> = [];
      const count = renderData.pieces.length;
      if (count === 0) {
        const sr = singleLineSpanRef.current?.getBoundingClientRect() ?? lr;
        rects.push({ left: sr.left, top: sr.top, width: sr.width, height: sr.height });
      } else {
        for (let i = 0; i < count; i++) {
          const el = pieceSpanRefs.current[i];
          const r = el ? el.getBoundingClientRect() : lr;
          rects.push({ left: r.left, top: r.top, width: r.width, height: r.height });
        }
      }
      cachedPieceRectsRef.current = rects;
    };

    measure();
    const rafId = window.requestAnimationFrame(measure);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(lineEl);
    }
    window.addEventListener("resize", measure);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [
    curText,
    isInterlude,
    activeLineKey,
    renderData.pieces.length,
    prefs.fontScale,
    prefs.align,
    prefs.preset,
    prefs.showFurigana,
  ]);

  // Project live 60fps active syllable coordinates from cached geometry into `anchorRef` (ZERO DOM reflows!)
  useEffect(() => {
    const anchor = anchorRef.current;
    const lineRect = cachedLineRectRef.current;
    if (!lineRect || !curText || isInterlude) {
      anchor.active = false;
      return;
    }
    const pieceIdx = activePieceState.activePieceIdx;
    const pieceRect =
      pieceIdx >= 0 && pieceIdx < cachedPieceRectsRef.current.length
        ? cachedPieceRectsRef.current[pieceIdx]
        : cachedPieceRectsRef.current[0] ?? lineRect;

    anchor.active = lineRect.width > 4 && lineRect.height > 4;
    anchor.x = pieceRect.left;
    anchor.y = pieceRect.top;
    anchor.width = Math.max(8, pieceRect.width);
    anchor.height = Math.max(12, pieceRect.height);
    anchor.lineY = lineRect.bottom;
    anchor.lineLeft = lineRect.left;
    anchor.lineWidth = Math.max(60, lineRect.width);
    anchor.progress = activePieceState.progress;

    if (lastTrackedKeyRef.current.lineKey !== activeLineKey) {
      lastTrackedKeyRef.current.lineKey = activeLineKey;
      anchor.lineSeq += 1;
    }
    if (pieceIdx >= 0 && lastTrackedKeyRef.current.wordKey !== activeWordKey) {
      lastTrackedKeyRef.current.wordKey = activeWordKey;
      anchor.wordSeq += 1;
    }
  }, [
    anchorRef,
    curText,
    isInterlude,
    activeLineKey,
    activeWordKey,
    activePieceState.activePieceIdx,
    activePieceState.progress,
  ]);

  const alignClass =
    prefs.align === "left"
      ? "items-start text-left"
      : prefs.align === "right"
      ? "items-end text-right"
      : "items-center text-center";

  const justifyClass =
    prefs.align === "left"
      ? "justify-start"
      : prefs.align === "right"
      ? "justify-end"
      : "justify-center";

  const curCharLen = curText.length;
  // Gently adapt font scale for extra-long rap lines (> 18 chars) so lines stay balanced without 1-char widows
  const longLineFactor = curCharLen > 24 ? 0.8 : curCharLen > 18 ? 0.88 : 1;
  const mainFontPx = Math.max(18, Math.round(33 * prefs.fontScale * longLineFactor));
  const subFontPx = Math.max(12, Math.round(15.5 * prefs.fontScale));
  const nextFontPx = Math.max(13, Math.round(17.5 * prefs.fontScale));
  const romaFontPx = Math.max(11, Math.round(12.5 * prefs.fontScale));

  const effectiveFontFamily =
    fontFamily ||
    (prefs.preset === "atelier"
      ? "var(--canto-font-serif)"
      : "var(--canto-font-sans)");

  const beat = audioRef.current.active ? Math.min(1, Math.max(0, audioRef.current.beatPulse)) : 0;
  const bass = audioRef.current.active ? Math.min(1, Math.max(0, audioRef.current.bass)) : 0;

  // Singer Breath & Downbeat Cue Bar (`<= 2.6s` before next line drops!)
  const BREATH_WINDOW = 2.6;
  const showBreathLeadIn =
    isPlaying && Number.isFinite(remainToNext) && remainToNext > 0 && remainToNext <= BREATH_WINDOW;
  const breathRatio = showBreathLeadIn ? clamp(remainToNext / BREATH_WINDOW, 0, 1) : 0;
  // 3 dots light up progressively as countdown ticks toward zero: 3→2→1→GO
  const breathDotsLit = showBreathLeadIn
    ? remainToNext <= 0.75
      ? 3
      : remainToNext <= 1.65
      ? 2
      : 1
    : 0;

  // Empty / Standby display
  if (!nowPlaying) {
    return (
      <div className={`relative z-10 flex w-full flex-col select-none px-4 py-2 ${alignClass}`}>
        <div
          className="inline-flex items-center gap-2 rounded-full border px-3 py-0.5 text-[11px] font-medium tracking-[0.18em] uppercase"
          style={{
            borderColor: hexToRgba(palette.primary, 0.32),
            backgroundColor: "rgba(9, 11, 16, 0.45)",
            color: palette.primary,
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: palette.primary, boxShadow: `0 0 8px ${palette.primary}` }}
          />
          CANTO · 声景提词台
        </div>
        <div
          className="mt-2 font-semibold tracking-wide text-slate-100/90"
          style={{
            fontSize: `${Math.round(22 * prefs.fontScale)}px`,
            fontFamily: effectiveFontFamily,
            textShadow: buildTextOutlineShadow(strokeWidth),
          }}
        >
          待命中 · 播放音乐即刻开启 60fps 声景逐字提词
        </div>
      </div>
    );
  }

  // Instrumental Intro / Interlude State with Countdown & Highlighted Upcoming Cue
  if (isInterlude && nextFirst) {
    const countdownText =
      remainToNext <= 2.6
        ? "吸气准备 · 即将进唱"
        : remainToNext < 60
        ? `间奏蓄力 · ${remainToNext.toFixed(1)}s`
        : "前奏 / 间奏";

    return (
      <div className={`relative z-10 flex w-full flex-col gap-2 select-none px-4 py-1 ${alignClass}`}>
        <div className={`flex items-center gap-2.5 ${justifyClass}`}>
          {/* 5-bar micro acoustic wave */}
          <div className="flex h-4 items-end gap-[2.5px]">
            {[0, 1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className={isPlaying ? "canto-tp-wave-bar w-[2.5px] rounded-full" : "w-[2.5px] rounded-full opacity-50"}
                style={{
                  height: `${8 + (i === 2 ? 8 : i === 1 || i === 3 ? 5 : 2)}px`,
                  backgroundColor: i % 2 === 0 ? palette.primary : palette.secondary,
                  animationDelay: `${i * 0.14}s`,
                  boxShadow: `0 0 6px ${hexToRgba(palette.primary, 0.6)}`,
                }}
              />
            ))}
          </div>

          <span
            className="canto-mono rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wider"
            style={{
              borderColor: hexToRgba(palette.primary, showBreathLeadIn ? 0.65 : 0.35),
              backgroundColor: "rgba(9, 11, 16, 0.56)",
              color: showBreathLeadIn ? "#ffffff" : palette.primary,
              boxShadow: showBreathLeadIn ? `0 0 14px ${hexToRgba(palette.primary, 0.45)}` : undefined,
            }}
          >
            {countdownText}
          </span>

          {showBreathLeadIn && (
            <div className="flex items-center gap-1.5">
              {[1, 2, 3].map((dot) => {
                const lit = dot <= breathDotsLit;
                return (
                  <span
                    key={dot}
                    className={`h-2 w-2 rounded-full transition-all duration-150 ${
                      lit ? "canto-tp-breath-dot-active" : "opacity-30"
                    }`}
                    style={{
                      backgroundColor: lit ? palette.primary : "#ffffff",
                      boxShadow: lit ? `0 0 10px ${palette.primary}` : undefined,
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Highlighted upcoming first lyric line */}
        <div
          key={`intro-next:${nextFirst.time.toFixed(2)}`}
          className="canto-tp-line-enter flex max-w-full flex-col gap-1"
        >
          <div
            className="font-bold leading-snug"
            style={{
              fontSize: `${Math.round(mainFontPx * 0.84)}px`,
              fontFamily: effectiveFontFamily,
              color: showBreathLeadIn ? "#ffffff" : "rgba(241, 245, 249, 0.82)",
              textShadow: buildTextOutlineShadow(
                strokeWidth,
                showBreathLeadIn ? `0 0 16px ${hexToRgba(palette.primary, 0.55)}` : undefined,
              ),
            }}
          >
            {prefs.preset === "cyber" ? `[ ${nextFirst.text} ]` : nextFirst.text}
          </div>

          {showBreathLeadIn && (
            <div className="mx-auto mt-0.5 h-[3px] w-44 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full transition-[width] duration-75 ease-linear"
                style={{
                  width: `${Math.round(breathRatio * 100)}%`,
                  backgroundImage: `linear-gradient(90deg, ${palette.primary}, ${palette.secondary})`,
                  boxShadow: `0 0 10px ${palette.primary}`,
                }}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // Render active lyric pieces with 5 distinct kinetic presets
  const renderActiveLyric = () => {
    const { pieces, hasWordTimings } = renderData;
    const isCyber = prefs.preset === "cyber";
    const isAtelier = prefs.preset === "atelier";
    const isKinetic = prefs.preset === "kinetic";
    const isPrism = prefs.preset === "prism";
    const isStudio = prefs.preset === "studio";
    const fxMuted = prefs.fxLevel === "off";

    const activeFilter = buildFilterOutline(
      strokeWidth,
      !fxMuted && !isStudio
        ? `drop-shadow(0 0 ${isCyber ? 14 : isPrism ? 11 : 8}px ${hexToRgba(
            palette.glow,
            isCyber ? 0.62 : 0.45,
          )})`
        : undefined,
    );

    if (pieces.length === 0) {
      // Line-level LRC smooth fill reveal
      const pct = Math.round(activePieceState.progress * 100);
      const lineGrad = isAtelier
        ? `linear-gradient(90deg, ${palette.primary} 0%, #fef3c7 ${Math.max(
            0,
            pct - 4,
          )}%, ${palette.secondary} ${pct}%, rgba(248,244,236,0.52) ${Math.min(100, pct + 5)}%, rgba(248,244,236,0.46) 100%)`
        : isStudio
        ? `linear-gradient(90deg, ${palette.primary} 0%, ${palette.primary} ${pct}%, rgba(241,245,249,0.55) ${Math.min(100, pct + 2)}%, rgba(241,245,249,0.55) 100%)`
        : `linear-gradient(90deg, ${palette.primary} 0%, #ffffff ${Math.max(
            0,
            pct - 3,
          )}%, ${palette.secondary} ${pct}%, rgba(241,245,249,0.48) ${Math.min(100, pct + 4)}%, rgba(241,245,249,0.48) 100%)`;

      return (
        <span
          ref={singleLineSpanRef}
          className={`inline-block font-bold leading-tight ${
            isAtelier ? "tracking-[0.045em]" : isCyber ? "tracking-[0.03em]" : "tracking-[0.015em]"
          }`}
          style={{
            fontSize: `${mainFontPx}px`,
            fontFamily: effectiveFontFamily,
            backgroundImage: lineGrad,
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            color: "transparent",
            filter: activeFilter,
          }}
        >
          {curText}
        </span>
      );
    }

    return (
      <div
        className={`inline-flex flex-wrap items-baseline leading-tight ${justifyClass} ${
          isAtelier ? "tracking-[0.045em]" : isCyber ? "tracking-[0.025em]" : "tracking-[0.01em]"
        }`}
        style={{
          fontSize: `${mainFontPx}px`,
          fontFamily: effectiveFontFamily,
          textWrap: "balance",
        }}
      >
        {pieces.map((p, idx) => {
          const pieceProgress = hasWordTimings
            ? clamp((lyricTime - p.start) / Math.max(0.04, p.duration), 0, 1)
            : activePieceState.progress;

          const isActive =
            hasWordTimings &&
            idx === activePieceState.activePieceIdx &&
            pieceProgress > 0 &&
            pieceProgress < 1;
          const isSung = pieceProgress >= 1;
          const dist =
            hasWordTimings && activePieceState.activePieceIdx >= 0
              ? idx - activePieceState.activePieceIdx
              : 99;
          const absDist = Math.abs(dist);

          // Preset-specific kinetic transform
          let transform = "translate3d(0, 0, 0)";
          if (!fxMuted && !isStudio && hasWordTimings) {
            if (isPrism) {
              const lift = isActive ? -4.5 * Math.sin(pieceProgress * Math.PI) - 1.5 : 0;
              const sc = isActive ? 1.075 : 1;
              transform = `translate3d(0, ${lift.toFixed(2)}px, 0) scale(${sc})`;
            } else if (isKinetic) {
              // Elastic gravity wave chain across active word and 2 neighbors on each side!
              if (absDist <= 2) {
                const wave = Math.cos((absDist / 2.4) * (Math.PI * 0.5));
                const lift = -(5.8 + beat * 3.2) * wave * (isActive ? 1 : 0.72);
                const tilt =
                  absDist === 0
                    ? (idx % 2 === 0 ? -2.2 : 2.2) * (0.65 + beat * 0.6)
                    : dist * 0.9;
                const sc = 1 + 0.095 * wave;
                transform = `translate3d(0, ${lift.toFixed(2)}px, 0) rotate(${tilt.toFixed(
                  2,
                )}deg) scale(${sc.toFixed(3)})`;
              }
            } else if (isAtelier) {
              const lift = isActive ? -2.4 * Math.sin(pieceProgress * Math.PI) : 0;
              const sc = isActive ? 1.035 : 1;
              transform = `translate3d(0, ${lift.toFixed(2)}px, 0) scale(${sc})`;
            } else if (isCyber) {
              const jitterX =
                isActive && (bass > 0.45 || beat > 0.28)
                  ? (idx % 2 === 0 ? 1 : -1) * (1.2 + beat * 1.4)
                  : 0;
              const lift = isActive ? -3.0 : 0;
              const sc = isActive ? 1.08 : 1;
              transform = `translate3d(${jitterX.toFixed(1)}px, ${lift}px, 0) scale(${sc})`;
            }
          }

          const pct = Math.round(pieceProgress * 100);
          let fillGradient: string;
          if (isStudio) {
            fillGradient = isSung
              ? `linear-gradient(90deg, ${palette.primary}, ${palette.primary})`
              : `linear-gradient(90deg, ${palette.primary} 0%, ${palette.primary} ${pct}%, rgba(241,245,249,0.52) ${Math.min(100, pct + 2)}%, rgba(241,245,249,0.52) 100%)`;
          } else if (isAtelier) {
            fillGradient = isSung
              ? `linear-gradient(180deg, #fffbeb 0%, ${palette.primary} 100%)`
              : `linear-gradient(90deg, #fef3c7 0%, ${palette.primary} ${Math.max(
                  0,
                  pct - 5,
                )}%, ${palette.secondary} ${pct}%, rgba(248,244,236,0.44) ${Math.min(
                  100,
                  pct + 7,
                )}%, rgba(248,244,236,0.42) 100%)`;
          } else if (isCyber) {
            fillGradient = isSung
              ? `linear-gradient(180deg, #ffffff 0%, ${palette.primary} 100%)`
              : `linear-gradient(90deg, ${palette.primary} 0%, #ffffff ${Math.max(
                  0,
                  pct - 3,
                )}%, ${palette.secondary} ${pct}%, rgba(226,232,240,0.42) ${Math.min(
                  100,
                  pct + 3,
                )}%, rgba(226,232,240,0.4) 100%)`;
          } else {
            // prism & kinetic specular sheen gradient
            fillGradient = isSung
              ? `linear-gradient(180deg, #ffffff 10%, ${palette.primary} 100%)`
              : `linear-gradient(90deg, ${palette.primary} 0%, #ffffff ${Math.max(
                  0,
                  pct - 4,
                )}%, ${palette.secondary} ${pct}%, rgba(241,245,249,0.46) ${Math.min(
                  100,
                  pct + 5,
                )}%, rgba(241,245,249,0.42) 100%)`;
          }

          let wordFilter = buildFilterOutline(strokeWidth);
          if (!fxMuted && !isStudio && isActive) {
            if (isCyber) {
              const split = 1.6 + beat * 1.6;
              wordFilter = buildFilterOutline(
                strokeWidth,
                `drop-shadow(${-split.toFixed(1)}px 0 0 ${hexToRgba(
                  palette.primary,
                  0.85,
                )}) drop-shadow(${split.toFixed(1)}px 0 0 ${hexToRgba(
                  palette.secondary,
                  0.85,
                )}) drop-shadow(0 0 14px ${hexToRgba(palette.primary, 0.72)})`,
              );
            } else if (isPrism) {
              wordFilter = buildFilterOutline(
                strokeWidth,
                `drop-shadow(0 0 14px ${hexToRgba(palette.primary, 0.75)}) drop-shadow(0 0 6px rgba(255,255,255,0.55))`,
              );
            } else if (isAtelier) {
              wordFilter = buildFilterOutline(
                strokeWidth,
                `drop-shadow(0 0 12px ${hexToRgba(palette.primary, 0.65)})`,
              );
            } else if (isKinetic) {
              wordFilter = buildFilterOutline(
                strokeWidth,
                `drop-shadow(0 0 ${10 + Math.round(beat * 8)}px ${hexToRgba(
                  palette.primary,
                  0.68,
                )})`,
              );
            }
          }

          const content = p.ruby ? (
            <ruby className="firefly-ruby">
              {p.text}
              <rt
                style={{
                  color: isSung || isActive ? palette.primary : "rgba(226, 232, 240, 0.68)",
                }}
              >
                {p.ruby}
              </rt>
            </ruby>
          ) : (
            p.text
          );

          return (
            <span
              key={p.key}
              ref={(el) => {
                pieceSpanRefs.current[idx] = el;
              }}
              className="inline-block whitespace-pre font-bold transition-transform duration-100 ease-out"
              style={{
                backgroundImage: fillGradient,
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
                color: "transparent",
                transform,
                filter: wordFilter,
              }}
            >
              {content}
            </span>
          );
        })}
      </div>
    );
  };

  return (
    <div className={`relative z-10 flex w-full flex-col gap-1 select-none px-4 py-1 ${alignClass}`}>
      {/* Optional Previous Sung Line */}
      {prevLine?.text?.trim() && (
        <div
          key={`prev:${prevLine.time.toFixed(2)}`}
          className="canto-tp-prev-enter max-w-full whitespace-normal break-words font-medium text-slate-300/65"
          style={{
            fontSize: `${Math.max(12, Math.round(14.5 * prefs.fontScale))}px`,
            fontFamily: effectiveFontFamily,
            textShadow: buildTextOutlineShadow(Math.max(1, strokeWidth - 1)),
          }}
        >
          {prevLine.text}
        </div>
      )}

      {/* Optional Romanization above active line */}
      {romaLine && (
        <div
          key={`roma:${activeLineKey}`}
          className="max-w-full whitespace-normal break-words font-medium tracking-wide"
          style={{
            fontSize: `${romaFontPx}px`,
            color: hexToRgba(palette.primary, 0.86),
            textShadow: buildTextOutlineShadow(1),
          }}
        >
          {romaLine}
        </div>
      )}

      {/* Hero Active Kinetic Lyric Line (Continuity Line-Roll + Canvas Anchor Target) */}
      <div
        key={activeLineKey}
        ref={activeLineElRef}
        className="canto-tp-line-enter relative inline-flex max-w-full flex-col"
      >
        {curText ? (
          renderActiveLyric()
        ) : (
          <div
            className="font-bold text-slate-200/85"
            style={{
              fontSize: `${Math.round(mainFontPx * 0.78)}px`,
              fontFamily: effectiveFontFamily,
              textShadow: buildTextOutlineShadow(strokeWidth),
            }}
          >
            ♪ {nowPlaying.item.media.title}
          </div>
        )}
      </div>

      {/* Optional Bilingual Translation Line */}
      {transLine && (
        <div
          key={`trans:${activeLineKey}`}
          className="max-w-full whitespace-normal break-words font-medium text-slate-100/88"
          style={{
            fontSize: `${subFontPx}px`,
            fontFamily: "var(--canto-font-sans)",
            textShadow: buildTextOutlineShadow(Math.max(1, strokeWidth - 1)),
          }}
        >
          {transLine}
        </div>
      )}

      {/* Independent Singer Preview (`下一句` × 1..2 + Singer Breath & Downbeat Cue Bar) */}
      {upcomingLines.length > 0 && (
        <div
          className={`mt-1 flex w-full flex-col gap-0.5 ${
            prefs.preset === "kinetic" ? "pt-3" : "pt-0.5"
          } ${alignClass}`}
        >
          {upcomingLines.map((line, i) => {
            const isImmediateNext = i === 0;
            return (
              <div
                key={`next-${i}:${line.time.toFixed(2)}`}
                className={`canto-tp-next-enter flex max-w-full items-center gap-2 ${justifyClass}`}
              >
                {isImmediateNext && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-[1px] text-[10px] font-semibold tracking-wider"
                    style={{
                      borderColor: hexToRgba(
                        palette.primary,
                        showBreathLeadIn ? 0.72 : 0.34,
                      ),
                      backgroundColor: showBreathLeadIn
                        ? hexToRgba(palette.primary, 0.2)
                        : "rgba(9, 11, 16, 0.56)",
                      color: showBreathLeadIn ? "#ffffff" : palette.primary,
                      boxShadow: showBreathLeadIn
                        ? `0 0 12px ${hexToRgba(palette.primary, 0.45)}`
                        : undefined,
                    }}
                  >
                    <span>{prefs.preset === "cyber" ? "NEXT ›" : "下一句"}</span>
                    {showBreathLeadIn && (
                      <span className="inline-flex items-center gap-0.5">
                        {[1, 2, 3].map((dot) => {
                          const lit = dot <= breathDotsLit;
                          return (
                            <span
                              key={dot}
                              className={`h-1.5 w-1.5 rounded-full ${
                                lit ? "canto-tp-breath-dot-active" : "opacity-30"
                              }`}
                              style={{
                                backgroundColor: lit ? "#ffffff" : palette.primary,
                              }}
                            />
                          );
                        })}
                      </span>
                    )}
                  </span>
                )}

                <span
                  className="min-w-0 whitespace-normal break-words font-semibold transition-colors duration-200"
                  style={{
                    fontSize: `${isImmediateNext ? nextFontPx : Math.max(12, nextFontPx - 3)}px`,
                    fontFamily: effectiveFontFamily,
                    color: isImmediateNext
                      ? showBreathLeadIn
                        ? "#ffffff"
                        : "rgba(241, 245, 249, 0.88)"
                      : "rgba(203, 213, 225, 0.56)",
                    textShadow: buildTextOutlineShadow(
                      Math.max(1, strokeWidth - 1),
                      isImmediateNext && showBreathLeadIn
                        ? `0 0 10px ${hexToRgba(palette.primary, 0.5)}`
                        : undefined,
                    ),
                  }}
                >
                  {prefs.preset === "cyber" && isImmediateNext ? `[ ${line.text} ]` : line.text}
                </span>

                {/* Compact shrinking luminous breath lead-in fuse bar */}
                {isImmediateNext && showBreathLeadIn && (
                  <span className="hidden h-[3px] w-14 shrink-0 overflow-hidden rounded-full bg-white/15 sm:inline-block">
                    <span
                      className="block h-full rounded-full transition-[width] duration-75 ease-linear"
                      style={{
                        width: `${Math.round(breathRatio * 100)}%`,
                        backgroundImage: `linear-gradient(90deg, ${palette.primary}, ${palette.secondary})`,
                        boxShadow: `0 0 8px ${palette.primary}`,
                      }}
                    />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
