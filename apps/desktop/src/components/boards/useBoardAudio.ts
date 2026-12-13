import { useEffect, useRef } from "react";
import { isTauriRuntime } from "../../api/bridge";
import type { ObsSourceParam, SpectrumFrame } from "../../types";

export interface BoardAudioState {
  active: boolean;
  bands: number[];
  rms: number;
  bass: number;
  vocal: number;
  treble: number;
  beatPulse: number;
  lastRecvPerf: number;
}

function normSpectrumVal(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return 0;
  // Rust `firefly-audiocap` streams bands/rms/bass/vocal/treble/beat_pulse as u8 (0..255)
  return v > 1.001 ? Math.min(1, v / 255) : Math.min(1, v);
}

function buildSpectrumWsUrl(serverPort = 29580, source: ObsSourceParam = "auto"): string {
  const qs = source && source !== "auto" ? `?source=${encodeURIComponent(source)}` : "?source=auto";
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

/**
 * Zero-React-rerender 60fps Rust FFT audio telemetry hook for OBS Song Boards.
 * Feeds normalized `[0..1]` 32-band FFT + bass/vocal/treble/beatPulse into a mutable ref.
 */
export function useBoardAudio(
  enabled: boolean,
  serverPort = 29580,
  stageSource: ObsSourceParam = "auto",
): React.MutableRefObject<BoardAudioState> {
  const stateRef = useRef<BoardAudioState>({
    active: false,
    bands: new Array(32).fill(0),
    rms: 0,
    bass: 0,
    vocal: 0,
    treble: 0,
    beatPulse: 0,
    lastRecvPerf: 0,
  });

  useEffect(() => {
    const reset = () => {
      const st = stateRef.current;
      st.active = false;
      st.rms = 0;
      st.bass = 0;
      st.vocal = 0;
      st.treble = 0;
      st.beatPulse = 0;
      st.bands.fill(0);
      st.lastRecvPerf = 0;
    };

    if (!enabled) {
      reset();
      return;
    }

    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(buildSpectrumWsUrl(serverPort, stageSource));
      } catch {
        retryTimer = window.setTimeout(connect, 1800);
        return;
      }

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as SpectrumFrame;
          if (!parsed || !Array.isArray(parsed.bands)) return;
          const st = stateRef.current;
          st.active = Boolean(parsed.active);
          st.rms = normSpectrumVal(parsed.rms);
          const len = Math.min(32, parsed.bands.length);
          let bassSum = 0;
          let vocalSum = 0;
          let trebleSum = 0;
          for (let i = 0; i < 32; i++) {
            const norm = i < len ? normSpectrumVal(parsed.bands[i]) : 0;
            st.bands[i] = norm;
            if (i < 5) bassSum += norm;
            else if (i >= 6 && i < 18) vocalSum += norm;
            else if (i >= 20) trebleSum += norm;
          }
          st.bass =
            typeof parsed.bass === "number" && Number.isFinite(parsed.bass)
              ? normSpectrumVal(parsed.bass)
              : bassSum / 5;
          st.vocal =
            typeof parsed.vocal === "number" && Number.isFinite(parsed.vocal)
              ? normSpectrumVal(parsed.vocal)
              : vocalSum / 12;
          st.treble =
            typeof parsed.treble === "number" && Number.isFinite(parsed.treble)
              ? normSpectrumVal(parsed.treble)
              : trebleSum / 12;
          const rawBeat =
            typeof parsed.beat_pulse === "number" && Number.isFinite(parsed.beat_pulse)
              ? normSpectrumVal(parsed.beat_pulse)
              : Math.max(0, st.bass - 0.42) * 1.8;
          st.beatPulse = Math.max(rawBeat, st.beatPulse * 0.72);
          st.lastRecvPerf = performance.now();
        } catch {
          // ignore malformed payload
        }
      };

      ws.onclose = () => {
        if (!closed) {
          retryTimer = window.setTimeout(connect, 1800);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (ws) ws.close();
      reset();
    };
  }, [enabled, serverPort, stageSource]);

  return stateRef;
}
