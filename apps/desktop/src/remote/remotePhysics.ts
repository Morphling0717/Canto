import { flushSync } from "react-dom";

/**
 * Zero-dependency tactile physics, haptics, and radial ink-wave transitions
 * engineered specifically for Canto Mobile PWA Remote (60-120Hz GPU compositor).
 */

export interface SpringState {
  value: number;
  velocity: number;
}

export interface SpringConfig {
  stiffness: number;
  damping: number;
  precision?: number;
}

export const SPRING_SNAPPY: SpringConfig = {
  stiffness: 340,
  damping: 30,
  precision: 0.25,
};

export const SPRING_SILK: SpringConfig = {
  stiffness: 190,
  damping: 26,
  precision: 0.2,
};

export const SPRING_BOUNCY: SpringConfig = {
  stiffness: 420,
  damping: 24,
  precision: 0.25,
};

/**
 * Semi-implicit Euler 1D spring integrator.
 * Returns `true` if still in motion, `false` once cleanly settled at `target`.
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dtSec: number,
  cfg: SpringConfig = SPRING_SNAPPY,
): boolean {
  const dt = Math.min(Math.max(dtSec, 0.001), 0.033);
  const precision = cfg.precision ?? 0.2;
  const displacement = state.value - target;
  const force = -cfg.stiffness * displacement - cfg.damping * state.velocity;
  state.velocity += force * dt;
  state.value += state.velocity * dt;

  if (Math.abs(state.value - target) <= precision && Math.abs(state.velocity) <= precision * 4) {
    state.value = target;
    state.velocity = 0;
    return false;
  }
  return true;
}

function tryVibrate(pattern: number | number[]) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // Silent no-op on iOS Safari / unsupported runtimes
  }
}

export function hapticTick() {
  tryVibrate(6);
}

export function hapticDetent() {
  tryVibrate(4);
}

export function hapticCommit() {
  tryVibrate([10, 24, 8]);
}

export function hapticWarn() {
  tryVibrate([16, 36, 16]);
}

export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

/**
 * Radial Ink-Wave theme transition expanding directly from the user's fingertip
 * using the native View Transitions API, gracefully falling back on older browsers
 * or eco / reduced-motion modes.
 */
export function runInkWaveTransition(
  originX: number,
  originY: number,
  ecoMode: boolean,
  applyUpdate: () => void,
) {
  if (ecoMode || prefersReducedMotion() || typeof document === "undefined") {
    applyUpdate();
    return;
  }
  if (typeof document.startViewTransition !== "function") {
    applyUpdate();
    return;
  }

  try {
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const x = Number.isFinite(originX) ? originX : vw - 44;
    const y = Number.isFinite(originY) ? originY : 28;
    const maxRadius = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));

    const transition = document.startViewTransition(() => {
      flushSync(() => {
        applyUpdate();
      });
    });

    void transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${Math.ceil(maxRadius)}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 420,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        // Ignore aborted transition
      });
  } catch {
    applyUpdate();
  }
}
