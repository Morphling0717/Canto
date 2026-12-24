function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || "").replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  } else if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return [192, 132, 252];
}

function rgbaOf(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

export interface DrawLuminousButterflyOptions {
  /** Base scale where `1.0` renders an approx 108px wingspan butterfly */
  scale: number;
  /** Horizontal wing foreshortening for natural 2.5D flapping (`0.18..1.0`) */
  flap: number;
  rot?: number;
  accent: string;
  secondary: string;
  ice?: string;
  alpha: number;
  /** Render delicate curved antennae & inner highlight veins (recommended for hero/large size) */
  detailed?: boolean;
  /** Add soft multi-pass halo glow (strictly premultiplied-alpha safe, zero Canvas shadowBlur!) */
  glow?: boolean;
}

function traceHalfWings(ctx: CanvasRenderingContext2D, sx: number, sy: number) {
  // Upper sweeping forewing
  ctx.moveTo(-2.5 * sx, -4 * sy);
  ctx.bezierCurveTo(-10 * sx, -24 * sy, -30 * sx, -40 * sy, -45 * sx, -31 * sy);
  ctx.bezierCurveTo(-56 * sx, -24 * sy, -55 * sx, -6 * sy, -42 * sx, 4 * sy);
  ctx.bezierCurveTo(-31 * sx, 12 * sy, -14 * sx, 11 * sy, -3 * sx, 4 * sy);
  ctx.closePath();

  // Lower teardrop hindwing
  ctx.moveTo(-3 * sx, 5 * sy);
  ctx.bezierCurveTo(-14 * sx, 10 * sy, -34 * sx, 14 * sy, -38 * sx, 26 * sy);
  ctx.bezierCurveTo(-41 * sx, 36 * sy, -31 * sx, 44 * sy, -20 * sx, 39 * sy);
  ctx.bezierCurveTo(-10 * sx, 34 * sy, -4 * sx, 20 * sy, -2.2 * sx, 10 * sy);
  ctx.closePath();
}

/**
 * Shared Canvas 2D & PixiJS procedural atlas pearlescent curved-wing butterfly renderer.
 * Uses premultiplied-alpha-safe layered radial gradients (zero CPU shadowBlur) so OBS,
 * Spout2 Straight, and Shoost UnityBlendCompat remain 100% halo-clean.
 */
export function drawLuminousButterfly(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  opts: DrawLuminousButterflyOptions,
): void {
  const a = Math.max(0, Math.min(1, opts.alpha));
  if (a <= 0.01) return;

  const s = opts.scale;
  const sx = s * Math.max(0.16, Math.min(1.15, opts.flap));
  const sy = s;
  const ice = opts.ice || "#ffffff";

  ctx.save();
  ctx.translate(x, y);
  if (opts.rot) ctx.rotate(opts.rot);

  if (opts.glow !== false) {
    const haloR = Math.max(12, 62 * s);
    const aura = ctx.createRadialGradient(0, -1 * sy, haloR * 0.06, 0, -1 * sy, haloR);
    aura.addColorStop(0, `rgba(255, 255, 255, ${(0.52 * a).toFixed(3)})`);
    aura.addColorStop(0.38, rgbaOf(opts.secondary, 0.28 * a));
    aura.addColorStop(0.72, rgbaOf(opts.accent, 0.1 * a));
    aura.addColorStop(1, rgbaOf(opts.accent, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, -1 * sy, haloR, 0, Math.PI * 2);
    ctx.fill();
  }

  const wingR = Math.max(10, 56 * Math.max(sx, sy));
  const wingGrad = ctx.createRadialGradient(0, -2 * sy, wingR * 0.05, 0, 2 * sy, wingR);
  wingGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.98 * a).toFixed(3)})`);
  wingGrad.addColorStop(0.42, rgbaOf(ice, 0.94 * a));
  wingGrad.addColorStop(0.76, rgbaOf(opts.secondary, 0.84 * a));
  wingGrad.addColorStop(1, rgbaOf(opts.accent, 0.72 * a));

  ctx.fillStyle = wingGrad;
  ctx.strokeStyle = `rgba(255, 255, 255, ${(0.72 * a).toFixed(3)})`;
  ctx.lineWidth = Math.max(0.7, 1.15 * s);
  ctx.lineJoin = "round";

  ctx.beginPath();
  traceHalfWings(ctx, sx, sy);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.scale(-1, 1);
  ctx.beginPath();
  traceHalfWings(ctx, sx, sy);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (opts.detailed) {
    ctx.strokeStyle = `rgba(255, 255, 255, ${(0.62 * a).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.65, 1.1 * s);
    ctx.lineCap = "round";
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(dir * 8 * sx, -3 * sy);
      ctx.bezierCurveTo(
        dir * 18 * sx,
        -17 * sy,
        dir * 31 * sx,
        -24 * sy,
        dir * 40 * sx,
        -18 * sy,
      );
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(dir * 1.2 * s, -11.5 * sy);
      ctx.bezierCurveTo(
        dir * 4.5 * s,
        -20 * sy,
        dir * 10 * s,
        -25 * sy,
        dir * 14.5 * s,
        -24.5 * sy,
      );
      ctx.stroke();
    }
  }

  ctx.fillStyle = `rgba(255, 255, 255, ${(0.96 * a).toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(0, 4 * sy, Math.max(1.0, 2.3 * s), Math.max(3.5, 13 * sy), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -9.5 * sy, Math.max(1.1, 2.4 * s), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}
