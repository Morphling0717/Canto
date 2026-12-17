import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Contrast,
  FlipHorizontal2,
  Languages,
  Lightbulb,
  LightbulbOff,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SkipForward,
  X,
} from "lucide-react";
import type { LyricContext, LyricLine, Lyrics, StageSnapshot } from "../../types";
import { formatTime } from "../../types";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../../utils/lyricSyncClock";
import {
  resolveRemoteCoverUrl,
  type RemoteClockFeed,
} from "../../remote/useRemoteSession";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";
import {
  SPRING_SILK,
  hapticCommit,
  hapticDetent,
  hapticTick,
  stepSpring,
  type SpringState,
} from "../../remote/remotePhysics";
import type { WakeLockMode } from "../../remote/wakeLock";

interface RemoteTeleprompterViewProps {
  snapshot: StageSnapshot;
  clockFeed: RemoteClockFeed;
  serverClockOffsetMs: number;
  rttMs: number | null;
  wakeLockMode: WakeLockMode;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  onToggleWakeLock: () => void;
  onTriggerSync: () => void;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  onToast?: (
    level: "info" | "success" | "warning" | "error",
    title: string,
    detail?: string,
  ) => void;
  onClose: () => void;
}

interface KaraokeUnit {
  text: string;
  ruby?: string | null;
  start: number;
  duration: number;
}

interface FallbackLyricBundle {
  now: LyricContext | null;
  trans: LyricLine | null;
  roma: LyricLine | null;
}

const LOCAL_OFFSET_KEY = "canto_remote_teleprompter_offset_ms_v1";
const FONT_SCALE_KEY = "canto_remote_teleprompter_font_scale_v1";
const OLED_MODE_KEY = "canto_remote_teleprompter_oled_v1";
const MIRROR_MODE_KEY = "canto_remote_teleprompter_mirror_v1";
const DOUBLE_TAP_WINDOW_MS = 240;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function readStoredNumber(key: string, fallback: number, lo: number, hi: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
  } catch {
    return fallback;
  }
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "1";
  } catch {
    return fallback;
  }
}

function writeStored(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // ignore storage quota / private mode errors
  }
}

function lineStart(line: LyricLine): number {
  const w0 = line.words?.[0];
  if (w0 && Number.isFinite(w0.start) && w0.start >= 0) {
    return Math.min(w0.start, line.time);
  }
  return line.time;
}

function lineEndEstimate(line: LyricLine): number {
  if (line.end_time && Number.isFinite(line.end_time)) return line.end_time;
  if (line.words && line.words.length > 0) {
    const last = line.words[line.words.length - 1];
    return last.start + Math.max(0.2, last.duration);
  }
  return line.time + 3.6;
}

function findActiveIndex(lines: LyricLine[], t: number): number {
  if (!lines.length || !Number.isFinite(t)) return -1;
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lineStart(lines[mid]) <= t) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo === 0) {
    return lineStart(lines[0]) <= t + 0.12 ? 0 : -1;
  }
  return lo - 1;
}

function findPrevNonEmptyLine(lines: LyricLine[], fromIdx: number): LyricLine | null {
  for (let i = Math.min(fromIdx - 1, lines.length - 1); i >= 0; i--) {
    if (lines[i].text.trim()) return lines[i];
  }
  return null;
}

function findNextNonEmptyLines(lines: LyricLine[], afterIdx: number): [LyricLine | null, LyricLine | null] {
  let first: LyricLine | null = null;
  for (let i = Math.max(0, afterIdx + 1); i < lines.length; i++) {
    if (!lines[i].text.trim()) continue;
    if (!first) {
      first = lines[i];
    } else {
      return [first, lines[i]];
    }
  }
  return [first, null];
}

function findAlignedAux(
  aux: Lyrics | undefined,
  primaryLines: LyricLine[],
  activeIdx: number,
): LyricLine | null {
  if (!aux || !aux.lines.length || activeIdx < 0 || activeIdx >= primaryLines.length) {
    return null;
  }
  const nowTime = primaryLines[activeIdx].time;
  const maxTol = 0.5;
  const prevDiff = activeIdx > 0 ? Math.max(0, nowTime - primaryLines[activeIdx - 1].time) : maxTol;
  const nextDiff =
    activeIdx + 1 < primaryLines.length
      ? Math.max(0, primaryLines[activeIdx + 1].time - nowTime)
      : maxTol;
  // Guard against duplicate primary timestamps collapsing tolerance to 0
  const prevTol = prevDiff < 0.02 ? 0.15 : Math.min(prevDiff * 0.45, maxTol);
  const nextTol = nextDiff < 0.02 ? 0.15 : Math.min(nextDiff * 0.45, maxTol);

  let best: LyricLine | null = null;
  let bestDist = Infinity;
  for (const line of aux.lines) {
    if (line.time < nowTime - prevTol) continue;
    if (line.time > nowTime + nextTol) break;
    if (!line.text.trim()) continue;
    const d = Math.abs(line.time - nowTime);
    if (d < bestDist) {
      bestDist = d;
      best = line;
    }
  }
  return best;
}

function computeCountdownDots(
  curLine: LyricLine | null,
  nextLine1: LyricLine | null,
  lyricTime: number,
): number {
  if (!nextLine1 || !Number.isFinite(lyricTime)) return 0;
  const nextStart = lineStart(nextLine1);
  let delta: number | null = null;
  if (!curLine) {
    if (nextStart >= 4.0) {
      delta = nextStart - lyricTime;
    }
  } else {
    const curEnd = lineEndEstimate(curLine);
    const interludeGap = nextStart - curEnd;
    if (interludeGap >= 4.0 && lyricTime > curEnd + 0.5) {
      delta = nextStart - lyricTime;
    }
  }
  if (delta !== null && delta > 0.1 && delta <= 3.3) {
    return Math.min(3, Math.max(1, Math.ceil(delta / 1.05)));
  }
  return 0;
}

/**
 * Align word-by-word karaoke timing with optional Japanese Furigana ruby segments.
 * Preserves exact `<ruby>` annotations even when `words.length > 0`.
 */
function buildKaraokeUnits(line: LyricLine | null): KaraokeUnit[] | null {
  if (!line) return null;
  const words = line.words ?? [];
  if (words.length === 0) return null;

  const furigana = line.furigana ?? [];
  if (furigana.length === 0) {
    return words.map((w) => ({
      text: w.text,
      start: w.start,
      duration: Math.max(0.04, w.duration),
    }));
  }

  // Build per-character start/end timeline from words
  const wordText = words.map((w) => w.text).join("");
  const furiText = furigana.map((s) => s.text).join("");
  if (!wordText || wordText !== furiText) {
    // Fallback if whitespace normalization diverges: align ignoring whitespace
    const charStarts: number[] = [];
    const charEnds: number[] = [];
    let strippedWords = "";
    for (const w of words) {
      const chars = Array.from(w.text);
      const len = Math.max(1, chars.length);
      const dur = Math.max(0.04, w.duration);
      chars.forEach((ch, idx) => {
        if (!/\s/.test(ch)) {
          strippedWords += ch;
          charStarts.push(w.start + (dur * idx) / len);
          charEnds.push(w.start + (dur * (idx + 1)) / len);
        }
      });
    }
    const strippedFuri = furiText.replace(/\s+/g, "");
    if (!strippedWords || strippedWords !== strippedFuri) {
      return words.map((w) => ({
        text: w.text,
        start: w.start,
        duration: Math.max(0.04, w.duration),
      }));
    }
    let cursor = 0;
    return furigana.map((seg) => {
      const nonWsLen = Array.from(seg.text).filter((ch) => !/\s/.test(ch)).length;
      const startIdx = Math.min(cursor, charStarts.length - 1);
      const endIdx = Math.min(Math.max(startIdx, cursor + nonWsLen - 1), charEnds.length - 1);
      cursor += nonWsLen;
      const start = charStarts[startIdx] ?? line.time;
      const end = charEnds[endIdx] ?? start + 0.2;
      return {
        text: seg.text,
        ruby: seg.ruby,
        start,
        duration: Math.max(0.04, end - start),
      };
    });
  }

  const charStarts: number[] = [];
  const charEnds: number[] = [];
  for (const w of words) {
    const chars = Array.from(w.text);
    const len = Math.max(1, chars.length);
    const dur = Math.max(0.04, w.duration);
    for (let i = 0; i < chars.length; i++) {
      charStarts.push(w.start + (dur * i) / len);
      charEnds.push(w.start + (dur * (i + 1)) / len);
    }
  }

  let cursor = 0;
  return furigana.map((seg) => {
    const segLen = Math.max(1, Array.from(seg.text).length);
    const startIdx = Math.min(cursor, charStarts.length - 1);
    const endIdx = Math.min(cursor + segLen - 1, charEnds.length - 1);
    cursor += Array.from(seg.text).length;
    const start = charStarts[startIdx] ?? line.time;
    const end = charEnds[endIdx] ?? start + 0.2;
    return {
      text: seg.text,
      ruby: seg.ruby,
      start,
      duration: Math.max(0.04, end - start),
    };
  });
}

export const RemoteTeleprompterView: React.FC<RemoteTeleprompterViewProps> = React.memo(({
  snapshot,
  clockFeed,
  serverClockOffsetMs,
  rttMs,
  wakeLockMode,
  spectrumFeed,
  ecoMode,
  onToggleWakeLock,
  onTriggerSync,
  sendCmd,
  onToast,
  onClose,
}) => {
  const [hudVisible, setHudVisible] = useState(true);
  const [showAux, setShowAux] = useState(true);
  const [oledMode, setOledMode] = useState<boolean>(() => readStoredBool(OLED_MODE_KEY, false));
  const [mirrorMode, setMirrorMode] = useState<boolean>(() => readStoredBool(MIRROR_MODE_KEY, false));
  const [localOffsetMs, setLocalOffsetMs] = useState<number>(() =>
    readStoredNumber(LOCAL_OFFSET_KEY, 0, -2000, 2000),
  );
  const [fontScale, setFontScale] = useState<number>(() =>
    readStoredNumber(FONT_SCALE_KEY, 1.0, 0.75, 1.75),
  );
  const [gestureBadge, setGestureBadge] = useState<string | null>(null);
  const [centerGlyph, setCenterGlyph] = useState<"play" | "pause" | null>(null);

  const stage = snapshot.stage_output ?? null;
  const np = snapshot.now_playing ?? null;
  const isExternal = Boolean(stage && stage.source !== "internal");

  const trackKey = isExternal
    ? `ext:${stage?.source_id}:${stage?.track_key}`
    : np?.item.id ?? null;
  const title = isExternal ? stage?.title || "外部舞台" : np?.item.media.title || "等待开场曲目";
  const artist = isExternal
    ? stage?.artist || stage?.source_label || ""
    : np?.item.media.artist || "";
  const coverUrl = resolveRemoteCoverUrl(isExternal ? stage?.cover_url : np?.item.media.cover.url);
  const durationSecs = isExternal
    ? stage?.duration_secs ?? 0
    : np?.duration_secs ?? np?.item.media.duration_secs ?? 0;
  const positionSecs = isExternal ? stage?.position_secs ?? 0 : np?.position_secs ?? 0;
  const positionAtMs = isExternal ? stage?.position_at_ms : np?.position_at_ms;
  const isPlaying = isExternal ? stage?.status === "playing" : snapshot.status === "playing";
  const playbackRate = isExternal
    ? stage?.playback_rate ?? 1.0
    : np?.effective_mode === "video_stage"
      ? snapshot.config.video_playback_rate ?? 1.0
      : 1.0;

  const lyricsList = isExternal ? stage?.lyrics ?? [] : np?.lyrics ?? [];

  const { primaryTrack, transTrack, romaTrack } = useMemo(() => {
    const primary = lyricsList.find(
      (t) => t.lang !== "trans" && t.lang !== "roma" && t.lines.length > 0,
    );
    const trans = lyricsList.find((t) => t.lang === "trans" && t.lines.length > 0);
    const roma = lyricsList.find((t) => t.lang === "roma" && t.lines.length > 0);
    return { primaryTrack: primary, transTrack: trans, romaTrack: roma };
  }, [lyricsList]);

  const primaryLines = primaryTrack?.lines ?? [];
  const hasFullLyrics = primaryLines.length > 0;
  const trackOffsetMs = isExternal
    ? stage?.track_lyric_offset_ms ?? 0
    : np?.track_lyric_offset_ms ?? 0;
  const totalOffsetSecs =
    ((snapshot.config.lyric_offset_ms ?? 0) + trackOffsetMs + localOffsetMs) / 1000;

  // Fallback lyrics for external sources without full lyric arrays (updated only when text changes)
  const [fallbackBundle, setFallbackBundle] = useState<FallbackLyricBundle>(() => ({
    now: isExternal ? stage?.lyric_now ?? null : np?.lyric_now ?? null,
    trans: isExternal ? stage?.lyric_trans ?? null : np?.lyric_trans ?? null,
    roma: isExternal ? stage?.lyric_roma ?? null : np?.lyric_roma ?? null,
  }));

  useEffect(() => {
    const nextNow = isExternal ? stage?.lyric_now ?? null : np?.lyric_now ?? null;
    const nextTrans = isExternal ? stage?.lyric_trans ?? null : np?.lyric_trans ?? null;
    const nextRoma = isExternal ? stage?.lyric_roma ?? null : np?.lyric_roma ?? null;
    setFallbackBundle((prev) => {
      if (
        prev.now?.now?.text === nextNow?.now?.text &&
        prev.now?.next?.[0]?.text === nextNow?.next?.[0]?.text &&
        prev.trans?.text === nextTrans?.text &&
        prev.roma?.text === nextRoma?.text
      ) {
        return prev;
      }
      return { now: nextNow, trans: nextTrans, roma: nextRoma };
    });
  }, [
    isExternal,
    stage?.lyric_now,
    stage?.lyric_trans,
    stage?.lyric_roma,
    np?.lyric_now,
    np?.lyric_trans,
    np?.lyric_roma,
  ]);

  // High-precision zero-re-render PLL clock & direct DOM paint refs
  const clockRef = useRef(createSyncClockState());
  const clockPosRef = useRef<number>(positionSecs);
  const clockOffsetRef = useRef(serverClockOffsetMs);
  clockOffsetRef.current = serverClockOffsetMs;
  const totalOffsetRef = useRef(totalOffsetSecs);
  totalOffsetRef.current = totalOffsetSecs;
  const durationRef = useRef(durationSecs);
  durationRef.current = durationSecs;
  const primaryLinesRef = useRef(primaryLines);
  primaryLinesRef.current = primaryLines;
  const ecoModeRef = useRef(ecoMode);
  ecoModeRef.current = ecoMode;

  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const elapsedTimeRef = useRef<HTMLSpanElement | null>(null);
  const lastElapsedSecRef = useRef<number>(-1);
  const wordSpanMapRef = useRef<Map<number, HTMLSpanElement>>(new Map());
  const rtSpanMapRef = useRef<Map<number, HTMLElement>>(new Map());
  const activeUnitsRef = useRef<KaraokeUnit[] | null>(null);

  const [activeIdx, setActiveIdx] = useState<number>(() =>
    hasFullLyrics ? findActiveIndex(primaryLines, positionSecs + totalOffsetSecs) : -1,
  );
  const [countdownDots, setCountdownDots] = useState<number>(0);

  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;
  const countdownDotsRef = useRef(countdownDots);
  countdownDotsRef.current = countdownDots;

  // Derived lyric lines (strictly honors full lyrics vs external fallback without duplicating line 0)
  const curLine: LyricLine | null = useMemo(() => {
    if (hasFullLyrics) {
      if (activeIdx >= 0 && activeIdx < primaryLines.length) {
        const line = primaryLines[activeIdx];
        return line.text.trim() ? line : null;
      }
      // activeIdx < 0 means intro / before first lyric (including negative offset) -> never duplicate line 0!
      return null;
    }
    return fallbackBundle.now?.now?.text?.trim() ? fallbackBundle.now.now : null;
  }, [hasFullLyrics, activeIdx, primaryLines, fallbackBundle.now]);

  const prevLine: LyricLine | null = useMemo(() => {
    if (hasFullLyrics) {
      return activeIdx > 0 ? findPrevNonEmptyLine(primaryLines, activeIdx) : null;
    }
    const prevList = fallbackBundle.now?.prev ?? [];
    for (let i = prevList.length - 1; i >= 0; i--) {
      if (prevList[i]?.text?.trim()) return prevList[i];
    }
    return null;
  }, [hasFullLyrics, activeIdx, primaryLines, fallbackBundle.now]);

  const [nextLine1, nextLine2] = useMemo<[LyricLine | null, LyricLine | null]>(() => {
    if (hasFullLyrics) {
      return findNextNonEmptyLines(primaryLines, activeIdx);
    }
    const nextList = (fallbackBundle.now?.next ?? []).filter((l) => l?.text?.trim());
    return [nextList[0] ?? null, nextList[1] ?? null];
  }, [hasFullLyrics, activeIdx, primaryLines, fallbackBundle.now]);

  // Never leak stale fallbackTrans/fallbackRoma when full primaryLines exist
  const alignedTrans = useMemo(() => {
    if (hasFullLyrics) {
      if (activeIdx < 0 || !curLine) return null;
      return findAlignedAux(transTrack, primaryLines, activeIdx);
    }
    return fallbackBundle.trans?.text?.trim() ? fallbackBundle.trans : null;
  }, [hasFullLyrics, activeIdx, curLine, transTrack, primaryLines, fallbackBundle.trans]);

  const alignedRoma = useMemo(() => {
    if (hasFullLyrics) {
      if (activeIdx < 0 || !curLine) return null;
      return findAlignedAux(romaTrack, primaryLines, activeIdx);
    }
    return fallbackBundle.roma?.text?.trim() ? fallbackBundle.roma : null;
  }, [hasFullLyrics, activeIdx, curLine, romaTrack, primaryLines, fallbackBundle.roma]);

  const karaokeUnits = useMemo(() => buildKaraokeUnits(curLine), [curLine]);
  activeUnitsRef.current = karaokeUnits;

  const curLineRef = useRef(curLine);
  curLineRef.current = curLine;
  const nextLine1Ref = useRef(nextLine1);
  nextLine1Ref.current = nextLine1;

  // Bass-reactive aura ref (zero React re-renders)
  const bassAuraRef = useRef<HTMLDivElement | null>(null);

  // Spring-physics vertical camera tracking ref for smooth lyric sentence arrival
  const cameraRef = useRef<HTMLDivElement | null>(null);
  const cameraSpringRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const cameraRafRef = useRef<number>(0);
  const prevLineKeyRef = useRef<string>("");

  // Main stage element ref (for non-passive touchmove / gesturestart listeners)
  const stageMainRef = useRef<HTMLElement | null>(null);
  const fontScaleRef = useRef(fontScale);
  fontScaleRef.current = fontScale;

  // Gesture state refs
  const badgeTimerRef = useRef<number | null>(null);
  const glyphTimerRef = useRef<number | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const lastTapMsRef = useRef<number>(0);
  const pinchRef = useRef<{
    active: boolean;
    initialDist: number;
    baseScale: number;
    latestScale: number;
    suppressClickUntil: number;
  }>({
    active: false,
    initialDist: 0,
    baseScale: 1,
    latestScale: 1,
    suppressClickUntil: 0,
  });
  const offsetSwipeRef = useRef<{
    pointerId: number | null;
    startX: number;
    baseOffset: number;
    lastStepped: number;
    dragged: boolean;
    startedOnCenter: boolean;
  }>({
    pointerId: null,
    startX: 0,
    baseOffset: 0,
    lastStepped: 0,
    dragged: false,
    startedOnCenter: false,
  });

  // Android Back / Edge-Back closes teleprompter gracefully without leaving PWA
  const closedByPopRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let pushed = false;
    try {
      window.history.pushState({ cantoTeleprompter: true }, "");
      pushed = true;
    } catch {
      // ignore restricted history API
    }
    const handlePop = () => {
      closedByPopRef.current = true;
      onCloseRef.current();
    };
    window.addEventListener("popstate", handlePop);
    return () => {
      window.removeEventListener("popstate", handlePop);
      if (pushed && !closedByPopRef.current && window.history.state?.cantoTeleprompter) {
        try {
          window.history.back();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const flashBadge = useCallback((label: string) => {
    setGestureBadge(label);
    if (badgeTimerRef.current !== null) window.clearTimeout(badgeTimerRef.current);
    badgeTimerRef.current = window.setTimeout(() => {
      setGestureBadge(null);
      badgeTimerRef.current = null;
    }, 1150);
  }, []);

  const flashGlyph = useCallback((kind: "play" | "pause") => {
    setCenterGlyph(kind);
    if (glyphTimerRef.current !== null) window.clearTimeout(glyphTimerRef.current);
    glyphTimerRef.current = window.setTimeout(() => {
      setCenterGlyph(null);
      glyphTimerRef.current = null;
    }, 520);
  }, []);

  useEffect(() => {
    return () => {
      if (badgeTimerRef.current !== null) window.clearTimeout(badgeTimerRef.current);
      if (glyphTimerRef.current !== null) window.clearTimeout(glyphTimerRef.current);
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
      if (cameraRafRef.current) window.cancelAnimationFrame(cameraRafRef.current);
    };
  }, []);

  /**
   * Direct DOM frame painter (progress hairline, elapsed MM:SS, word-by-word karaoke sweep)
   * plus rare state transitions ONLY when activeIdx or countdownDots changes!
   */
  const paintFrameAt = useCallback((pos: number) => {
    clockPosRef.current = pos;

    // 1. GPU-only progress hairline (`scaleX`)
    const dur = durationRef.current;
    if (progressBarRef.current) {
      const ratio = dur > 0 ? clamp(pos / dur, 0, 1) : 0;
      progressBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }

    // 2. Elapsed MM:SS text (only touch DOM once per integer second)
    const secInt = Math.max(0, Math.floor(pos));
    if (elapsedTimeRef.current && secInt !== lastElapsedSecRef.current) {
      lastElapsedSecRef.current = secInt;
      elapsedTimeRef.current.textContent = formatTime(pos);
    }

    const lyricT = pos + totalOffsetRef.current;

    // 3. Re-compute active lyric line index (React updates ONLY on line transition)
    const lines = primaryLinesRef.current;
    let nextActiveIdx = activeIdxRef.current;
    if (lines.length > 0) {
      const idx = findActiveIndex(lines, lyricT);
      if (idx !== activeIdxRef.current) {
        activeIdxRef.current = idx;
        nextActiveIdx = idx;
        setActiveIdx(idx);
      }
    } else if (activeIdxRef.current !== -1) {
      activeIdxRef.current = -1;
      nextActiveIdx = -1;
      setActiveIdx(-1);
    }

    // 4. Interlude 3-2-1 countdown dots (React updates ONLY when dot count changes)
    let evalCur = curLineRef.current;
    let evalNext1 = nextLine1Ref.current;
    if (lines.length > 0) {
      evalCur =
        nextActiveIdx >= 0 && nextActiveIdx < lines.length && lines[nextActiveIdx].text.trim()
          ? lines[nextActiveIdx]
          : null;
      evalNext1 = findNextNonEmptyLines(lines, nextActiveIdx)[0];
    }
    const nextDots = computeCountdownDots(evalCur, evalNext1, lyricT);
    if (nextDots !== countdownDotsRef.current) {
      countdownDotsRef.current = nextDots;
      setCountdownDots(nextDots);
    }

    // 5. Word-by-word karaoke sweep directly on DOM spans (zero React re-renders, no Safari filter+clip glitch)
    const units = activeUnitsRef.current;
    if (units && units.length > 0) {
      const eco = ecoModeRef.current;
      for (let i = 0; i < units.length; i++) {
        const el = wordSpanMapRef.current.get(i);
        if (!el) continue;
        const u = units[i];
        const prog = clamp((lyricT - u.start) / u.duration, 0, 1);
        const pct = Math.round(prog * 100);
        const active = prog > 0 && prog < 1;
        el.style.backgroundImage = `linear-gradient(90deg, #f5b95f 0%, #fff3c4 ${pct}%, rgba(244,241,234,0.36) ${pct}%, rgba(244,241,234,0.36) 100%)`;
        el.style.transform = active && !eco ? "translate3d(0, -2px, 0) scale(1.03)" : "";
        const rt = rtSpanMapRef.current.get(i);
        if (rt) {
          rt.style.color =
            prog >= 1
              ? "rgba(245, 185, 95, 0.92)"
              : prog > 0
                ? "rgba(255, 243, 196, 0.96)"
                : "rgba(244, 241, 234, 0.42)";
        }
      }
    }
  }, []);

  // Re-anchor clock when structural snapshot track/status changes — ALWAYS prefer fresher clockFeed
  // for the active track so periodic NTP offset jitter or offset nudges NEVER rewind to snapshot 0:00!
  useEffect(() => {
    const latest = clockFeed.getLatest();
    const useFeed = Boolean(latest && latest.trackKey === trackKey);
    const anchored = ingestClockTick(
      clockRef.current,
      {
        trackKey,
        positionSecs: useFeed ? latest!.positionSecs : positionSecs,
        positionAtMs: useFeed ? latest!.positionAtMs : positionAtMs,
        durationSecs: useFeed && latest!.durationSecs > 0 ? latest!.durationSecs : durationSecs,
        playing: useFeed ? latest!.status === "playing" : isPlaying,
        rate: useFeed ? latest!.playbackRate : playbackRate,
      },
      performance.now(),
      Date.now() + clockOffsetRef.current,
    );
    lastElapsedSecRef.current = -1;
    paintFrameAt(anchored);
  }, [
    clockFeed,
    trackKey,
    positionSecs,
    positionAtMs,
    durationSecs,
    isPlaying,
    playbackRate,
    paintFrameAt,
  ]);

  // Immediately repaint lyric highlighting when user tweaks local/global lyric offset (without resetting clock!)
  useEffect(() => {
    paintFrameAt(advanceClockFrame(clockRef.current, performance.now()));
  }, [totalOffsetSecs, serverClockOffsetMs, paintFrameAt]);

  // Repaint word spans immediately after active line DOM mounts/changes
  useLayoutEffect(() => {
    paintFrameAt(clockPosRef.current);
  }, [karaokeUnits, ecoMode, paintFrameAt]);

  // Subscribe to 4Hz clockFeed (zero root re-render)
  useEffect(() => {
    const applyTick = (tick: NonNullable<ReturnType<RemoteClockFeed["getLatest"]>>) => {
      const anchored = ingestClockTick(
        clockRef.current,
        {
          trackKey: tick.trackKey,
          positionSecs: tick.positionSecs,
          positionAtMs: tick.positionAtMs,
          durationSecs: tick.durationSecs,
          playing: tick.status === "playing",
          rate: tick.playbackRate,
        },
        performance.now(),
        Date.now() + clockOffsetRef.current,
      );
      paintFrameAt(anchored);

      if (primaryLinesRef.current.length === 0) {
        setFallbackBundle((prev) => {
          if (
            prev.now?.now?.text === tick.lyricNow?.now?.text &&
            prev.now?.next?.[0]?.text === tick.lyricNow?.next?.[0]?.text &&
            prev.trans?.text === tick.lyricTrans?.text &&
            prev.roma?.text === tick.lyricRoma?.text
          ) {
            return prev;
          }
          return {
            now: tick.lyricNow,
            trans: tick.lyricTrans,
            roma: tick.lyricRoma,
          };
        });
      }
    };
    const latest = clockFeed.getLatest();
    if (latest) {
      applyTick(latest);
    }
    return clockFeed.subscribe(applyTick);
  }, [clockFeed, paintFrameAt]);

  // 60-120fps direct-DOM karaoke & clock advancement loop (ZERO React renders per frame!)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const step = (now: number) => {
      paintFrameAt(advanceClockFrame(clockRef.current, now));
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, paintFrameAt]);

  // Bass-reactive ambient breathing behind lyrics (smoothly decays back to 1 on silence)
  useEffect(() => {
    const resetAura = () => {
      if (bassAuraRef.current) {
        bassAuraRef.current.style.transform = "translate3d(0,0,0) scale3d(1,1,1)";
      }
    };
    if (ecoMode || oledMode) {
      resetAura();
      return;
    }
    let smoothBass = 0;
    let decayRaf = 0;
    const renderAura = () => {
      if (bassAuraRef.current) {
        const s = 1 + smoothBass * 0.16;
        bassAuraRef.current.style.transform = `translate3d(0,0,0) scale3d(${s.toFixed(3)}, ${s.toFixed(3)}, 1)`;
      }
    };
    const startDecay = () => {
      if (decayRaf) return;
      const tick = () => {
        smoothBass *= 0.86;
        if (smoothBass < 0.004) {
          smoothBass = 0;
          resetAura();
          decayRaf = 0;
          return;
        }
        renderAura();
        decayRaf = window.requestAnimationFrame(tick);
      };
      decayRaf = window.requestAnimationFrame(tick);
    };

    const unsub = spectrumFeed.subscribe((t) => {
      if (decayRaf) {
        window.cancelAnimationFrame(decayRaf);
        decayRaf = 0;
      }
      const target = t.active ? t.bass : 0;
      smoothBass += (target - smoothBass) * (target > smoothBass ? 0.32 : 0.14);
      renderAura();
      if (!t.active && smoothBass > 0.004) {
        startDecay();
      }
    });
    return () => {
      unsub();
      if (decayRaf) window.cancelAnimationFrame(decayRaf);
      resetAura();
    };
  }, [ecoMode, oledMode, spectrumFeed]);

  // Trigger damped spring camera glide BEFORE paint (`useLayoutEffect`) whenever active line changes
  const activeLineIdentity = `${trackKey ?? "idle"}:${activeIdx}:${curLine?.text ?? ""}`;
  useLayoutEffect(() => {
    if (ecoMode) {
      if (cameraRafRef.current) {
        window.cancelAnimationFrame(cameraRafRef.current);
        cameraRafRef.current = 0;
      }
      if (cameraRef.current) {
        cameraRef.current.style.transform = "translate3d(0, 0, 0)";
      }
      prevLineKeyRef.current = activeLineIdentity;
      return;
    }
    if (prevLineKeyRef.current === activeLineIdentity) return;
    const wasEmpty = !prevLineKeyRef.current;
    prevLineKeyRef.current = activeLineIdentity;

    if (wasEmpty || !cameraRef.current) return;
    if (cameraRafRef.current) window.cancelAnimationFrame(cameraRafRef.current);

    cameraSpringRef.current = { value: 26, velocity: -40 };
    cameraRef.current.style.transform = "translate3d(0, 26.0px, 0)";

    let lastT = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastT) / 1000;
      lastT = now;
      const moving = stepSpring(cameraSpringRef.current, 0, dt, SPRING_SILK);
      if (cameraRef.current) {
        cameraRef.current.style.transform = `translate3d(0, ${cameraSpringRef.current.value.toFixed(1)}px, 0)`;
      }
      if (moving) {
        cameraRafRef.current = window.requestAnimationFrame(tick);
      } else {
        cameraRafRef.current = 0;
      }
    };
    cameraRafRef.current = window.requestAnimationFrame(tick);
  }, [activeLineIdentity, ecoMode]);

  // Non-passive touchmove & Safari gesturestart suppression for clean pinch-to-zoom
  useEffect(() => {
    const el = stageMainRef.current;
    if (!el) return;
    const onNativeTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 || pinchRef.current.active) {
        e.preventDefault();
      }
    };
    const onSafariGesture = (e: Event) => {
      e.preventDefault();
    };
    el.addEventListener("touchmove", onNativeTouchMove, { passive: false });
    el.addEventListener("gesturestart", onSafariGesture, { passive: false } as AddEventListenerOptions);
    el.addEventListener("gesturechange", onSafariGesture, { passive: false } as AddEventListenerOptions);
    return () => {
      el.removeEventListener("touchmove", onNativeTouchMove);
      el.removeEventListener("gesturestart", onSafariGesture);
      el.removeEventListener("gesturechange", onSafariGesture);
    };
  }, []);

  const setOffsetPersisted = useCallback((nextVal: number) => {
    const clamped = clamp(Math.round(nextVal), -2000, 2000);
    setLocalOffsetMs(clamped);
    writeStored(LOCAL_OFFSET_KEY, String(clamped));
  }, []);

  const adjustLocalOffset = useCallback(
    (delta: number) => {
      hapticTick();
      setLocalOffsetMs((prev) => {
        const next = delta === 0 ? 0 : clamp(prev + delta, -2000, 2000);
        writeStored(LOCAL_OFFSET_KEY, String(next));
        flashBadge(next === 0 ? "本机偏移归零" : `偏移 ${next > 0 ? "+" : ""}${next}ms`);
        return next;
      });
    },
    [flashBadge],
  );

  const adjustFontScale = useCallback(
    (delta: number) => {
      hapticTick();
      setFontScale((prev) => {
        const next = Math.round(clamp(prev + delta, 0.75, 1.75) * 20) / 20;
        writeStored(FONT_SCALE_KEY, String(next));
        flashBadge(`字号 ${Math.round(next * 100)}%`);
        return next;
      });
    },
    [flashBadge],
  );

  const toggleOledMode = () => {
    hapticTick();
    setOledMode((prev) => {
      const next = !prev;
      writeStored(OLED_MODE_KEY, next ? "1" : "0");
      flashBadge(next ? "OLED 纯黑高对比舞台" : "流光氛围舞台");
      return next;
    });
  };

  const toggleMirrorMode = () => {
    hapticTick();
    setMirrorMode((prev) => {
      const next = !prev;
      writeStored(MIRROR_MODE_KEY, next ? "1" : "0");
      flashBadge(next ? "水平镜像已开启（分光镜）" : "已恢复正常视角");
      return next;
    });
  };

  const handleTogglePlayPause = useCallback(() => {
    hapticCommit();
    if (isExternal) {
      flashBadge("外源播放中 · 请在原播放器控制");
      onToast?.("info", "当前由外部播放器接管", "请在原播放器中暂停或恢复播放");
      return;
    }
    const ok = sendCmd({ cmd: "toggle_pause" });
    if (!ok) {
      flashBadge("控制通道重连中");
      onToast?.("warning", "控制通道正在重连，请稍后再试");
      return;
    }
    flashGlyph(isPlaying ? "pause" : "play");
  }, [isExternal, isPlaying, sendCmd, flashBadge, flashGlyph, onToast]);

  // Stage Touch Gestures: Pinch-to-Zoom + Double-Tap Play/Pause + Single-Tap HUD Toggle
  const handleStageTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        active: true,
        initialDist: Math.max(20, Math.hypot(dx, dy)),
        baseScale: fontScaleRef.current,
        latestScale: fontScaleRef.current,
        suppressClickUntil: performance.now() + 450,
      };
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapMsRef.current = 0;
    }
  };

  const handleStageTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (pinchRef.current.active && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchRef.current.initialDist;
      const next = Math.round(clamp(pinchRef.current.baseScale * ratio, 0.75, 1.75) * 20) / 20;
      if (next !== pinchRef.current.latestScale) {
        pinchRef.current.latestScale = next;
        setFontScale(next);
        flashBadge(`字号 ${Math.round(next * 100)}%`);
      }
      pinchRef.current.suppressClickUntil = performance.now() + 450;
    }
  };

  const finishPinch = (remainingTouches: number) => {
    if (!pinchRef.current.active) return;
    if (remainingTouches === 0) {
      pinchRef.current.active = false;
      pinchRef.current.suppressClickUntil = performance.now() + 360;
      writeStored(FONT_SCALE_KEY, String(pinchRef.current.latestScale));
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    finishPinch(e.touches.length);
  };

  const handleStageTouchCancel = () => {
    finishPinch(0);
  };

  const handleStageClick = () => {
    const now = performance.now();
    if (pinchRef.current.active || now < pinchRef.current.suppressClickUntil) return;
    if (now - lastTapMsRef.current < DOUBLE_TAP_WINDOW_MS) {
      lastTapMsRef.current = 0;
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      handleTogglePlayPause();
      return;
    }
    lastTapMsRef.current = now;
    singleTapTimerRef.current = window.setTimeout(() => {
      setHudVisible((v) => !v);
      singleTapTimerRef.current = null;
    }, DOUBLE_TAP_WINDOW_MS);
  };

  // Horizontal swipe on bottom offset capsule (+/-25ms steps + center tap reset)
  const handleOffsetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-offset-btn="step"]')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer without active touch
    }
    offsetSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      baseOffset: localOffsetMs,
      lastStepped: localOffsetMs,
      dragged: false,
      startedOnCenter: Boolean(target?.closest('[data-offset-center="true"]')),
    };
  };

  const handleOffsetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = offsetSwipeRef.current;
    if (s.pointerId !== e.pointerId) return;
    const dx = e.clientX - s.startX;
    if (!s.dragged) {
      if (Math.abs(dx) < 8) return;
      s.dragged = true;
    }
    let stepped = Math.round((s.baseOffset + (dx / 12) * 25) / 25) * 25;
    // Soft zero crossing detent only when crossing from non-zero side into 0
    if (
      s.baseOffset !== 0 &&
      Math.sign(stepped) !== Math.sign(s.baseOffset) &&
      Math.abs(stepped) <= 25
    ) {
      stepped = 0;
    }
    stepped = clamp(stepped, -2000, 2000);
    if (stepped !== s.lastStepped) {
      s.lastStepped = stepped;
      hapticDetent();
      setOffsetPersisted(stepped);
      flashBadge(stepped === 0 ? "本机偏移 0ms" : `微调 ${stepped > 0 ? "+" : ""}${stepped}ms`);
    }
  };

  const handleOffsetPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = offsetSwipeRef.current;
    if (s.pointerId !== e.pointerId) return;
    const shouldReset = !s.dragged && s.startedOnCenter;
    s.pointerId = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    if (shouldReset) {
      adjustLocalOffset(0);
    }
  };

  const handleOffsetPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (offsetSwipeRef.current.pointerId === e.pointerId) {
      offsetSwipeRef.current.pointerId = null;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
  };

  const renderActiveLine = (line: LyricLine) => {
    if (karaokeUnits && karaokeUnits.length > 0) {
      return (
        <span className="inline-flex flex-wrap items-end justify-center">
          {karaokeUnits.map((u, idx) => (
            <span
              key={`${u.start}-${idx}`}
              ref={(node) => {
                if (node) {
                  wordSpanMapRef.current.set(idx, node);
                } else {
                  wordSpanMapRef.current.delete(idx);
                }
              }}
              className="inline-block whitespace-pre-wrap transition-transform duration-100"
              style={{
                backgroundImage:
                  "linear-gradient(90deg, #f5b95f 0%, #fff3c4 0%, rgba(244,241,234,0.36) 0%, rgba(244,241,234,0.36) 100%)",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
                color: "transparent",
              }}
            >
              {u.ruby ? (
                <ruby className="leading-snug">
                  {u.text}
                  <rt
                    ref={(node) => {
                      if (node) {
                        rtSpanMapRef.current.set(idx, node);
                      } else {
                        rtSpanMapRef.current.delete(idx);
                      }
                    }}
                    className="text-[0.42em] font-normal transition-colors duration-100"
                    style={{ color: "rgba(244, 241, 234, 0.42)" }}
                  >
                    {u.ruby}
                  </rt>
                </ruby>
              ) : (
                u.text
              )}
            </span>
          ))}
        </span>
      );
    }

    if (line.furigana && line.furigana.length > 0) {
      return (
        <span className="inline-flex flex-wrap items-end justify-center gap-x-0.5 text-[#ffe6a8]">
          {line.furigana.map((seg, i) =>
            seg.ruby ? (
              <ruby key={i} className="leading-snug">
                {seg.text}
                <rt className="text-[0.42em] font-normal text-[#f5b95f]/90">{seg.ruby}</rt>
              </ruby>
            ) : (
              <span key={i}>{seg.text}</span>
            ),
          )}
        </span>
      );
    }

    return <span className="text-[#ffe6a8]">{line.text}</span>;
  };

  const wakeActive = wakeLockMode === "native" || wakeLockMode === "canvas_stream";

  return (
    <div
      data-canto-keep-dark="true"
      data-canto-teleprompter="true"
      className={`fixed inset-0 z-50 flex flex-col overflow-hidden text-[#f4f1ea] select-none ${
        oledMode ? "bg-[#000000]" : "bg-[#06080b]"
      }`}
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      {/* Living OKLab Bass-Breathing Ambient Backdrop (hidden in pure OLED / Eco modes) */}
      {!oledMode && !ecoMode && (
        <>
          {coverUrl && (
            <img
              src={coverUrl}
              alt=""
              aria-hidden="true"
              crossOrigin="anonymous"
              referrerPolicy="no-referrer"
              decoding="async"
              className="pointer-events-none absolute inset-0 h-full w-full scale-115 object-cover opacity-20 blur-3xl transition-opacity duration-700"
            />
          )}
          <div
            ref={bassAuraRef}
            className="pointer-events-none absolute left-1/2 top-1/2 -ml-[42vw] -mt-[38vh] h-[76vh] w-[84vw] rounded-full will-change-transform"
            style={{
              background:
                "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.30) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.14) 50%, transparent 74%)",
            }}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/70 via-black/38 to-black/80" />
        </>
      )}

      {/* Floating Gesture Readout Pill (Dynamic Island / Notch safe) */}
      {gestureBadge && (
        <div
          className="pointer-events-none fixed left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/20 bg-black/80 px-3.5 py-1.5 text-[12px] font-semibold text-amber-200 shadow-2xl backdrop-blur-xl"
          style={{ top: "calc(3.25rem + env(safe-area-inset-top))" }}
        >
          {gestureBadge}
        </div>
      )}

      {/* Double-Tap Play/Pause Center Ripple Glyph */}
      {centerGlyph && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 z-50 flex h-20 w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-amber-300/40 bg-black/65 text-[#f5b95f] shadow-2xl backdrop-blur-xl animate-toast-in">
          {centerGlyph === "play" ? (
            <Play className="ml-1 h-9 w-9 fill-current" />
          ) : (
            <Pause className="h-9 w-9 fill-current" />
          )}
        </div>
      )}

      {/* Ultra-thin Top Progress Hairline (GPU transform scaleX) */}
      <div className="relative z-30 h-[2px] w-full shrink-0 bg-white/10">
        <div
          ref={progressBarRef}
          className="h-full w-full origin-left bg-[#f5b95f] will-change-transform"
          style={{ transform: "scaleX(0)" }}
        />
      </div>

      {/* Main Kinetic Lyric Stage (full height; tap anywhere to toggle HUD / double-tap play-pause / pinch font scale) */}
      <main
        ref={stageMainRef}
        onClick={handleStageClick}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        onTouchCancel={handleStageTouchCancel}
        style={{
          touchAction: "none",
          transform: mirrorMode ? "scaleX(-1)" : undefined,
        }}
        className="relative z-10 flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden px-6 py-16 text-center"
      >
        <div
          ref={cameraRef}
          className="flex w-full max-w-full flex-col items-center justify-center gap-3 will-change-transform"
        >
          {/* Previous Line */}
          <p
            className="w-full max-w-4xl truncate font-medium text-white/30 transition-all duration-300"
            style={{ fontSize: `calc(clamp(14px, 2.5vw, 22px) * ${fontScale})` }}
          >
            {prevLine?.text || "\u00A0"}
          </p>

          {/* >4s Interlude Vocal-Entry 3-2-1 Countdown Dots */}
          <div className="flex h-5 items-center justify-center gap-2.5">
            {countdownDots > 0 &&
              [0, 1, 2].map((i) => {
                const lit = i < countdownDots;
                return (
                  <span
                    key={i}
                    className={`h-2.5 w-2.5 rounded-full transition-all duration-150 ${
                      lit
                        ? "canto-cue-dot scale-115 bg-[#f5b95f] shadow-[0_0_12px_rgba(245,185,95,0.85)]"
                        : "scale-75 bg-white/18"
                    }`}
                  />
                );
              })}
          </div>

          {/* Active Karaoke Focus Line */}
          <div
            className="w-full max-w-5xl font-bold leading-[1.28] tracking-tight drop-shadow-[0_3px_14px_rgba(0,0,0,0.88)]"
            style={{ fontSize: `calc(clamp(24px, 5.2vw, 48px) * ${fontScale})` }}
          >
            {curLine ? (
              renderActiveLine(curLine)
            ) : (
              <span className="text-white/55">
                {trackKey ? "♪ 间奏进行中..." : "暂无播放曲目"}
              </span>
            )}
          </div>

          {/* Translation / Romanization */}
          {showAux && (alignedTrans?.text || alignedRoma?.text) && (
            <div className="flex w-full max-w-4xl flex-col items-center gap-0.5">
              {alignedRoma?.text && (
                <p
                  className="font-normal text-sky-200/78"
                  style={{ fontSize: `calc(clamp(12px, 2vw, 18px) * ${fontScale})` }}
                >
                  {alignedRoma.text}
                </p>
              )}
              {alignedTrans?.text && (
                <p
                  className="font-medium text-white/78"
                  style={{ fontSize: `calc(clamp(14px, 2.4vw, 22px) * ${fontScale})` }}
                >
                  {alignedTrans.text}
                </p>
              )}
            </div>
          )}

          {/* Next 2 Upcoming Lines (always visible for singer look-ahead) */}
          <div className="mt-2 flex w-full max-w-4xl flex-col items-center gap-1.5">
            <p
              className="w-full font-semibold text-white/80 transition-all duration-300"
              style={{ fontSize: `calc(clamp(17px, 3.2vw, 28px) * ${fontScale})` }}
            >
              {nextLine1?.text || "\u00A0"}
            </p>
            {nextLine2?.text && (
              <p
                className="w-full font-medium text-white/40 transition-all duration-300"
                style={{ fontSize: `calc(clamp(13px, 2.2vw, 20px) * ${fontScale})` }}
              >
                {nextLine2.text}
              </p>
            )}
          </div>
        </div>
      </main>

      {/* Top Translucent HUD (overlay so hiding frees full screen with zero dead tap zones) */}
      <header
        style={{
          top: "calc(2px + env(safe-area-inset-top))",
          paddingLeft: "max(1rem, env(safe-area-inset-left))",
          paddingRight: "max(1rem, env(safe-area-inset-right))",
        }}
        className={`absolute inset-x-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/75 via-black/45 to-transparent py-2.5 transition-opacity duration-200 ${
          hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold text-white">{title}</span>
            <span className="canto-mono shrink-0 text-[11px] text-white/60">
              <span ref={elapsedTimeRef}>{formatTime(positionSecs)}</span> / {formatTime(durationSecs)}
            </span>
          </div>
          {artist && <p className="truncate text-[11px] text-white/55">{artist}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              hapticTick();
              onTriggerSync();
              flashBadge("已重校 NTP 时钟");
            }}
            className="canto-mono inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2 py-1 text-[11px] text-emerald-300 backdrop-blur active:scale-95"
            title="重新校准时钟"
          >
            <RefreshCw className="h-3 w-3" />
            <span>{rttMs !== null ? `${rttMs}ms` : "校准"}</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleOledMode();
            }}
            aria-label="切换 OLED 纯黑舞台"
            title="OLED 纯黑舞台"
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium backdrop-blur active:scale-95 ${
              oledMode
                ? "border-white/50 bg-white text-[#06080b]"
                : "border-white/15 bg-white/8 text-white/75"
            }`}
          >
            <Contrast className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">OLED</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWakeLock();
            }}
            aria-label="切换屏幕常亮"
            title="屏幕常亮"
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium backdrop-blur active:scale-95 ${
              wakeActive
                ? "border-amber-400/45 bg-amber-500/20 text-amber-200"
                : "border-white/15 bg-white/8 text-white/70"
            }`}
          >
            {wakeActive ? <Lightbulb className="h-3.5 w-3.5" /> : <LightbulbOff className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">常亮</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              hapticTick();
              onClose();
            }}
            aria-label="退出无线提词台"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Bottom Translucent Controls HUD */}
      <footer
        style={{
          bottom: 0,
          paddingBottom: "max(0.65rem, env(safe-area-inset-bottom))",
          paddingLeft: "max(1rem, env(safe-area-inset-left))",
          paddingRight: "max(1rem, env(safe-area-inset-right))",
        }}
        className={`absolute inset-x-0 z-20 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/68 pt-2.5 backdrop-blur-xl transition-opacity duration-200 ${
          hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {/* Swipeable Local Offset Fine-Tuning Capsule (center chip supports horizontal drag & tap-to-zero) */}
        <div
          onPointerDown={handleOffsetPointerDown}
          onPointerMove={handleOffsetPointerMove}
          onPointerUp={handleOffsetPointerUp}
          onPointerCancel={handleOffsetPointerCancel}
          style={{ touchAction: "none" }}
          className="ml-1 flex cursor-ew-resize items-center gap-1 rounded-full border border-white/15 bg-white/8 px-1.5 py-1"
          title="左右滑动微调本机延迟，轻点中间归零"
        >
          <button
            type="button"
            data-offset-btn="step"
            onClick={() => adjustLocalOffset(-50)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/80 active:bg-white/15"
            aria-label="提词延迟减 50 毫秒"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span
            role="button"
            tabIndex={0}
            data-offset-center="true"
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                adjustLocalOffset(0);
              }
            }}
            className="canto-mono min-w-[68px] px-1.5 py-1 text-center text-[11px] font-medium text-amber-200 select-none"
            title="左右拖动微调，轻点归零"
          >
            {localOffsetMs >= 0 ? `+${localOffsetMs}ms` : `${localOffsetMs}ms`}
          </span>
          <button
            type="button"
            data-offset-btn="step"
            onClick={() => adjustLocalOffset(50)}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/80 active:bg-white/15"
            aria-label="提词延迟加 50 毫秒"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Font Size, Aux & Mirror Toggles */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => adjustFontScale(-0.1)}
            className="rounded-full border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-semibold text-white/85 active:scale-95"
          >
            A-
          </button>
          <button
            type="button"
            onClick={() => adjustFontScale(0.1)}
            className="rounded-full border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-semibold text-white/85 active:scale-95"
          >
            A+
          </button>
          <button
            type="button"
            onClick={() => {
              hapticTick();
              setShowAux((v) => !v);
            }}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium active:scale-95 ${
              showAux
                ? "border-sky-400/45 bg-sky-500/20 text-sky-200"
                : "border-white/15 bg-white/8 text-white/60"
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            <span>译/音</span>
          </button>
          <button
            type="button"
            onClick={toggleMirrorMode}
            aria-label="水平镜像翻转"
            title="分光镜水平镜像"
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium active:scale-95 ${
              mirrorMode
                ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                : "border-white/15 bg-white/8 text-white/65"
            }`}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
            <span>镜像</span>
          </button>
        </div>

        {/* Mini Transport */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlayPause}
            aria-label={isPlaying ? "暂停" : "播放"}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f5b95f] text-[#090b0e] active:scale-90"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              hapticTick();
              if (!sendCmd({ cmd: "play_next" })) {
                flashBadge("控制通道重连中");
                onToast?.("warning", "控制通道正在重连，请稍后再试");
              }
            }}
            aria-label="切歌"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white active:scale-90"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>
      </footer>
    </div>
  );
});
RemoteTeleprompterView.displayName = "RemoteTeleprompterView";
