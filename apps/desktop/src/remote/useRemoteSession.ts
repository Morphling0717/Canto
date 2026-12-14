import { useCallback, useEffect, useRef, useState } from "react";
import type {
  EngineEvent,
  PairExchangeResult,
  RemoteDiscoverInfo,
  StageSnapshot,
  ToastNotice,
} from "../types";
import { applyEngineEvent } from "../utils/engineEvents";

const STORAGE_KEY = "canto_mobile_remote_session_v1";

export type RemoteConnectionStatus =
  | "unpaired"
  | "pairing"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "revoked";

export interface StoredRemoteSession {
  device_id: string;
  device_token: string;
  device_name: string;
  platform: string;
  mdns_host: string;
  lan_ips: string[];
  port: number;
}

export interface SyncPongData {
  client_ms: number;
  server_ms: number;
  position_secs: number;
  duration_secs: number;
  playing: boolean;
  rate: number;
}

export function resolveRemoteCoverUrl(rawUrl?: string | null): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/") || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return `/proxy/image?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

function loadStoredSession(): StoredRemoteSession | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRemoteSession>;
    if (!parsed.device_token || !parsed.device_id) return null;
    return {
      device_id: parsed.device_id,
      device_token: parsed.device_token,
      device_name: parsed.device_name || "无线遥控终端",
      platform: parsed.platform || "other",
      mdns_host: parsed.mdns_host || "canto.local",
      lan_ips: Array.isArray(parsed.lan_ips) ? parsed.lan_ips : [],
      port: Number(parsed.port) || Number(window.location.port) || 29580,
    };
  } catch {
    return null;
  }
}

function saveStoredSession(session: StoredRemoteSession | null) {
  try {
    if (!session) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore private browsing quota issues
  }
}

function consumePairCodeFromUrl(): string | null {
  try {
    const hash = window.location.hash || "";
    const hashMatch = hash.match(/pair=([A-Za-z0-9]+)/i);
    const searchParams = new URLSearchParams(window.location.search);
    const queryPair = searchParams.get("pair");
    const raw = (hashMatch?.[1] || queryPair || "").trim();
    if (!raw) return null;

    // Immediately scrub single-use pair code from address bar & history
    if (queryPair) {
      searchParams.delete("pair");
    }
    const qs = searchParams.toString();
    const cleanUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    window.history.replaceState(null, "", cleanUrl);
    return raw;
  } catch {
    return null;
  }
}

export function useRemoteSession() {
  const [session, setSession] = useState<StoredRemoteSession | null>(() => loadStoredSession());
  const [status, setStatus] = useState<RemoteConnectionStatus>(() =>
    loadStoredSession() ? "connecting" : "unpaired",
  );
  const [snapshot, setSnapshot] = useState<StageSnapshot | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const syncIntervalRef = useRef<number | null>(null);
  const burstTimersRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const bestBurstRef = useRef<{ rtt: number; offset: number } | null>(null);
  const calibratedOffsetRef = useRef<number | null>(null);
  const failCountRef = useRef(0);
  const sessionRef = useRef<StoredRemoteSession | null>(session);
  const unmountedRef = useRef(false);

  sessionRef.current = session;

  const pushLocalToast = useCallback(
    (level: ToastNotice["level"], title: string, detail = "") => {
      const next: ToastNotice = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        level,
        title,
        detail,
        timestamp_ms: Date.now(),
      };
      setToast(next);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === next.id ? null : cur));
      }, 3200);
    },
    [],
  );

  const clearSessionRevoked = useCallback((reason?: string) => {
    saveStoredSession(null);
    sessionRef.current = null;
    setSession(null);
    setSnapshot(null);
    setRttMs(null);
    setStatus("revoked");
    setRevokedNotice(
      reason || "该终端已被主机移除信任授权，请重新扫描桌面端「手机无线遥控」二维码配对。",
    );
  }, []);

  const refreshSnapshot = useCallback(async () => {
    try {
      const res = await fetch("/api/snapshot", { cache: "no-store" });
      if (!res.ok) return;
      const fresh = (await res.json()) as StageSnapshot;
      if (!unmountedRef.current) {
        setSnapshot(fresh);
      }
    } catch {
      // ignore transient network errors; WS reconnect will resync
    }
  }, []);

  const patchSnapshot = useCallback((updater: (prev: StageSnapshot) => StageSnapshot) => {
    setSnapshot((prev) => (prev ? updater(prev) : prev));
  }, []);

  const sendCmd = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }, []);

  const triggerSyncBurst = useCallback(() => {
    for (const t of burstTimersRef.current) {
      window.clearTimeout(t);
    }
    burstTimersRef.current = [];
    bestBurstRef.current = null;

    // 3-sample NTP-style burst over 500ms; lowest RTT wins clock offset
    [0, 180, 420].forEach((delay) => {
      const id = window.setTimeout(() => {
        sendCmd({ cmd: "sync_ping", client_ms: Date.now() });
      }, delay);
      burstTimersRef.current.push(id);
    });
  }, [sendCmd]);

  const remoteFetch = useCallback(
    async <T = unknown>(path: string, init?: RequestInit): Promise<T> => {
      const cur = sessionRef.current;
      if (!cur) {
        throw new Error("终端尚未配对");
      }
      const headers = new Headers(init?.headers || {});
      headers.set("X-Canto-Token", cur.device_token);
      if (init?.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      const res = await fetch(path, { ...init, headers });
      if (res.status === 401) {
        clearSessionRevoked("设备凭据已失效或被主机踢出，请重新扫码配对。");
        throw new Error("设备认证已失效");
      }
      if (!res.ok) {
        let msg = `请求失败 (${res.status})`;
        try {
          const j = (await res.json()) as { error?: string };
          if (j?.error) msg = j.error;
        } catch {
          // ignore non-json error body
        }
        throw new Error(msg);
      }
      if (res.status === 204) {
        return undefined as T;
      }
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        return (await res.json()) as T;
      }
      return undefined as T;
    },
    [clearSessionRevoked],
  );

  const pairWithCode = useCallback(
    async (rawCode: string, customDeviceName?: string): Promise<boolean> => {
      const code = rawCode.trim().replace(/[^A-Za-z0-9]/g, "");
      if (!code) {
        setPairError("请输入有效配对码");
        return false;
      }
      setStatus("pairing");
      setPairError(null);
      setRevokedNotice(null);
      try {
        const res = await fetch("/api/remote/pair", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pair_code: code,
            device_name: customDeviceName?.trim() || undefined,
          }),
        });
        const data = (await res.json()) as PairExchangeResult & { error?: string };
        if (!res.ok) {
          throw new Error(data?.error || `配对失败 (${res.status})`);
        }
        const nextSession: StoredRemoteSession = {
          device_id: data.device_id,
          device_token: data.device_token,
          device_name: data.device_name,
          platform: data.platform,
          mdns_host: data.mdns_host,
          lan_ips: data.lan_ips,
          port: data.port,
        };
        saveStoredSession(nextSession);
        sessionRef.current = nextSession;
        setSession(nextSession);
        setStatus("connecting");
        pushLocalToast("success", "已配对歌匣主机", nextSession.device_name);
        return true;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setPairError(msg);
        setStatus(sessionRef.current ? "reconnecting" : "unpaired");
        return false;
      }
    },
    [pushLocalToast],
  );

  const disconnectAndUnpair = useCallback(async () => {
    const cur = sessionRef.current;
    if (cur) {
      try {
        await fetch("/api/remote/self_disconnect", {
          method: "POST",
          headers: { "X-Canto-Token": cur.device_token },
        });
      } catch {
        // Still clear locally even if host is unreachable
      }
    }
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, "user_unpair");
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    saveStoredSession(null);
    sessionRef.current = null;
    setSession(null);
    setSnapshot(null);
    setRttMs(null);
    setRevokedNotice(null);
    setPairError(null);
    setStatus("unpaired");
  }, []);

  // Auto-consume `#pair=...` from QR scan landing URL once on boot
  useEffect(() => {
    const incomingCode = consumePairCodeFromUrl();
    if (incomingCode) {
      void pairWithCode(incomingCode);
    }
  }, [pairWithCode]);

  // Persistent authenticated WebSocket lifecycle + NTP clock sync + host recovery
  useEffect(() => {
    unmountedRef.current = false;

    if (!session) {
      if (wsRef.current) {
        try {
          wsRef.current.close(1000);
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      return;
    }

    const token = session.device_token;

    const cleanupTimers = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (syncIntervalRef.current !== null) {
        window.clearInterval(syncIntervalRef.current);
        syncIntervalRef.current = null;
      }
      for (const t of burstTimersRef.current) {
        window.clearTimeout(t);
      }
      burstTimersRef.current = [];
    };

    const probeAlternateHosts = async () => {
      const cur = sessionRef.current;
      if (!cur) return;
      const currentHost = window.location.hostname;
      const candidates = [
        cur.mdns_host,
        ...cur.lan_ips,
      ].filter((h): h is string => Boolean(h && h !== currentHost));

      for (const host of candidates) {
        const origin = `${window.location.protocol}//${host}:${cur.port}`;
        try {
          const ctrl = new AbortController();
          const t = window.setTimeout(() => ctrl.abort(), 1600);
          const res = await fetch(`${origin}/api/remote/discover`, {
            signal: ctrl.signal,
            mode: "cors",
          });
          window.clearTimeout(t);
          if (res.ok) {
            const info = (await res.json()) as RemoteDiscoverInfo;
            if (info?.app) {
              window.location.href = `${origin}/remote.html`;
              return;
            }
          }
        } catch {
          // try next candidate
        }
      }
    };

    const connect = () => {
      if (unmountedRef.current || !sessionRef.current) return;
      cleanupTimers();

      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
      }

      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${proto}//${window.location.host}/ws/control?token=${encodeURIComponent(token)}`;
      setStatus((prev) => (prev === "connected" ? "reconnecting" : "connecting"));

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || unmountedRef.current) return;
        failCountRef.current = 0;
        setStatus("connected");
        triggerSyncBurst();
        syncIntervalRef.current = window.setInterval(() => {
          triggerSyncBurst();
        }, 15000);
      };

      ws.onmessage = (evt) => {
        if (wsRef.current !== ws || unmountedRef.current) return;
        try {
          const parsed = JSON.parse(String(evt.data)) as
            | EngineEvent
            | { event: "sync_pong"; data: SyncPongData };

          if (parsed.event === "sync_pong") {
            const nowMs = Date.now();
            const d = parsed.data;
            const rtt = Math.max(0, nowMs - d.client_ms);
            const sampleOffset = d.server_ms - (d.client_ms + rtt / 2);
            const best = bestBurstRef.current;

            // Keep the lowest-RTT sample within each 3-ping burst
            if (!best || rtt <= best.rtt) {
              bestBurstRef.current = { rtt, offset: sampleOffset };
              setRttMs(Math.round(rtt));

              // NTP outlier guard: once we have a low-RTT calibration, NEVER let a congested
              // Wi-Fi spike (>250ms) poison the teleprompter wall-clock offset!
              const prevCal = calibratedOffsetRef.current;
              if (prevCal === null || rtt <= 250) {
                const blended =
                  prevCal === null || Math.abs(sampleOffset - prevCal) > 1500
                    ? sampleOffset
                    : prevCal * 0.75 + sampleOffset * 0.25;
                calibratedOffsetRef.current = blended;
                setServerClockOffsetMs(blended);
              }
            }
            return;
          }

          if (parsed.event === "toast") {
            setToast(parsed.data);
            if (toastTimerRef.current !== null) {
              window.clearTimeout(toastTimerRef.current);
            }
            toastTimerRef.current = window.setTimeout(() => {
              setToast((cur) => (cur?.id === parsed.data.id ? null : cur));
            }, 3200);
            return;
          }

          setSnapshot((prev) => applyEngineEvent(prev, parsed));
        } catch {
          // ignore malformed WS frames
        }
      };

      ws.onclose = (ev) => {
        if (wsRef.current !== ws || unmountedRef.current) return;
        cleanupTimers();

        if (ev.code === 4001 || ev.reason === "device_revoked") {
          clearSessionRevoked();
          return;
        }
        if (ev.code === 1000 && ev.reason === "user_unpair") {
          return;
        }

        failCountRef.current += 1;
        setStatus("reconnecting");

        if (failCountRef.current === 4) {
          void probeAlternateHosts();
        }
        const delayMs = Math.min(4500, 650 * Math.pow(1.45, Math.min(failCountRef.current, 6)));
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        // onclose handles backoff & revocation
      };
    };

    connect();

    const handleResume = () => {
      if (unmountedRef.current || !sessionRef.current) return;
      if (document.visibilityState === "hidden") return;
      const cur = wsRef.current;
      if (!cur || cur.readyState === WebSocket.CLOSED || cur.readyState === WebSocket.CLOSING) {
        connect();
      } else if (cur.readyState === WebSocket.OPEN) {
        triggerSyncBurst();
        void refreshSnapshot();
      }
    };

    window.addEventListener("online", handleResume);
    window.addEventListener("pageshow", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      unmountedRef.current = true;
      cleanupTimers();
      window.removeEventListener("online", handleResume);
      window.removeEventListener("pageshow", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.close(1000);
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [session, clearSessionRevoked, triggerSyncBurst, refreshSnapshot]);

  return {
    session,
    status,
    snapshot,
    pairError,
    revokedNotice,
    toast,
    rttMs,
    serverClockOffsetMs,
    sendCmd,
    remoteFetch,
    refreshSnapshot,
    patchSnapshot,
    pairWithCode,
    disconnectAndUnpair,
    triggerSyncBurst,
    pushLocalToast,
  };
}
