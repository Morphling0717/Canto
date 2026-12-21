import { useEffect, useRef } from "react";
import { isTauriRuntime } from "./runtimeEnv";
import type { ObsSourceParam, SpectrumFrame } from "../types";

export function normSpectrumVal(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return 0;
  return v > 1.001 ? Math.min(1, v / 255) : Math.min(1, v);
}

export function buildSpectrumWsUrl(serverPort = 29580, source: ObsSourceParam = "auto"): string {
  const qs = source && source !== "auto" ? `?source=${encodeURIComponent(source)}` : "?source=auto";
  // On Windows Tauri v2, window.location is `http://tauri.localhost/` (NOT the Axum server!).
  // Always route directly to the local FireflyStage server when inside Tauri or Vite dev.
  if (typeof window !== "undefined" && !isTauriRuntime()) {
    const { protocol, host } = window.location;
    const isLocalDevOrTauri =
      !host ||
      host.endsWith("localhost:1420") ||
      host.endsWith("tauri.localhost") ||
      host === "tauri.localhost";
    if ((protocol === "http:" || protocol === "https:") && !isLocalDevOrTauri) {
      const wsProto = protocol === "https:" ? "wss:" : "ws:";
      return `${wsProto}//${host}/ws/spectrum${qs}`;
    }
  }
  return `ws://127.0.0.1:${serverPort}/ws/spectrum${qs}`;
}

interface SharedSpectrumSubscriber {
  frameRef: React.MutableRefObject<SpectrumFrame>;
  lastRecvPerfRef: React.MutableRefObject<number>;
  connectedRef: React.MutableRefObject<boolean>;
  onFrameRef?: React.MutableRefObject<(() => void) | null>;
}

interface SharedSpectrumSocketEntry {
  url: string;
  ws: WebSocket | null;
  retryTimer: number | null;
  connected: boolean;
  latestFrame: SpectrumFrame | null;
  latestRecvPerf: number;
  subscribers: Set<SharedSpectrumSubscriber>;
  disposed: boolean;
}

const SHARED_SPECTRUM_POOL = new Map<string, SharedSpectrumSocketEntry>();

function makeEmptySpectrumFrame(): SpectrumFrame {
  return {
    ts_ms: 0,
    bands: new Array(32).fill(0),
    rms: 0,
    peak_l: 0,
    peak_r: 0,
    active: false,
  };
}

function openSharedSpectrumSocket(entry: SharedSpectrumSocketEntry): void {
  if (entry.disposed || entry.subscribers.size === 0) return;
  let ws: WebSocket;
  try {
    ws = new WebSocket(entry.url);
  } catch {
    entry.retryTimer = window.setTimeout(() => openSharedSpectrumSocket(entry), 1800);
    return;
  }
  entry.ws = ws;

  ws.onopen = () => {
    entry.connected = true;
    for (const sub of entry.subscribers) {
      sub.connectedRef.current = true;
    }
  };
  ws.onmessage = (evt) => {
    try {
      const parsed = JSON.parse(evt.data) as SpectrumFrame;
      if (parsed && Array.isArray(parsed.bands)) {
        const now = performance.now();
        entry.latestFrame = parsed;
        entry.latestRecvPerf = now;
        for (const sub of entry.subscribers) {
          sub.frameRef.current = parsed;
          sub.lastRecvPerfRef.current = now;
          sub.onFrameRef?.current?.();
        }
      }
    } catch {
      // ignore malformed frame
    }
  };
  ws.onclose = () => {
    entry.connected = false;
    if (entry.ws === ws) entry.ws = null;
    for (const sub of entry.subscribers) {
      sub.connectedRef.current = false;
    }
    if (!entry.disposed && entry.subscribers.size > 0) {
      entry.retryTimer = window.setTimeout(() => openSharedSpectrumSocket(entry), 1800);
    }
  };
  ws.onerror = () => {
    ws.close();
  };
}

function subscribeSharedSpectrum(url: string, sub: SharedSpectrumSubscriber): () => void {
  let entry = SHARED_SPECTRUM_POOL.get(url);
  if (!entry) {
    entry = {
      url,
      ws: null,
      retryTimer: null,
      connected: false,
      latestFrame: null,
      latestRecvPerf: 0,
      subscribers: new Set(),
      disposed: false,
    };
    SHARED_SPECTRUM_POOL.set(url, entry);
    entry.subscribers.add(sub);
    openSharedSpectrumSocket(entry);
  } else {
    entry.subscribers.add(sub);
    sub.connectedRef.current = entry.connected;
    if (entry.latestFrame && performance.now() - entry.latestRecvPerf < 1800) {
      sub.frameRef.current = entry.latestFrame;
      sub.lastRecvPerfRef.current = entry.latestRecvPerf;
      sub.onFrameRef?.current?.();
    }
  }

  return () => {
    const current = SHARED_SPECTRUM_POOL.get(url);
    if (!current) return;
    current.subscribers.delete(sub);
    sub.connectedRef.current = false;
    if (current.subscribers.size === 0) {
      current.disposed = true;
      if (current.retryTimer) {
        window.clearTimeout(current.retryTimer);
        current.retryTimer = null;
      }
      current.ws?.close();
      current.ws = null;
      SHARED_SPECTRUM_POOL.delete(url);
    }
  };
}

/**
 * Subscribe to the Drop-Oldest `/ws/spectrum` channel into a mutable ref (zero React re-renders per frame!).
 * Multiplexes all components on the same page sharing `(serverPort, source)` onto ONE WebSocket and
 * ONE `JSON.parse` per frame (huge CPU win inside `SpoutHudAtlas` and `StageCompositeView`).
 */
export function useSpectrumStreamRef(
  enabled: boolean,
  serverPort = 29580,
  source: ObsSourceParam = "auto",
  onFrameRef?: React.MutableRefObject<(() => void) | null>,
) {
  const frameRef = useRef<SpectrumFrame>(makeEmptySpectrumFrame());
  const lastRecvPerfRef = useRef(0);
  const connectedRef = useRef(false);

  useEffect(() => {
    // Reset stale energy whenever source/port changes so frames never bleed across sources
    frameRef.current = makeEmptySpectrumFrame();
    lastRecvPerfRef.current = 0;

    if (!enabled) {
      connectedRef.current = false;
      return;
    }

    const url = buildSpectrumWsUrl(serverPort, source);
    return subscribeSharedSpectrum(url, {
      frameRef,
      lastRecvPerfRef,
      connectedRef,
      onFrameRef,
    });
  }, [enabled, serverPort, source]);

  return { frameRef, lastRecvPerfRef, connectedRef };
}

export interface StageAudioSnapshot {
  energy: number;
  bass: number;
  vocal: number;
  treble: number;
  beatPulse: number;
  isBeat: boolean;
  beatCount: number;
  bands: Float32Array;
  live: boolean;
}

/**
 * Adaptive spectral-flux audio & beat tracker inspired by Blue Morpho (`audioTracker.mjs`).
 * Reads live Rust `/ws/spectrum` frames when available, or smoothly synthesizes a gentle
 * musical envelope in Darkroom demo preview / non-reactive mode so stage FX always feel alive.
 */
export function createStageAudioTracker() {
  let peak = 0.24;
  let energy = 0;
  let bassEnv = 0;
  let vocalEnv = 0;
  let trebleEnv = 0;
  let prevBass = 0;
  let fluxAvg = 0.04;
  let beatPulse = 0;
  let lastBeatWall = -10;
  let beatCount = 0;
  let lastBeatSeq = 0;
  const smoothBands = new Float32Array(32);

  return {
    reset() {
      energy = 0;
      bassEnv = 0;
      vocalEnv = 0;
      trebleEnv = 0;
      prevBass = 0;
      beatPulse = 0;
      fluxAvg = 0.04;
      lastBeatSeq = 0;
      smoothBands.fill(0);
    },
    step(
      frame: SpectrumFrame | null,
      lastRecvPerfMs: number,
      nowPerfMs: number,
      dt: number,
      audioReactive: boolean,
      isPlayingOrDemo: boolean,
    ): StageAudioSnapshot {
      const safeDt = Math.max(0.004, Math.min(0.1, dt || 0.016));
      const wallSec = nowPerfMs * 0.001;
      const freshLive =
        audioReactive &&
        frame !== null &&
        frame.active &&
        nowPerfMs - lastRecvPerfMs < 750;

      if (freshLive && frame) {
        const rawBands = frame.bands;
        for (let i = 0; i < 32; i++) {
          const target = Math.min(1, Math.max(0, (rawBands[i] ?? 0) / 255));
          const k = target > smoothBands[i] ? 1 - Math.exp(-safeDt / 0.032) : 1 - Math.exp(-safeDt / 0.18);
          smoothBands[i] += (target - smoothBands[i]) * k;
        }

        const avgRange = (lo: number, hi: number) => {
          let sum = 0;
          for (let i = lo; i < hi; i++) sum += smoothBands[i];
          return sum / Math.max(1, hi - lo);
        };

        const bassRaw = typeof frame.bass === "number" ? frame.bass : avgRange(0, 6);
        const lowMidRaw = typeof frame.low_mid === "number" ? frame.low_mid : avgRange(6, 12);
        const vocalRaw = typeof frame.vocal === "number" ? frame.vocal : avgRange(12, 22);
        const trebleRaw = typeof frame.treble === "number" ? frame.treble : avgRange(22, 32);
        const power = Math.max(frame.rms || 0, avgRange(0, 32));

        const rawEnergy = 0.5 * power + 0.34 * bassRaw + 0.16 * vocalRaw;
        peak = Math.max(rawEnergy, peak * Math.exp(-safeDt / 7.0), 0.1);
        const normEnergy = Math.min(1.2, rawEnergy / peak);

        const att = 1 - Math.exp(-safeDt / 0.035);
        const rel = 1 - Math.exp(-safeDt / 0.26);
        energy += (Math.min(1, normEnergy) - energy) * (normEnergy > energy ? att : rel);

        const bTarget = Math.min(1, bassRaw / Math.max(0.1, peak));
        bassEnv += (bTarget - bassEnv) * (bTarget > bassEnv ? att : rel);

        const vTarget = Math.min(1, vocalRaw / Math.max(0.1, peak));
        vocalEnv += (vTarget - vocalEnv) * (vTarget > vocalEnv ? att : rel);

        const tTarget = Math.min(1, trebleRaw / Math.max(0.1, peak));
        trebleEnv += (tTarget - trebleEnv) * (tTarget > trebleEnv ? att : rel);

        let isBeat = false;
        if (typeof frame.beat_seq === "number" && frame.beat_seq > lastBeatSeq && wallSec - lastBeatWall >= 0.24) {
          lastBeatSeq = frame.beat_seq;
          lastBeatWall = wallSec;
          beatCount += 1;
          isBeat = true;
          beatPulse = Math.max(beatPulse, Math.min(1, 0.78 + (frame.beat_pulse ?? 0.35) * 0.4));
        } else {
          const lowNow = bassRaw * 0.72 + lowMidRaw * 0.28;
          const flux = Math.max(0, lowNow - prevBass);
          prevBass = lowNow;
          fluxAvg += (flux - fluxAvg) * (1 - Math.exp(-safeDt / 0.42));
          const threshold = Math.max(0.03, fluxAvg * 1.85);
          if (flux > threshold && lowNow > 0.09 && wallSec - lastBeatWall >= 0.28) {
            lastBeatWall = wallSec;
            beatCount += 1;
            isBeat = true;
            beatPulse = Math.min(1, 0.7 + flux * 3.0);
          } else {
            beatPulse *= Math.exp(-safeDt / 0.18);
          }
        }

        return {
          energy,
          bass: bassEnv,
          vocal: vocalEnv,
          treble: trebleEnv,
          beatPulse,
          isBeat,
          beatCount,
          bands: smoothBands,
          live: true,
        };
      }

      // Gentle synthetic rhythm when playing without spectrum stream or in Darkroom preview
      if (isPlayingOrDemo) {
        const bpmPhase = wallSec * 1.92; // ~115 BPM feel
        const beatWave = Math.pow(Math.max(0, Math.sin(bpmPhase * Math.PI)), 4);
        const isSynthBeat = audioReactive && beatWave > 0.92 && wallSec - lastBeatWall >= 0.46;
        if (isSynthBeat) {
          lastBeatWall = wallSec;
          beatCount += 1;
          beatPulse = 0.85;
        } else {
          beatPulse *= Math.exp(-safeDt / 0.22);
        }

        const targetE = 0.28 + 0.32 * beatWave + 0.14 * Math.sin(wallSec * 2.3);
        const targetB = 0.24 + 0.46 * beatWave;
        const targetV = 0.34 + 0.28 * (0.5 + 0.5 * Math.sin(wallSec * 3.4 + 0.6));
        const targetT = 0.2 + 0.24 * (0.5 + 0.5 * Math.cos(wallSec * 4.7));

        const k = 1 - Math.exp(-safeDt / 0.12);
        energy += (targetE - energy) * k;
        bassEnv += (targetB - bassEnv) * k;
        vocalEnv += (targetV - vocalEnv) * k;
        trebleEnv += (targetT - trebleEnv) * k;

        for (let i = 0; i < 32; i++) {
          const norm = i / 31;
          const arch = Math.sin(norm * Math.PI);
          const wave =
            0.16 +
            arch * (0.28 + 0.34 * beatWave) +
            0.16 * Math.sin(wallSec * 3.8 + i * 0.42) +
            0.1 * Math.cos(wallSec * 5.6 - i * 0.28);
          const clamped = Math.max(0.06, Math.min(0.92, wave));
          smoothBands[i] += (clamped - smoothBands[i]) * k;
        }

        return {
          energy,
          bass: bassEnv,
          vocal: vocalEnv,
          treble: trebleEnv,
          beatPulse,
          isBeat: isSynthBeat,
          beatCount,
          bands: smoothBands,
          live: false,
        };
      }

      // Idle / paused decay cleanly to zero
      const decay = Math.exp(-safeDt / 0.25);
      energy *= decay;
      bassEnv *= decay;
      vocalEnv *= decay;
      trebleEnv *= decay;
      beatPulse *= decay;
      for (let i = 0; i < 32; i++) smoothBands[i] *= decay;
      return {
        energy,
        bass: bassEnv,
        vocal: vocalEnv,
        treble: trebleEnv,
        beatPulse,
        isBeat: false,
        beatCount,
        bands: smoothBands,
        live: false,
      };
    },
  };
}
