import { useEffect, useMemo, useRef, useState } from "react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import { flushDesktopConfig, patchDesktopConfig } from "../../api/configWriter";
import { reportActionError } from "../../utils/actionErrors";
import {
  cloneCompositeLayout,
  REDACTED_OBS_PASSWORD,
  resolveCompositeLayout,
  resolveDanmakuConfig,
  resolveEffectWidget,
  resolveLyricsWidget,
  resolveSpectrumWidget,
  resolveSpoutConfig,
  resolveVideoWidget,
  type AppConfig,
  type CompositeWidgetPlacement,
  type DanmakuAssistantConfig,
  type EffectModInfo,
  type EffectWidgetConfig,
  type FoliumModVisualizerDescriptor,
  type LyricsWidgetConfig,
  type ObsProbeStatus,
  type ObsSourceParam,
  type OverlayConfig,
  type SpectrumWidgetConfig,
  type SpoutConfig,
  type SpoutStatusSnapshot,
  type StageSnapshot,
  type VideoWidgetConfig,
} from "../../types";
import type { CompositeWidgetId } from "../StageCompositeView";
import {
  canonicalizeDanmakuLayoutId,
  getDanmakuLayoutMeta,
  isCanonicalDanmakuPresetSize,
  isSimpleCustomizableTheme,
  resolveDanmakuVisualConfig,
  resolveOverlayBoardConfig,
  SIMPLE_THEME_STARTER_PRESETS,
} from "../theme/cantoThemeSuites";
import type { BoardLayoutId, DanmakuLayoutId } from "../../types";
import { VIDEO_THEMES, type DarkroomChannel } from "./darkroomPresets";
import { danmakuThemeRegistry } from "../danmaku/platform/themeRegistry";
import { isCoutureSuiteTheme } from "../lyrics/platform/lyricsThemeContract";
import type { ThemeSuiteSyncPayload } from "./ThemeSuiteSyncModal";
import type { EffectEngineFilter } from "./FilmstripReelDock";
import type { PatchbaySourceCard } from "./ObsOutputPanel";
import {
  COMPOSITE_LAYOUT_TEMPLATES,
  detectCompositeTemplateId,
} from "./StageCompositeEditor";

export interface UseOverlayStudioStateParams {
  snapshot: StageSnapshot;
  activeChannel: DarkroomChannel;
  useDemoData: boolean;
  previewHostSize: { w: number; h: number };
}

/**
 * Encapsulates OverlayStudio's debounced overlay/spout/slider draft state, unmount flush,
 * OBS WebSocket v5 controller, Effect Mods manager, system fonts loader, and channel URLs.
 */
export function useOverlayStudioState({
  snapshot,
  activeChannel,
  useDemoData,
  previewHostSize,
}: UseOverlayStudioStateParams) {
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
  const [injectDanmaku, setInjectDanmaku] = useState(false);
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

  // CH-06 Visual Stage Composite Editor draft state
  const [spoutDraft, setSpoutDraft] = useState<SpoutConfig | null>(null);
  const pendingSpoutRef = useRef<SpoutConfig | null>(null);
  const spoutTimerRef = useRef<number | null>(null);

  // CH-07 Danmaku Assistant skin & layout draft state
  const [danmakuDraft, setDanmakuDraft] = useState<DanmakuAssistantConfig | null>(null);
  const pendingDanmakuRef = useRef<DanmakuAssistantConfig | null>(null);
  const danmakuTimerRef = useRef<number | null>(null);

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
    if (overlayTimerRef.current === null) {
      setOverlayDraft(null);
    }
  }, [snapshot.config.overlay]);

  useEffect(() => {
    if (spoutTimerRef.current === null) {
      setSpoutDraft(null);
    }
  }, [snapshot.config.spout]);

  useEffect(() => {
    if (danmakuTimerRef.current === null) {
      setDanmakuDraft(null);
    }
  }, [snapshot.config.danmaku]);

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
    if (danmakuTimerRef.current !== null) {
      window.clearTimeout(danmakuTimerRef.current);
      danmakuTimerRef.current = null;
    }
    const flushedSpout = pendingSpoutRef.current;
    pendingSpoutRef.current = null;
    const flushedDanmaku = pendingDanmakuRef.current;
    pendingDanmakuRef.current = null;
    if (pendingOverlayRef.current || flushedSpout || flushedDanmaku) {
      const toSave = pendingOverlayRef.current;
      pendingOverlayRef.current = null;
      await patchDesktopConfig(
        {
          ...(flushedLyricOffset !== undefined ? { lyric_offset_ms: flushedLyricOffset } : {}),
          ...(toSave ? { overlay: toSave } : {}),
          ...(flushedSpout ? { spout: flushedSpout } : {}),
          ...(flushedDanmaku ? { danmaku: flushedDanmaku } : {}),
        },
        { debounceMs: 0 },
        cfgRef.current,
      ).catch((err) => reportActionError("保存舞台配置", err));
    } else {
      await flushDesktopConfig().catch((err) => reportActionError("保存舞台配置", err));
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
    if (injectDanmaku) widgets.push("danmaku");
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
  const danmakuCfg = useMemo(
    () => resolveDanmakuConfig(danmakuDraft ?? snapshot.config.danmaku),
    [danmakuDraft, snapshot.config.danmaku],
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
        patchDesktopConfig({ spout: toSave }, { debounceMs: 0 }, cfgRef.current).catch((err) =>
          reportActionError("保存 Spout2 舞台配置", err),
        );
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
      ...(nextLayout[widgetId] ?? { x: 0.15, y: 0.5, scale: 0.9, opacity: 1.0, z_index: 35 }),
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
  const danmakuUrl = `${baseUrl}?widget=danmaku`;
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

  // Preload custom effect mods on Darkroom mount so the CH-05 pill badge shows exact count immediately
  useEffect(() => {
    void loadEffectMods(false);
  }, []);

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
        patchDesktopConfig({ overlay: toSave }, { debounceMs: 0 }, cfgRef.current).catch((err) =>
          reportActionError("保存舞台样式配置", err),
        );
      }
    }, 90);
  };

  const updateDanmaku = (patch: Partial<DanmakuAssistantConfig>, immediate = false) => {
    const base = resolveDanmakuConfig(pendingDanmakuRef.current ?? cfgRef.current.danmaku);
    const next: DanmakuAssistantConfig = { ...base, ...patch };
    setDanmakuDraft(next);
    pendingDanmakuRef.current = next;
    if (danmakuTimerRef.current !== null) {
      window.clearTimeout(danmakuTimerRef.current);
      danmakuTimerRef.current = null;
    }
    const flush = () => {
      danmakuTimerRef.current = null;
      const toSave = pendingDanmakuRef.current;
      pendingDanmakuRef.current = null;
      if (toSave) {
        patchDesktopConfig({ danmaku: toSave }, { debounceMs: 0 }, cfgRef.current).catch((err) =>
          reportActionError("保存弹幕姬配置", err),
        );
      }
    };
    if (immediate) {
      flush();
    } else {
      danmakuTimerRef.current = window.setTimeout(flush, 90);
    }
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
        desc: "10 套舞台排版 × 8 种独立逐字动效 × 10 套内置主题，支持真频谱联动",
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
      {
        key: "danmaku",
        code: "CH-07",
        title: "实时弹幕姬",
        sizeHint: `${danmakuCfg.overlay_width} × ${danmakuCfg.overlay_height}`,
        desc: "7 套空间排版 × 10 套内置主题 × 5 档身份区分与礼物特效，支持 Spout2 合批",
        url: danmakuUrl,
        accent: "#fb923c",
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
    danmakuUrl,
    danmakuCfg.overlay_width,
    danmakuCfg.overlay_height,
  ]);

  const activeSourceCard = sourceCards.find((s) => s.key === activeChannel) ?? sourceCards[0];

  const resolvedBoard = resolveOverlayBoardConfig(overlay);
  const resolvedDanmaku = resolveDanmakuVisualConfig(danmakuCfg);

  const activeReelPresetId =
    activeChannel === "board"
      ? resolvedBoard.board_layout
      : activeChannel === "video"
        ? videoCfg.theme
        : activeChannel === "lyrics"
          ? lyricsCfg.effect_style || "morpho_stage"
          : activeChannel === "spectrum"
            ? spectrumCfg.style || "mirror"
            : activeChannel === "composite"
              ? detectCompositeTemplateId(spoutCfg)
              : activeChannel === "danmaku"
                ? canonicalizeDanmakuLayoutId(resolvedDanmaku.overlay_layout)
                : effectCfg.mode;

  const handleSelectReelPreset = (id: string) => {
    if (activeChannel === "board") {
      // Strictly changes spatial layout without overwriting theme or custom colors!
      updateBoard({ board_layout: id as BoardLayoutId });
    } else if (activeChannel === "video") {
      const hit = VIDEO_THEMES.find((t) => t.id === id);
      updateVideo({ theme: id, ...(hit ? { accent_color: hit.accent } : {}) });
    } else if (activeChannel === "lyrics") {
      updateLyrics({ effect_style: id });
    } else if (activeChannel === "spectrum") {
      updateSpectrum({ style: id });
    } else if (activeChannel === "danmaku") {
      // Strictly changes spatial layout without overwriting theme or custom colors!
      // Auto-fits canvas size on orientation flip (portrait <-> handscroll <-> ribbon) or canonical preset sizes.
      const prevMeta = getDanmakuLayoutMeta(resolvedDanmaku.overlay_layout);
      const nextMeta = getDanmakuLayoutMeta(id);
      const shouldAutoSize =
        prevMeta.orientation !== nextMeta.orientation ||
        isCanonicalDanmakuPresetSize(
          resolvedDanmaku.overlay_width,
          resolvedDanmaku.overlay_height,
        );
      updateDanmaku(
        {
          overlay_layout: id as DanmakuLayoutId,
          ...(shouldAutoSize
            ? {
                overlay_width: nextMeta.recommendedSize.w,
                overlay_height: nextMeta.recommendedSize.h,
              }
            : {}),
        },
        true,
      );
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

  const applyThemeSuiteToCoreStages = (payload: ThemeSuiteSyncPayload) => {
    const baseOverlay = pendingOverlayRef.current ?? cfgRef.current.overlay;
    const curBoard = resolveOverlayBoardConfig(baseOverlay);
    const curLyrics = resolveLyricsWidget(baseOverlay);
    const curDanmaku = resolveDanmakuVisualConfig(
      pendingDanmakuRef.current ?? cfgRef.current.danmaku,
    );
    const isSimple = isSimpleCustomizableTheme(payload.theme);
    const simplePreset =
      isSimple && payload.paletteMode === "palette"
        ? SIMPLE_THEME_STARTER_PRESETS.find((p) => p.id === payload.paletteId) ??
          SIMPLE_THEME_STARTER_PRESETS[0]
        : null;

    const currentFont =
      activeChannel === "lyrics"
        ? curLyrics.font_family
        : activeChannel === "danmaku"
          ? curDanmaku.font_family
          : baseOverlay.font_family;

    const isCoutureSuite = isCoutureSuiteTheme(payload.theme);
    const danmakuDefaultVariant =
      payload.theme === "prism"
        ? "stained_cathedral"
        : danmakuThemeRegistry.getManifest(payload.theme)?.variants?.[0]?.id ?? "";

    let nextOverlay: OverlayConfig = { ...baseOverlay };
    if (payload.applyBoard) {
      nextOverlay = {
        ...nextOverlay,
        board_layout: curBoard.board_layout,
        theme: payload.theme,
        color_mode: isSimple ? "custom" : "theme_native",
        ...(simplePreset
          ? {
              bg_color: simplePreset.bg_color,
              frame_border_color: simplePreset.frame_border_color,
              card_bg_color: simplePreset.card_bg_color,
              card_border_color: simplePreset.card_border_color,
              accent_color: simplePreset.accent_color,
              accent_secondary_color: simplePreset.accent_secondary_color,
              text_color: simplePreset.text_color,
              muted_text_color: simplePreset.muted_color,
              stroke_color: simplePreset.stroke_color,
            }
          : {}),
        ...(payload.syncFontFamily && currentFont ? { font_family: currentFont } : {}),
      };
    }

    if (payload.applyLyrics) {
      nextOverlay = {
        ...nextOverlay,
        lyrics: {
          ...curLyrics,
          theme: payload.theme,
          color_mode: isSimple ? "custom" : "theme_native",
          ...(simplePreset
            ? {
                bg_color: simplePreset.bg_color,
                frame_border_color: simplePreset.frame_border_color,
                accent_color: simplePreset.accent_color,
                accent_secondary_color: simplePreset.accent_secondary_color,
                unfilled_color: simplePreset.unfilled_color,
                text_color: simplePreset.text_color,
                roma_color: simplePreset.roma_color,
                stroke_color: simplePreset.stroke_color,
              }
            : {}),
          ...(payload.syncFontFamily && currentFont ? { font_family: currentFont } : {}),
        },
      };
    }

    let nextDanmaku: DanmakuAssistantConfig | null = null;
    if (payload.applyDanmaku) {
      nextDanmaku = {
        ...curDanmaku,
        overlay_layout: curDanmaku.overlay_layout,
        theme: payload.theme,
        ...(isCoutureSuite ? { theme_variant: danmakuDefaultVariant } : {}),
        color_mode: isSimple ? "custom" : "theme_native",
        ...(simplePreset
          ? {
              bg_color: simplePreset.bg_color,
              frame_border_color: simplePreset.frame_border_color,
              card_bg_color: simplePreset.card_bg_color,
              card_border_color: simplePreset.card_border_color,
              gift_card_bg_color: simplePreset.gift_card_bg_color,
              accent_color: simplePreset.accent_color,
              accent_secondary_color: simplePreset.accent_secondary_color,
              name_color: simplePreset.name_color,
              text_color: simplePreset.text_color,
              meta_color: simplePreset.muted_color,
              stroke_color: simplePreset.stroke_color,
            }
          : {}),
        ...(payload.syncFontFamily && currentFont ? { font_family: currentFont } : {}),
      };
    }

    if (overlayTimerRef.current !== null) {
      window.clearTimeout(overlayTimerRef.current);
      overlayTimerRef.current = null;
    }
    if (danmakuTimerRef.current !== null) {
      window.clearTimeout(danmakuTimerRef.current);
      danmakuTimerRef.current = null;
    }

    const patch: Partial<AppConfig> = {};
    if (payload.applyBoard || payload.applyLyrics) {
      setOverlayDraft(nextOverlay);
      pendingOverlayRef.current = null;
      patch.overlay = nextOverlay;
    }
    if (nextDanmaku) {
      setDanmakuDraft(nextDanmaku);
      pendingDanmakuRef.current = null;
      patch.danmaku = nextDanmaku;
    }

    patchDesktopConfig(patch, { debounceMs: 0 }, cfgRef.current).catch((err) =>
      reportActionError("一键同步主题套装", err),
    );
  };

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

  const handleSwitchVideoAudioToDesktop = async () => {
    await patchDesktopConfig(
      { video_audio_output: "desktop_preview" },
      { debounceMs: 0 },
      cfgRef.current,
    );
  };

  return {
    // Draft & resolved channel configs
    overlay,
    spoutCfg,
    danmakuCfg,
    videoCfg,
    lyricsCfg,
    spectrumCfg,
    effectCfg,
    effectiveLyricOffsetMs,
    separateVideo,
    lyricsSeparate,
    isComposite2Layer,
    // Channel URLs & preview geometry
    urlSourceMode,
    setUrlSourceMode,
    copiedKey,
    copyUrl,
    compositeBackUrl,
    compositeFrontUrl,
    effectPreviewBase,
    effectPreviewUrl,
    effW,
    effH,
    effectFitScale,
    sourceCards,
    activeSourceCard,
    activeReelPresetId,
    // Mutators & draft controllers
    scheduleSlider,
    commitSpoutConfig,
    handleCompositePlacementChange,
    updateBoard,
    updateDanmaku,
    updateVideo,
    updateLyrics,
    updateSpectrum,
    updateEffect,
    updateEffectModeTuning,
    handleSelectReelPreset,
    applyThemeSuiteToCoreStages,
    handleUpdatePlayerCap,
    handleSwitchVideoAudioToDesktop,
    // Spout2 live status
    spoutStatus,
    setSpoutStatus,
    // Fonts & Effect Mods
    systemFonts,
    loadingFonts,
    loadSystemFonts,
    effectGroupFilter,
    setEffectGroupFilter,
    effectIframeRef,
    effectMods,
    modVisualizers,
    modRuntimeErrors,
    importingMod,
    modActionMsg,
    loadEffectMods,
    handleImportEffectMod,
    handleToggleEffectMod,
    handleDeleteEffectMod,
    // OBS WebSocket controller
    obsHost,
    setObsHost,
    obsPort,
    setObsPort,
    obsPassword,
    setObsPassword,
    obsHasSavedPw,
    obsPwCleared,
    setObsPwCleared,
    showObsPw,
    setShowObsPw,
    obsStatus,
    probingObs,
    selectedScene,
    setSelectedScene,
    injectBoard,
    setInjectBoard,
    injectVideo,
    setInjectVideo,
    injectLyrics,
    setInjectLyrics,
    injectSpectrum,
    setInjectSpectrum,
    injectEffect,
    setInjectEffect,
    injectDanmaku,
    setInjectDanmaku,
    injectingObs,
    refreshingObs,
    obsActionMsg,
    runProbeObs,
    handleInjectObs,
    handleRefreshObs,
  };
}
