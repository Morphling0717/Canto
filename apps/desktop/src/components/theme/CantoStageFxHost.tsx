import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CantoThemeId, FxQualityTier } from "../../types";
import {
  CantoFxScheduler,
  DEFAULT_FX_BUDGETS,
  type FxBurstRequest,
  type FxEventPriority,
} from "./cantoFxBudget";
import { spawnThemeBurstParticles } from "./cantoFxAtlas";
import { CantoStageCanvasFx } from "./CantoStageCanvasFx";
import { getThemeSuiteMeta } from "./cantoThemeSuites";
import {
  getActiveExternalThemePack,
  resolveThemePackAssetUrl,
} from "./externalThemePacks";
import { useStageRenderScale } from "../../utils/stageViewport";

type PixiRendererInstance = import("./CantoStagePixiFx").CantoStagePixiFx;

export interface StageFxBurstInput {
  id: string;
  theme: CantoThemeId | string;
  accent: string;
  secondary: string;
  priority: FxEventPriority;
  intensity?: number;
  originX?: number;
  originY?: number;
  coalesceKey?: string;
}

export interface CantoStageFxHandle {
  triggerBurst: (input: StageFxBurstInput) => void;
  clearParticles: () => void;
}

export interface CantoFxRuntimeDiagnostics {
  webglContextsCreated: number;
  webglContextsActive: number;
  canvasFallbacks: number;
  tickerRunningCount: number;
}

const globalFxDiag: CantoFxRuntimeDiagnostics = {
  webglContextsCreated: 0,
  webglContextsActive: 0,
  canvasFallbacks: 0,
  tickerRunningCount: 0,
};

function publishDiag() {
  if (typeof window !== "undefined") {
    (window as unknown as Record<string, unknown>).__cantoFxStats = { ...globalFxDiag };
  }
}

export interface StageFxContextValue {
  submitBurst: (input: StageFxBurstInput) => void;
  clearParticles: () => void;
  isSharedStage: boolean;
}

const StageFxContext = createContext<StageFxContextValue | null>(null);

export function useSharedStageFx(): StageFxContextValue | null {
  return useContext(StageFxContext);
}

export interface CantoStageFxHostProps {
  /** Active theme ID (switching theme clears active particles without recreating WebGL context!) */
  theme: CantoThemeId | string;
  quality: FxQualityTier;
  enabled: boolean;
  fxIntensity: number;
  className?: string;
  /** Optional ref for imperative burst triggering */
  hostRef?: React.Ref<CantoStageFxHandle>;
}

type ActiveBackendMode = "idle" | "pixi" | "canvas2d" | "disabled";

/**
 * Single-owner per-WebView2 2D FX Host (V3.4 compliant):
 * 1. TRUE demand-driven initialization: even in `full` mode, mounts NO `<canvas>` and NEVER
 *    imports PixiJS until the first real particle celebration arrives!
 * 2. Strict 3-tier fallback: `PixiJS WebGL2 -> NEW HTMLCanvasElement Canvas 2D -> DOM/SVG only`
 *    (never attempts `getContext("2d")` on a WebGL-bound canvas!).
 * 3. Theme switches NEVER destroy or recreate the WebGL context or re-bake the 512×256 atlas.
 * 4. Auto-sleeps ticker after idle & pauses immediately when `document.hidden` is true.
 * 5. Enforces hard concurrency, particle, expiration, and coalescing budgets via `CantoFxScheduler`.
 */
export const CantoStageFxHost: React.FC<CantoStageFxHostProps> = ({
  theme,
  quality,
  enabled,
  fxIntensity,
  className = "",
  hostRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [backendMode, setBackendMode] = useState<ActiveBackendMode>("idle");
  // Incrementing `canvasKey` forces React to unmount any WebGL-bound `<canvas>` and mount a FRESH
  // `<canvas>` element whenever transitioning to Canvas 2D fallback (HTML Canvas spec requirement).
  const [canvasKey, setCanvasKey] = useState(0);

  const schedulerRef = useRef<CantoFxScheduler>(new CantoFxScheduler(quality));
  const pixiRef = useRef<PixiRendererInstance | null>(null);
  const canvasFxRef = useRef<CantoStageCanvasFx | null>(null);
  const pixiLoadingRef = useRef(false);
  const pendingBurstsRef = useRef<StageFxBurstInput[]>([]);
  const tickerRunningRef = useRef(false);
  const webglDegradedRef = useRef(false);
  const prevThemeRef = useRef(theme);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 320, h: 320 });
  const stageRenderScale = useStageRenderScale();
  const renderScaleRef = useRef<number>(stageRenderScale);
  renderScaleRef.current = stageRenderScale;

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const intensityRef = useRef(fxIntensity);
  intensityRef.current = fxIntensity;

  const setTickerTracked = useCallback((running: boolean) => {
    if (tickerRunningRef.current === running) return;
    tickerRunningRef.current = running;
    globalFxDiag.tickerRunningCount = Math.max(
      0,
      globalFxDiag.tickerRunningCount + (running ? 1 : -1),
    );
    publishDiag();
  }, []);

  const teardownBackends = useCallback(() => {
    if (pixiRef.current) {
      pixiRef.current.destroy();
      pixiRef.current = null;
      globalFxDiag.webglContextsActive = Math.max(0, globalFxDiag.webglContextsActive - 1);
      publishDiag();
    }
    if (canvasFxRef.current) {
      canvasFxRef.current.destroy();
      canvasFxRef.current = null;
    }
    setTickerTracked(false);
    pixiLoadingRef.current = false;
  }, [setTickerTracked]);

  // Update budget when quality changes; teardown WebGL when leaving `full` or disabling
  useEffect(() => {
    schedulerRef.current.setBudget(enabled && fxIntensity > 0.02 ? quality : "minimal");
    if (!enabled || fxIntensity <= 0.02 || quality === "minimal") {
      pendingBurstsRef.current = [];
      schedulerRef.current.clear();
      teardownBackends();
      setBackendMode("idle");
      return;
    }
    if (quality === "reduced" && backendMode === "pixi") {
      teardownBackends();
      setCanvasKey((k) => k + 1);
      setBackendMode("idle");
    } else if (quality === "full" && backendMode === "canvas2d" && !webglDegradedRef.current) {
      teardownBackends();
      setCanvasKey((k) => k + 1);
      setBackendMode("idle");
    }
  }, [quality, enabled, fxIntensity, backendMode, teardownBackends]);

  // Switching theme clears ONLY active particles — NEVER destroys WebGL context or atlas!
  useEffect(() => {
    if (prevThemeRef.current !== theme) {
      prevThemeRef.current = theme;
      schedulerRef.current.clear();
      pixiRef.current?.clearParticles();
      canvasFxRef.current?.clearParticles();
    }
  }, [theme]);

  // Measure host container smoothly without triggering layout loops
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = Math.max(32, el.clientWidth);
      const h = Math.max(32, el.clientHeight);
      sizeRef.current = { w, h };
      pixiRef.current?.resize(w, h);
      canvasFxRef.current?.resize(w, h);
    };
    syncSize();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [backendMode, canvasKey]);

  // Pause immediately when page/window becomes hidden
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => {
      const hidden = document.hidden;
      pixiRef.current?.setPaused(hidden);
      canvasFxRef.current?.setPaused(hidden);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Unmount ownership teardown
  useEffect(() => {
    return () => {
      pendingBurstsRef.current = [];
      schedulerRef.current.clear();
      teardownBackends();
    };
  }, [teardownBackends]);

  const dispatchToActiveRenderer = useCallback((input: StageFxBurstInput) => {
    if (!enabledRef.current || intensityRef.current <= 0.02 || qualityRef.current === "minimal") {
      return;
    }
    if (typeof document !== "undefined" && document.hidden) return;

    const now = performance.now();
    const req: FxBurstRequest = {
      id: input.id,
      priority: input.priority,
      intensity: (input.intensity ?? 1) * intensityRef.current,
      createdAtMs: now,
      originX: input.originX,
      originY: input.originY,
      accentOverride: input.accent,
      secondaryOverride: input.secondary,
      coalesceKey: input.coalesceKey,
    };

    const res = schedulerRef.current.submit(req, now);
    if (!res.started) return;

    const meta = getThemeSuiteMeta(input.theme);
    const extPack = getActiveExternalThemePack(input.theme);
    const resolvedCustomSprites = extPack?.fx?.custom_sprites
      ?.map((u) => resolveThemePackAssetUrl(u))
      .filter((u): u is string => Boolean(u));
    const { w, h } = sizeRef.current;
    const particles = spawnThemeBurstParticles({
      motif: meta.fxMotif,
      customFx: extPack?.fx ?? null,
      resolvedCustomSprites,
      count: res.started.allocatedParticles,
      width: w,
      height: h,
      originX: input.originX ?? 0.5,
      originY: input.originY ?? 0.52,
      accent: input.accent || meta.accent,
      secondary: input.secondary || meta.secondary,
      durationMs: res.started.durationMs,
      isCritical: input.priority === "critical",
    });

    const cap = DEFAULT_FX_BUDGETS[qualityRef.current].maxTotalParticles;
    if (pixiRef.current) {
      pixiRef.current.addParticles(particles, cap);
    } else if (canvasFxRef.current) {
      canvasFxRef.current.addParticles(particles, cap);
    }
  }, []);

  const flushPendingBursts = useCallback(() => {
    if (pendingBurstsRef.current.length === 0) return;
    const batch = pendingBurstsRef.current.splice(0, 4);
    for (const item of batch) {
      dispatchToActiveRenderer(item);
    }
  }, [dispatchToActiveRenderer]);

  // Initialize PixiJS (dynamic import) or Canvas 2D once the dedicated `<canvas>` mounts
  useEffect(() => {
    if (backendMode === "idle" || backendMode === "disabled") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    const { w, h } = sizeRef.current;

    if (backendMode === "pixi") {
      if (pixiRef.current || pixiLoadingRef.current) return;
      pixiLoadingRef.current = true;
      void import("./CantoStagePixiFx")
        .then(async ({ CantoStagePixiFx }) => {
          if (cancelled || !canvasRef.current) return;
          const renderer = await CantoStagePixiFx.create({
            canvas: canvasRef.current,
            width: w,
            height: h,
            resolution: Math.min(2, Math.max(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, renderScaleRef.current)),
            idleSleepMs: 300,
            onTickerStateChange: setTickerTracked,
            onContextLost: () => {
              // Strict HTML Canvas rule: unmount dead WebGL canvas & mount a BRAND-NEW <canvas> for Canvas 2D!
              webglDegradedRef.current = true;
              globalFxDiag.canvasFallbacks += 1;
              publishDiag();
              teardownBackends();
              schedulerRef.current.setBudget("reduced");
              setCanvasKey((k) => k + 1);
              setBackendMode("canvas2d");
            },
          });
          if (cancelled) {
            renderer.destroy();
            return;
          }
          pixiRef.current = renderer;
          pixiLoadingRef.current = false;
          globalFxDiag.webglContextsCreated += 1;
          globalFxDiag.webglContextsActive += 1;
          publishDiag();
          if (typeof document !== "undefined" && document.hidden) {
            renderer.setPaused(true);
          }
          flushPendingBursts();
        })
        .catch(() => {
          if (cancelled) return;
          pixiLoadingRef.current = false;
          webglDegradedRef.current = true;
          globalFxDiag.canvasFallbacks += 1;
          publishDiag();
          teardownBackends();
          schedulerRef.current.setBudget("reduced");
          // Swap to fresh `<canvas>` for Canvas 2D fallback
          setCanvasKey((k) => k + 1);
          setBackendMode("canvas2d");
        });
      return () => {
        cancelled = true;
      };
    }

    if (backendMode === "canvas2d") {
      if (canvasFxRef.current) return;
      const c2d = new CantoStageCanvasFx(
        canvas,
        w,
        h,
        setTickerTracked,
        Math.min(2, Math.max(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, renderScaleRef.current)),
      );
      if (!c2d.isUsable) {
        c2d.destroy();
        setBackendMode("disabled");
        return;
      }
      canvasFxRef.current = c2d;
      if (typeof document !== "undefined" && document.hidden) {
        c2d.setPaused(true);
      }
      flushPendingBursts();
      return () => {
        cancelled = true;
      };
    }
  }, [backendMode, canvasKey, flushPendingBursts, setTickerTracked, teardownBackends]);

  const triggerBurst = useCallback(
    (input: StageFxBurstInput) => {
      if (!enabledRef.current || intensityRef.current <= 0.02 || qualityRef.current === "minimal") {
        return;
      }
      if (typeof document !== "undefined" && document.hidden) return;
      if (backendMode === "disabled") return;

      // Renderer already ready -> dispatch immediately with zero delay
      if (pixiRef.current || canvasFxRef.current) {
        dispatchToActiveRenderer(input);
        return;
      }

      // First real particle demand: queue briefly and mount the appropriate backend on demand!
      if (pendingBurstsRef.current.length < 4) {
        pendingBurstsRef.current.push(input);
      }
      if (backendMode === "idle") {
        if (qualityRef.current === "full" && !webglDegradedRef.current) {
          setBackendMode("pixi");
        } else {
          setBackendMode("canvas2d");
        }
      }
    },
    [backendMode, dispatchToActiveRenderer],
  );

  const clearParticles = useCallback(() => {
    pendingBurstsRef.current = [];
    schedulerRef.current.clear();
    pixiRef.current?.clearParticles();
    canvasFxRef.current?.clearParticles();
  }, []);

  useImperativeHandle(
    hostRef,
    () => ({
      triggerBurst,
      clearParticles,
    }),
    [triggerBurst, clearParticles],
  );

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-canto-fx-backend={backendMode}
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {(backendMode === "pixi" || backendMode === "canvas2d") && (
        <canvas
          key={canvasKey}
          ref={canvasRef}
          className="h-full w-full block"
          style={{ background: "transparent" }}
        />
      )}
    </div>
  );
};

export interface StageFxProviderProps {
  theme: CantoThemeId | string;
  quality: FxQualityTier;
  enabled: boolean;
  fxIntensity: number;
  children: React.ReactNode;
}

/**
 * Wraps a multi-widget WebView2 stage (e.g. `06 全包舞台` `StageCompositeView`) so
 * Song Board, Lyrics, and Danmaku share ONE single `CantoStageFxHost` & WebGL context.
 */
export const StageFxProvider: React.FC<StageFxProviderProps> = ({
  theme,
  quality,
  enabled,
  fxIntensity,
  children,
}) => {
  const hostRef = useRef<CantoStageFxHandle | null>(null);

  const ctxVal = useMemo<StageFxContextValue>(
    () => ({
      submitBurst: (input) => hostRef.current?.triggerBurst(input),
      clearParticles: () => hostRef.current?.clearParticles(),
      isSharedStage: true,
    }),
    [],
  );

  return (
    <StageFxContext.Provider value={ctxVal}>
      {children}
      <CantoStageFxHost
        hostRef={hostRef}
        theme={theme}
        quality={quality}
        enabled={enabled}
        fxIntensity={fxIntensity}
        className="z-[95]"
      />
    </StageFxContext.Provider>
  );
};
