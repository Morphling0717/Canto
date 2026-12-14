import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  EngineEvent,
  LyricContext,
  LyricLine,
  PairExchangeResult,
  PlayerStatus,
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

/** High-frequency playback telemetry delivered outside React root state so 4Hz ticks never re-render tabs. */
export interface RemoteClockTick {
  trackKey: string | null;
  isExternal: boolean;
  status: PlayerStatus;
  positionSecs: number;
  positionAtMs: number;
  durationSecs: number;
  playbackRate: number;
  lyricNow: LyricContext | null;
  lyricTrans: LyricLine | null;
  lyricRoma: LyricLine | null;
}

export interface RemoteClockFeed {
  getLatest: () => RemoteClockTick | null;
  subscribe: (listener: (tick: RemoteClockTick) => void) => () => void;
}

export interface RemoteDiagEntry {
  t: number;
  tag: string;
  msg: string;
}

export interface RemoteDiagSnapshot {
  wsStatus: RemoteConnectionStatus;
  rttMs: number | null;
  clockOffsetMs: number;
  wsSeq: number;
  lastEnqueueMs: number | null;
  entries: RemoteDiagEntry[];
}

/**
 * Append lightweight CDN resize parameters for known music CDNs (NetEase / QQ / Bilibili)
 * so mobile thumbnails never download multi-megabyte 1400x1400 raw covers that starve HTTP/1.1 sockets.
 */
export function optimizeCoverCdnUrl(normalizedUrl: string, size = 500): string {
  try {
    const parsed = new URL(normalizedUrl);
    const host = parsed.hostname.toLowerCase();
    // NetEase Music (`p1..p4.music.126.net`): supports `?param=WxH`
    if (host.endsWith(".music.126.net") && !parsed.searchParams.has("param")) {
      parsed.searchParams.set("param", `${size}y${size}`);
      return parsed.toString();
    }
    // QQ Music (`y.qq.com` / `y.gtimg.cn`): route `y.qq.com/music/photo_new/...` to Tencent's static
    // `y.gtimg.cn` CDN (9x faster, eliminates 4s connect-timeout 502s) and downscale list thumbs to 300px.
    if (host === "y.qq.com" || host.endsWith(".gtimg.cn")) {
      let changed = false;
      if (host === "y.qq.com" && parsed.pathname.startsWith("/music/photo_new/")) {
        parsed.hostname = "y.gtimg.cn";
        changed = true;
      }
      if (size <= 300 && /T002R(500x500|800x800)/i.test(parsed.pathname)) {
        parsed.pathname = parsed.pathname.replace(/T002R(500x500|800x800)/i, "T002R300x300");
        changed = true;
      }
      if (changed) {
        return parsed.toString();
      }
    }
    // Bilibili (`*.hdslb.com`): supports `@Ww_Hh_1c.webp` suffix when no `@` already present
    if (
      host.endsWith(".hdslb.com") &&
      !parsed.pathname.includes("@") &&
      /\.(jpe?g|png|webp)$/i.test(parsed.pathname)
    ) {
      parsed.pathname = `${parsed.pathname}@${size}w_${size}h_1c.webp`;
      return parsed.toString();
    }
  } catch {
    // keep original URL on parse failure
  }
  return normalizedUrl;
}

/**
 * Resolve any cover URL for Mobile PWA safely:
 * - Preserves relative `/...`, `data:`, `blob:` URLs.
 * - Rewrites loopback/local `/api/capture/cover/...` (GSMTC embedded thumbnails) directly to
 *   same-origin `/api/capture/cover/...` so `/proxy/image`'s SSRF guard NEVER blocks them with HTTP 400!
 * - Normalizes protocol-relative `//...` URLs to `https://...`, applies CDN thumbnail sizing,
 *   and routes remote HTTP(S) through `/proxy/image`.
 */
export function resolveRemoteCoverUrl(rawUrl?: string | null, thumbSize = 500): string {
  const raw = (rawUrl || "").trim();
  if (!raw) return "";
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    return raw;
  }
  if (raw.startsWith("data:") || raw.startsWith("blob:")) {
    return raw;
  }
  const normalized = raw.startsWith("//") ? `https:${raw}` : raw;
  if (/^https?:\/\//i.test(normalized)) {
    try {
      const parsed = new URL(normalized);
      if (parsed.pathname.startsWith("/api/capture/cover/")) {
        const h = parsed.hostname.toLowerCase();
        if (
          h === "127.0.0.1" ||
          h === "localhost" ||
          (typeof window !== "undefined" && window.location.hostname === parsed.hostname)
        ) {
          return `${parsed.pathname}${parsed.search}`;
        }
      }
    } catch {
      // fall through to proxy
    }
    const sized = optimizeCoverCdnUrl(normalized, thumbSize);
    return `/proxy/image?url=${encodeURIComponent(sized)}`;
  }
  return normalized;
}

function extractClockFromSnapshot(snap: StageSnapshot | null): RemoteClockTick | null {
  if (!snap) return null;
  const stage = snap.stage_output ?? null;
  const np = snap.now_playing ?? null;
  const isExternal = Boolean(stage && stage.source !== "internal");
  if (isExternal && stage) {
    return {
      trackKey: `ext:${stage.source_id}:${stage.track_key}`,
      isExternal: true,
      status: stage.status,
      positionSecs: stage.position_secs ?? 0,
      positionAtMs: stage.position_at_ms ?? Date.now(),
      durationSecs: stage.duration_secs ?? 0,
      playbackRate: stage.playback_rate ?? 1.0,
      lyricNow: stage.lyric_now ?? null,
      lyricTrans: stage.lyric_trans ?? null,
      lyricRoma: stage.lyric_roma ?? null,
    };
  }
  return {
    trackKey: np?.item.id ?? null,
    isExternal: false,
    status: snap.status,
    positionSecs: np?.position_secs ?? 0,
    positionAtMs: np?.position_at_ms ?? Date.now(),
    durationSecs: np?.duration_secs ?? np?.item.media.duration_secs ?? 0,
    playbackRate:
      np?.effective_mode === "video_stage" ? snap.config.video_playback_rate ?? 1.0 : 1.0,
    lyricNow: np?.lyric_now ?? null,
    lyricTrans: np?.lyric_trans ?? null,
    lyricRoma: np?.lyric_roma ?? null,
  };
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

function encodeSessionForHandoff(session: StoredRemoteSession): string | null {
  try {
    const json = JSON.stringify(session);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  } catch {
    return null;
  }
}

function consumeResumeSessionFromUrl(): StoredRemoteSession | null {
  try {
    const hash = window.location.hash || "";
    const match = hash.match(/resume=([A-Za-z0-9_-]+)/);
    if (!match?.[1]) return null;

    // Immediately scrub session handoff token from URL & history
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, "", cleanUrl);

    const b64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<StoredRemoteSession>;
    if (!parsed.device_token || !parsed.device_id) return null;
    const restored: StoredRemoteSession = {
      device_id: parsed.device_id,
      device_token: parsed.device_token,
      device_name: parsed.device_name || "无线遥控终端",
      platform: parsed.platform || "other",
      mdns_host: parsed.mdns_host || "canto.local",
      lan_ips: Array.isArray(parsed.lan_ips) ? parsed.lan_ips : [],
      port: Number(parsed.port) || Number(window.location.port) || 29580,
    };
    saveStoredSession(restored);
    return restored;
  } catch {
    return null;
  }
}

function loadInitialSession(): StoredRemoteSession | null {
  return consumeResumeSessionFromUrl() ?? loadStoredSession();
}

export function useRemoteSession() {
  const [session, setSession] = useState<StoredRemoteSession | null>(() => loadInitialSession());
  const [status, setStatus] = useState<RemoteConnectionStatus>(() =>
    session ? "connecting" : "unpaired",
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
  const pongWatchdogRef = useRef<number | null>(null);
  const burstTimersRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);
  const bestBurstRef = useRef<{ rtt: number; offset: number } | null>(null);
  const burstRepliesRef = useRef(0);
  const quickRecalTimerRef = useRef<number | null>(null);
  const calibratedOffsetRef = useRef<number | null>(null);
  const calibratedRttRef = useRef<number | null>(null);
  const failCountRef = useRef(0);
  const sessionRef = useRef<StoredRemoteSession | null>(session);
  const snapshotRef = useRef<StageSnapshot | null>(snapshot);
  const statusRef = useRef<RemoteConnectionStatus>(status);
  const rttRef = useRef<number | null>(rttMs);
  const unmountedRef = useRef(false);

  // Monotonic WS event sequence prevents stale HTTP snapshots from clobbering newer WS state
  const wsEventSeqRef = useRef(0);
  const lastSelfHealAtRef = useRef(0);
  const lastEnqueueMsRef = useRef<number | null>(null);

  // Zero-re-render high-frequency clock bus for 01 Stage / Mini Tape Strip / Teleprompter
  const clockLatestRef = useRef<RemoteClockTick | null>(null);
  const clockListenersRef = useRef<Set<(tick: RemoteClockTick) => void>>(new Set());

  // Lightweight 30-entry diagnostic ring buffer (zero overhead unless opened)
  const diagEntriesRef = useRef<RemoteDiagEntry[]>([]);

  sessionRef.current = session;
  snapshotRef.current = snapshot;
  statusRef.current = status;
  rttRef.current = rttMs;

  const logDiag = useCallback((tag: string, msg: string) => {
    const arr = diagEntriesRef.current;
    arr.push({ t: Date.now(), tag, msg });
    if (arr.length > 36) {
      arr.splice(0, arr.length - 36);
    }
  }, []);

  const emitClock = useCallback((tick: RemoteClockTick | null) => {
    clockLatestRef.current = tick;
    if (!tick) return;
    clockListenersRef.current.forEach((fn) => {
      try {
        fn(tick);
      } catch {
        // isolate subscriber errors
      }
    });
  }, []);

  const clockFeed = useMemo<RemoteClockFeed>(
    () => ({
      getLatest: () => clockLatestRef.current,
      subscribe: (listener) => {
        clockListenersRef.current.add(listener);
        if (clockLatestRef.current) {
          listener(clockLatestRef.current);
        }
        return () => {
          clockListenersRef.current.delete(listener);
        };
      },
    }),
    [],
  );

  const isWsOpen = useCallback((): boolean => {
    return wsRef.current?.readyState === WebSocket.OPEN;
  }, []);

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

  const clearSessionRevoked = useCallback(
    (reason?: string) => {
      saveStoredSession(null);
      sessionRef.current = null;
      snapshotRef.current = null;
      clockLatestRef.current = null;
      setSession(null);
      setSnapshot(null);
      setRttMs(null);
      setStatus("revoked");
      setRevokedNotice(
        reason || "该终端已被主机移除信任授权，请重新扫描桌面端「手机无线遥控」二维码配对。",
      );
      logDiag("auth", "device revoked");
    },
    [logDiag],
  );

  const refreshSnapshot = useCallback(
    async (force = false) => {
      const seqBefore = wsEventSeqRef.current;
      try {
        const res = await fetch("/api/snapshot?slim=1", { cache: "no-store" });
        if (!res.ok) return;
        const fresh = (await res.json()) as StageSnapshot;
        if (unmountedRef.current) return;
        // Guard: NEVER let a slow in-flight HTTP snapshot overwrite newer live WS state!
        if (!force && wsEventSeqRef.current !== seqBefore) {
          logDiag("snap", `dropped stale HTTP snapshot (seq ${seqBefore} -> ${wsEventSeqRef.current})`);
          return;
        }
        snapshotRef.current = fresh;
        setSnapshot(fresh);
        emitClock(extractClockFromSnapshot(fresh));
      } catch {
        // ignore transient network errors; WS reconnect will resync
      }
    },
    [emitClock, logDiag],
  );

  const patchSnapshot = useCallback(
    (updater: (prev: StageSnapshot) => StageSnapshot) => {
      setSnapshot((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        snapshotRef.current = next;
        return next;
      });
    },
    [],
  );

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

  const clearPongWatchdog = useCallback(() => {
    if (pongWatchdogRef.current !== null) {
      window.clearTimeout(pongWatchdogRef.current);
      pongWatchdogRef.current = null;
    }
  }, []);

  const triggerSyncBurst = useCallback(() => {
    for (const t of burstTimersRef.current) {
      window.clearTimeout(t);
    }
    burstTimersRef.current = [];
    bestBurstRef.current = null;
    burstRepliesRef.current = 0;
    if (quickRecalTimerRef.current !== null) {
      window.clearTimeout(quickRecalTimerRef.current);
      quickRecalTimerRef.current = null;
    }

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }

    // Arm 3.5s zombie-socket watchdog: if zero inbound frames arrive after ping, force reconnect!
    if (pongWatchdogRef.current === null) {
      pongWatchdogRef.current = window.setTimeout(() => {
        pongWatchdogRef.current = null;
        const curWs = wsRef.current;
        if (curWs && curWs.readyState === WebSocket.OPEN) {
          logDiag("ws", "3.5s sync_pong watchdog timeout -> forcing reconnect");
          try {
            curWs.close(4008, "sync_watchdog_timeout");
          } catch {
            // ignore
          }
        }
      }, 3500);
    }

    // 3-sample NTP-style burst over 500ms; lowest RTT wins clock offset
    [0, 180, 420].forEach((delay) => {
      const id = window.setTimeout(() => {
        sendCmd({ cmd: "sync_ping", client_ms: Date.now() });
      }, delay);
      burstTimersRef.current.push(id);
    });
  }, [sendCmd, logDiag]);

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
      const started = performance.now();
      const res = await fetch(path, {
        ...init,
        headers,
        priority: "high",
      } as RequestInit);
      const elapsed = Math.round(performance.now() - started);
      if (path.includes("/queue/enqueue") || path.includes("/play_item")) {
        lastEnqueueMsRef.current = elapsed;
        logDiag("http", `${path} -> ${res.status} (${elapsed}ms)`);
      }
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
        logDiag("http-err", `${path} ${res.status}: ${msg}`);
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
    [clearSessionRevoked, logDiag],
  );

  const getDiagnostics = useCallback(
    (): RemoteDiagSnapshot => ({
      wsStatus: statusRef.current,
      rttMs: rttRef.current,
      clockOffsetMs: Math.round(calibratedOffsetRef.current ?? 0),
      wsSeq: wsEventSeqRef.current,
      lastEnqueueMs: lastEnqueueMsRef.current,
      entries: [...diagEntriesRef.current],
    }),
    [],
  );

  const uploadDiagnostics = useCallback(
    async (extra?: Record<string, unknown>): Promise<boolean> => {
      try {
        const snap = snapshotRef.current;
        const clk = clockLatestRef.current;
        await remoteFetch("/api/remote/diag", {
          method: "POST",
          body: JSON.stringify({
            ua: navigator.userAgent,
            viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio || 1}`,
            diag: getDiagnostics(),
            state: {
              status: snap?.status ?? null,
              track: snap?.now_playing?.item.media.title ?? null,
              hasLyrics: (snap?.now_playing?.lyrics?.length ?? 0) > 0,
              clockPos: clk?.positionSecs ?? null,
              clockStatus: clk?.status ?? null,
            },
            ...extra,
          }),
        });
        return true;
      } catch {
        return false;
      }
    },
    [getDiagnostics, remoteFetch],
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
    snapshotRef.current = null;
    clockLatestRef.current = null;
    setSession(null);
    setSnapshot(null);
    setRttMs(null);
    setRevokedNotice(null);
    setPairError(null);
    setStatus("unpaired");
  }, []);

  // Capture uncaught runtime errors into diagnostic ring buffer
  useEffect(() => {
    const onErr = (ev: ErrorEvent) => {
      logDiag("js-err", `${ev.message || "error"} @${ev.lineno ?? 0}`);
    };
    const onRej = (ev: PromiseRejectionEvent) => {
      const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason ?? "rejected");
      logDiag("promise-err", msg.slice(0, 120));
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, [logDiag]);

  // Auto-consume `#pair=...` from QR scan landing URL once on boot
  useEffect(() => {
    const incomingCode = consumePairCodeFromUrl();
    if (incomingCode) {
      void pairWithCode(incomingCode);
    }
  }, [pairWithCode]);

  // Persistent authenticated WebSocket lifecycle + NTP clock sync + watchdog + host recovery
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
      clearPongWatchdog();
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
      if (quickRecalTimerRef.current !== null) {
        window.clearTimeout(quickRecalTimerRef.current);
        quickRecalTimerRef.current = null;
      }
    };

    const probeAlternateHosts = async () => {
      const cur = sessionRef.current;
      if (!cur) return;
      const currentHost = window.location.hostname;
      const candidates = [cur.mdns_host, ...cur.lan_ips].filter(
        (h): h is string => Boolean(h && h !== currentHost),
      );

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
              const updatedSession: StoredRemoteSession = {
                ...cur,
                mdns_host: info.mdns_host || cur.mdns_host,
                lan_ips: Array.isArray(info.lan_ips) && info.lan_ips.length > 0 ? info.lan_ips : cur.lan_ips,
                port: info.port || cur.port,
              };
              const resume = encodeSessionForHandoff(updatedSession);
              window.location.href = resume
                ? `${origin}/remote.html#resume=${resume}`
                : `${origin}/remote.html`;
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
        logDiag("ws", "connected");
        triggerSyncBurst();
        syncIntervalRef.current = window.setInterval(() => {
          triggerSyncBurst();
        }, 12000);
      };

      ws.onmessage = (evt) => {
        if (wsRef.current !== ws || unmountedRef.current) return;
        // Any inbound frame proves socket liveness -> clear zombie watchdog immediately
        clearPongWatchdog();
        try {
          const parsed = JSON.parse(String(evt.data)) as
            | EngineEvent
            | { event: "sync_pong"; data: SyncPongData };

          if (parsed.event === "sync_pong") {
            const nowMs = Date.now();
            const d = parsed.data;
            const rtt = Math.max(0, nowMs - d.client_ms);
            const sampleOffset = d.server_ms - (d.client_ms + rtt / 2);
            burstRepliesRef.current += 1;
            const best = bestBurstRef.current;

            if (!best || rtt <= best.rtt) {
              bestBurstRef.current = { rtt, offset: sampleOffset };
              const shouldDisplayRtt =
                rtt <= 250 || rttRef.current === null || burstRepliesRef.current >= 3;
              if (shouldDisplayRtt) {
                setRttMs(Math.round(rtt));
              }

              // NTP outlier guard: never let a congested Wi-Fi spike (>250ms) poison clock offset.
              // If initial calibration was noisy (>150ms) and a clean sample (<=100ms) arrives, snap immediately.
              const prevCal = calibratedOffsetRef.current;
              const prevCalRtt = calibratedRttRef.current;
              if (prevCal === null) {
                calibratedOffsetRef.current = sampleOffset;
                calibratedRttRef.current = rtt;
                setServerClockOffsetMs(sampleOffset);
              } else if (rtt <= 250) {
                const snapClean =
                  (prevCalRtt !== null && prevCalRtt > 150 && rtt <= 100) ||
                  Math.abs(sampleOffset - prevCal) > 1500;
                const blended = snapClean
                  ? sampleOffset
                  : prevCal * 0.75 + sampleOffset * 0.25;
                calibratedOffsetRef.current = blended;
                calibratedRttRef.current = prevCalRtt === null ? rtt : Math.min(prevCalRtt, rtt);
                setServerClockOffsetMs(blended);
              }
            }

            // If all 3 samples in a burst still saw >180ms congestion (e.g. initial Wi-Fi wake),
            // schedule one quick 2.5s retry so RTT & clock offset settle without waiting 12s.
            if (
              burstRepliesRef.current >= 3 &&
              bestBurstRef.current &&
              bestBurstRef.current.rtt > 180
            ) {
              setRttMs(Math.round(bestBurstRef.current.rtt));
              if (quickRecalTimerRef.current === null) {
                quickRecalTimerRef.current = window.setTimeout(() => {
                  quickRecalTimerRef.current = null;
                  triggerSyncBurst();
                }, 2500);
              }
            }

            // Playback state self-heal: if server reports playing while local is stuck, or >2.8s drift
            const curClk = clockLatestRef.current;
            const localPlaying = curClk?.status === "playing";
            const statusMismatch = d.playing && !localPlaying;
            const posDrift =
              d.playing && localPlaying && curClk
                ? Math.abs(d.position_secs - curClk.positionSecs)
                : 0;
            if ((statusMismatch || posDrift > 2.8) && nowMs - lastSelfHealAtRef.current > 4000) {
              lastSelfHealAtRef.current = nowMs;
              logDiag(
                "self-heal",
                `sync_pong mismatch playing=${d.playing} local=${curClk?.status ?? "null"} drift=${posDrift.toFixed(1)}s`,
              );
              void refreshSnapshot(true);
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

          wsEventSeqRef.current += 1;
          const prevSnap = snapshotRef.current;

          // Hot-path optimization: route high-frequency 4Hz ticks through zero-re-render `clockFeed`
          // unless playback status or track duration actually transitioned!
          if (parsed.event === "progress_tick" && prevSnap && prevSnap.now_playing) {
            const nextSnap = applyEngineEvent(prevSnap, parsed);
            if (nextSnap) {
              const statusChanged = nextSnap.status !== prevSnap.status;
              const durChanged =
                Math.abs((nextSnap.now_playing?.duration_secs ?? 0) - prevSnap.now_playing.duration_secs) >
                0.5;
              snapshotRef.current = nextSnap;
              emitClock(extractClockFromSnapshot(nextSnap));
              if (statusChanged || durChanged) {
                logDiag("ws", `progress promoted status -> ${nextSnap.status}`);
                setSnapshot(nextSnap);
              }
            }
            return;
          }

          if (parsed.event === "stage_progress_tick" && prevSnap && prevSnap.stage_output) {
            const nextSnap = applyEngineEvent(prevSnap, parsed);
            if (nextSnap) {
              const statusChanged = nextSnap.stage_output?.status !== prevSnap.stage_output.status;
              const durChanged =
                Math.abs(
                  (nextSnap.stage_output?.duration_secs ?? 0) -
                    (prevSnap.stage_output.duration_secs ?? 0),
                ) > 0.5;
              snapshotRef.current = nextSnap;
              emitClock(extractClockFromSnapshot(nextSnap));
              if (statusChanged || durChanged) {
                setSnapshot(nextSnap);
              }
            }
            return;
          }

          const nextSnap = applyEngineEvent(prevSnap, parsed);
          if (nextSnap !== prevSnap) {
            snapshotRef.current = nextSnap;
            setSnapshot(nextSnap);
            if (
              parsed.event === "snapshot" ||
              parsed.event === "status_changed" ||
              parsed.event === "now_playing_changed" ||
              parsed.event === "stage_output_changed" ||
              parsed.event === "video_seek" ||
              parsed.event === "video_playback_rate_changed"
            ) {
              emitClock(extractClockFromSnapshot(nextSnap));
            }
          }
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
        logDiag("ws", `closed code=${ev.code} reason=${ev.reason || "-"}`);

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
  }, [session, clearSessionRevoked, clearPongWatchdog, triggerSyncBurst, refreshSnapshot, emitClock, logDiag]);

  return {
    session,
    status,
    snapshot,
    clockFeed,
    pairError,
    revokedNotice,
    toast,
    rttMs,
    serverClockOffsetMs,
    isWsOpen,
    sendCmd,
    remoteFetch,
    refreshSnapshot,
    patchSnapshot,
    pairWithCode,
    disconnectAndUnpair,
    triggerSyncBurst,
    pushLocalToast,
    logDiag,
    getDiagnostics,
    uploadDiagnostics,
  };
}
