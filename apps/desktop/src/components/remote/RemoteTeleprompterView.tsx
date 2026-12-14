import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Languages,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SkipForward,
  Sun,
  SunDim,
  X,
} from "lucide-react";
import type { LyricLine, Lyrics, StageSnapshot } from "../../types";
import { formatTime } from "../../types";
import {
  advanceClockFrame,
  createSyncClockState,
  ingestClockTick,
} from "../../utils/lyricSyncClock";
import type { SyncClockSample } from "../../remote/useRemoteSession";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import type { WakeLockMode } from "../../remote/wakeLock";

interface RemoteTeleprompterViewProps {
  snapshot: StageSnapshot;
  serverClockOffsetMs: number;
  rttMs: number | null;
  lastSyncSample: SyncClockSample | null;
  wakeLockMode: WakeLockMode;
  onToggleWakeLock: () => void;
  onTriggerSync: () => void;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  onClose: () => void;
}

const LOCAL_OFFSET_KEY = "canto_remote_teleprompter_offset_ms_v1";
const FONT_SCALE_KEY = "canto_remote_teleprompter_font_scale_v1";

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

function lineStart(line: LyricLine): number {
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
  lastSyncSample,
  wakeLockMode,
  onToggleWakeLock,
  onTriggerSync,
  sendCmd,
  onClose,
}) => {
  const [hudVisible, setHudVisible] = useState(true);
  const [showAux, setShowAux] = useState(true);
  const [localOffsetMs, setLocalOffsetMs] = useState<number>(() =>
    readStoredNumber(LOCAL_OFFSET_KEY, 0, -2000, 2000),
  );
  const [fontScale, setFontScale] = useState<number>(() =>
    readStoredNumber(FONT_SCALE_KEY, 1.0, 0.75, 1.6),
  );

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

  // Reinforce clock directly when a fresh low-RTT sync_pong arrives
  useEffect(() => {
    if (!lastSyncSample || !trackKey) return;
    const p = lastSyncSample.pong;
    if (p.duration_secs <= 0 && p.position_secs <= 0) return;
    const anchored = ingestClockTick(
      clockRef.current,
      {
        trackKey,
        positionSecs: p.position_secs,
        positionAtMs: p.server_ms,
        durationSecs: p.duration_secs > 0 ? p.duration_secs : durationSecs,
        playing: p.playing,
        rate: p.rate || playbackRate,
      },
      performance.now(),
      Date.now() + lastSyncSample.serverClockOffsetMs,
    );
    setClockPos(anchored);
  }, [lastSyncSample, trackKey, durationSecs, playbackRate]);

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

  const adjustLocalOffset = (delta: number) => {
    setLocalOffsetMs((prev) => {
      const next = delta === 0 ? 0 : clamp(prev + delta, -2000, 2000);
      try {
        window.localStorage.setItem(LOCAL_OFFSET_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const adjustFontScale = (delta: number) => {
    setFontScale((prev) => {
      const next = Math.round(clamp(prev + delta, 0.75, 1.6) * 20) / 20;
      try {
        window.localStorage.setItem(FONT_SCALE_KEY, String(next));
      } catch {
        // ignore
      }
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

  // Interlude / vocal-entry countdown dots (shown when waiting for next line within 4.5s)
  const upcomingEntryDelta = useMemo(() => {
    if (!curLine && nextLine1) {
      return lineStart(nextLine1) - lyricTime;
    }
    if (curLine && nextLine1) {
      const curEnd =
        curLine.end_time ??
        (curLine.words && curLine.words.length > 0
          ? curLine.words[curLine.words.length - 1].start +
            curLine.words[curLine.words.length - 1].duration
          : curLine.time + 4);
      if (lyricTime > curEnd + 0.6) {
        return lineStart(nextLine1) - lyricTime;
      }
    }
    return null;
  }, [curLine, nextLine1, lyricTime]);

  const countdownDots =
    upcomingEntryDelta !== null && upcomingEntryDelta > 0.15 && upcomingEntryDelta <= 4.5
      ? Math.min(3, Math.max(1, Math.ceil(upcomingEntryDelta / 1.1)))
      : 0;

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
                  transform: active ? "translateY(-1.5px)" : undefined,
                  backgroundImage: `linear-gradient(90deg, #f5b95f 0%, #ffe6a8 ${pct}%, rgba(244,241,234,0.38) ${pct}%, rgba(244,241,234,0.38) 100%)`,
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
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

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-[#06080b] text-[#f4f1ea] select-none"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      {/* Subtle Ambient Cover Wash */}
      {coverUrl && (
        <div
          className="pointer-events-none absolute inset-0 opacity-18 blur-3xl scale-110"
          style={{
            backgroundImage: `url("${coverUrl}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-black/35 to-black/75" />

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
              onTriggerSync();
            }}
            className="canto-mono inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] text-emerald-300 backdrop-blur"
            title="重新校准时钟"
          >
            <RefreshCw className="h-3 w-3" />
            <span>{rttMs !== null ? `${rttMs}ms` : "校准"}</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWakeLock();
            }}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium backdrop-blur ${
              wakeLockMode === "native" || wakeLockMode === "canvas_stream"
                ? "border-amber-400/45 bg-amber-500/20 text-amber-200"
                : "border-white/15 bg-white/8 text-white/70"
            }`}
          >
            {wakeLockMode === "native" || wakeLockMode === "canvas_stream" ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <SunDim className="h-3.5 w-3.5" />
            )}
            <span>常亮</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="退出无线提词台"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Lyric Stage (tap anywhere to toggle HUD) */}
      <main
        onClick={() => setHudVisible((v) => !v)}
        className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
      >
        {/* Previous Line */}
        <p
          className="max-w-4xl truncate font-medium text-white/32 transition-all duration-200"
          style={{ fontSize: `calc(clamp(14px, 2.5vw, 22px) * ${fontScale})` }}
        >
          {prevLine?.text || "\u00A0"}
        </p>

        {/* Interlude Vocal-Entry Countdown */}
        <div className="flex h-4 items-center justify-center gap-2">
          {countdownDots > 0 &&
            [0, 1, 2].map((i) => (
              <span
                key={i}
                className={`h-2 w-2 rounded-full transition-all duration-150 ${
                  i < countdownDots ? "scale-110 bg-[#f5b95f]" : "scale-75 bg-white/20"
                }`}
              />
            ))}
        </div>

        {/* Active Karaoke Line */}
        <div
          className="max-w-5xl font-bold leading-[1.28] tracking-tight drop-shadow-[0_3px_14px_rgba(0,0,0,0.85)]"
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
                className="font-normal text-sky-200/75"
                style={{ fontSize: `calc(clamp(12px, 2vw, 18px) * ${fontScale})` }}
              >
                {alignedRoma.text}
              </p>
            )}
            {alignedTrans?.text && (
              <p
                className="font-medium text-white/75"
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
            className="font-semibold text-white/78 transition-all duration-200"
            style={{ fontSize: `calc(clamp(17px, 3.2vw, 28px) * ${fontScale})` }}
          >
            {nextLine1?.text || "\u00A0"}
          </p>
          {nextLine2?.text && (
            <p
              className="font-medium text-white/42 transition-all duration-200"
              style={{ fontSize: `calc(clamp(13px, 2.2vw, 20px) * ${fontScale})` }}
            >
              {nextLine2.text}
            </p>
          )}
        </div>
      </main>

      {/* Bottom Translucent Controls HUD */}
      <footer
        className={`relative z-20 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/55 px-4 py-2.5 backdrop-blur-xl transition-opacity duration-200 ${
          hudVisible ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        {/* Local Offset Fine-Tuning */}
        <div className="flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-1.5 py-1">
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

        {/* Font Size & Aux Toggle */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => adjustFontScale(-0.1)}
            className="rounded-full border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-semibold text-white/85"
          >
            A-
          </button>
          <button
            type="button"
            onClick={() => adjustFontScale(0.1)}
            className="rounded-full border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px] font-semibold text-white/85"
          >
            A+
          </button>
          <button
            type="button"
            onClick={() => setShowAux((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium ${
              showAux
                ? "border-sky-400/45 bg-sky-500/20 text-sky-200"
                : "border-white/15 bg-white/8 text-white/60"
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            <span>译/音</span>
          </button>
        </div>

        {/* Mini Transport */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => sendCmd({ cmd: "toggle_pause" })}
            aria-label={snapshot.status === "playing" ? "暂停" : "播放"}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f5b95f] text-[#090b0e] active:scale-95"
          >
            {snapshot.status === "playing" ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={() => sendCmd({ cmd: "play_next" })}
            aria-label="切歌"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white active:scale-95"
          >
            <SkipForward className="h-4 w-4" />
          </button>
        </div>
      </footer>
    </div>
  );
};
