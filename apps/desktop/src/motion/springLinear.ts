/**
 * Zero-dependency ODE damped spring generator producing native Chromium CSS `linear(...)`
 * easing curves for compositor-thread Web Animations API (WAAPI) transitions.
 *
 * Gives Framer-Motion-grade physical spring dynamics with 0 KB third-party motion runtime
 * and zero React frame-by-frame reconciliation overhead.
 */

export interface SpringSpec {
  easing: string;
  durationMs: number;
}

export function createSpringLinear(
  stiffness = 280,
  damping = 26,
  mass = 1,
  samples = 42,
): SpringSpec {
  const dt = 0.004;
  let x = 0;
  let v = 0;
  let t = 0;
  const maxTime = 2.4;
  const values: { t: number; x: number }[] = [{ t: 0, x: 0 }];

  while (t < maxTime) {
    const a = (-stiffness * (x - 1) - damping * v) / mass;
    v += a * dt;
    x += v * dt;
    t += dt;
    values.push({ t, x });
    if (t > 0.14 && Math.abs(1 - x) < 0.0012 && Math.abs(v) < 0.004) {
      break;
    }
  }

  const totalT = Math.max(0.18, t);
  const stops: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const targetT = (i / samples) * totalT;
    const idx = Math.min(values.length - 1, Math.round(targetT / dt));
    const val = i === samples ? 1 : values[idx].x;
    stops.push(val.toFixed(4));
  }

  return {
    easing: `linear(${stops.join(", ")})`,
    durationMs: Math.round(totalT * 1000),
  };
}

/** Crisp spring for navigation ink rail, ruler pointer, and tactile micro-controls */
export const SPRING_SNAPPY: SpringSpec = createSpringLinear(380, 31, 1);

/** Silky spring for Cover Flight FLIP, Command Palette origin morph, and drawers */
export const SPRING_SILK: SpringSpec = createSpringLinear(285, 27, 1);

/** Gentle theater spring for disc/sleeve swap and focal stage settle */
export const SPRING_GENTLE: SpringSpec = createSpringLinear(195, 24, 1);

export const EASE_CURTAIN_OPEN = "cubic-bezier(0.16, 1, 0.3, 1)";
export const EASE_IRIS_IN = "cubic-bezier(0.22, 1, 0.36, 1)";
export const EASE_FOLIO_OUT = "cubic-bezier(0.55, 0, 0.88, 0.42)";
export const EASE_TEXT_REVEAL = "cubic-bezier(0.2, 0.85, 0.28, 1)";
