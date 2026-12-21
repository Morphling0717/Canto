/**
 * Spout2 Offscreen WebView2 Bresenham Fractional Phase Frame Pacer.
 *
 * MUST be imported as the VERY FIRST import in `effect-main.tsx` and `overlay-main.tsx`
 * (before `framer-motion`, `pixi.js`, `three`, or `@react-three/fiber` capture
 * `window.requestAnimationFrame` at module evaluation time).
 *
 * - Strictly scoped to `?spout=1` offscreen capture pages (zero impact on main Canto UI or OBS).
 * - Prevents 144Hz / 165Hz / 180Hz / 240Hz gaming monitors from rendering 2.4x-4x excess WebGL /
 *   Canvas2D frames only to be discarded by Rust's Spout2 target_fps gate.
 * - Uses a Bresenham fractional phase accumulator with half-VSync tolerance so non-integer refresh
 *   ratios (e.g. 60fps on 144Hz or 165Hz) converge to exact 60.00 FPS instead of aliasing to 48/55 FPS.
 * - Exposes `window.__cantoSetSpoutFps(fps)` so Rust can dynamically drop offscreen rendering to
 *   true 2fps when idle/paused and restore full target_fps immediately on playback.
 */

type RafCallback = FrameRequestCallback;
type RafFn = (cb: RafCallback) => number;
type CancelRafFn = (id: number) => void;

export interface PhasePacerState {
  targetFps: number;
  periodMs: number;
  duePerf: number;
  lastNativeTs: number;
  displayPeriodMs: number;
  forceNext: boolean;
}

export function createPhasePacerState(targetFps: number): PhasePacerState {
  const clamped = clampSpoutFps(targetFps);
  return {
    targetFps: clamped,
    periodMs: 1000 / clamped,
    duePerf: 0,
    lastNativeTs: 0,
    displayPeriodMs: 0,
    forceNext: false,
  };
}

export function clampSpoutFps(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 60;
  return Math.max(1, Math.min(240, Math.round(fps)));
}

/**
 * Pure Bresenham fractional phase step — returns `true` when the current display VSync
 * `timestamp` should execute the queued animation frame callbacks.
 */
export function shouldFirePhasePacedTick(state: PhasePacerState, timestamp: number): boolean {
  if (state.lastNativeTs > 0) {
    const dt = timestamp - state.lastNativeTs;
    if (dt >= 2.0 && dt <= 40.0) {
      state.displayPeriodMs =
        state.displayPeriodMs === 0 ? dt : state.displayPeriodMs * 0.8 + dt * 0.2;
    }
  }
  state.lastNativeTs = timestamp;

  if (state.forceNext) {
    state.forceNext = false;
    state.duePerf = timestamp + state.periodMs;
    return true;
  }

  // Pass through every native VSync when target_fps >= monitor refresh rate (within 4% jitter)
  if (
    state.targetFps >= 240 ||
    (state.displayPeriodMs > 0 && state.periodMs <= state.displayPeriodMs * 1.04)
  ) {
    state.duePerf = timestamp + state.periodMs;
    return true;
  }

  const halfVsync = state.displayPeriodMs > 0 ? state.displayPeriodMs * 0.46 : 2.5;

  if (state.duePerf === 0) {
    state.duePerf = timestamp + state.periodMs;
    return true;
  }

  if (timestamp + halfVsync < state.duePerf) {
    return false;
  }

  // Advance by exact target period (Bresenham fractional accumulation); re-anchor on large hitches
  if (timestamp - state.duePerf > state.periodMs * 1.5) {
    state.duePerf = timestamp + state.periodMs;
  } else {
    state.duePerf += state.periodMs;
  }
  return true;
}

type SpoutPacedWindow = Window & {
  __cantoNativeRaf?: RafFn;
  __cantoNativeCancelRaf?: CancelRafFn;
  __cantoSetSpoutFps?: (fps: number) => void;
  __cantoRequestSpoutRepaint?: () => void;
  __cantoSpoutFpsInstalled?: boolean;
  __cantoPendingFps?: number;
};

function installSpoutFrameRateLimiterIfNeeded(): void {
  if (typeof window === "undefined") return;
  const win = window as SpoutPacedWindow;
  if (win.__cantoSpoutFpsInstalled) return;

  const params = new URLSearchParams(window.location.search);
  if (params.get("spout") !== "1") return;

  const pendingFps =
    typeof win.__cantoPendingFps === "number" && Number.isFinite(win.__cantoPendingFps)
      ? win.__cantoPendingFps
      : null;
  if (pendingFps !== null) {
    delete win.__cantoPendingFps;
  }
  const rawFps = pendingFps ?? Number(params.get("fps") || "60");
  const state = createPhasePacerState(rawFps);

  const nativeRaf: RafFn = (cb) => (win.__cantoNativeRaf ?? window.requestAnimationFrame).call(window, cb);
  const nativeCancel: CancelRafFn = (id) =>
    (win.__cantoNativeCancelRaf ?? window.cancelAnimationFrame).call(window, id);

  win.__cantoNativeRaf = window.requestAnimationFrame.bind(window);
  win.__cantoNativeCancelRaf = window.cancelAnimationFrame.bind(window);
  win.__cantoSpoutFpsInstalled = true;

  let nextHandle = 1;
  let nativeHandle: number | null = null;
  const callbacks = new Map<number, RafCallback>();

  const scheduleNative = () => {
    if (nativeHandle !== null || callbacks.size === 0) return;
    nativeHandle = nativeRaf(onNativeTick);
  };

  const onNativeTick = (timestamp: number) => {
    nativeHandle = null;
    if (callbacks.size === 0) return;

    if (!shouldFirePhasePacedTick(state, timestamp)) {
      scheduleNative();
      return;
    }

    const handles = Array.from(callbacks.keys());
    for (const h of handles) {
      const cb = callbacks.get(h);
      if (!cb) continue;
      callbacks.delete(h);
      try {
        cb(timestamp);
      } catch (err) {
        console.error("[Canto SpoutFrameLimiter] rAF callback error:", err);
      }
    }

    scheduleNative();
  };

  window.requestAnimationFrame = (callback: RafCallback): number => {
    const id = nextHandle++;
    callbacks.set(id, callback);
    scheduleNative();
    return id;
  };

  window.cancelAnimationFrame = (handle: number): void => {
    callbacks.delete(handle);
    if (callbacks.size === 0 && nativeHandle !== null) {
      nativeCancel(nativeHandle);
      nativeHandle = null;
    }
  };

  win.__cantoSetSpoutFps = (nextFps: number) => {
    const clamped = clampSpoutFps(nextFps);
    if (clamped === state.targetFps) return;
    state.targetFps = clamped;
    state.periodMs = 1000 / clamped;
    state.duePerf = 0;
    state.forceNext = true;
    scheduleNative();
  };

  win.__cantoRequestSpoutRepaint = () => {
    state.forceNext = true;
    scheduleNative();
    try {
      window.dispatchEvent(new CustomEvent("canto-spout-repaint"));
    } catch {
      // ignore
    }
  };
}

installSpoutFrameRateLimiterIfNeeded();
