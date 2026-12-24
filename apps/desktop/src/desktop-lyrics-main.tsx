import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  GripHorizontal,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { desktopLyricsApi } from "./api/desktopLyricsBridge";
import { isTauriRuntime } from "./utils/runtimeEnv";
import { applyEngineEvent } from "./utils/engineEvents";
import { useCoverColors } from "./utils/coverColor";
import { TeleprompterFxCanvas } from "./components/teleprompter/TeleprompterFxCanvas";
import { TeleprompterStage } from "./components/teleprompter/TeleprompterStage";
import { OverflowAutoScroller } from "./components/danmaku/platform/primitives/OverflowAutoScroller";
import { useTeleprompterSpectrum } from "./components/teleprompter/useTeleprompterSpectrum";
import {
  hexToRgba,
  loadTeleprompterPrefs,
  resolveTeleprompterPalette,
  saveTeleprompterPrefs,
  TELEPROMPTER_COLOR_MODES,
  TELEPROMPTER_PRESETS,
  type ActiveWordAnchor,
  type TeleprompterAlign,
  type TeleprompterFxLevel,
  type TeleprompterPrefs,
} from "./components/teleprompter/teleprompterTypes";
import {
  resolveLyricsWidget,
  stageOutputToNowPlaying,
  type DesktopLyricsStatus,
  type EngineEvent,
  type PlayerStatus,
  type StageSnapshot,
} from "./types";
import "./index.css";

function buildFontStack(fontFamily?: string): string | undefined {
  const custom = (fontFamily || "").trim();
  if (!custom) return undefined;
  const escaped = custom.replace(/"/g, '\\"');
  return `"${escaped}", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif`;
}

class TeleprompterErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(err: unknown) {
    return { error: String(err) };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center rounded-2xl border border-rose-400/50 bg-[#0b0d13]/95 p-4 text-center text-xs text-rose-200">
          <div className="font-semibold">歌匣 · 桌面提词台渲染异常</div>
          <div className="mt-1 max-w-full whitespace-normal break-words text-[11px] text-rose-300/80">
            {this.state.error}
          </div>
          <button
            onClick={() => desktopLyricsApi.toggleDesktopLyrics().catch(() => {})}
            className="mt-2 rounded-lg border border-white/20 bg-white/10 px-3 py-1 text-white hover:bg-white/20"
          >
            关闭提词台
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const DesktopLyricsApp: React.FC = () => {
  const [snapshot, setSnapshot] = useState<StageSnapshot | null>(null);
  const [serverPort, setServerPort] = useState<number>(29580);
  const [winState, setWinState] = useState<DesktopLyricsStatus>({
    visible: true,
    click_through: false,
  });
  const [prefs, setPrefs] = useState<TeleprompterPrefs>(loadTeleprompterPrefs);
  const [tuningOpen, setTuningOpen] = useState(false);

  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const stageContentRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const tuningBtnRef = useRef<HTMLButtonElement | null>(null);
  const hasWsSnapshotRef = useRef(false);
  const serverPortLockedRef = useRef(false);
  const [stageFitScale, setStageFitScale] = useState(1);

  const anchorRef = useRef<ActiveWordAnchor>({
    active: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    lineY: 0,
    lineLeft: 0,
    lineWidth: 0,
    progress: 0,
    wordSeq: 0,
    lineSeq: 0,
  });

  const updatePrefs = (patch: Partial<TeleprompterPrefs>) => {
    setPrefs((prev) => {
      const next: TeleprompterPrefs = {
        ...prev,
        ...patch,
        fontScale:
          patch.fontScale !== undefined
            ? Math.max(0.7, Math.min(1.8, Math.round(patch.fontScale * 100) / 100))
            : prev.fontScale,
        glassOpacity:
          patch.glassOpacity !== undefined
            ? Math.max(0.42, Math.min(0.95, Math.round(patch.glassOpacity * 100) / 100))
            : prev.glassOpacity,
      };
      saveTeleprompterPrefs(next);
      return next;
    });
  };

  // Close tuning popover automatically when window locks into click-through mode
  useEffect(() => {
    if (winState.click_through && tuningOpen) {
      setTuningOpen(false);
    }
  }, [winState.click_through, tuningOpen]);

  // Close tuning popover on click-outside or Escape key
  useEffect(() => {
    if (!tuningOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (tuningBtnRef.current?.contains(target)) return;
      setTuningOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTuningOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [tuningOpen]);

  // Layer 1: Hold a lightweight WebLock ONLY while visible so Windows Edge WebView2 never suspends
  // an active unfocused/click-through floating teleprompter, yet immediately releases the lock when
  // hidden so Chromium can suspend background timers and reclaim CPU/memory.
  useEffect(() => {
    if (!winState.visible) return;
    let released = false;
    let releaseLock: (() => void) | null = null;
    try {
      const locks = (
        navigator as Navigator & {
          locks?: { request: (name: string, cb: () => Promise<void>) => Promise<void> };
        }
      ).locks;
      if (locks && typeof locks.request === "function") {
        locks
          .request(
            "firefly-desktop-lyrics-keepalive",
            () =>
              new Promise<void>((resolve) => {
                if (released) {
                  resolve();
                } else {
                  releaseLock = resolve;
                }
              }),
          )
          .catch(() => {});
      }
    } catch {
      // ignore if WebLocks unavailable
    }
    return () => {
      released = true;
      if (releaseLock) {
        releaseLock();
        releaseLock = null;
      }
    };
  }, [winState.visible]);

  // Layer 2: Bootstrap initial snapshot & Tauri window click-through state
  useEffect(() => {
    let alive = true;

    const loadInitial = async () => {
      try {
        const snap = await desktopLyricsApi.getSnapshot();
        if (alive) {
          if (!hasWsSnapshotRef.current) {
            setSnapshot(snap);
          }
          if (!serverPortLockedRef.current && snap.config?.server_port) {
            serverPortLockedRef.current = true;
            setServerPort(snap.config.server_port);
          }
        }
      } catch {
        const fallbackOrigin =
          window.location.protocol === "http:" &&
          window.location.host &&
          !window.location.host.endsWith("tauri.localhost") &&
          !window.location.host.endsWith("localhost:1420")
            ? window.location.origin
            : "http://127.0.0.1:29580";
        try {
          const res = await fetch(`${fallbackOrigin}/api/snapshot`, { cache: "no-store" });
          if (res.ok) {
            const snap = (await res.json()) as StageSnapshot;
            if (alive) {
              if (!hasWsSnapshotRef.current) {
                setSnapshot(snap);
              }
              if (!serverPortLockedRef.current && snap.config?.server_port) {
                serverPortLockedRef.current = true;
                setServerPort(snap.config.server_port);
              }
            }
          }
        } catch {
          // ignore
        }
      }
    };

    loadInitial();
    desktopLyricsApi
      .getDesktopLyricsState()
      .then((st) => {
        if (alive) setWinState(st);
      })
      .catch(() => {});

    const unsubWin = desktopLyricsApi.subscribeDesktopLyricsState((st) => {
      setWinState(st);
    });

    const onVis = () => {
      if (document.visibilityState === "visible") {
        loadInitial();
      }
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      alive = false;
      unsubWin();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Layer 3: Subscribe directly to local Axum WebSocket `ws://127.0.0.1:{port}/ws`
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    const applyEvent = (ev: EngineEvent) => {
      if (
        ev.event === "danmaku_received" ||
        ev.event === "rooms_updated" ||
        ev.event === "room_status_changed" ||
        ev.event === "toast" ||
        ev.event === "update_checked" ||
        ev.event === "queue_updated"
      ) {
        return;
      }
      if (ev.event === "snapshot") {
        hasWsSnapshotRef.current = true;
        if (!serverPortLockedRef.current && ev.data.config?.server_port) {
          serverPortLockedRef.current = true;
          setServerPort(ev.data.config.server_port);
        }
      }
      setSnapshot((prev) => applyEngineEvent(prev, ev));
    };

    const wsUrl =
      !isTauriRuntime() &&
      window.location.protocol.startsWith("http") &&
      window.location.host &&
      !window.location.host.endsWith("localhost:1420") &&
      !window.location.host.endsWith("tauri.localhost")
        ? `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`
        : `ws://127.0.0.1:${serverPort}/ws`;

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        retryTimer = window.setTimeout(connect, 1500);
        return;
      }
      ws.onmessage = (msg) => {
        try {
          applyEvent(JSON.parse(msg.data) as EngineEvent);
        } catch {
          // ignore malformed payload
        }
      };
      ws.onclose = () => {
        hasWsSnapshotRef.current = false;
        if (!closed) {
          retryTimer = window.setTimeout(connect, 1500);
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
    };
  }, [serverPort]);

  const startDrag = (e: React.MouseEvent) => {
    if (winState.click_through) return;
    if (e.button !== 0) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest('button, input, select, [data-no-drag="true"]')) return;
    if (isTauriRuntime()) {
      getCurrentWindow()
        .startDragging()
        .catch(() => {});
    }
  };

  const adjustOffset = (deltaMs: number | null) => {
    const cur = snapshot?.config.lyric_offset_ms ?? 0;
    const next = deltaMs === null ? 0 : Math.max(-2000, Math.min(2000, cur + deltaMs));
    setSnapshot((prev) =>
      prev ? { ...prev, config: { ...prev.config, lyric_offset_ms: next } } : prev,
    );
    desktopLyricsApi.setLyricOffsetMs(next).catch(() => {});
  };

  const obsLyricsCfg = useMemo(
    () =>
      snapshot?.config.overlay
        ? resolveLyricsWidget(snapshot.config.overlay)
        : resolveLyricsWidget({
            theme: "firefly",
            opacity: 0.95,
            scale: 1,
            corner_radius: 18,
            accent_color: "#f5b95f",
            show_lyrics: true,
            show_translation: true,
            show_queue: true,
            max_visible_queue: 5,
            show_requester: true,
            video_layout: "card",
          }),
    [snapshot?.config.overlay],
  );

  const externalActiveView =
    snapshot?.stage_output && snapshot.stage_output.source !== "internal"
      ? snapshot.stage_output
      : null;

  const activeNp = useMemo(
    () =>
      externalActiveView ? stageOutputToNowPlaying(externalActiveView) : snapshot?.now_playing ?? null,
    [externalActiveView, snapshot?.now_playing],
  );

  const activeStatus: PlayerStatus = externalActiveView
    ? externalActiveView.status
    : snapshot?.status ?? "idle";

  const activeRate = externalActiveView
    ? externalActiveView.playback_rate ?? 1
    : snapshot?.now_playing?.effective_mode === "video_stage"
    ? snapshot.config.video_playback_rate ?? 1
    : 1;

  // Live album cover adaptive palette + luminance lifting
  const coverPalette = useCoverColors(
    activeNp?.item.media.cover.url,
    prefs.colorMode === "cover",
    serverPort,
  );

  const palette = useMemo(
    () =>
      resolveTeleprompterPalette(
        prefs.preset,
        prefs.colorMode,
        coverPalette,
        obsLyricsCfg.accent_color || "#f5b95f",
      ),
    [prefs.preset, prefs.colorMode, coverPalette, obsLyricsCfg.accent_color],
  );

  // Zero-rerender 60fps Rust FFT audio telemetry (disabled automatically when hidden, `studio`, or `fxLevel=off`)
  const spectrumEnabled =
    winState.visible &&
    activeStatus === "playing" &&
    prefs.preset !== "studio" &&
    prefs.fxLevel !== "off";
  const audioRef = useTeleprompterSpectrum(spectrumEnabled, serverPort);

  const lyricCapability = useMemo(() => {
    const np = activeNp;
    if (!np) return { label: "待命中", hasLyrics: false, hasWords: false };
    const primary = (np.lyrics ?? []).find(
      (t) => t.lang !== "trans" && t.lang !== "roma" && t.lines.length > 0,
    );
    if (!primary) {
      return { label: "无歌词", hasLyrics: false, hasWords: false };
    }
    const hasWords = primary.lines.some((l) => (l.words?.length ?? 0) > 0);
    return {
      label: hasWords ? "逐字" : "逐行",
      hasLyrics: true,
      hasWords,
    };
  }, [activeNp]);

  const offsetMs = snapshot?.config.lyric_offset_ms ?? 0;
  const pitchSemitones = snapshot?.pitch_semitones ?? 0;
  const pitchCap = snapshot?.pitch_capability ?? { status: "supported" as const };
  const pitchSupported = pitchCap.status === "supported";
  const pitchReason = pitchCap.status === "unsupported" ? pitchCap.reason : undefined;
  const locked = winState.click_through;
  const np = activeNp;
  const activePresetMeta =
    TELEPROMPTER_PRESETS.find((p) => p.id === prefs.preset) ?? TELEPROMPTER_PRESETS[0];

  // Auto-fit lyric stage inside available space so shrinking the window NEVER clips text
  useLayoutEffect(() => {
    const box = stageBoxRef.current;
    const content = stageContentRef.current;
    if (!box || !content) return;

    const recompute = () => {
      const boxW = box.clientWidth;
      const boxH = box.clientHeight;
      const contentW = content.scrollWidth || content.offsetWidth;
      const contentH = content.offsetHeight;
      if (boxW <= 0 || boxH <= 0 || contentH <= 0) return;
      const fitW = contentW > boxW ? boxW / contentW : 1;
      const fitH = contentH > boxH ? boxH / contentH : 1;
      const next = Math.max(0.24, Math.min(1, fitW, fitH));
      const rounded = Math.round(next * 100) / 100;
      setStageFitScale((prev) => (Math.abs(prev - rounded) > 0.015 ? rounded : prev));
    };

    recompute();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(recompute);
    ro.observe(box);
    ro.observe(content);
    return () => ro.disconnect();
  }, [
    np?.item.id,
    np?.lyric_now?.now.text,
    prefs.fontScale,
    prefs.preset,
    prefs.nextLines,
    prefs.showPrev,
    prefs.showRoma,
    prefs.showTranslation,
    prefs.showFurigana,
    prefs.align,
  ]);

  return (
    <div
      onMouseDown={startDrag}
      className={`relative flex h-screen w-screen flex-col overflow-hidden px-3 py-2 [@media(max-height:175px)]:py-1 transition-[background-color,border-color,box-shadow] duration-250 ${
        locked ? "bg-transparent border border-transparent shadow-none" : "cursor-move rounded-[20px] border"
      }`}
      style={
        locked
          ? undefined
          : {
              backgroundColor: `rgba(10, 12, 18, ${prefs.glassOpacity})`,
              borderColor: hexToRgba(palette.primary, 0.28),
              boxShadow: `0 18px 48px rgba(0, 0, 0, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.08)`,
              backdropFilter: "blur(14px)",
            }
      }
    >
      {/* Layer A: Full-window DPR-crisp transparent Canvas 2D Acoustic & Particle FX (unmounted when hidden -> 0 rAF) */}
      {winState.visible && (
        <TeleprompterFxCanvas
          preset={prefs.preset}
          fxLevel={prefs.fxLevel}
          palette={palette}
          isPlaying={activeStatus === "playing"}
          audioRef={audioRef}
          anchorRef={anchorRef}
        />
      )}

      {/* Layer B: Canto Anodized Floating Micro-Console (opacity-0 when locked -> ZERO layout shift!) */}
      <div
        aria-hidden={locked}
        className={`relative z-20 flex shrink-0 items-center justify-between gap-1.5 rounded-full border border-white/12 bg-[#0b0d14]/88 px-2.5 py-1 text-[11px] text-slate-200 shadow-[0_6px_22px_rgba(0,0,0,0.45)] transition-opacity duration-200 ${
          locked ? "pointer-events-none select-none opacity-0" : "opacity-100"
        }`}
      >
        {/* Left: Drag Handle + Track / Source Identity */}
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className="inline-flex shrink-0 cursor-move items-center gap-1.5 font-medium"
            style={{ color: palette.primary }}
            title="按住空白区域拖拽提词台，拖边角缩放；点击「锁定穿透」后隐去窗框且鼠标穿透"
          >
            <GripHorizontal className="h-3.5 w-3.5 opacity-85" />
            <OverflowAutoScroller axis="x" className="hidden max-w-[160px] text-[11px] font-semibold tracking-wide xl:block">
              <span>{np ? np.item.media.title : "歌匣提词台"}</span>
            </OverflowAutoScroller>
          </span>

          {externalActiveView && (
            <span
              className="hidden shrink-0 whitespace-nowrap rounded-full border px-1.5 py-[1px] text-[9.5px] font-semibold sm:inline-flex"
              style={{
                borderColor: hexToRgba(palette.primary, 0.42),
                backgroundColor: hexToRgba(palette.primary, 0.14),
                color: palette.primary,
              }}
            >
              {externalActiveView.source_label}
              {externalActiveView.routing_state.state === "holding"
                ? ` · ${Math.max(1, Math.ceil(externalActiveView.routing_state.remaining_ms / 1000))}s`
                : ""}
            </span>
          )}
        </div>

        {/* Center: 5 Signature Kinetic Preset Switcher */}
        <div
          data-no-drag="true"
          className="flex shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.04] p-0.5"
          role="tablist"
          aria-label="提词声景特效预设"
        >
          {TELEPROMPTER_PRESETS.map((item) => {
            const active = prefs.preset === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                aria-selected={active}
                onClick={() => updatePrefs({ preset: item.id })}
                title={`${item.name} — ${item.desc}`}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-[2px] text-[10.5px] font-medium transition-all duration-150 ${
                  active
                    ? "text-white shadow-sm"
                    : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-200"
                }`}
                style={
                  active
                    ? {
                        backgroundColor: hexToRgba(palette.primary, 0.22),
                        boxShadow: `inset 0 0 0 1px ${hexToRgba(palette.primary, 0.55)}`,
                      }
                    : undefined
                }
              >
                <span
                  className="h-1.5 w-1.5 rounded-full transition-transform duration-150"
                  style={{
                    backgroundColor: active ? palette.primary : item.dot,
                    opacity: active ? 1 : 0.45,
                    boxShadow: active ? `0 0 7px ${palette.primary}` : undefined,
                  }}
                />
                <span>{item.shortName}</span>
              </button>
            );
          })}
        </div>

        {/* Right: Quick Singer Controls + Fine-Tune Gear + Click-Through Lock + Close */}
        <div data-no-drag="true" className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <button
            onClick={() =>
              updatePrefs({
                nextLines: prefs.nextLines === 2 ? 1 : prefs.nextLines === 1 ? 0 : 2,
              })
            }
            className={`whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
              prefs.nextLines > 0
                ? "border-emerald-400/40 bg-emerald-500/18 text-emerald-100 hover:bg-emerald-500/28"
                : "border-white/12 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white"
            }`}
            title="独立控制提词台「下一句」预览行数（2句 / 1句 / 关；不受 OBS 设置影响）"
          >
            {prefs.nextLines === 2 ? "下句×2" : prefs.nextLines === 1 ? "下句×1" : "下句关"}
          </button>

          <button
            onClick={() => updatePrefs({ showTranslation: !prefs.showTranslation })}
            className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
              prefs.showTranslation
                ? "border-amber-300/38 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25"
                : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white"
            }`}
            title="显示 / 隐藏双语翻译"
          >
            译
          </button>

          <button
            onClick={() => updatePrefs({ showRoma: !prefs.showRoma })}
            className={`hidden rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors sm:inline-flex ${
              prefs.showRoma
                ? "border-amber-300/38 bg-amber-400/15 text-amber-100 hover:bg-amber-400/25"
                : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white"
            }`}
            title="显示 / 隐藏罗马音 / 音译"
          >
            音
          </button>

          <span className="mx-0.5 hidden h-3 w-px bg-white/12 md:inline-block" />

          {/* Compact Real-Time Key Shift Pill for Singers */}
          <div
            className={`hidden items-center rounded-full border px-0.5 sm:inline-flex ${
              !pitchSupported
                ? "border-white/10 bg-white/[0.03] opacity-40"
                : pitchSemitones !== 0
                ? "border-amber-300/45 bg-amber-400/15 text-amber-100"
                : "border-white/10 bg-white/[0.04] text-slate-300"
            }`}
            title={pitchReason || "本首实时升降调（点击中央复位原调，切歌自动归零）"}
          >
            <button
              type="button"
              disabled={!pitchSupported || pitchSemitones <= -6}
              onClick={() => desktopLyricsApi.adjustPitch(-1).catch(() => {})}
              className="rounded-full px-1 py-0.5 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              title="降半音"
            >
              <Minus className="h-2.5 w-2.5" />
            </button>
            <button
              type="button"
              disabled={!pitchSupported || pitchSemitones === 0}
              onClick={() => desktopLyricsApi.resetPitch().catch(() => {})}
              className="canto-mono px-1 py-0.5 text-[10px] font-semibold"
              style={{ color: pitchSemitones !== 0 ? palette.primary : undefined }}
              title="恢复原调 (0 Key)"
            >
              {pitchSemitones === 0
                ? "原调"
                : pitchSemitones > 0
                ? `+${pitchSemitones}K`
                : `${pitchSemitones}K`}
            </button>
            <button
              type="button"
              disabled={!pitchSupported || pitchSemitones >= 6}
              onClick={() => desktopLyricsApi.adjustPitch(1).catch(() => {})}
              className="rounded-full px-1 py-0.5 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
              title="升半音"
            >
              <Plus className="h-2.5 w-2.5" />
            </button>
          </div>

          <div className="hidden items-center md:inline-flex">
            <button
              onClick={() => adjustOffset(-100)}
              className="rounded-md px-1 py-0.5 text-slate-300 hover:bg-white/10 hover:text-white"
              title="歌词延后 100ms"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              onClick={() => adjustOffset(null)}
              className="canto-mono inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-[10px] hover:bg-white/10"
              style={{ color: palette.primary }}
              title="点击重置歌词提前量为 0ms"
            >
              {offsetMs >= 0 ? `+${offsetMs}` : offsetMs}ms
              {offsetMs !== 0 && <RotateCcw className="h-2.5 w-2.5 opacity-75" />}
            </button>
            <button
              onClick={() => adjustOffset(100)}
              className="rounded-md px-1 py-0.5 text-slate-300 hover:bg-white/10 hover:text-white"
              title="歌词提前 100ms"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          <button
            ref={tuningBtnRef}
            onClick={() => setTuningOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
              tuningOpen
                ? "border-white/35 bg-white/18 text-white"
                : "border-white/12 bg-white/5 text-slate-300 hover:bg-white/12 hover:text-white"
            }`}
            title="打开细调面板（字号 / 配色 / 特效强度 / 对齐 / 上句 / 假名 / 透明度）"
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span className="hidden lg:inline">细调</span>
          </button>

          <button
            onClick={() => {
              setTuningOpen(false);
              desktopLyricsApi.setDesktopLyricsClickThrough(true).catch(() => {});
            }}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-semibold transition-colors"
            style={{
              borderColor: hexToRgba(palette.primary, 0.48),
              backgroundColor: hexToRgba(palette.primary, 0.18),
              color: "#ffffff",
            }}
            title="锁定后隐去背景框并完全穿透鼠标点击（主控台或系统托盘右键可随时解锁）"
          >
            <Lock className="h-3 w-3" /> 锁定穿透
          </button>

          <button
            onClick={() => desktopLyricsApi.toggleDesktopLyrics().catch(() => {})}
            className="rounded-full p-1 text-slate-400 hover:bg-rose-500/25 hover:text-rose-200"
            title="隐藏桌面提词台"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Floating Fine-Tune Popover (does NOT shift stage layout!) */}
      {!locked && tuningOpen && (
        <div
          ref={popoverRef}
          data-no-drag="true"
          className="absolute right-3 top-11 z-40 max-h-[calc(100vh-54px)] w-[308px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-2xl border border-white/14 bg-[#0c0f17]/95 p-3 text-[11px] text-slate-200 shadow-[0_18px_46px_rgba(0,0,0,0.75)] backdrop-blur-xl"
        >
          <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <Sparkles className="h-3.5 w-3.5" style={{ color: palette.primary }} />
              <span>{activePresetMeta.name}</span>
            </div>
            <span className="canto-mono rounded bg-white/8 px-1.5 py-0.5 text-[9.5px] text-slate-300">
              {lyricCapability.label}
            </span>
          </div>

          <div className="flex flex-col gap-2.5">
            {/* Row 1: Font scale + Aux line switches */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">提词字号</span>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => updatePrefs({ fontScale: prefs.fontScale - 0.08 })}
                  className="rounded-md border border-white/12 bg-white/6 px-2 py-0.5 font-mono text-[10.5px] text-slate-200 hover:bg-white/14"
                >
                  A-
                </button>
                <button
                  onClick={() => updatePrefs({ fontScale: 1.08 })}
                  className="canto-mono min-w-[44px] rounded-md px-1.5 py-0.5 text-center text-[10.5px] text-white hover:bg-white/10"
                  title="点击重置默认字号"
                >
                  {Math.round(prefs.fontScale * 100)}%
                </button>
                <button
                  onClick={() => updatePrefs({ fontScale: prefs.fontScale + 0.08 })}
                  className="rounded-md border border-white/12 bg-white/6 px-2 py-0.5 font-mono text-[10.5px] text-slate-200 hover:bg-white/14"
                >
                  A+
                </button>
              </div>
            </div>

            {/* Row 2: Color mode swatches */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">流光配色</span>
              <div className="flex items-center gap-1.5">
                {TELEPROMPTER_COLOR_MODES.map((cm) => {
                  const active = prefs.colorMode === cm.id;
                  return (
                    <button
                      key={cm.id}
                      onClick={() => updatePrefs({ colorMode: cm.id })}
                      title={cm.label}
                      className={`group relative flex h-5 w-5 items-center justify-center rounded-full transition-transform ${
                        active ? "scale-110 ring-2 ring-white" : "opacity-80 hover:scale-105 hover:opacity-100"
                      }`}
                      style={{ background: cm.swatch }}
                    >
                      {active && <span className="h-1.5 w-1.5 rounded-full bg-slate-950/90" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 3: FX Intensity */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">特效强度</span>
              <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.04] p-0.5">
                {(
                  [
                    { id: "vivid", label: "炫彩" },
                    { id: "subtle", label: "柔和" },
                    { id: "off", label: "纯字" },
                  ] as Array<{ id: TeleprompterFxLevel; label: string }>
                ).map((lvl) => (
                  <button
                    key={lvl.id}
                    onClick={() => updatePrefs({ fxLevel: lvl.id })}
                    className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      prefs.fxLevel === lvl.id
                        ? "bg-white/18 text-white"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Row 4: Alignment + Prev/Furigana switches */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">对齐与辅助</span>
              <div className="flex items-center gap-1">
                <div className="flex items-center rounded-lg border border-white/10 bg-white/[0.04] p-0.5">
                  {(
                    [
                      { id: "left", icon: AlignLeft, label: "左对齐" },
                      { id: "center", icon: AlignCenter, label: "居中" },
                      { id: "right", icon: AlignRight, label: "右对齐" },
                    ] as Array<{ id: TeleprompterAlign; icon: React.ElementType; label: string }>
                  ).map((al) => {
                    const Icon = al.icon;
                    return (
                      <button
                        key={al.id}
                        onClick={() => updatePrefs({ align: al.id })}
                        title={al.label}
                        className={`rounded-md p-1 transition-colors ${
                          prefs.align === al.id
                            ? "bg-white/18 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => updatePrefs({ showPrev: !prefs.showPrev })}
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                    prefs.showPrev
                      ? "border-sky-400/45 bg-sky-500/20 text-sky-100"
                      : "border-white/10 bg-white/5 text-slate-400 hover:text-white"
                  }`}
                >
                  上句
                </button>
                <button
                  onClick={() => updatePrefs({ showFurigana: !prefs.showFurigana })}
                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${
                    prefs.showFurigana
                      ? "border-amber-300/45 bg-amber-400/18 text-amber-100"
                      : "border-white/10 bg-white/5 text-slate-400 hover:text-white"
                  }`}
                >
                  假名
                </button>
              </div>
            </div>

            {/* Row 5: Unlocked backdrop opacity */}
            <div className="flex flex-col gap-1 border-t border-white/8 pt-2">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="text-slate-400">未锁定底框透明度</span>
                <span className="canto-mono text-slate-200">
                  {Math.round(prefs.glassOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.42}
                max={0.95}
                step={0.02}
                value={prefs.glassOpacity}
                onChange={(e) => updatePrefs({ glassOpacity: Number(e.target.value) })}
                className="h-1.5 w-full cursor-pointer accent-amber-300"
              />
            </div>
          </div>
        </div>
      )}

      {/* Layer C: 60fps Live Kinetic Teleprompter Stage (auto-fits cleanly into available space) */}
      <div
        ref={stageBoxRef}
        className="relative z-10 flex min-h-0 flex-1 w-full items-center justify-center overflow-hidden px-1 py-1"
      >
        <div
          ref={stageContentRef}
          className="w-full"
          style={{
            transform: stageFitScale < 1 ? `scale(${stageFitScale})` : undefined,
            transformOrigin: "center center",
          }}
        >
          {np && !lyricCapability.hasLyrics ? (
            <div className="px-4 py-2 text-center select-none">
              <div
                className="whitespace-normal break-words text-lg font-bold drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]"
                style={{ color: palette.primary }}
              >
                ♪ {np.item.media.title}
              </div>
              <div className="mt-1 text-xs text-slate-300/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                {np.item.media.artist ? `${np.item.media.artist} · ` : ""}当前曲目暂无时间轴歌词
              </div>
            </div>
          ) : (
            <TeleprompterStage
              status={winState.visible ? activeStatus : "paused"}
              nowPlaying={activeNp}
              prefs={prefs}
              palette={palette}
              lyricOffsetMs={offsetMs}
              videoPlaybackRate={activeRate}
              strokeWidth={Math.max(2, obsLyricsCfg.stroke_width ?? 2)}
              fontFamily={buildFontStack(obsLyricsCfg.font_family)}
              audioRef={audioRef}
              anchorRef={anchorRef}
            />
          )}
        </div>
      </div>

      {/* Subtle Bottom Whisper Hint (zero vertical shift when locked; hidden on ultra-short windows) */}
      <OverflowAutoScroller
        axis="x"
        disabled={locked}
        className={`pointer-events-none relative z-20 shrink-0 px-2 text-center text-[10px] leading-4 text-slate-400/85 transition-opacity duration-200 [@media(max-height:175px)]:hidden ${
          locked ? "select-none opacity-0" : "opacity-100"
        }`}
      >
        <span>{activePresetMeta.name} · {activePresetMeta.desc} · 点「锁定穿透」隐框穿透鼠标</span>
      </OverflowAutoScroller>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById("desktop-lyrics-root")!).render(
  <React.StrictMode>
    <TeleprompterErrorBoundary>
      <DesktopLyricsApp />
    </TeleprompterErrorBoundary>
  </React.StrictMode>,
);
