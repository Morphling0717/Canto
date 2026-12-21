import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Film,
  Layers,
  Layout,
  Maximize2,
  Minimize2,
  Music2,
  Radio,
  Sparkles,
  Zap,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../api/bridge";
import { flushDesktopConfig, patchDesktopConfig } from "../api/configWriter";
import {
  cloneCompositeLayout,
  REDACTED_OBS_PASSWORD,
  resolveCompositeLayout,
  resolveEffectWidget,
  resolveLyricsWidget,
  resolveSpectrumWidget,
  resolveSpoutConfig,
  resolveVideoWidget,
  stageOutputToNowPlaying,
  type AppConfig,
  type CompositeWidgetPlacement,
  type EffectModInfo,
  type EffectWidgetConfig,
  type FoliumModVisualizerDescriptor,
  type LyricsWidgetConfig,
  type NowPlaying,
  type ObsProbeStatus,
  type ObsSourceParam,
  type OverlayConfig,
  type PlayerStatus,
  type SpectrumWidgetConfig,
  type SpoutConfig,
  type SpoutStatusSnapshot,
  type StageSnapshot,
  type VideoWidgetConfig,
} from "../types";
import { ObsOverlayView, type ObsWidgetMode } from "./ObsOverlayView";
import type { CompositeWidgetId } from "./StageCompositeView";
import {
  BOARD_THEMES,
  DEMO_AUDIO_NOW_PLAYING,
  DEMO_QUEUE,
  DEMO_VIDEO_NOW_PLAYING,
  VIDEO_THEMES,
  type DarkroomBackdrop,
  type DarkroomChannel,
} from "./darkroom/darkroomPresets";
import {
  FilmstripReelDock,
  type EffectEngineFilter,
} from "./darkroom/FilmstripReelDock";
import { GradingConsoleDeck } from "./darkroom/GradingConsoleDeck";
import type { PatchbaySourceCard } from "./darkroom/ObsOutputPanel";
import {
  COMPOSITE_LAYOUT_TEMPLATES,
  detectCompositeTemplateId,
  StageCompositeInspector,
  StageCompositeMonitor,
} from "./darkroom/StageCompositeEditor";
import type { StageOutputTab } from "./darkroom/StageOutputModal";
import { getActionShortcutLabel } from "../utils/shortcuts";

const StageOutputModal = React.lazy(() =>
  import("./darkroom/StageOutputModal").then((m) => ({ default: m.StageOutputModal })),
);

export interface OverlayFocusRequest {
  channel?: DarkroomChannel;
  outputModal?: StageOutputTab | null;
  seq: number;
}

interface OverlayStudioProps {
  snapshot: StageSnapshot;
  focusRequest?: OverlayFocusRequest | null;
}

const CHANNEL_TABS: {
  id: DarkroomChannel;
  code: string;
  label: string;
  dot: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "board", code: "01", label: "点歌板", dot: "#f5b95f", icon: Layout },
  { id: "video", code: "02", label: "视频源", dot: "#38bdf8", icon: Film },
  { id: "lyrics", code: "03", label: "逐字歌词", dot: "#34d399", icon: Music2 },
  { id: "spectrum", code: "04", label: "音频频谱", dot: "#e879f9", icon: Activity },
  { id: "effect", code: "05", label: "特效 PV", dot: "#fb7185", icon: Sparkles },
  { id: "composite", code: "06", label: "全包舞台", dot: "#2dd4bf", icon: Layers },
];

const BACKDROP_MODES: { id: DarkroomBackdrop; label: string }[] = [
  { id: "checker", label: "透明棋盘" },
  { id: "dark", label: "暗场夜播" },
  { id: "light", label: "亮场游戏" },
  { id: "stage", label: "剧场暖幕" },
];

function formatAspectTag(w: number, h: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = w / d;
  const rh = h / d;
  if (rw === 8 && rh === 5) return "16:10";
  if (rw === 5 && rh === 8) return "10:16";
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  if (Math.abs(w / h - 21 / 9) < 0.08) return "21:9";
  if (Math.abs(w / h - 32 / 9) < 0.08) return "32:9";
  return `${(w / h).toFixed(2)}:1`;
}

/**
 * 『04 放映室 · 暗房放映机与 35mm 调色控制台』
 * - Single-viewport zero-page-scroll broadcast screening studio
 * - Top unified 5-channel switcher rail + quick active URL copy + OBS Patchbay drawer trigger + Cinema Expand
 * - Left Calibrated Reference Monitor (data-obs-monitor daylight shield, 4-surface backdrop, 1:1 WYSIWYG)
 * - Bottom 35mm Contact-Sheet Filmstrip Reel (18 visualizers + Folium mods / live theme & LUT auditioning)
 * - Right Braun 3-Bank Grading Console (Layout / Color / Type / Mods)
 */
export const OverlayStudio: React.FC<OverlayStudioProps> = ({
  snapshot,
  focusRequest = null,
}) => {
  const [activeChannel, setActiveChannel] = useState<DarkroomChannel>(
    focusRequest?.channel ?? "board",
  );
  const [useDemoData, setUseDemoData] = useState(true);
  const [backdrop, setBackdrop] = useState<DarkroomBackdrop>("checker");
  const [cinemaExpanded, setCinemaExpanded] = useState(false);
  const [outputModalTab, setOutputModalTab] = useState<StageOutputTab | null>(
    focusRequest?.outputModal ?? null,
  );
  const lastFocusSeqRef = useRef<number>(focusRequest?.seq ?? 0);

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusRequest.seq;
    if (focusRequest.channel) setActiveChannel(focusRequest.channel);
    if (focusRequest.outputModal !== undefined) {
      setOutputModalTab(focusRequest.outputModal);
    }
  }, [focusRequest]);
  const [spoutStatus, setSpoutStatus] = useState<SpoutStatusSnapshot | null>(null);
  const [urlSourceMode, setUrlSourceMode] = useState<ObsSourceParam>("auto");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Fonts & Effect Mods
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [loadingFonts, setLoadingFonts] = useState(false);
  const [effectGroupFilter, setEffectGroupFilter] = useState<EffectEngineFilter>("all");
  const effectIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [effectMods, setEffectMods] = useState<EffectModInfo[]>([]);
  const [modVisualizers, setModVisualizers] = useState<FoliumModVisualizerDescriptor[]>([]);
  const [modRuntimeErrors, setModRuntimeErrors] = useState<Record<string, string>>({});
  const [importingMod, setImportingMod] = useState(false);
  const [modActionMsg, setModActionMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(
    null,
  );

  // OBS WebSocket v5 detection & batch injection
  const obsHasSavedPw = snapshot.config.obs_ws?.password === REDACTED_OBS_PASSWORD;
  const [obsHost, setObsHost] = useState(snapshot.config.obs_ws?.host || "127.0.0.1");
  const [obsPort, setObsPort] = useState(String(snapshot.config.obs_ws?.port || 4455));
  const [obsPassword, setObsPassword] = useState(
    obsHasSavedPw ? "" : snapshot.config.obs_ws?.password || "",
  );
  const [obsPwCleared, setObsPwCleared] = useState(false);
  const [showObsPw, setShowObsPw] = useState(false);
  const [obsStatus, setObsStatus] = useState<ObsProbeStatus | null>(null);
  const [probingObs, setProbingObs] = useState(false);
  const [selectedScene, setSelectedScene] = useState<string>("");
  const [injectBoard, setInjectBoard] = useState(true);
  const [injectVideo, setInjectVideo] = useState(true);
  const [injectLyrics, setInjectLyrics] = useState(
    snapshot.config.overlay.lyrics_mode === "separate",
  );
  const [injectSpectrum, setInjectSpectrum] = useState(true);
  const [injectEffect, setInjectEffect] = useState(false);
  const [injectingObs, setInjectingObs] = useState(false);
  const [refreshingObs, setRefreshingObs] = useState(false);
  const [obsActionMsg, setObsActionMsg] = useState<{
    tone: "ok" | "err" | "info";
    text: string;
  } | null>(null);

  // Debounced slider & overlay draft state
  const [sliderDrafts, setSliderDrafts] = useState<Record<string, number>>({});
  const sliderDraftsRef = useRef<Record<string, number>>({});
  sliderDraftsRef.current = sliderDrafts;
  const sliderTimersRef = useRef<Record<string, number>>({});
  const sliderPendingRef = useRef<Record<string, () => void>>({});
  const copyTimerRef = useRef<number | null>(null);
  const [overlayDraft, setOverlayDraft] = useState<OverlayConfig | null>(null);
  const pendingOverlayRef = useRef<OverlayConfig | null>(null);
  const overlayTimerRef = useRef<number | null>(null);

  // CH-06 Visual Stage Composite Editor draft & selection state
  const [spoutDraft, setSpoutDraft] = useState<SpoutConfig | null>(null);
  const pendingSpoutRef = useRef<SpoutConfig | null>(null);
  const spoutTimerRef = useRef<number | null>(null);
  const [selectedCompositeWidget, setSelectedCompositeWidget] = useState<CompositeWidgetId | null>(
    "board",
  );
  const [showCompositeAvatar, setShowCompositeAvatar] = useState(true);
  const [showCompositeVideoPlaceholder, setShowCompositeVideoPlaceholder] = useState(true);

  // Real-time Monitor Viewport Measurements (Width & Height for exact zero-clip fit!)
  const previewHostRef = useRef<HTMLDivElement | null>(null);
  const previewInnerRef = useRef<HTMLDivElement | null>(null);
  const [previewHostSize, setPreviewHostSize] = useState<{ w: number; h: number }>({
    w: 720,
    h: 440,
  });
  const [previewContentSize, setPreviewContentSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });

  const cfgRef = useRef<AppConfig>(snapshot.config);
  cfgRef.current = snapshot.config;

  // Fetch initial Spout2 status once on desktop mount & keep synced when `config.spout` changes
  useEffect(() => {
    if (!isTauriRuntime()) return;
    fireflyApi
      .getSpoutStatus()
      .then(setSpoutStatus)
      .catch(() => {});
  }, [snapshot.config.spout?.master_enabled]);

  useEffect(() => {
    const host = previewHostRef.current;
    const inner = previewInnerRef.current;
    if (!host && !inner) return;
    const measure = () => {
      if (host) {
        const w = host.clientWidth;
        const h = host.clientHeight;
        setPreviewHostSize((prev) =>
          Math.abs(prev.w - w) < 2 && Math.abs(prev.h - h) < 2 ? prev : { w, h },
        );
      }
      if (inner) {
        const w = inner.offsetWidth;
        const h = inner.offsetHeight;
        setPreviewContentSize((prev) =>
          Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1 ? prev : { w, h },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    if (host) ro.observe(host);
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [activeChannel, cinemaExpanded]);

  useEffect(() => {
    if (overlayTimerRef.current === null) {
      setOverlayDraft(null);
    }
  }, [snapshot.config.overlay]);

  useEffect(() => {
    if (spoutTimerRef.current === null) {
      setSpoutDraft(null);
    }
  }, [snapshot.config.spout]);

  const flushPendingOverlay = async () => {
    const flushedLyricOffset =
      "lyric_offset_ms" in sliderTimersRef.current
        ? sliderDraftsRef.current.lyric_offset_ms
        : undefined;
    Object.entries(sliderTimersRef.current).forEach(([k, id]) => {
      window.clearTimeout(id);
      delete sliderTimersRef.current[k];
      const fn = sliderPendingRef.current[k];
      delete sliderPendingRef.current[k];
      if (fn) fn();
    });
    if (overlayTimerRef.current !== null) {
      window.clearTimeout(overlayTimerRef.current);
      overlayTimerRef.current = null;
    }
    if (spoutTimerRef.current !== null) {
      window.clearTimeout(spoutTimerRef.current);
      spoutTimerRef.current = null;
    }
    const flushedSpout = pendingSpoutRef.current;
    pendingSpoutRef.current = null;
    if (pendingOverlayRef.current || flushedSpout) {
      const toSave = pendingOverlayRef.current;
      pendingOverlayRef.current = null;
      await patchDesktopConfig(
        {
          ...(flushedLyricOffset !== undefined ? { lyric_offset_ms: flushedLyricOffset } : {}),
          ...(toSave ? { overlay: toSave } : {}),
          ...(flushedSpout ? { spout: flushedSpout } : {}),
        },
        { debounceMs: 0 },
        cfgRef.current,
      ).catch(() => {});
    } else {
      await flushDesktopConfig().catch(() => {});
    }
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      void flushPendingOverlay();
    };
  }, []);

  const scheduleSlider = (
    key: string,
    val: number,
    commit: (latest: AppConfig, v: number) => void,
  ) => {
    setSliderDrafts((prev) => ({ ...prev, [key]: val }));
    if (sliderTimersRef.current[key]) {
      window.clearTimeout(sliderTimersRef.current[key]);
    }
    const runCommit = () => {
      delete sliderTimersRef.current[key];
      delete sliderPendingRef.current[key];
      commit(cfgRef.current, val);
    };
    sliderPendingRef.current[key] = runCommit;
    sliderTimersRef.current[key] = window.setTimeout(() => {
      runCommit();
      setSliderDrafts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 100);
  };

  const parseObsPort = (raw: string): number => {
    const n = Math.round(Number(raw));
    return Number.isFinite(n) && n >= 1 && n <= 65535 ? n : 4455;
  };

  const resolveEffectiveObsPw = (overridePw?: string): string | undefined => {
    if (overridePw !== undefined) return overridePw;
    if (obsPwCleared) return "";
    if (obsPassword === "" && obsHasSavedPw) return undefined;
    return obsPassword;
  };

  const loadSystemFonts = async () => {
    setLoadingFonts(true);
    try {
      const list = await fireflyApi.listSystemFonts();
      setSystemFonts(list);
    } catch {
      // ignore
    } finally {
      setLoadingFonts(false);
    }
  };

  const runProbeObs = async (override?: { host?: string; port?: number; password?: string }) => {
    setProbingObs(true);
    try {
      const parsedPort = parseObsPort(obsPort);
      const st = await fireflyApi.probeObs(
        override?.host ?? obsHost,
        override?.port ?? parsedPort,
        resolveEffectiveObsPw(override?.password),
      );
      setObsStatus(st);
      if (st.current_scene && (!selectedScene || !st.scenes.includes(selectedScene))) {
        setSelectedScene(st.current_scene);
      } else if (st.scenes.length > 0 && !selectedScene) {
        setSelectedScene(st.scenes[0]);
      }
    } catch (e) {
      setObsActionMsg({ tone: "err", text: `检测 OBS 失败：${String(e)}` });
    } finally {
      setProbingObs(false);
    }
  };

  const handleInjectObs = async () => {
    const widgets: string[] = [];
    if (injectBoard) widgets.push("board");
    if (injectVideo) widgets.push("video");
    if (injectLyrics) widgets.push("lyrics");
    if (injectSpectrum) widgets.push("spectrum");
    if (injectEffect) widgets.push("effect");
    if (widgets.length === 0) {
      setObsActionMsg({ tone: "err", text: "请至少勾选一个要添加的 OBS 源" });
      return;
    }
    setInjectingObs(true);
    setObsActionMsg(null);
    try {
      await flushPendingOverlay();
      const parsedPort = parseObsPort(obsPort);
      const res = await fireflyApi.injectObsSources(
        selectedScene || null,
        widgets,
        obsHost,
        parsedPort,
        resolveEffectiveObsPw(),
        urlSourceMode,
      );
      setObsActionMsg({ tone: "ok", text: res.message });
      await runProbeObs();
    } catch (e) {
      setObsActionMsg({ tone: "err", text: `自动添加失败：${String(e)}` });
    } finally {
      setInjectingObs(false);
    }
  };

  const handleRefreshObs = async () => {
    setRefreshingObs(true);
    setObsActionMsg(null);
    try {
      const parsedPort = parseObsPort(obsPort);
      const list = await fireflyApi.refreshObsSources(obsHost, parsedPort, resolveEffectiveObsPw());
      setObsActionMsg(
        list.length > 0
          ? { tone: "ok", text: `已远程刷新 ${list.length} 个 OBS 源缓存：${list.join("、")}` }
          : { tone: "info", text: "OBS 中暂未找到歌匣浏览器源，可先点击「一键添加到 OBS」" },
      );
    } catch (e) {
      setObsActionMsg({ tone: "err", text: `刷新缓存失败：${String(e)}` });
    } finally {
      setRefreshingObs(false);
    }
  };

  useEffect(() => {
    setObsHost(snapshot.config.obs_ws?.host || "127.0.0.1");
    setObsPort(String(snapshot.config.obs_ws?.port || 4455));
    const pw = snapshot.config.obs_ws?.password || "";
    setObsPassword(pw === REDACTED_OBS_PASSWORD ? "" : pw);
    setObsPwCleared(false);
  }, [
    snapshot.config.obs_ws?.host,
    snapshot.config.obs_ws?.port,
    snapshot.config.obs_ws?.password,
  ]);

  useEffect(() => {
    setInjectLyrics(snapshot.config.overlay.lyrics_mode === "separate");
  }, [snapshot.config.overlay.lyrics_mode]);

  useEffect(() => {
    void loadSystemFonts();
    const initialPw = snapshot.config.obs_ws?.password || "";
    void runProbeObs({
      host: snapshot.config.obs_ws?.host || "127.0.0.1",
      port: snapshot.config.obs_ws?.port || 4455,
      password: initialPw === REDACTED_OBS_PASSWORD ? undefined : initialPw,
    });
  }, []);

  const overlay = overlayDraft ?? snapshot.config.overlay;
  const spoutCfg = useMemo(
    () => spoutDraft ?? resolveSpoutConfig(snapshot.config.spout),
    [spoutDraft, snapshot.config.spout],
  );
  const videoCfg = resolveVideoWidget(overlay);
  const lyricsCfg = resolveLyricsWidget(overlay);
  const spectrumCfg = resolveSpectrumWidget(overlay);
  const effectCfg = useMemo(() => resolveEffectWidget(overlay), [overlay]);
  const effectiveLyricOffsetMs =
    sliderDrafts.lyric_offset_ms ?? snapshot.config.lyric_offset_ms ?? 0;

  const commitSpoutConfig = (nextSpout: SpoutConfig, immediate = false) => {
    setSpoutDraft(nextSpout);
    pendingSpoutRef.current = nextSpout;
    if (spoutTimerRef.current !== null) {
      window.clearTimeout(spoutTimerRef.current);
      spoutTimerRef.current = null;
    }
    const flush = () => {
      spoutTimerRef.current = null;
      const toSave = pendingSpoutRef.current;
      pendingSpoutRef.current = null;
      if (toSave) {
        patchDesktopConfig({ spout: toSave }, { debounceMs: 0 }, cfgRef.current).catch(() => {});
      }
    };
    if (immediate) {
      flush();
    } else {
      spoutTimerRef.current = window.setTimeout(flush, 65);
    }
  };

  const handleCompositePlacementChange = (
    widgetId: CompositeWidgetId,
    patch: Partial<CompositeWidgetPlacement>,
    finalCommit = false,
  ) => {
    const baseSpout = pendingSpoutRef.current ?? resolveSpoutConfig(cfgRef.current.spout);
    const cw = baseSpout.stage_composite.width || 1920;
    const ch = baseSpout.stage_composite.height || 1080;
    const { layout, isPortrait } = resolveCompositeLayout(baseSpout.composite_options, cw, ch);
    const layoutKey = isPortrait ? "portrait_layout" : "landscape_layout";
    const nextLayout = cloneCompositeLayout(layout);
    const merged: CompositeWidgetPlacement = {
      ...nextLayout[widgetId],
      ...patch,
    };
    if (widgetId === "video") {
      merged.z_index = Math.max(0, Math.min(10, Math.round(merged.z_index)));
    } else {
      merged.z_index = Math.max(20, Math.min(100, Math.round(merged.z_index)));
    }
    nextLayout[widgetId] = merged;
    commitSpoutConfig(
      {
        ...baseSpout,
        composite_options: {
          ...baseSpout.composite_options,
          [layoutKey]: nextLayout,
        },
      },
      finalCommit,
    );
  };

  useEffect(() => {
    if (effectGroupFilter === "mods" && modVisualizers.length === 0) {
      setEffectGroupFilter("all");
    }
  }, [effectGroupFilter, modVisualizers.length]);

  const serverOrigin =
    !isTauriRuntime() &&
    typeof window !== "undefined" &&
    /^https?:$/i.test(window.location.protocol) &&
    window.location.port !== "1420"
      ? window.location.origin
      : `http://127.0.0.1:${snapshot.config.server_port}`;
  const baseUrl = `${serverOrigin}/overlay.html`;
  const sourceSuffix = urlSourceMode === "auto" ? "" : `&source=${urlSourceMode}`;
  const combinedUrl = urlSourceMode === "auto" ? baseUrl : `${baseUrl}?source=${urlSourceMode}`;
  const boardUrl = `${baseUrl}?widget=board${sourceSuffix}`;
  const videoUrl = `${baseUrl}?widget=video`;
  const lyricsUrl = `${baseUrl}?widget=lyrics${sourceSuffix}`;
  const spectrumUrl = `${baseUrl}?widget=spectrum${sourceSuffix}`;
  const compositeUrl = `${baseUrl}?widget=composite${sourceSuffix}`;
  const compositeBackUrl = `${baseUrl}?widget=composite&plane=back${sourceSuffix}`;
  const compositeFrontUrl = `${baseUrl}?widget=composite&plane=front${sourceSuffix}`;
  const isComposite2Layer = spoutCfg.composite_options.effect_layer_mode === "fg_only";
  const effectUrl =
    urlSourceMode === "auto"
      ? `${serverOrigin}/effect.html`
      : `${serverOrigin}/effect.html?source=${urlSourceMode}`;
  const effectPreviewBase =
    typeof window !== "undefined" && window.location.port === "1420"
      ? `${window.location.origin}/effect.html`
      : `${serverOrigin}/effect.html`;
  const effectPreviewUrl = `${effectPreviewBase}?preview=1&source=${urlSourceMode}`;

  // Exact real-time fit scale for true-resolution Effect iframe inside the Calibrated Monitor
  const effW = Math.max(360, Math.min(5120, Math.round(effectCfg.width || 1920)));
  const effH = Math.max(360, Math.min(3840, Math.round(effectCfg.height || 1080)));
  const effAvailW = Math.max(240, previewHostSize.w - 36);
  const effAvailH = Math.max(200, previewHostSize.h - 36);
  const effectFitScale = Math.max(0.08, Math.min(effAvailW / effW, effAvailH / effH, 1));

  // Push live draft EffectWidgetConfig into isolated preview iframe with 0ms latency
  useEffect(() => {
    if (activeChannel !== "effect") return;
    const postConfig = () => {
      try {
        effectIframeRef.current?.contentWindow?.postMessage(
          {
            type: "firefly-effect-preview-config",
            config: effectCfg,
            useDemo: useDemoData,
            lyricOffsetMs: effectiveLyricOffsetMs,
            previewVisualScale: effectFitScale,
          },
          "*",
        );
      } catch {
        // ignore transient iframe load state
      }
    };
    postConfig();
    const onIframeMessage = (evt: MessageEvent) => {
      const msg = evt.data as {
        type?: string;
        descriptors?: FoliumModVisualizerDescriptor[];
        errors?: Record<string, string>;
      } | null;
      if (!msg) return;
      if (msg.type === "firefly-effect-preview-ready") {
        postConfig();
        try {
          effectIframeRef.current?.contentWindow?.postMessage(
            { type: "firefly-effect-mods-sync" },
            "*",
          );
        } catch {
          // ignore
        }
      } else if (msg.type === "firefly-effect-mods-registered") {
        if (Array.isArray(msg.descriptors)) setModVisualizers(msg.descriptors);
        if (msg.errors && typeof msg.errors === "object") setModRuntimeErrors(msg.errors);
      }
    };
    window.addEventListener("message", onIframeMessage);
    return () => window.removeEventListener("message", onIframeMessage);
  }, [activeChannel, effectCfg, useDemoData, effectiveLyricOffsetMs, effectFitScale]);

  const loadEffectMods = async (alsoSyncIframe = false) => {
    try {
      const list = await fireflyApi.listEffectMods();
      setEffectMods(list);
      if (alsoSyncIframe) {
        try {
          effectIframeRef.current?.contentWindow?.postMessage(
            { type: "firefly-effect-mods-sync" },
            "*",
          );
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (activeChannel === "effect") {
      void loadEffectMods(false);
    }
  }, [activeChannel]);

  const commitOverlayDebounced = (nextOverlay: OverlayConfig) => {
    setOverlayDraft(nextOverlay);
    pendingOverlayRef.current = nextOverlay;
    if (overlayTimerRef.current !== null) {
      window.clearTimeout(overlayTimerRef.current);
    }
    overlayTimerRef.current = window.setTimeout(() => {
      overlayTimerRef.current = null;
      const toSave = pendingOverlayRef.current;
      pendingOverlayRef.current = null;
      if (toSave) {
        patchDesktopConfig({ overlay: toSave }, { debounceMs: 0 }, cfgRef.current).catch(() => {});
      }
    }, 90);
  };

  const updateBoard = (patch: Partial<OverlayConfig>) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    commitOverlayDebounced({ ...baseOverlay, ...patch });
  };

  const updateVideo = (patch: Partial<VideoWidgetConfig>) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    const curVideo = resolveVideoWidget(baseOverlay);
    commitOverlayDebounced({ ...baseOverlay, video: { ...curVideo, ...patch } });
  };

  const updateLyrics = (patch: Partial<LyricsWidgetConfig>) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    const nextLyrics = { ...resolveLyricsWidget(baseOverlay), ...patch };
    commitOverlayDebounced({
      ...baseOverlay,
      lyrics_width: nextLyrics.width,
      lyrics: nextLyrics,
    });
  };

  const updateSpectrum = (patch: Partial<SpectrumWidgetConfig>) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    const curSpectrum = resolveSpectrumWidget(baseOverlay);
    commitOverlayDebounced({ ...baseOverlay, spectrum: { ...curSpectrum, ...patch } });
  };

  const updateEffect = (patch: Partial<EffectWidgetConfig>) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    const curEffect = resolveEffectWidget(baseOverlay);
    commitOverlayDebounced({ ...baseOverlay, effect: { ...curEffect, ...patch } });
  };

  const updateEffectModeTuning = (mode: string, patch: Record<string, unknown>) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    const curEffect = resolveEffectWidget(baseOverlay);
    const prevAll = curEffect.mode_tunings ?? {};
    const prevMode =
      prevAll[mode] && typeof prevAll[mode] === "object"
        ? (prevAll[mode] as Record<string, unknown>)
        : {};
    commitOverlayDebounced({
      ...baseOverlay,
      effect: {
        ...curEffect,
        mode_tunings: { ...prevAll, [mode]: { ...prevMode, ...patch } },
      },
    });
  };

  const handleImportEffectMod = async (file: File) => {
    setImportingMod(true);
    setModActionMsg(null);
    try {
      const info = await fireflyApi.importEffectModZip(file);
      setModActionMsg({
        tone: "ok",
        text: info.enabled
          ? `已重新导入模组「${info.name}」v${info.version}（内容未变，保持启用）`
          : info.needs_reapproval
          ? `已更新模组「${info.name}」v${info.version}，检测到内容变化已自动停用，请在列表中核对后重新启用`
          : `已导入模组「${info.name}」v${info.version}（${info.file_count} 个文件，默认停用），请在列表中确认信任后启用`,
      });
      await loadEffectMods(true);
    } catch (e) {
      setModActionMsg({ tone: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setImportingMod(false);
    }
  };

  const handleToggleEffectMod = async (
    id: string,
    enabled: boolean,
    expectedSha256?: string | null,
  ) => {
    setModActionMsg(null);
    try {
      const info = await fireflyApi.toggleEffectMod(id, enabled, expectedSha256);
      if (!enabled && effectCfg.mode.startsWith(`mod:${id}:`)) {
        updateEffect({ mode: "fume" });
      }
      setModActionMsg({
        tone: "ok",
        text: enabled ? `已信任并启用模组「${info.name}」` : `已停用模组「${info.name}」`,
      });
      await loadEffectMods(true);
    } catch (e) {
      setModActionMsg({ tone: "err", text: e instanceof Error ? e.message : String(e) });
    }
  };

  const handleDeleteEffectMod = async (id: string) => {
    setModActionMsg(null);
    try {
      await fireflyApi.deleteEffectMod(id);
      if (effectCfg.mode.startsWith(`mod:${id}:`)) {
        updateEffect({ mode: "fume" });
      }
      setModActionMsg({ tone: "ok", text: `已卸载删除模组 ${id}` });
      await loadEffectMods(true);
    } catch (e) {
      setModActionMsg({ tone: "err", text: e instanceof Error ? e.message : String(e) });
    }
  };

  const copyUrl = async (key: string, url: string) => {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        ok = true;
      }
    } catch {
      // Fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedKey(null);
      }, 1800);
    }
  };

  const separateVideo = overlay.separate_video_source !== false;
  const lyricsSeparate = overlay.lyrics_mode === "separate";

  const sourceCards: PatchbaySourceCard[] = useMemo(() => {
    const eff = lyricsCfg.effect_style || "morpho_stage";
    const isVert = eff === "vertical_scroll";
    let lw: number;
    let lh: number;
    if (isVert) {
      lw = Math.round(Math.max(300, Math.min(680, 420 * Math.max(0.5, lyricsCfg.scale))));
      lh = Math.round(
        Math.max(
          420,
          Math.min(
            960,
            560 *
              Math.max(0.75, Math.min(1.8, lyricsCfg.font_scale)) *
              Math.max(0.5, Math.min(2.0, lyricsCfg.scale)),
          ),
        ),
      );
    } else {
      lw =
        Math.round(Math.max(420, Math.min(1600, lyricsCfg.width * Math.max(0.5, lyricsCfg.scale)))) +
        40;
      let baseLh =
        eff === "depth_cascade"
          ? 340
          : eff === "morpho_stage" ||
              eff === "morpho_drift" ||
              eff === "waveform_horizon" ||
              eff === "ktv_duet"
            ? lyricsCfg.show_prev_next
              ? 300
              : 260
            : eff === "kinetic_slant" || eff === "vinyl_marquee" || eff === "editorial_split"
              ? 260
              : lyricsCfg.show_prev_next
                ? 240
                : 190;
      const subScale = Math.max(0.55, Math.min(1.35, lyricsCfg.sub_font_scale ?? 0.85));
      if (lyricsCfg.show_translation) baseLh += Math.round(44 * subScale);
      if (lyricsCfg.show_roma || lyricsCfg.show_furigana) baseLh += Math.round(42 * subScale);
      const lhScale = Math.max(0.85, Math.min(1.45, (lyricsCfg.line_height ?? 1.45) / 1.45));
      lh = Math.round(
        Math.max(
          240,
          Math.min(
            820,
            baseLh *
              lhScale *
              Math.max(0.7, Math.min(2.0, lyricsCfg.font_scale)) *
              Math.max(0.5, Math.min(2.0, lyricsCfg.scale)),
          ),
        ),
      );
    }
    return [
      {
        key: "board",
        code: "CH-01",
        title: "透明点歌板",
        sizeHint: `${Math.round((overlay.card_width ?? 540) * (overlay.scale || 1) + 40)} × 700`,
        desc: "显示当前歌名、待播队列与弹幕点歌提示",
        url: separateVideo ? boardUrl : combinedUrl,
        accent: "#f5b95f",
      },
      {
        key: "video",
        code: "CH-02",
        title: "B 站视频画面",
        sizeHint: videoCfg.fill_canvas
          ? "1280 × 720"
          : `${Math.round(videoCfg.width * videoCfg.scale + 40)} × 720`,
        desc: "观众点视频时自动切出画面，建议在 OBS 勾选「通过 OBS 控制音频」",
        url: videoUrl,
        accent: "#38bdf8",
      },
      {
        key: "lyrics",
        code: "CH-03",
        title: "逐字歌词",
        sizeHint: `${lw} × ${lh}`,
        desc: "10 套舞台排版 × 8 种独立逐字动效 × 10 套底板皮肤，支持真频谱联动",
        url: lyricsUrl,
        accent: "#34d399",
      },
      {
        key: "spectrum",
        code: "CH-04",
        title: "音频频谱",
        sizeHint: `${Math.round(spectrumCfg.width * spectrumCfg.scale + 32)} × ${Math.round(spectrumCfg.height * spectrumCfg.scale + 32)}`,
        desc: "随歌声实时跳动的透明声波条",
        url: spectrumUrl,
        accent: "#e879f9",
      },
      {
        key: "effect",
        code: "CH-05",
        title: "特效歌词字幕",
        sizeHint: `${effW} × ${effH}`,
        desc: "18 套文字 PV 动效，在 OBS 里勾选「自定义帧率 60」效果最顺滑",
        url: effectUrl,
        accent: "#fb7185",
      },
      {
        key: "composite",
        code: "CH-06",
        title: isComposite2Layer ? "全包舞台（双层夹心）" : "全包舞台",
        sizeHint: `${spoutCfg.stage_composite.width || 1920} × ${spoutCfg.stage_composite.height || 1080}`,
        desc: isComposite2Layer
          ? "分后景（皮套后）与前景（皮套前）两路浏览器源；如需特效 PV 动效请使用 Spout2 或搭配 05 特效源"
          : "自由拖拽点歌板、逐字歌词、频谱与 B 站视频；支持 VTuber 双层夹心",
        url: isComposite2Layer ? compositeFrontUrl : compositeUrl,
        accent: "#2dd4bf",
        extraUrls: isComposite2Layer
          ? [
              { key: "composite_back", label: "后景（皮套后）", url: compositeBackUrl },
              { key: "composite_front", label: "前景（皮套前）", url: compositeFrontUrl },
            ]
          : undefined,
      },
    ];
  }, [
    overlay.card_width,
    overlay.scale,
    separateVideo,
    boardUrl,
    combinedUrl,
    videoCfg.fill_canvas,
    videoCfg.width,
    videoCfg.scale,
    videoUrl,
    lyricsCfg,
    lyricsUrl,
    spectrumCfg.width,
    spectrumCfg.height,
    spectrumCfg.scale,
    spectrumUrl,
    effW,
    effH,
    effectUrl,
    compositeUrl,
    compositeBackUrl,
    compositeFrontUrl,
    isComposite2Layer,
    spoutCfg.stage_composite.width,
    spoutCfg.stage_composite.height,
  ]);

  const activeSourceCard =
    sourceCards.find((s) => s.key === activeChannel) ?? sourceCards[0];

  // Follow exact same stage routing as live `overlay-main.tsx` for 1:1 WYSIWYG
  let routedLiveNp: NowPlaying | null = snapshot.now_playing ?? null;
  let routedLiveStatus: PlayerStatus = snapshot.status;
  let routedLiveRate =
    routedLiveNp?.effective_mode === "video_stage" ? snapshot.config.video_playback_rate ?? 1 : 1;

  if (activeChannel !== "video") {
    if (urlSourceMode === "wesing") {
      if (snapshot.wesing_output) {
        routedLiveNp = stageOutputToNowPlaying(snapshot.wesing_output);
        routedLiveStatus = snapshot.wesing_output.status;
        routedLiveRate = snapshot.wesing_output.playback_rate ?? 1;
      } else {
        routedLiveNp = null;
        routedLiveStatus = "idle";
      }
    } else if (urlSourceMode === "auto" && snapshot.stage_output) {
      const isExt = snapshot.stage_output.source !== "internal";
      const allowExt =
        activeChannel === "lyrics" ||
        activeChannel === "spectrum" ||
        snapshot.config.capture?.show_external_on_board !== false;
      if (isExt && allowExt) {
        routedLiveNp = stageOutputToNowPlaying(snapshot.stage_output);
        routedLiveStatus = snapshot.stage_output.status;
        routedLiveRate = snapshot.stage_output.playback_rate ?? 1;
      }
    }
  }

  const demoNow = activeChannel === "video" ? DEMO_VIDEO_NOW_PLAYING : DEMO_AUDIO_NOW_PLAYING;
  const needVideoDemoFallback =
    useDemoData && activeChannel === "video" && routedLiveNp?.effective_mode !== "video_stage";
  const previewNowPlaying =
    (useDemoData && !routedLiveNp) || needVideoDemoFallback ? demoNow : routedLiveNp;
  const previewQueue = useDemoData && snapshot.queue.length === 0 ? DEMO_QUEUE : snapshot.queue;
  const previewStatus: PlayerStatus =
    (useDemoData && !routedLiveNp) || needVideoDemoFallback ? "playing" : routedLiveStatus;
  const effectivePreviewWidget: ObsWidgetMode =
    activeChannel === "effect" || activeChannel === "composite"
      ? "lyrics"
      : activeChannel === "board" && !separateVideo
      ? "all"
      : activeChannel;

  // Non-effect monitor auto-fit (scales smoothly by BOTH width & height so nothing clips!)
  const isFluidVideo = effectivePreviewWidget === "video" && videoCfg.fill_canvas;
  const nonEffectAvailW = Math.max(120, previewHostSize.w - 36);
  const nonEffectAvailH = Math.max(120, previewHostSize.h - 36);
  const nonEffectFitScale =
    activeChannel !== "effect" &&
    activeChannel !== "composite" &&
    !isFluidVideo &&
    previewContentSize.w > 0 &&
    previewContentSize.h > 0
      ? Math.max(
          0.25,
          Math.min(
            1,
            nonEffectAvailW / previewContentSize.w,
            nonEffectAvailH / previewContentSize.h,
          ),
        )
      : 1;

  // Active preset ID for the bottom 35mm Filmstrip Reel
  const activeReelPresetId =
    activeChannel === "board"
      ? overlay.theme
      : activeChannel === "video"
      ? videoCfg.theme
      : activeChannel === "lyrics"
      ? lyricsCfg.effect_style || "morpho_stage"
      : activeChannel === "spectrum"
      ? spectrumCfg.style || "mirror"
      : activeChannel === "composite"
      ? detectCompositeTemplateId(spoutCfg)
      : effectCfg.mode;

  const handleSelectReelPreset = (id: string) => {
    if (activeChannel === "board") {
      const hit = BOARD_THEMES.find((t) => t.id === id);
      updateBoard({ theme: id, ...(hit ? { accent_color: hit.accent } : {}) });
    } else if (activeChannel === "video") {
      const hit = VIDEO_THEMES.find((t) => t.id === id);
      updateVideo({ theme: id, ...(hit ? { accent_color: hit.accent } : {}) });
    } else if (activeChannel === "lyrics") {
      updateLyrics({ effect_style: id });
    } else if (activeChannel === "spectrum") {
      updateSpectrum({ style: id });
    } else if (activeChannel === "composite") {
      const tpl = COMPOSITE_LAYOUT_TEMPLATES.find((t) => t.id === id);
      if (tpl) {
        const base = pendingSpoutRef.current ?? resolveSpoutConfig(cfgRef.current.spout);
        commitSpoutConfig(
          {
            ...base,
            stage_composite: tpl.canvasSize
              ? {
                  ...base.stage_composite,
                  width: tpl.canvasSize.width,
                  height: tpl.canvasSize.height,
                }
              : base.stage_composite,
            composite_options: tpl.apply(base.composite_options),
          },
          true,
        );
      }
    } else {
      updateEffect({ mode: id });
    }
  };

  const backdropStyle: React.CSSProperties | undefined =
    backdrop === "stage"
      ? {
          background:
            "radial-gradient(65% 65% at 24% 22%, rgba(245,185,95,0.22), transparent 62%), radial-gradient(60% 60% at 78% 76%, rgba(190,24,93,0.18), transparent 66%), linear-gradient(145deg, #17120f 0%, #1d1516 50%, #0e0c10 100%)",
        }
      : undefined;

  const backdropClass =
    backdrop === "light"
      ? "preview-backdrop-light"
      : backdrop === "dark"
      ? "preview-backdrop-dark"
      : backdrop === "stage"
      ? ""
      : "checkerboard-bg";

  const handleUpdatePlayerCap = (next: AppConfig) => {
    void flushPendingOverlay()
      .then(() =>
        patchDesktopConfig(
          { playercap_compat: next.playercap_compat },
          { debounceMs: 0 },
          cfgRef.current,
        ),
      )
      .catch(() => {});
  };

  return (
    <div className="canto-deck relative flex h-full w-full flex-col overflow-hidden pl-[64px] pr-5 pt-11 pb-[86px] sm:pl-[74px] sm:pr-7">
      <div className="mx-auto flex h-full w-full max-w-[1520px] flex-col gap-3">
        {/* TOP UNIFIED BROADCAST FILM-CHANNEL RAIL (Single Source of Truth) */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 select-none">
          {/* Left: 5 Precision Broadcast Channel Keys */}
          <div className="flex flex-wrap items-center gap-1.5">
            {CHANNEL_TABS.map((ch) => {
              const Icon = ch.icon;
              const active = activeChannel === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setActiveChannel(ch.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-all ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: ch.dot }}
                  />
                  <span className="canto-mono text-[9.5px] opacity-65">{ch.code}</span>
                  <Icon className="h-3.5 w-3.5" />
                  <span>{ch.label}</span>
                  {ch.id === "effect" && (
                    <span
                      className={`canto-mono rounded-full px-1.5 py-0 text-[9px] ${
                        active
                          ? "bg-black/15"
                          : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                      }`}
                    >
                      {18 + modVisualizers.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: Active URL Quick-Copy + Signal Switch + OBS Patchbay Trigger + Cinema Expand */}
          <div className="flex flex-wrap items-center gap-1.5">
            {activeChannel === "composite" && isComposite2Layer ? (
              <div className="canto-capsule inline-flex h-8 items-center overflow-hidden rounded-full p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void copyUrl("composite_back", compositeBackUrl)}
                  title={`复制 OBS 后景（皮套后）链接：${compositeBackUrl}`}
                  className="inline-flex h-full items-center gap-1 rounded-full px-2.5 font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
                >
                  {copiedKey === "composite_back" ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 text-sky-400" />
                  )}
                  <span>{copiedKey === "composite_back" ? "已复制后景" : "复制后景"}</span>
                </button>
                <span className="h-3.5 w-[1px] bg-[var(--canto-hairline)]" />
                <button
                  type="button"
                  onClick={() => void copyUrl("composite_front", compositeFrontUrl)}
                  title={`复制 OBS 前景（皮套前）链接：${compositeFrontUrl}`}
                  className="inline-flex h-full items-center gap-1 rounded-full px-2.5 font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
                >
                  {copiedKey === "composite_front" ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 text-[var(--canto-accent)]" />
                  )}
                  <span>{copiedKey === "composite_front" ? "已复制前景" : "复制前景"}</span>
                </button>
              </div>
            ) : (
              <div className="canto-capsule inline-flex h-8 items-center overflow-hidden rounded-full p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void copyUrl(activeSourceCard.key, activeSourceCard.url)}
                  title={`一键复制当前频道 OBS 地址：${activeSourceCard.url}`}
                  className="inline-flex h-full items-center gap-1.5 rounded-full px-2.5 font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
                >
                  {copiedKey === activeSourceCard.key ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 text-[var(--canto-accent)]" />
                  )}
                  <span>{copiedKey === activeSourceCard.key ? "已复制链接" : "复制本源"}</span>
                </button>
                <span className="h-3.5 w-[1px] bg-[var(--canto-hairline)]" />
                <button
                  type="button"
                  onClick={() => fireflyApi.openExternalUrl(activeSourceCard.url).catch(() => {})}
                  title="在系统浏览器打开当前 OBS 源预览"
                  className="flex h-full items-center justify-center rounded-full px-2 text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                >
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setUseDemoData((v) => !v)}
              title="在内置演示曲目与当前实时播放信号间切换预览"
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-all ${
                useDemoData
                  ? "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink)]"
                  : "border-emerald-500/45 bg-emerald-500/12 text-emerald-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  useDemoData ? "bg-[var(--canto-accent)]" : "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                }`}
              />
              <span>{useDemoData ? "演示样片" : "实况信号"}</span>
            </button>

            <button
              type="button"
              onClick={() => setOutputModalTab("spout")}
              title="用 Spout2 把透明画面直接送进 Shoost、VTS 工作流或 OBS"
              className="canto-capsule inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  spoutStatus?.running
                    ? "animate-pulse bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                    : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              <Zap className="h-3 w-3 text-[var(--canto-accent)]" />
              <span>
                {spoutStatus?.running
                  ? `直连中 · ${spoutStatus.active_sender_count}路`
                  : "画面直连"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setOutputModalTab("obs")}
              title="一键把画面加进 OBS，或复制链接给 OBS / B 站直播姬"
              className="canto-capsule inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  obsStatus?.ws_authenticated
                    ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                    : obsStatus?.obs_running
                    ? "bg-[var(--canto-accent)]"
                    : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              <Radio className="h-3 w-3 text-[var(--canto-accent)]" />
              <span>
                {obsStatus?.ws_authenticated ? "OBS 已连接" : "接到 OBS"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setCinemaExpanded((v) => !v)}
              title={cinemaExpanded ? "恢复双翼调色布局" : "收起右侧调色台，进入全宽剧场审片"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-all ${
                cinemaExpanded
                  ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {cinemaExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">{cinemaExpanded ? "退出扩幕" : "剧场扩幕"}</span>
            </button>
          </div>
        </header>

        {/* MAIN DARKROOM SPLIT STAGE (Zero Outer Scroll) */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
          {/* LEFT WING: CALIBRATED BROADCAST REFERENCE MONITOR + BOTTOM 35MM FILMSTRIP */}
          <div
            className={`flex min-h-0 flex-col gap-2.5 ${
              cinemaExpanded ? "lg:col-span-12" : "lg:col-span-7 xl:col-span-8"
            }`}
          >
            {/* Calibrated Broadcast Reference Monitor (Outer bezel follows Daylight; inner viewport strictly shielded) */}
            <section className="canto-glass-sheet relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
              {/* Monitor Bezel Telemetry Top Strip (Dual-Lighting Native) */}
              <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2 text-[11px] text-[var(--canto-ink-secondary)] select-none">
                <div className="canto-mono flex min-w-0 items-center gap-2 text-[10px] tracking-[0.12em]">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      useDemoData
                        ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]"
                        : "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                    }`}
                  />
                  <span className="shrink-0 font-semibold text-[var(--canto-ink)]">
                    {activeSourceCard.code} · {CHANNEL_TABS.find((c) => c.id === activeChannel)?.label}
                  </span>
                  <span className="hidden opacity-35 sm:inline">·</span>
                  <span className="hidden truncate text-[var(--canto-ink-muted)] sm:inline">
                    {activeChannel === "effect"
                      ? `${formatAspectTag(effW, effH)} · ${effW}×${effH} @60fps · ${Math.round(effectFitScale * 100)}%`
                      : activeChannel === "composite"
                      ? `${formatAspectTag(spoutCfg.stage_composite.width || 1920, spoutCfg.stage_composite.height || 1080)} · ${spoutCfg.stage_composite.width || 1920}×${spoutCfg.stage_composite.height || 1080} · 拖拽排版`
                      : nonEffectFitScale < 0.999
                      ? `1:1 实时监视 · ${Math.round(nonEffectFitScale * 100)}%`
                      : "1:1 真实像素监视"}
                  </span>
                </div>

                {/* Universal 4-Surface Backdrop Switcher (Works on ALL 5 OBS Sources!) */}
                <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                  {BACKDROP_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setBackdrop(m.id)}
                      className={`rounded-md px-2 py-0.5 transition-colors ${
                        backdrop === m.id
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Monitor Screening Glass Viewport (Strictly Shielded from Daylight Theme) */}
              <div
                ref={previewHostRef}
                data-obs-monitor="true"
                style={backdropStyle}
                className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 ${backdropClass}`}
              >
                {/* Cinema Viewfinder Corner Reticle Brackets */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-3 h-3 w-3 border-l border-t border-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-3 h-3 w-3 border-r border-t border-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-3 left-3 h-3 w-3 border-b border-l border-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-3 right-3 h-3 w-3 border-b border-r border-white/25"
                />

                {activeChannel === "composite" ? (
                  /* CH-06 Interactive Visual Free-Drag Composite Editor */
                  <StageCompositeMonitor
                    spoutConfig={spoutCfg}
                    overlay={overlay}
                    effectCfg={effectCfg}
                    stageSource={urlSourceMode}
                    status={previewStatus}
                    nowPlaying={previewNowPlaying}
                    videoNowPlaying={snapshot.now_playing ?? null}
                    videoStatus={snapshot.status}
                    queue={previewQueue}
                    diange={snapshot.config.diange}
                    qiege={snapshot.config.qiege}
                    lyricOffsetMs={effectiveLyricOffsetMs}
                    serverPort={snapshot.config.server_port}
                    useDemoData={useDemoData}
                    effectPreviewBase={effectPreviewBase}
                    hostSize={previewHostSize}
                    selectedWidget={selectedCompositeWidget}
                    onSelectWidget={setSelectedCompositeWidget}
                    showAvatarSilhouette={showCompositeAvatar}
                    showVideoPlaceholder={showCompositeVideoPlaceholder}
                    effectiveLyricPlane={snapshot.effective_lyric_plane ?? null}
                    onChangePlacement={handleCompositePlacementChange}
                  />
                ) : activeChannel === "effect" ? (
                  /* 1:1 True-Resolution Sandboxed /effect.html Stage */
                  <div
                    className="relative overflow-hidden rounded-xl border border-white/20 shadow-[0_20px_54px_rgba(0,0,0,0.52)]"
                    style={{
                      width: `${Math.max(120, Math.round(effW * effectFitScale))}px`,
                      height: `${Math.max(120, Math.round(effH * effectFitScale))}px`,
                    }}
                  >
                    <iframe
                      ref={effectIframeRef}
                      src={effectPreviewUrl}
                      title="歌匣特效字幕源实时预览"
                      className="border-0 bg-transparent"
                      style={{
                        width: `${effW}px`,
                        height: `${effH}px`,
                        transform: `scale(${effectFitScale})`,
                        transformOrigin: "top left",
                      }}
                      allow="autoplay"
                    />
                  </div>
                ) : (
                  /* Live ObsOverlayView for CH-01..04 */
                  <div
                    className={isFluidVideo ? "w-full max-w-[780px]" : undefined}
                    style={
                      !isFluidVideo && nonEffectFitScale < 0.999 && previewContentSize.w > 0
                        ? {
                            width: `${Math.ceil(previewContentSize.w * nonEffectFitScale)}px`,
                            height:
                              previewContentSize.h > 0
                                ? `${Math.ceil(previewContentSize.h * nonEffectFitScale)}px`
                                : undefined,
                            flexShrink: 0,
                          }
                        : undefined
                    }
                  >
                    <div
                      ref={previewInnerRef}
                      className={isFluidVideo ? "w-full" : "inline-block"}
                      style={
                        !isFluidVideo && nonEffectFitScale < 0.999
                          ? {
                              transform: `scale(${nonEffectFitScale})`,
                              transformOrigin: "top left",
                            }
                          : undefined
                      }
                    >
                      <ObsOverlayView
                        widget={effectivePreviewWidget}
                        stageSource={urlSourceMode}
                        status={previewStatus}
                        nowPlaying={previewNowPlaying}
                        queue={previewQueue}
                        overlay={overlay}
                        diange={snapshot.config.diange}
                        qiege={snapshot.config.qiege}
                        volume={snapshot.config.video_volume ?? snapshot.config.volume}
                        muted={true}
                        pauseFadeEnabled={snapshot.config.pause_fade_enabled !== false}
                        pauseFadeMs={snapshot.config.pause_fade_ms ?? 450}
                        videoPlaybackRate={routedLiveRate}
                        lyricOffsetMs={effectiveLyricOffsetMs}
                        serverPort={snapshot.config.server_port}
                        demoClockLoop={
                          useDemoData &&
                          ((activeChannel === "lyrics" && !routedLiveNp) ||
                            (activeChannel === "spectrum" && routedLiveStatus !== "playing"))
                        }
                        isLiveObs={false}
                        audioEnabled={false}
                      />
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* BOTTOM 35MM CONTACT-SHEET FILMSTRIP REEL DOCK */}
            <FilmstripReelDock
              activeChannel={activeChannel}
              activePresetId={activeReelPresetId}
              effectGroupFilter={effectGroupFilter}
              modVisualizers={modVisualizers}
              onChangeEffectGroupFilter={setEffectGroupFilter}
              onSelectPreset={handleSelectReelPreset}
            />
          </div>

          {/* RIGHT WING: BRAUN 3-BANK GRADING CONSOLE OR COMPOSITE INSPECTOR (Hidden when Cinema Expanded) */}
          {!cinemaExpanded && (
            <div className="min-h-0 lg:col-span-5 xl:col-span-4">
              {activeChannel === "composite" ? (
                <StageCompositeInspector
                  spoutConfig={spoutCfg}
                  effectMode={effectCfg.mode}
                  effectTransparent={Boolean(effectCfg.transparent)}
                  effectiveLyricPlane={snapshot.effective_lyric_plane ?? null}
                  lyricPlaneOverridden={Boolean(snapshot.lyric_plane_overridden)}
                  selectedWidget={selectedCompositeWidget}
                  onSelectWidget={setSelectedCompositeWidget}
                  showAvatarSilhouette={showCompositeAvatar}
                  onToggleAvatarSilhouette={setShowCompositeAvatar}
                  showVideoPlaceholder={showCompositeVideoPlaceholder}
                  onToggleVideoPlaceholder={setShowCompositeVideoPlaceholder}
                  onUpdateSpout={commitSpoutConfig}
                  planeShortcut={getActionShortcutLabel(
                    snapshot.config,
                    "toggle_stage_lyric_plane",
                  )}
                  onToggleLiveLyricPlane={(target) => {
                    fireflyApi.toggleStageLyricPlane(target ?? null).catch(() => {});
                  }}
                  onOpenSpoutModal={() => setOutputModalTab("spout")}
                />
              ) : (
                <GradingConsoleDeck
                  activeChannel={activeChannel}
                  snapshot={snapshot}
                  config={snapshot.config}
                  overlay={overlay}
                  videoCfg={videoCfg}
                  lyricsCfg={lyricsCfg}
                  spectrumCfg={spectrumCfg}
                  effectCfg={effectCfg}
                  effectiveLyricOffsetMs={effectiveLyricOffsetMs}
                  obsStatus={obsStatus}
                  systemFonts={systemFonts}
                  loadingFonts={loadingFonts}
                  onRefreshFonts={() => void loadSystemFonts()}
                  onUpdateBoard={updateBoard}
                  onUpdateVideo={updateVideo}
                  onUpdateLyrics={updateLyrics}
                  onUpdateSpectrum={updateSpectrum}
                  onUpdateEffect={updateEffect}
                  onUpdateEffectModeTuning={updateEffectModeTuning}
                  onChangeLyricOffsetMs={(v) =>
                    scheduleSlider("lyric_offset_ms", v, (_latest, val) => {
                      fireflyApi.setLyricOffsetMs(val).catch(() => {});
                    })
                  }
                  effectMods={effectMods}
                  modVisualizers={modVisualizers}
                  modRuntimeErrors={modRuntimeErrors}
                  importingMod={importingMod}
                  modActionMsg={modActionMsg}
                  onImportEffectMod={(file) => void handleImportEffectMod(file)}
                  onToggleEffectMod={(id, enabled, expectedSha256) =>
                    void handleToggleEffectMod(id, enabled, expectedSha256)
                  }
                  onDeleteEffectMod={(id) => void handleDeleteEffectMod(id)}
                  onRefreshMods={() => void loadEffectMods(true)}
                  onUpdatePlayerCapConfig={handleUpdatePlayerCap}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* UNIFIED CANTO STAGE OUTPUT STUDIO (OBS / LIVE + SPOUT2) — mounted only when open */}
      {outputModalTab !== null && (
        <Suspense fallback={null}>
          <StageOutputModal
            tab={outputModalTab}
            onChangeTab={setOutputModalTab}
            onClose={() => setOutputModalTab(null)}
            obsProps={{
              activeChannel,
              onSelectChannel: (ch) => setActiveChannel(ch),
              sourceCards,
              copiedKey,
              onCopyUrl: (key, url) => void copyUrl(key, url),
              separateVideo,
              lyricsSeparate,
              urlSourceMode,
              onToggleSeparateVideo: (v) => updateBoard({ separate_video_source: v }),
              onChangeLyricsMode: (mode) => updateBoard({ lyrics_mode: mode }),
              onChangeUrlSourceMode: setUrlSourceMode,
              obsHost,
              obsPort,
              obsPassword,
              obsHasSavedPw,
              obsPwCleared,
              showObsPw,
              obsStatus,
              probingObs,
              selectedScene,
              injectBoard,
              injectVideo,
              injectLyrics,
              injectSpectrum,
              injectEffect,
              injectingObs,
              refreshingObs,
              obsActionMsg,
              onChangeObsHost: setObsHost,
              onChangeObsPort: setObsPort,
              onChangeObsPassword: (v) => {
                setObsPassword(v);
                setObsPwCleared(false);
              },
              onClearObsPw: () => setObsPwCleared(true),
              onToggleShowObsPw: () => setShowObsPw((v) => !v),
              onProbeObs: () => void runProbeObs(),
              onChangeSelectedScene: setSelectedScene,
              onToggleInject: (key, v) => {
                if (key === "board") setInjectBoard(v);
                else if (key === "video") setInjectVideo(v);
                else if (key === "lyrics") setInjectLyrics(v);
                else if (key === "spectrum") setInjectSpectrum(v);
                else setInjectEffect(v);
              },
              onInjectObs: () => void handleInjectObs(),
              onRefreshObs: () => void handleRefreshObs(),
              config: snapshot.config,
              onUpdatePlayerCapConfig: handleUpdatePlayerCap,
            }}
            spoutProps={{
              config: snapshot.config,
              effectCanvasWidth: effW,
              effectCanvasHeight: effH,
              status: spoutStatus,
              onStatusChange: setSpoutStatus,
              onSwitchVideoAudioToDesktop: async () => {
                await patchDesktopConfig(
                  { video_audio_output: "desktop_preview" },
                  { debounceMs: 0 },
                  cfgRef.current,
                );
              },
              onOpenCompositeEditor: () => {
                setOutputModalTab(null);
                setActiveChannel("composite");
              },
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
