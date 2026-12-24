import { drawLuminousButterfly } from "./cantoFxButterfly";
import type { CantoFxMotif } from "./cantoThemeSuites";
import type { ThemePackFxProfile } from "../../types";

export type FxSpriteKind =
  | "butterfly"
  | "star4"
  | "note"
  | "petal"
  | "ribbon"
  | "prism"
  | "orb"
  | "ring"
  | "heart"
  | "snowflake"
  | "feather"
  | "crown";

export const FX_ATLAS_CELL = 128;
export const FX_ATLAS_COLS = 4;
export const FX_ATLAS_ROWS = 3;
export const FX_ATLAS_WIDTH = FX_ATLAS_CELL * FX_ATLAS_COLS; // 512
export const FX_ATLAS_HEIGHT = FX_ATLAS_CELL * FX_ATLAS_ROWS; // 384

export const FX_SPRITE_RECTS: Record<FxSpriteKind, { col: number; row: number }> = {
  butterfly: { col: 0, row: 0 },
  star4: { col: 1, row: 0 },
  note: { col: 2, row: 0 },
  petal: { col: 3, row: 0 },
  ribbon: { col: 0, row: 1 },
  prism: { col: 1, row: 1 },
  orb: { col: 2, row: 1 },
  ring: { col: 3, row: 1 },
  heart: { col: 0, row: 2 },
  snowflake: { col: 1, row: 2 },
  feather: { col: 2, row: 2 },
  crown: { col: 3, row: 2 },
};

export interface FxParticle {
  kind: FxSpriteKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  size: number;
  rot: number;
  vRot: number;
  /** Phase offset for 2.5D butterfly flapping / petal tumbling / star twinkle */
  phase: number;
  phaseSpeed: number;
  ageMs: number;
  lifeMs: number;
  colorHex: string;
  alpha: number;
  /** Expanding ring growth rate (px/sec) for `ring` sprites */
  expandRate?: number;
  /** Optional resolved URL for 3rd-party theme pack `fx.customSprites` */
  customSpriteUrl?: string;
}

function drawSoftHalo(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, peak = 0.55) {
  const g = ctx.createRadialGradient(cx, cy, r * 0.04, cx, cy, r);
  g.addColorStop(0, `rgba(255,255,255,${peak})`);
  g.addColorStop(0.35, `rgba(255,255,255,${(peak * 0.45).toFixed(3)})`);
  g.addColorStop(0.72, `rgba(255,255,255,${(peak * 0.14).toFixed(3)})`);
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Procedurally bakes ONE white/pearlescent 512×256 luminous sprite atlas
 * with strictly premultiplied-alpha-safe radial falloffs (`RGB <= A`).
 * Shared across all 14 themes via GPU/2D tinting — zero texture rebaking on theme switches!
 */
export function bakeCantoFxAtlasCanvas(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = FX_ATLAS_WIDTH;
  canvas.height = FX_ATLAS_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.clearRect(0, 0, FX_ATLAS_WIDTH, FX_ATLAS_HEIGHT);

  const cellCenter = (kind: FxSpriteKind): [number, number] => {
    const { col, row } = FX_SPRITE_RECTS[kind];
    return [col * FX_ATLAS_CELL + FX_ATLAS_CELL / 2, row * FX_ATLAS_CELL + FX_ATLAS_CELL / 2];
  };

  // 0: Luminous curved pearlescent butterfly (white/pearl for clean runtime tinting)
  {
    const [cx, cy] = cellCenter("butterfly");
    drawLuminousButterfly(ctx, cx, cy, {
      scale: 0.92,
      flap: 1.0,
      accent: "#e2e8f0",
      secondary: "#f8fafc",
      ice: "#ffffff",
      alpha: 1,
      detailed: true,
      glow: true,
    });
  }

  // 1: Radiant 4-point opera star flare
  {
    const [cx, cy] = cellCenter("star4");
    drawSoftHalo(ctx, cx, cy, 52, 0.52);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.beginPath();
    ctx.moveTo(0, -44);
    ctx.quadraticCurveTo(4, -5, 44, 0);
    ctx.quadraticCurveTo(4, 5, 0, 44);
    ctx.quadraticCurveTo(-4, 5, -44, 0);
    ctx.quadraticCurveTo(-4, -5, 0, -44);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 2: Curved luminous musical eighth note
  {
    const [cx, cy] = cellCenter("note");
    drawSoftHalo(ctx, cx, cy, 48, 0.44);
    ctx.save();
    ctx.translate(cx - 4, cy + 4);
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.strokeStyle = "rgba(255,255,255,0.96)";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.ellipse(-6, 18, 12.5, 8.5, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(4.5, 14);
    ctx.lineTo(4.5, -28);
    ctx.bezierCurveTo(18, -24, 28, -12, 20, 2);
    ctx.stroke();
    ctx.restore();
  }

  // 3: Curved sakura petal (for 2.5D tumbling)
  {
    const [cx, cy] = cellCenter("petal");
    drawSoftHalo(ctx, cx, cy, 44, 0.34);
    ctx.save();
    ctx.translate(cx, cy);
    const g = ctx.createLinearGradient(0, -34, 0, 34);
    g.addColorStop(0, "rgba(255,255,255,0.98)");
    g.addColorStop(1, "rgba(255,255,255,0.72)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.bezierCurveTo(22, -26, 26, 8, 5, 28);
    ctx.quadraticCurveTo(0, 22, -5, 28);
    ctx.bezierCurveTo(-26, 8, -22, -26, 0, -34);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 4: Curved satin ribbon streamer
  {
    const [cx, cy] = cellCenter("ribbon");
    drawSoftHalo(ctx, cx, cy, 46, 0.32);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    ctx.beginPath();
    ctx.moveTo(-36, -10);
    ctx.bezierCurveTo(-12, -26, 14, 6, 36, -12);
    ctx.lineTo(38, 4);
    ctx.bezierCurveTo(14, 24, -12, -8, -38, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 5: Faceted prism crystal diamond
  {
    const [cx, cy] = cellCenter("prism");
    drawSoftHalo(ctx, cx, cy, 46, 0.42);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.lineTo(22, 0);
    ctx.lineTo(0, 36);
    ctx.lineTo(-22, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.lineTo(0, 36);
    ctx.moveTo(-22, 0);
    ctx.lineTo(22, 0);
    ctx.stroke();
    ctx.restore();
  }

  // 6: Soft optical bokeh / firefly glow orb
  {
    const [cx, cy] = cellCenter("orb");
    drawSoftHalo(ctx, cx, cy, 54, 0.92);
  }

  // 7: Fine luminous eclipse / vinyl ripple ring
  {
    const [cx, cy] = cellCenter("ring");
    ctx.save();
    ctx.translate(cx, cy);
    const ringGrad = ctx.createRadialGradient(0, 0, 36, 0, 0, 56);
    ringGrad.addColorStop(0, "rgba(255,255,255,0)");
    ringGrad.addColorStop(0.45, "rgba(255,255,255,0.35)");
    ringGrad.addColorStop(0.56, "rgba(255,255,255,0.95)");
    ringGrad.addColorStop(0.68, "rgba(255,255,255,0.3)");
    ringGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = ringGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 8: Luminous crystal heart (`heart`)
  {
    const [cx, cy] = cellCenter("heart");
    drawSoftHalo(ctx, cx, cy, 46, 0.44);
    ctx.save();
    ctx.translate(cx, cy + 4);
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.beginPath();
    ctx.moveTo(0, 26);
    ctx.bezierCurveTo(-34, 4, -36, -24, -15, -28);
    ctx.bezierCurveTo(-4, -30, 0, -18, 0, -14);
    ctx.bezierCurveTo(0, -18, 4, -30, 15, -28);
    ctx.bezierCurveTo(36, -24, 34, 4, 0, 26);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 9: 6-fold crystal snowflake (`snowflake`)
  {
    const [cx, cy] = cellCenter("snowflake");
    drawSoftHalo(ctx, cx, cy, 48, 0.46);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = "rgba(255,255,255,0.96)";
    ctx.lineCap = "round";
    ctx.lineWidth = 3.6;
    for (let arm = 0; arm < 6; arm++) {
      ctx.save();
      ctx.rotate((arm * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -36);
      ctx.moveTo(0, -22);
      ctx.lineTo(-9, -30);
      ctx.moveTo(0, -22);
      ctx.lineTo(9, -30);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  // 10: Curved luminous swan/angel plume (`feather`)
  {
    const [cx, cy] = cellCenter("feather");
    drawSoftHalo(ctx, cx, cy, 48, 0.4);
    ctx.save();
    ctx.translate(cx, cy);
    const fg = ctx.createLinearGradient(-12, -36, 12, 36);
    fg.addColorStop(0, "rgba(255,255,255,0.98)");
    fg.addColorStop(1, "rgba(255,255,255,0.62)");
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(4, -38);
    ctx.bezierCurveTo(24, -18, 20, 14, -4, 32);
    ctx.bezierCurveTo(-18, 12, -16, -20, 4, -38);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.96)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(4, -36);
    ctx.quadraticCurveTo(2, 2, -6, 38);
    ctx.stroke();
    ctx.restore();
  }

  // 11: Miniature royal 3-spire crown (`crown`)
  {
    const [cx, cy] = cellCenter("crown");
    drawSoftHalo(ctx, cx, cy, 48, 0.48);
    ctx.save();
    ctx.translate(cx, cy + 4);
    ctx.fillStyle = "rgba(255,255,255,0.96)";
    ctx.beginPath();
    ctx.moveTo(-28, 16);
    ctx.lineTo(-32, -14);
    ctx.lineTo(-14, 2);
    ctx.lineTo(0, -26);
    ctx.lineTo(14, 2);
    ctx.lineTo(32, -14);
    ctx.lineTo(28, 16);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return canvas;
}

/**
 * Generates theme-signature particle choreography for any of the 14 unified themes.
 * Strictly respects `count` allocated by `CantoFxScheduler`.
 */
export function spawnThemeBurstParticles(params: {
  motif: CantoFxMotif;
  customFx?: ThemePackFxProfile | null;
  resolvedCustomSprites?: readonly string[];
  count: number;
  width: number;
  height: number;
  originX: number;
  originY: number;
  accent: string;
  secondary: string;
  durationMs: number;
  isCritical: boolean;
}): FxParticle[] {
  const {
    motif,
    customFx,
    resolvedCustomSprites,
    count,
    width,
    height,
    originX,
    originY,
    accent,
    secondary,
    durationMs,
    isCritical,
  } = params;
  const out: FxParticle[] = [];
  const ox = Math.max(24, Math.min(width - 24, originX * width));
  const oy = Math.max(24, Math.min(height - 24, originY * height));

  if (customFx && customFx.sprites && customFx.sprites.length > 0) {
    const validSprites = customFx.sprites.filter(
      (s): s is FxSpriteKind => s in FX_SPRITE_RECTS,
    );
    const sprites: FxSpriteKind[] =
      validSprites.length > 0 ? validSprites : ["star4", "orb"];
    const palette =
      customFx.colors && customFx.colors.length > 0
        ? customFx.colors
        : [accent, secondary, "#ffffff"];
    const spdScale = Math.max(0.4, Math.min(2.0, customFx.speed_scale ?? 1));
    const gravScale = Math.max(0.2, Math.min(2.5, customFx.gravity_scale ?? 1));
    const szScale = Math.max(0.5, Math.min(1.8, customFx.size_scale ?? 1));

    if (customFx.shockwave_ring || isCritical) {
      out.push({
        kind: "ring",
        x: ox,
        y: oy,
        vx: 0,
        vy: 0,
        gravity: 0,
        drag: 1,
        size: 28 * szScale,
        rot: 0,
        vRot: 0,
        phase: 0,
        phaseSpeed: 0,
        ageMs: 0,
        lifeMs: Math.min(durationMs, 1180),
        colorHex: palette[0] || accent,
        alpha: 0.8,
        expandRate: (isCritical ? 230 : 170) * spdScale,
      });
    }

    for (let i = 0; i < count; i++) {
      const kind = sprites[i % sprites.length];
      const customSpriteUrl =
        resolvedCustomSprites && resolvedCustomSprites.length > 0 && i % 2 === 0
          ? resolvedCustomSprites[i % resolvedCustomSprites.length]
          : undefined;
      const colorHex = palette[i % palette.length];
      const t = i / Math.max(1, count);
      const angle = t * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const life = durationMs * (0.64 + Math.random() * 0.36);
      const baseSize =
        (kind === "butterfly" || kind === "feather" ? 20 + Math.random() * 16 : 12 + Math.random() * 14) *
        szScale;

      switch (customFx.choreography) {
        case "petal_fall":
          out.push({
            kind,
            x: ox + (Math.random() - 0.5) * Math.min(width * 0.82, 280),
            y: Math.max(10, oy - 85 + (Math.random() - 0.5) * 56),
            vx: (18 + Math.random() * 52) * spdScale,
            vy: (14 + Math.random() * 46) * spdScale,
            gravity: 28 * gravScale,
            drag: 0.988,
            size: baseSize,
            rot: Math.random() * Math.PI * 2,
            vRot: (Math.random() - 0.5) * 2.8,
            phase: Math.random() * Math.PI * 2,
            phaseSpeed: 5.5,
            ageMs: 0,
            lifeMs: life,
            colorHex,
            alpha: 0.92,
            customSpriteUrl,
          });
          break;
        case "radial_firework": {
          const speed = (82 + Math.random() * 130) * spdScale;
          out.push({
            kind,
            x: ox,
            y: oy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 18,
            gravity: 34 * gravScale,
            drag: 0.96,
            size: baseSize,
            rot: angle,
            vRot: (Math.random() - 0.5) * 2.4,
            phase: Math.random() * Math.PI * 2,
            phaseSpeed: 8,
            ageMs: 0,
            lifeMs: life,
            colorHex,
            alpha: 0.95,
            customSpriteUrl,
          });
          break;
        }
        case "spiral_vortex": {
          const tangent = angle + Math.PI / 2.4;
          const speed = (74 + Math.random() * 110) * spdScale;
          out.push({
            kind,
            x: ox + Math.cos(angle) * 18,
            y: oy + Math.sin(angle) * 18,
            vx: Math.cos(tangent) * speed,
            vy: Math.sin(tangent) * speed - 22,
            gravity: -6 * gravScale,
            drag: 0.968,
            size: baseSize,
            rot: tangent,
            vRot: 2.6,
            phase: Math.random() * Math.PI * 2,
            phaseSpeed: 7.5,
            ageMs: 0,
            lifeMs: life,
            colorHex,
            alpha: 0.94,
            customSpriteUrl,
          });
          break;
        }
        case "ribbon_shower":
          out.push({
            kind,
            x: ox + (Math.random() - 0.5) * Math.min(width * 0.74, 240),
            y: Math.max(12, oy - 65 + (Math.random() - 0.5) * 38),
            vx: (Math.random() - 0.5) * 88 * spdScale,
            vy: -(32 + Math.random() * 68) * spdScale,
            gravity: 112 * gravScale,
            drag: 0.982,
            size: baseSize,
            rot: Math.random() * Math.PI * 2,
            vRot: (Math.random() - 0.5) * 4.0,
            phase: Math.random() * Math.PI * 2,
            phaseSpeed: 6,
            ageMs: 0,
            lifeMs: life,
            colorHex,
            alpha: 0.92,
            customSpriteUrl,
          });
          break;
        case "float_up":
        default:
          out.push({
            kind,
            x: ox + (Math.random() - 0.5) * Math.min(width * 0.68, 220),
            y: oy + (Math.random() - 0.5) * 34,
            vx: (Math.random() - 0.5) * 56 * spdScale,
            vy: -(64 + Math.random() * 98) * spdScale,
            gravity: -12 * gravScale,
            drag: 0.986,
            size: baseSize,
            rot: (Math.random() - 0.5) * 0.45,
            vRot: (Math.random() - 0.5) * 1.4,
            phase: Math.random() * Math.PI * 2,
            phaseSpeed: kind === "butterfly" ? 13 : 5.5,
            ageMs: 0,
            lifeMs: life,
            colorHex,
            alpha: 0.93,
            customSpriteUrl,
          });
          break;
      }
    }
    return out;
  }

  const pickColor = (i: number) =>
    i % 3 === 0 ? "#ffffff" : i % 2 === 0 ? accent : secondary;

  // Optional central luminous expanding shockwave ring for critical/high celebrations
  if (
    isCritical ||
    motif === "astral_eclipse" ||
    motif === "vinyl_ripple" ||
    motif === "nocturne_notes" ||
    motif === "morpho_butterflies"
  ) {
    out.push({
      kind: "ring",
      x: ox,
      y: oy,
      vx: 0,
      vy: 0,
      gravity: 0,
      drag: 1,
      size: 28,
      rot: 0,
      vRot: 0,
      phase: 0,
      phaseSpeed: 0,
      ageMs: 0,
      lifeMs: Math.min(durationMs, 1150),
      colorHex: accent,
      alpha: 0.78,
      expandRate: isCritical ? 230 : 165,
    });
  }

  for (let i = 0; i < count; i += 1) {
    const t = i / Math.max(1, count);
    const angle = t * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
    const life = durationMs * (0.62 + Math.random() * 0.38);
    const colorHex = pickColor(i);

    switch (motif) {
      case "nocturne_notes": {
        const isNote = i % 3 !== 0;
        out.push({
          kind: isNote ? "note" : "star4",
          x: ox + (Math.random() - 0.5) * Math.min(width * 0.65, 220),
          y: oy + (Math.random() - 0.5) * 32,
          vx: (Math.random() - 0.5) * 58,
          vy: -(68 + Math.random() * 105),
          gravity: 16,
          drag: 0.985,
          size: isNote ? 15 + Math.random() * 14 : 12 + Math.random() * 14,
          rot: (Math.random() - 0.5) * 0.35,
          vRot: (Math.random() - 0.5) * 0.8,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 5.5,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.92,
        });
        break;
      }

      case "morpho_butterflies": {
        const isButterfly = i < Math.max(4, Math.round(count * 0.38));
        const speed = isButterfly ? 62 + Math.random() * 88 : 42 + Math.random() * 95;
        out.push({
          kind: isButterfly ? "butterfly" : i % 2 === 0 ? "star4" : "orb",
          x: ox + (Math.random() - 0.5) * Math.min(width * 0.5, 140),
          y: oy + (Math.random() - 0.5) * 40,
          vx: Math.cos(angle) * speed * (isButterfly ? 0.85 : 1.0),
          vy: Math.sin(angle) * speed * 0.6 - (isButterfly ? 52 : 25),
          gravity: isButterfly ? -14 : 18,
          drag: 0.985,
          size: isButterfly ? 22 + Math.random() * 20 : 8 + Math.random() * 12,
          rot: isButterfly ? (Math.random() - 0.5) * 0.45 : Math.random() * Math.PI,
          vRot: isButterfly ? (Math.random() - 0.5) * 0.6 : (Math.random() - 0.5) * 2.2,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: isButterfly ? 13 + Math.random() * 5 : 4,
          ageMs: 0,
          lifeMs: life,
          colorHex: isButterfly && i % 2 === 0 ? secondary : colorHex,
          alpha: 0.95,
        });
        break;
      }

      case "velvet_ribbons": {
        const isRibbon = i % 2 === 0;
        out.push({
          kind: isRibbon ? "ribbon" : "prism",
          x: ox + (Math.random() - 0.5) * Math.min(width * 0.72, 240),
          y: Math.max(12, oy - 60 + (Math.random() - 0.5) * 40),
          vx: (Math.random() - 0.5) * 90,
          vy: -(35 + Math.random() * 70),
          gravity: 120,
          drag: 0.982,
          size: isRibbon ? 16 + Math.random() * 14 : 10 + Math.random() * 11,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 4.2,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 6,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.92,
        });
        break;
      }

      case "astral_eclipse": {
        const speed = 78 + Math.random() * 125;
        out.push({
          kind: i % 3 === 0 ? "star4" : "orb",
          x: ox,
          y: oy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 0,
          drag: 0.955,
          size: i % 3 === 0 ? 13 + Math.random() * 14 : 7 + Math.random() * 10,
          rot: angle,
          vRot: (Math.random() - 0.5) * 1.6,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 7,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.94,
        });
        break;
      }

      case "sakura_petals": {
        const isPetal = i % 3 !== 0;
        out.push({
          kind: isPetal ? "petal" : "orb",
          x: ox + (Math.random() - 0.5) * Math.min(width * 0.8, 280),
          y: Math.max(10, oy - 80 + (Math.random() - 0.5) * 60),
          vx: 24 + Math.random() * 54,
          vy: 12 + Math.random() * 44,
          gravity: 26,
          drag: 0.99,
          size: isPetal ? 14 + Math.random() * 12 : 7 + Math.random() * 8,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 2.8,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 5.2,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.9,
        });
        break;
      }

      case "cyber_sparks": {
        const speed = 110 + Math.random() * 165;
        out.push({
          kind: i % 2 === 0 ? "prism" : "star4",
          x: ox + (Math.random() - 0.5) * 80,
          y: oy + (Math.random() - 0.5) * 20,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed * 0.55 - 24,
          gravity: 65,
          drag: 0.945,
          size: 10 + Math.random() * 12,
          rot: Math.PI / 4,
          vRot: (Math.random() - 0.5) * 5,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 11,
          ageMs: 0,
          lifeMs: life * 0.82,
          colorHex,
          alpha: 0.95,
        });
        break;
      }

      case "crystal_prism":
      case "playbill_gold": {
        const speed = 64 + Math.random() * 105;
        out.push({
          kind: i % 2 === 0 ? "prism" : "star4",
          x: ox + (Math.random() - 0.5) * 120,
          y: oy + (Math.random() - 0.5) * 30,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 35,
          gravity: 48,
          drag: 0.972,
          size: 10 + Math.random() * 14,
          rot: Math.random() * Math.PI,
          vRot: (Math.random() - 0.5) * 2.5,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 6,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.9,
        });
        break;
      }

      case "pill_bubbles":
      case "pastel_macarons": {
        out.push({
          kind: i % 4 === 0 ? "ribbon" : i % 3 === 0 ? "star4" : "orb",
          x: ox + (Math.random() - 0.5) * Math.min(width * 0.7, 220),
          y: oy + 20 + Math.random() * 30,
          vx: (Math.random() - 0.5) * 44,
          vy: -(54 + Math.random() * 88),
          gravity: -10,
          drag: 0.988,
          size: 11 + Math.random() * 15,
          rot: (Math.random() - 0.5) * 0.6,
          vRot: (Math.random() - 0.5) * 2.1,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 4.5,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.88,
        });
        break;
      }

      default: {
        // firefly_comet, vinyl_ripple, cinema_ribbon, star_minimal, custom_stardust
        const speed = 56 + Math.random() * 98;
        out.push({
          kind: i % 2 === 0 ? "orb" : "star4",
          x: ox + (Math.random() - 0.5) * 110,
          y: oy + (Math.random() - 0.5) * 28,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 38,
          gravity: 20,
          drag: 0.975,
          size: 9 + Math.random() * 14,
          rot: Math.random() * Math.PI,
          vRot: (Math.random() - 0.5) * 2,
          phase: Math.random() * Math.PI * 2,
          phaseSpeed: 5.5,
          ageMs: 0,
          lifeMs: life,
          colorHex,
          alpha: 0.92,
        });
        break;
      }
    }
  }

  return out;
}

export function stepFxParticles(particles: FxParticle[], dtSec: number): boolean {
  const dtMs = dtSec * 1000;
  let writeIdx = 0;
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i];
    p.ageMs += dtMs;
    if (p.ageMs >= p.lifeMs) continue;
    const damp = Math.pow(p.drag, dtSec * 60);
    p.vx *= damp;
    p.vy = p.vy * damp + p.gravity * dtSec;
    p.x += p.vx * dtSec;
    p.y += p.vy * dtSec;
    p.rot += p.vRot * dtSec;
    p.phase += p.phaseSpeed * dtSec;
    if (p.expandRate) {
      p.size += p.expandRate * dtSec;
    }
    particles[writeIdx++] = p;
  }
  particles.length = writeIdx;
  return writeIdx > 0;
}
