import { useEffect, useMemo, useRef } from "react";

export const REMOTE_SPECTRUM_BANDS = 32;

export interface RemoteSpectrumTelemetry {
  bands: Uint8Array;
  rms: number;
  peakL: number;
  peakR: number;
  bass: number;
  lowMid: number;
  active: boolean;
  tsMs: number;
}

export type RemoteSpectrumListener = (telemetry: RemoteSpectrumTelemetry) => void;

export interface RemoteSpectrumFeed {
  getLatest: () => RemoteSpectrumTelemetry;
  subscribe: (listener: RemoteSpectrumListener) => () => void;
}

interface RawSpectrumPayload {
  ts_ms?: number;
  bands?: number[];
  rms?: number;
  peak_l?: number;
  peak_r?: number;
  bass?: number;
  low_mid?: number;
  active?: boolean;
}

function createSilentTelemetry(): RemoteSpectrumTelemetry {
  return {
    bands: new Uint8Array(REMOTE_SPECTRUM_BANDS),
    rms: 0,
    peakL: 0,
    peakR: 0,
    bass: 0,
    lowMid: 0,
    active: false,
    tsMs: 0,
  };
}

function resetTelemetryInPlace(t: RemoteSpectrumTelemetry) {
  t.bands.fill(0);
  t.rms = 0;
  t.peakL = 0;
  t.peakR = 0;
  t.bass = 0;
  t.lowMid = 0;
  t.active = false;
  t.tsMs = Date.now();
}

/**
 * Foreground-only, zero-React-re-render client for Rust `GET /ws/spectrum?source=auto&fps=24`.
 * - Connects lazily only when `enabled === true` AND `document.visibilityState === "visible"`.
 * - Immediately disconnects on backgrounding or Eco mode so host WASAPI loopback spins down
 *   and mobile battery/Wi-Fi overhead stays near zero.
 * - Consumers read `feed.getLatest()` inside rAF or register lightweight callbacks without
 *   triggering React tree diffs.
 */
export function useRemoteSpectrum(enabled: boolean): RemoteSpectrumFeed {
  const latestRef = useRef<RemoteSpectrumTelemetry>(createSilentTelemetry());
  const listenersRef = useRef<Set<RemoteSpectrumListener>>(new Set());

  const feed = useMemo<RemoteSpectrumFeed>(
    () => ({
      getLatest: () => latestRef.current,
      subscribe: (listener: RemoteSpectrumListener) => {
        listenersRef.current.add(listener);
        listener(latestRef.current);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
    }),
    [],
  );

  useEffect(() => {
    const notifyAll = () => {
      const snap = latestRef.current;
      listenersRef.current.forEach((fn) => {
        try {
          fn(snap);
        } catch {
          // isolate listener errors
        }
      });
    };

    if (!enabled) {
      resetTelemetryInPlace(latestRef.current);
      notifyAll();
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let backoffMs = 1000;

    const clearReconnect = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSocket = () => {
      clearReconnect();
      if (ws) {
        try {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
    };

    const connect = () => {
      if (disposed || document.visibilityState !== "visible") return;
      closeSocket();

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const url = `${proto}//${window.location.host}/ws/spectrum?source=auto&fps=24`;
      try {
        const sock = new WebSocket(url);
        ws = sock;

        sock.onopen = () => {
          backoffMs = 1000;
        };

        sock.onmessage = (ev) => {
          if (typeof ev.data !== "string") return;
          try {
            const raw = JSON.parse(ev.data) as RawSpectrumPayload;
            const target = latestRef.current;
            if (Array.isArray(raw.bands)) {
              const len = Math.min(REMOTE_SPECTRUM_BANDS, raw.bands.length);
              for (let i = 0; i < len; i += 1) {
                target.bands[i] = raw.bands[i] & 0xff;
              }
              for (let i = len; i < REMOTE_SPECTRUM_BANDS; i += 1) {
                target.bands[i] = 0;
              }
            }
            target.rms = Math.min(1, Math.max(0, (raw.rms ?? 0) / 255));
            target.peakL = Math.min(1, Math.max(0, (raw.peak_l ?? 0) / 255));
            target.peakR = Math.min(1, Math.max(0, (raw.peak_r ?? 0) / 255));
            target.bass = Math.min(1, Math.max(0, (raw.bass ?? 0) / 255));
            target.lowMid = Math.min(1, Math.max(0, (raw.low_mid ?? 0) / 255));
            target.active = Boolean(raw.active);
            target.tsMs = raw.ts_ms ?? Date.now();
            notifyAll();
          } catch {
            // ignore malformed frame
          }
        };

        sock.onerror = () => {
          try {
            sock.close();
          } catch {
            // ignore
          }
        };

        sock.onclose = () => {
          if (ws === sock) {
            ws = null;
          }
          if (disposed || document.visibilityState !== "visible") return;
          clearReconnect();
          const delay = backoffMs;
          backoffMs = Math.min(6000, Math.round(backoffMs * 1.6));
          reconnectTimer = window.setTimeout(connect, delay);
        };
      } catch {
        if (!disposed && document.visibilityState === "visible") {
          clearReconnect();
          const delay = backoffMs;
          backoffMs = Math.min(6000, Math.round(backoffMs * 1.6));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      }
    };

    const handleResume = () => {
      if (document.visibilityState === "visible") {
        backoffMs = 1000;
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          connect();
        }
      } else {
        closeSocket();
        resetTelemetryInPlace(latestRef.current);
        notifyAll();
      }
    };

    if (document.visibilityState === "visible") {
      connect();
    }
    document.addEventListener("visibilitychange", handleResume);
    window.addEventListener("online", handleResume);
    window.addEventListener("pageshow", handleResume);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleResume);
      window.removeEventListener("online", handleResume);
      window.removeEventListener("pageshow", handleResume);
      closeSocket();
      resetTelemetryInPlace(latestRef.current);
      notifyAll();
    };
  }, [enabled]);

  return feed;
}
