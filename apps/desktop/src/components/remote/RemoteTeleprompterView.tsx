import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import type { LyricLine, Lyrics, StageSnapshot } from "../../types";
import { formatTime } from "../../types";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../../utils/lyricSyncClock";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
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
  serverClockOffsetMs: number;
  rttMs: number | null;
  wakeLockMode: WakeLockMode;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  onToggleWakeLock: () => void;
  onTriggerSync: () => void;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  onClose: () => void;
}

const LOCAL_OFFSET_KEY = "canto_remote_teleprompter_offset_ms_v1";
const FONT_SCALE_KEY = "canto_remote_teleprompter_font_scale_v1";
const OLED_MODE_KEY = "canto_remote_teleprompter_oled_v1";
const MIRROR_MODE_KEY = "canto_remote_teleprompter_mirror_v1";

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
    return lineStart(lines[0]) <= t + 0.15 ? 0 : -1;
  }
  return lo - 1;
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
  const prevTol =
    activeIdx > 0
      ? Math.min(Math.max(0, nowTime - primaryLines[activeIdx - 1].time) * 0.45, maxTol)
      : maxTol;
  const nextTol =
    activeIdx + 1 < primaryLines.length
      ? Math.min(Math.max(0, primaryLines[activeIdx + 1].time - nowTime) * 0.45, maxTol)
      : maxTol;

  let best: LyricLine | null = null;
  let bestDist = Infinity;
  for (const line of aux.lines) {
    if (line.time < nowTime - prevTol) continue;
    if (line.time > nowTime + nextTol) break;
    const d = Math.abs(line.time - nowTime);
    if (d < bestDist) {
      bestDist = d;
      best = line;
    }
  }
  return best;
}

export const RemoteTeleprompterView: React.FC<RemoteTeleprompterViewProps> = ({
  snapshot,
  serverClockOffsetMs,
  rttMs,
  wakeLockMode,
  spectrumFeed,
  ecoMode,
  onToggleWakeLock,
  onTriggerSync,
  sendCmd,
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
  const fallbackNow = isExternal ? stage?.lyric_now ?? null : np?.lyric_now ?? null;
  const fallbackTrans = isExternal ? stage?.lyric_trans ?? null : np?.lyric_trans ?? null;
  const fallbackRoma = isExternal ? stage?.lyric_roma ?? null : np?.lyric_roma ?? null;

  // High-precision 60fps PLL clock calibrated by NTP serverClockOffsetMs
  const clockRef = useRef(createSyncClockState());
  const [clockPos, setClockPos] = useState<number>(positionSecs);

  // Bass-reactive aura ref (zero React re-renders)
  const bassAuraRef = useRef<HTMLDivElement | null>(null);

  // Spring-physics vertical camera tracking ref for smooth lyric sentence arrival
  const cameraRef = useRef<HTMLDivElement | null>(null);
  const cameraSpringRef = useRef<SpringState>({ value: 0, velocity: 0 });
  const cameraRafRef = useRef<number>(0);
  const prevLineKeyRef = useRef<string>("");

  // Gesture state refs (pinch-to-zoom, double-tap, offset swipe)
  const badgeTimerRef = useRef<number | null>(null);
  const glyphTimerRef = useRef<number | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const lastTapMsRef = useRef<number>(0);
  const pinchRef = useRef<{ active: boolean; initialDist: number; baseScale: number }>({
    active: false,
    initialDist: 0,
    baseScale: 1,
  });
  const offsetSwipeRef = useRef<{
    pointerId: number | null;
    startX: number;
    baseOffset: number;
    lastStepped: number;
  }>({ pointerId: null, startX: 0, baseOffset: 0, lastStepped: 0 });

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

  useEffect(() => {
    const anchored = ingestClockTick(
      clockRef.current,
      {
        trackKey,
        positionSecs,
        positionAtMs,
        durationSecs,
        playing: isPlaying,
        rate: playbackRate,
      },
      performance.now(),
      Date.now() + serverClockOffsetMs,
    );
    setClockPos(anchored);
  }, [
    trackKey,
    positionSecs,
    positionAtMs,
    durationSecs,
    isPlaying,
    playbackRate,
    serverClockOffsetMs,
  ]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const step = (now: number) => {
      setClockPos(advanceClockFrame(clockRef.current, now));
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Bass-reactive ambient breathing behind lyrics
  useEffect(() => {
    if (ecoMode || oledMode) {
      if (bassAuraRef.current) {
        bassAuraRef.current.style.transform = "translate3d(0,0,0) scale3d(1,1,1)";
      }
      return;
    }
    let smoothBass = 0;
    return spectrumFeed.subscribe((t) => {
      const target = t.active ? t.bass : 0;
      smoothBass += (target - smoothBass) * (target > smoothBass ? 0.32 : 0.12);
      if (bassAuraRef.current) {
        const s = 1 + smoothBass * 0.16;
        bassAuraRef.current.style.transform = `translate3d(0,0,0) scale3d(${s.toFixed(3)}, ${s.toFixed(3)}, 1)`;
      }
    });
  }, [ecoMode, oledMode, spectrumFeed]);

  const setOffsetPersisted = useCallback((nextVal: number) => {
    const clamped = clamp(Math.round(nextVal), -2000, 2000);
    setLocalOffsetMs(clamped);
    try {
      window.localStorage.setItem(LOCAL_OFFSET_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const adjustLocalOffset = useCallback(
    (delta: number) => {
      hapticTick();
      setLocalOffsetMs((prev) => {
        const next = delta === 0 ? 0 : clamp(prev + delta, -2000, 2000);
        try {
          window.localStorage.setItem(LOCAL_OFFSET_KEY, String(next));
        } catch {
          // ignore
        }
        flashBadge(next === 0 ? "本机偏移归零" : `偏移 ${next > 0 ? "+" : ""}${next}ms`);
        return next;
      });
    },
    [flashBadge],
  );

  const setScalePersisted = useCallback((raw: number) => {
    const next = Math.round(clamp(raw, 0.75, 1.75) * 20) / 20;
    setFontScale(next);
    try {
      window.localStorage.setItem(FONT_SCALE_KEY, String(next));
    } catch {
      // ignore
    }
    return next;
  }, []);

  const adjustFontScale = useCallback(
    (delta: number) => {
      hapticTick();
      setFontScale((prev) => {
        const next = Math.round(clamp(prev + delta, 0.75, 1.75) * 20) / 20;
        try {
          window.localStorage.setItem(FONT_SCALE_KEY, String(next));
        } catch {
          // ignore
        }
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
      try {
        window.localStorage.setItem(OLED_MODE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      flashBadge(next ? "OLED 纯黑高对比舞台" : "流光氛围舞台");
      return next;
    });
  };

  const toggleMirrorMode = () => {
    hapticTick();
    setMirrorMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MIRROR_MODE_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      flashBadge(next ? "水平镜像已开启（分光镜）" : "已恢复正常视角");
      return next;
    });
  };

  const lyricTime =
    clockPos + ((snapshot.config.lyric_offset_ms ?? 0) + localOffsetMs) / 1000;

  const { primaryTrack, transTrack, romaTrack } = useMemo(() => {
    const primary = lyricsList.find(
      (t) => t.lang !== "trans" && t.lang !== "roma" && t.lines.length > 0,
    );
    const trans = lyricsList.find((t) => t.lang === "trans" && t.lines.length > 0);
    const roma = lyricsList.find((t) => t.lang === "roma" && t.lines.length > 0);
    return { primaryTrack: primary, transTrack: trans, romaTrack: roma };
  }, [lyricsList]);

  const primaryLines = primaryTrack?.lines ?? [];
  const activeIdx = primaryLines.length > 0 ? findActiveIndex(primaryLines, lyricTime) : -1;

  const curLine: LyricLine | null =
    activeIdx >= 0 && activeIdx < primaryLines.length
      ? primaryLines[activeIdx]
      : fallbackNow?.now?.text
        ? fallbackNow.now
        : null;

  const prevLine: LyricLine | null =
    activeIdx > 0
      ? primaryLines[activeIdx - 1]
      : activeIdx < 0 && (fallbackNow?.prev?.length ?? 0) > 0
        ? fallbackNow!.prev[fallbackNow!.prev.length - 1] ?? null
        : null;

  const nextLine1: LyricLine | null =
    activeIdx >= 0 && activeIdx + 1 < primaryLines.length
      ? primaryLines[activeIdx + 1]
      : activeIdx < 0 && primaryLines.length > 0
        ? primaryLines[0]
        : fallbackNow?.next?.[0] ?? null;

  const nextLine2: LyricLine | null =
    activeIdx >= 0 && activeIdx + 2 < primaryLines.length
      ? primaryLines[activeIdx + 2]
      : activeIdx < 0 && primaryLines.length > 1
        ? primaryLines[1]
        : fallbackNow?.next?.[1] ?? null;

  const alignedTrans =
    activeIdx >= 0
      ? findAlignedAux(transTrack, primaryLines, activeIdx) ?? fallbackTrans
      : fallbackTrans;
  const alignedRoma =
    activeIdx >= 0
      ? findAlignedAux(romaTrack, primaryLines, activeIdx) ?? fallbackRoma
      : fallbackRoma;

  // Trigger damped spring camera glide whenever the active lyric line advances
  const activeLineIdentity = `${trackKey ?? "idle"}:${activeIdx}:${curLine?.text ?? ""}`;
  useEffect(() => {
    if (prevLineKeyRef.current === activeLineIdentity) return;
    const wasEmpty = !prevLineKeyRef.current;
    prevLineKeyRef.current = activeLineIdentity;

    if (wasEmpty || ecoMode || !cameraRef.current) return;
    if (cameraRafRef.current) window.cancelAnimationFrame(cameraRafRef.current);

    cameraSpringRef.current = { value: 26, velocity: -40 };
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

  // Interlude / vocal-entry 3-2-1 countdown dots (only when gap > 4.0s and within 3.3s before entry)
  const upcomingEntryDelta = useMemo(() => {
    if (!nextLine1) return null;
    const nextStart = lineStart(nextLine1);
    if (!curLine) {
      return nextStart >= 4.0 ? nextStart - lyricTime : null;
    }
    const curEnd = lineEndEstimate(curLine);
    const interludeGap = nextStart - curEnd;
    if (interludeGap >= 4.0 && lyricTime > curEnd + 0.5) {
      return nextStart - lyricTime;
    }
    return null;
  }, [curLine, nextLine1, lyricTime]);

  const countdownDots =
    upcomingEntryDelta !== null && upcomingEntryDelta > 0.1 && upcomingEntryDelta <= 3.3
      ? Math.min(3, Math.max(1, Math.ceil(upcomingEntryDelta / 1.05)))
      : 0;

  // Stage Touch Gestures: Pinch-to-Zoom + Double-Tap Play/Pause + Single-Tap HUD Toggle
  const handleStageTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        active: true,
        initialDist: Math.max(20, Math.hypot(dx, dy)),
        baseScale: fontScale,
      };
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
    }
  };

  const handleStageTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (pinchRef.current.active && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchRef.current.initialDist;
      const next = setScalePersisted(pinchRef.current.baseScale * ratio);
      flashBadge(`字号 ${Math.round(next * 100)}%`);
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length < 2 && pinchRef.current.active) {
      pinchRef.current.active = false;
    }
  };

  const handleStageClick = () => {
    if (pinchRef.current.active) return;
    const now = performance.now();
    if (now - lastTapMsRef.current < 270) {
      lastTapMsRef.current = 0;
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      hapticCommit();
      flashGlyph(snapshot.status === "playing" ? "pause" : "play");
      sendCmd({ cmd: "toggle_pause" });
      return;
    }
    lastTapMsRef.current = now;
    singleTapTimerRef.current = window.setTimeout(() => {
      setHudVisible((v) => !v);
      singleTapTimerRef.current = null;
    }, 260);
  };

  // Horizontal swipe on bottom offset capsule (+/-25ms steps + magnetic 0ms snap)
  const handleOffsetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    offsetSwipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      baseOffset: localOffsetMs,
      lastStepped: localOffsetMs,
    };
  };

  const handleOffsetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = offsetSwipeRef.current;
    if (s.pointerId !== e.pointerId) return;
    const dx = e.clientX - s.startX;
    let stepped = Math.round((s.baseOffset + (dx / 12) * 25) / 25) * 25;
    if (Math.abs(stepped) <= 25 && Math.abs(s.baseOffset) > 0 && Math.abs(dx) > 10) {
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
    if (offsetSwipeRef.current.pointerId === e.pointerId) {
      offsetSwipeRef.current.pointerId = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const renderActiveLine = (line: LyricLine) => {
    const words = line.words ?? [];
    if (words.length > 0) {
      return (
        <span className="inline-flex flex-wrap items-baseline justify-center">
          {words.map((w, idx) => {
            const dur = Math.max(0.04, w.duration);
            const prog = clamp((lyricTime - w.start) / dur, 0, 1);
            const pct = Math.round(prog * 100);
            const active = prog > 0 && prog < 1;
            return (
              <span
                key={`${w.start}-${idx}`}
                className="inline-block whitespace-pre-wrap transition-transform duration-100"
                style={{
                  transform: active && !ecoMode ? "translateY(-2px) scale(1.03)" : undefined,
                  backgroundImage: `linear-gradient(90deg, #f5b95f 0%, #fff0c2 ${pct}%, rgba(244,241,234,0.36) ${pct}%, rgba(244,241,234,0.36) 100%)`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                  filter:
                    active && !ecoMode
                      ? "drop-shadow(0 0 10px rgba(245,185,95,0.45))"
                      : undefined,
                }}
              >
                {w.text}
              </span>
            );
          })}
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

  const progressPct =
    durationSecs > 0 ? clamp((clockPos / durationSecs) * 100, 0, 100) : 0;
  const wakeActive = wakeLockMode === "native" || wakeLockMode === "canvas_stream";

  return (
    <div
      data-canto-keep-dark="true"
      className={`fixed inset-0 z-50 flex flex-col justify-between overflow-hidden text-[#f4f1ea] select-none ${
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
            <div
              className="pointer-events-none absolute inset-0 scale-115 opacity-20 blur-3xl transition-opacity duration-700"
              style={{
                backgroundImage: `url("${coverUrl}")`,
                backgroundSize: "cover",
                backgroundPosition: "center",
              }}
            />
          )}
          <div
            ref={bassAuraRef}
            className="pointer-events-none absolute left-1/2 top-1/2 -ml-[42vw] -mt-[38vh] h-[76vh] w-[84vw] rounded-full blur-[86px] will-change-transform"
            style={{
              background:
                "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.30) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.14) 50%, transparent 76%)",
            }}
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/70 via-black/38 to-black/80" />
        </>
      )}

      {/* Floating Gesture Readout Pill */}
      {gestureBadge && (
        <div className="pointer-events-none fixed left-1/2 top-14 z-50 -translate-x-1/2 rounded-full border border-white/20 bg-black/80 px-3.5 py-1.5 text-[12px] font-semibold text-amber-200 shadow-2xl backdrop-blur-xl">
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

      {/* Ultra-thin Top Progress Hairline */}
      <div className="relative z-20 h-[2px] w-full bg-white/10">
        <div
          className="h-full bg-[#f5b95f] transition-[width] duration-100"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Top Translucent HUD */}
      <header
        className={`relative z-20 flex items-center justify-between gap-2 px-4 py-2.5 transition-opacity duration-200 ${
          hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold text-white">{title}</span>
            <span className="canto-mono shrink-0 text-[11px] text-white/55">
              {formatTime(clockPos)} / {formatTime(durationSecs)}
            </span>
          </div>
          {artist && <p className="truncate text-[11px] text-white/55">{artist}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              hapticTick();
              onTriggerSync();
              flashBadge("已重校 NTP 时钟");
            }}
            className="canto-mono inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-emerald-300 backdrop-blur active:scale-95"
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
            <span>OLED</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWakeLock();
            }}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium backdrop-blur active:scale-95 ${
              wakeActive
                ? "border-amber-400/45 bg-amber-500/20 text-amber-200"
                : "border-white/15 bg-white/8 text-white/70"
            }`}
          >
            {wakeActive ? <Lightbulb className="h-3.5 w-3.5" /> : <LightbulbOff className="h-3.5 w-3.5" />}
            <span>常亮</span>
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

      {/* Main Kinetic Lyric Stage (tap HUD / double-tap play-pause / pinch font scale / mirror flip) */}
      <main
        onClick={handleStageClick}
        onTouchStart={handleStageTouchStart}
        onTouchMove={handleStageTouchMove}
        onTouchEnd={handleStageTouchEnd}
        style={{
          touchAction: "none",
          transform: mirrorMode ? "scaleX(-1)" : undefined,
        }}
        className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center"
      >
        <div
          ref={cameraRef}
          className="flex w-full flex-col items-center justify-center gap-3 will-change-transform"
        >
          {/* Previous Line */}
          <p
            className="max-w-4xl truncate font-medium text-white/30 transition-all duration-300"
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
            className="max-w-5xl font-bold leading-[1.28] tracking-tight drop-shadow-[0_3px_14px_rgba(0,0,0,0.88)]"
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
            <div className="flex max-w-4xl flex-col items-center gap-0.5">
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
          <div className="mt-2 flex max-w-4xl flex-col items-center gap-1.5">
            <p
              className="font-semibold text-white/80 transition-all duration-300"
              style={{ fontSize: `calc(clamp(17px, 3.2vw, 28px) * ${fontScale})` }}
            >
              {nextLine1?.text || "\u00A0"}
            </p>
            {nextLine2?.text && (
              <p
                className="font-medium text-white/40 transition-all duration-300"
                style={{ fontSize: `calc(clamp(13px, 2.2vw, 20px) * ${fontScale})` }}
              >
                {nextLine2.text}
              </p>
            )}
          </div>
        </div>
      </main>

      {/* Bottom Translucent Controls HUD */}
      <footer
        className={`relative z-20 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/62 px-4 py-2.5 backdrop-blur-xl transition-opacity duration-200 ${
          hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {/* Swipeable Local Offset Fine-Tuning Capsule */}
        <div
          onPointerDown={handleOffsetPointerDown}
          onPointerMove={handleOffsetPointerMove}
          onPointerUp={handleOffsetPointerUp}
          onPointerCancel={handleOffsetPointerUp}
          style={{ touchAction: "none" }}
          className="flex cursor-ew-resize items-center gap-1 rounded-full border border-white/15 bg-white/8 px-1.5 py-1"
          title="左右滑动或点按微调本机延迟"
        >
          <button
            type="button"
            onClick={() => adjustLocalOffset(-50)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/80 active:bg-white/15"
            aria-label="提词延迟减 50 毫秒"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => adjustLocalOffset(0)}
            className="canto-mono min-w-[66px] px-1 text-center text-[11px] font-medium text-amber-200"
            title="点击归零本机偏移"
          >
            {localOffsetMs >= 0 ? `+${localOffsetMs}ms` : `${localOffsetMs}ms`}
          </button>
          <button
            type="button"
            onClick={() => adjustLocalOffset(50)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/80 active:bg-white/15"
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
            onClick={() => {
              hapticCommit();
              sendCmd({ cmd: "toggle_pause" });
            }}
            aria-label={snapshot.status === "playing" ? "暂停" : "播放"}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f5b95f] text-[#090b0e] active:scale-90"
          >
            {snapshot.status === "playing" ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              hapticTick();
              sendCmd({ cmd: "play_next" });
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
};
