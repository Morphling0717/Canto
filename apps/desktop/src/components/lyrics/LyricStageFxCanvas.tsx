import React, { useEffect, useRef } from "react";
import type { LyricEffectStyle, SpectrumFrame } from "../../types";
import { drawLuminousButterfly } from "../theme/cantoFxButterfly";
import { useStageRenderScale } from "../../utils/stageViewport";
import { createStageAudioTracker } from "../../utils/useSpectrumStream";
import { hexToRgba, mixHex, type LyricFrontierState } from "./LyricWordTrack";

export interface LyricStageFxCanvasProps {
  effectStyle: LyricEffectStyle;
  accentColor: string;
  secondaryColor: string;
  stageFxIntensity: number;
  glowIntensity: number;
  audioReactive: boolean;
  isPlayingOrDemo: boolean;
  /** True when a framed Couture shell is active (`bgOpacity > 0.01`), so interior FX respect frame bounds */
  isCoutureSurface?: boolean;
  /** Suppress the K-01 top-center floating Morpho butterfly when a non-Morpho crown/bow/visor already occupies top-center */
  suppressCenterCrestEmblem?: boolean;
  /** Mutable ref updated at 60fps by active LyricWordTrack */
  frontierRef: React.MutableRefObject<LyricFrontierState>;
  /** Mutable ref from shared `/ws/spectrum` stream */
  spectrumFrameRef: React.MutableRefObject<SpectrumFrame>;
  lastSpectrumPerfRef: React.MutableRefObject<number>;
  /** Optional vinyl disc center override for K-10 vinyl_marquee */
  vinylAnchorRef?: React.MutableRefObject<{ cx: number; cy: number; radius: number } | null>;
  /** Optional dedicated acoustic horizon center Y for K-07 waveform_horizon */
  horizonAnchorYRef?: React.MutableRefObject<number | null>;
  /** Layering z-index class (`z-[12]` behind text or `z-30` above text) */
  layerClassName?: string;
}

function drawMorphoButterfly(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  opts: {
    scale: number;
    flap: number;
    rot?: number;
    accent: string;
    secondary: string;
    ice: string;
    alpha: number;
    fillAlpha?: number;
    strokeWidth?: number;
    detailed?: boolean;
  },
) {
  // Replaced jagged straight-polygon butterfly with original pearlescent curved-wing butterfly
  drawLuminousButterfly(ctx, x, y, {
    scale: opts.scale * 1.48,
    flap: opts.flap,
    rot: opts.rot,
    accent: opts.accent,
    secondary: opts.secondary,
    ice: opts.ice,
    alpha: opts.alpha,
    detailed: opts.detailed,
    glow: true,
  });
}

function drawCrosshair(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  alpha: number,
) {
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x - size, y);
  ctx.lineTo(x + size, y);
  ctx.moveTo(x, y - size * 1.18);
  ctx.lineTo(x, y + size * 1.18);
  ctx.stroke();
}

function drawReticleCorners(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  color: string,
  alpha: number,
) {
  const x2 = x + w;
  const y2 = y + h;
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y + arm);
  ctx.lineTo(x, y);
  ctx.lineTo(x + arm, y);
  ctx.moveTo(x2 - arm, y);
  ctx.lineTo(x2, y);
  ctx.lineTo(x2, y + arm);
  ctx.moveTo(x, y2 - arm);
  ctx.lineTo(x, y2);
  ctx.lineTo(x + arm, y2);
  ctx.moveTo(x2 - arm, y2);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x2, y2 - arm);
  ctx.stroke();
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
) {
  if (alpha <= 0.01 || r <= 0.5) return;
  const inner = r * 0.24;
  ctx.fillStyle = hexToRgba(color, alpha);
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + inner, y - inner);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + inner, y + inner);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - inner, y + inner);
  ctx.lineTo(x - r, y);
  ctx.lineTo(x - inner, y - inner);
  ctx.closePath();
  ctx.fill();
}

function makeGlowSprite(hex: string): HTMLCanvasElement {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const half = size / 2;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0, hexToRgba("#ffffff", 0.95));
    g.addColorStop(0.24, hexToRgba(hex, 0.72));
    g.addColorStop(0.58, hexToRgba(hex, 0.22));
    g.addColorStop(1, hexToRgba(hex, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return c;
}

function makeBeamSprite(hexA: string, hexB: string): HTMLCanvasElement {
  const w = 256;
  const h = 24;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (ctx) {
    const gx = ctx.createLinearGradient(0, 0, w, 0);
    gx.addColorStop(0, hexToRgba(hexA, 0));
    gx.addColorStop(0.18, hexToRgba(hexA, 0.55));
    gx.addColorStop(0.5, hexToRgba(mixHex(hexB, "#ffffff", 0.5), 0.95));
    gx.addColorStop(0.82, hexToRgba(hexA, 0.55));
    gx.addColorStop(1, hexToRgba(hexA, 0));
    ctx.fillStyle = gx;
    ctx.fillRect(0, h / 2 - 2, w, 4);

    // Vertical soft halo
    const gy = ctx.createLinearGradient(0, 0, 0, h);
    gy.addColorStop(0, "rgba(0,0,0,0)");
    gy.addColorStop(0.5, "rgba(255,255,255,1)");
    gy.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = gy;
    ctx.fillRect(0, 0, w, h);
  }
  return c;
}

interface ButterflyParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  flapSpeed: number;
  swirlFreq: number;
  swirlAmp: number;
  phase: number;
  age: number;
  life: number;
  wakeAccum: number;
}

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  life: number;
  kind: "square" | "petal" | "star" | "dot";
  rot: number;
  vrot: number;
  useSecondary?: boolean;
}

interface ShockwaveRing {
  x: number;
  y: number;
  age: number;
  life: number;
  maxRadius: number;
  kind: "diamond" | "ink" | "slash";
}

/**
 * 60fps Skia GPU-accelerated HTML5 Canvas 2D live stage FX engine for CH-03 Karaoke Lyrics.
 * Zero PixiJS / Three.js / WebGL context overhead — passes bundle isolation 100% while
 * delivering Blue-Morpho-grade frontier-tracked butterflies, beat shockwaves, prism blades,
 * ink ripples, volumetric spotlights, and real `/ws/spectrum` FFT horizons.
 */
export const LyricStageFxCanvas: React.FC<LyricStageFxCanvasProps> = ({
  effectStyle,
  accentColor,
  secondaryColor,
  stageFxIntensity,
  glowIntensity,
  audioReactive,
  isPlayingOrDemo,
  isCoutureSurface = false,
  suppressCenterCrestEmblem = false,
  frontierRef,
  spectrumFrameRef,
  lastSpectrumPerfRef,
  vinylAnchorRef,
  horizonAnchorYRef,
  layerClassName = "z-30",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderScale = useStageRenderScale();
  const propsRef = useRef({
    effectStyle,
    accentColor,
    secondaryColor,
    stageFxIntensity,
    glowIntensity,
    audioReactive,
    isPlayingOrDemo,
    isCoutureSurface,
    suppressCenterCrestEmblem,
    renderScale,
  });
  propsRef.current = {
    effectStyle,
    accentColor,
    secondaryColor,
    stageFxIntensity,
    glowIntensity,
    audioReactive,
    isPlayingOrDemo,
    isCoutureSurface,
    suppressCenterCrestEmblem,
    renderScale,
  };

  const disabled = stageFxIntensity <= 0.01;
  const wakeLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (isPlayingOrDemo) {
      wakeLoopRef.current?.();
    }
  }, [isPlayingOrDemo, effectStyle, accentColor, secondaryColor, stageFxIntensity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    if (disabled) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const motionOff =
      typeof document !== "undefined" &&
      document.documentElement.getAttribute("data-canto-motion") === "off";

    const tracker = createStageAudioTracker();
    const butterflies: ButterflyParticle[] = [];
    const sparks: SparkParticle[] = [];
    const waves: ShockwaveRing[] = [];
    const ambientDust: { x: number; y: number; vy: number; vx: number; size: number; phase: number }[] = [];

    for (let i = 0; i < 24; i++) {
      ambientDust.push({
        x: Math.random(),
        y: Math.random(),
        vy: -(0.035 + Math.random() * 0.075),
        vx: (Math.random() - 0.5) * 0.02,
        size: 1.4 + Math.random() * 2.2,
        phase: Math.random() * Math.PI * 2,
      });
    }

    let cachedAccent = "";
    let cachedSecondary = "";
    let glowSprite: HTMLCanvasElement | null = null;
    let beamSprite: HTMLCanvasElement | null = null;

    let width = 1;
    let height = 1;
    let dpr = 1;

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const parent = canvas.parentElement;
      const logicalW = Math.max(1, Math.round(parent?.offsetWidth || rect.width || 1));
      const logicalH = Math.max(1, Math.round(parent?.offsetHeight || rect.height || 1));
      const nextDpr = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, propsRef.current.renderScale));
      if (logicalW !== width || logicalH !== height || Math.abs(nextDpr - dpr) > 0.01) {
        width = logicalW;
        height = logicalH;
        dpr = nextDpr;
        canvas.width = Math.max(1, Math.round(width * dpr));
        canvas.height = Math.max(1, Math.round(height * dpr));
      }
    };

    syncSize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
      ro = new ResizeObserver(syncSize);
      ro.observe(canvas.parentElement);
    }

    let prevLineSeq = -1;
    let prevStyle = "";
    let lastFrontierX = -999;
    let lastFrontierY = -999;
    let lastSpawnSec = -10;
    let lastPerf = performance.now();
    let rafId = 0;

    const spawnButterfly = (x: number, y: number, boost = 1) => {
      if (butterflies.length >= 22) butterflies.shift();
      butterflies.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 44,
        vy: -(28 + Math.random() * 44) * boost,
        scale: (0.11 + Math.random() * 0.09) * Math.min(1.3, 0.8 + boost * 0.25),
        flapSpeed: 9 + Math.random() * 8,
        swirlFreq: 2.2 + Math.random() * 2.5,
        swirlAmp: 16 + Math.random() * 26,
        phase: Math.random() * Math.PI * 2,
        age: 0,
        life: 1.9 + Math.random() * 1.4,
        wakeAccum: 0,
      });
    };

    const spawnSpark = (
      x: number,
      y: number,
      kind: SparkParticle["kind"],
      vx: number,
      vy: number,
      size: number,
      life: number,
      useSecondary = false,
    ) => {
      if (sparks.length >= 90) sparks.shift();
      sparks.push({
        x,
        y,
        vx,
        vy,
        size,
        age: 0,
        life,
        kind,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 4.5,
        useSecondary,
      });
    };

    const spawnWave = (x: number, y: number, kind: ShockwaveRing["kind"], maxRadius: number, life: number) => {
      if (waves.length >= 8) waves.shift();
      waves.push({ x, y, age: 0, life, maxRadius, kind });
    };

    const renderFrame = (nowPerf: number) => {
      const dt = Math.max(0.004, Math.min(0.064, (nowPerf - lastPerf) * 0.001));
      lastPerf = nowPerf;
      const wallSec = nowPerf * 0.001;

      const p = propsRef.current;
      const fx = Math.max(0, Math.min(1.8, p.stageFxIntensity));
      const glow = Math.max(0, Math.min(2.0, p.glowIntensity));

      if (p.accentColor !== cachedAccent || p.secondaryColor !== cachedSecondary || !glowSprite || !beamSprite) {
        cachedAccent = p.accentColor;
        cachedSecondary = p.secondaryColor;
        glowSprite = makeGlowSprite(p.accentColor);
        beamSprite = makeBeamSprite(p.accentColor, p.secondaryColor);
      }

      const audio = tracker.step(
        spectrumFrameRef.current,
        lastSpectrumPerfRef.current,
        nowPerf,
        dt,
        p.audioReactive,
        p.isPlayingOrDemo,
      );

      const fr = frontierRef.current;
      const iceHex = mixHex(p.secondaryColor, "#ffffff", 0.72);
      const lineChanged = fr.lineSeq !== prevLineSeq && fr.lineSeq > 0;
      if (lineChanged) {
        prevLineSeq = fr.lineSeq;
        lastFrontierX = -999;
        lastFrontierY = -999;
        if (p.effectStyle === "morpho_stage") {
          spawnWave(width * 0.5, Math.max(26, Math.min(height * 0.24, fr.lineY - 22)), "diamond", 96, 0.72);
        } else if (p.effectStyle === "kinetic_slant") {
          spawnWave(width * 0.5, height * 0.5, "slash", width * 0.85, 0.44);
        } else if (p.effectStyle === "vertical_scroll" && fr.active) {
          spawnWave(fr.x, fr.y, "ink", 54, 0.9);
        }
      }

      const wantDpr = Math.min(3, (window.devicePixelRatio || 1) * Math.max(1, p.renderScale));
      if (Math.abs(wantDpr - dpr) > 0.01) {
        syncSize();
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const style = p.effectStyle;
      if (style !== prevStyle) {
        prevStyle = style;
        butterflies.length = 0;
        sparks.length = 0;
        waves.length = 0;
        lastFrontierX = -999;
        lastFrontierY = -999;
      }
      const distMoved = Math.hypot(fr.x - lastFrontierX, fr.y - lastFrontierY);

      // ================================================================
      // K-01: MORPHO STAGE (Geometric Morpho Emblem + Reticle + Diamond Shockwaves + Prism Blade)
      // ================================================================
      if (style === "morpho_stage") {
        // 4-column architectural hairlines + tactical `+` crosshairs (kept strictly inside Couture frames)
        const cTop = p.isCoutureSurface ? 36 : 8;
        const cBot = p.isCoutureSurface ? height - 24 : height - 8;
        const cols = p.isCoutureSurface ? [0.1, 0.35, 0.65, 0.9] : [0.06, 0.34, 0.66, 0.94];
        ctx.strokeStyle = hexToRgba(p.accentColor, (p.isCoutureSurface ? 0.1 : 0.14) * fx);
        ctx.lineWidth = 1;
        for (const c of cols) {
          const cx = Math.round(width * c) + 0.5;
          ctx.beginPath();
          ctx.moveTo(cx, cTop);
          ctx.lineTo(cx, cBot);
          ctx.stroke();
          drawCrosshair(ctx, cx, cTop + 6, 4.5, p.accentColor, (0.38 + audio.beatPulse * 0.34) * Math.min(1, fx));
          drawCrosshair(ctx, cx, cBot - 6, 4.5, p.accentColor, (0.32 + audio.beatPulse * 0.28) * Math.min(1, fx));
        }

        // Corner framing reticles (only in frameless/classic mode; Couture shells provide their own ornate frames)
        if (!p.isCoutureSurface) {
          const inset = Math.max(6, 10 - audio.beatPulse * 3);
          drawReticleCorners(
            ctx,
            inset,
            inset,
            width - inset * 2,
            height - inset * 2,
            16,
            p.accentColor,
            (0.42 + audio.beatPulse * 0.35) * Math.min(1, fx),
          );
        }

        // Emblem anchor right above active line
        const embX = width * 0.5;
        const embY = fr.lineY > 44 ? Math.max(28, fr.lineY - 26) : 28;
        if (audio.isBeat && !motionOff) {
          spawnWave(embX, embY, "diamond", 84 + audio.bass * 42, 0.68);
        }

        // Ambient rising morpho square dust
        for (const d of ambientDust) {
          if (!motionOff) {
            d.y += d.vy * dt * (1 + audio.energy * 1.1);
            d.x += (d.vx + Math.sin(wallSec * 1.4 + d.phase) * 0.008) * dt;
            if (d.y < -0.04) {
              d.y = 1.04;
              d.x = Math.random();
            }
          }
          const a = (0.18 + 0.28 * Math.sin(wallSec * 2.5 + d.phase) + audio.energy * 0.2) * Math.min(1, fx);
          ctx.fillStyle = hexToRgba(p.accentColor, Math.max(0, a));
          ctx.fillRect(d.x * width, d.y * height, d.size, d.size);
        }

        // Additive emblem halo + prism blade + frontier spark
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        if (glowSprite && !p.suppressCenterCrestEmblem) {
          const haloSz = (74 + audio.bass * 36) * Math.max(0.5, glow * 0.8);
          ctx.globalAlpha = Math.min(0.85, (0.34 + audio.bass * 0.32) * fx);
          ctx.drawImage(glowSprite, embX - haloSz / 2, embY - haloSz / 2, haloSz, haloSz);
        }
        if (beamSprite && fr.active) {
          const beamW = Math.min(width * 0.88, Math.max(240, fr.lineW + 130));
          const beamH = 12 + audio.energy * 14;
          const beamY = fr.lineY + fr.lineH + 6;
          ctx.globalAlpha = Math.min(0.95, (0.42 + audio.energy * 0.45) * fx);
          ctx.drawImage(beamSprite, width * 0.5 - beamW / 2, beamY - beamH / 2, beamW, beamH);
        }
        if (glowSprite && fr.active && fr.progress > 0.01 && fr.progress < 0.995) {
          const fSz = (36 + audio.vocal * 24) * Math.max(0.5, glow * 0.75);
          ctx.globalAlpha = Math.min(0.9, (0.48 + audio.vocal * 0.4) * fx);
          ctx.drawImage(glowSprite, fr.x - fSz / 2, fr.y - fSz / 2, fSz, fSz);
        }
        ctx.restore();

        // Geometric Morpho emblem (omitted when theme crown/bow/visor owns top-center apex)
        if (!p.suppressCenterCrestEmblem) {
          const flap = 0.62 + 0.44 * Math.sin(wallSec * 4.4) * 0.35 + audio.bass * 0.36;
          const embScale = (0.24 + audio.beatPulse * 0.055) * Math.min(1.25, 0.75 + fx * 0.32);
          drawMorphoButterfly(ctx, embX, embY, {
            scale: embScale,
            flap: Math.max(0.32, Math.min(1.08, flap)),
            accent: p.accentColor,
            secondary: p.secondaryColor,
            ice: iceHex,
            alpha: Math.min(1, 0.86 * fx),
            fillAlpha: 0.28,
            strokeWidth: 1.7,
            detailed: true,
          });
        }
      }

      // ================================================================
      // K-02: MORPHO DRIFT (Origami Butterflies Taking Flight From Exact Singing Glyph)
      // ================================================================
      else if (style === "morpho_drift") {
        if (fr.active && !motionOff && fr.progress > 0.01 && fr.progress < 0.995) {
          const minInterval = Math.max(0.14, 0.38 / Math.max(0.35, fx));
          if ((distMoved > 24 && wallSec - lastSpawnSec >= minInterval) || (audio.isBeat && wallSec - lastSpawnSec >= 0.2)) {
            lastSpawnSec = wallSec;
            lastFrontierX = fr.x;
            lastFrontierY = fr.y;
            spawnButterfly(fr.x, fr.y - 4, audio.isBeat ? 1.25 : 0.95);
          }
        }

        // Additive horizon beam + singing frontier glow
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        if (beamSprite && fr.active) {
          const beamW = Math.min(width * 0.86, Math.max(220, fr.lineW + 120));
          const beamH = 12 + audio.energy * 16;
          const beamY = fr.lineY + fr.lineH + 6;
          ctx.globalAlpha = Math.min(0.85, (0.28 + audio.energy * 0.36) * fx);
          ctx.drawImage(beamSprite, width * 0.5 - beamW / 2, beamY - beamH / 2, beamW, beamH);
        }
        if (glowSprite && fr.active && fr.progress > 0.01 && fr.progress < 0.995) {
          const sz = (46 + audio.vocal * 28) * Math.max(0.5, glow * 0.78);
          ctx.globalAlpha = Math.min(0.9, (0.45 + audio.vocal * 0.42) * fx);
          ctx.drawImage(glowSprite, fr.x - sz / 2, fr.y - sz / 2, sz, sz);
        }
        ctx.restore();
      }

      // ================================================================
      // K-03: KTV DUET (Interleaved Dual-Lane Comet Streak & Connecting Light Ribbon)
      // ================================================================
      else if (style === "ktv_duet") {
        if (fr.active) {
          const laneY = fr.lineY + fr.lineH + 4;
          const startX = fr.lineX;
          const fillW = Math.max(6, fr.x - startX);

          // Subtle full-track baseline
          ctx.strokeStyle = hexToRgba(p.accentColor, 0.2 * fx);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(fr.lineX, laneY);
          ctx.lineTo(fr.lineX + fr.lineW, laneY);
          ctx.stroke();

          // Glowing comet progress streak
          const lg = ctx.createLinearGradient(startX, laneY, startX + fillW, laneY);
          lg.addColorStop(0, hexToRgba(p.accentColor, 0.08));
          lg.addColorStop(0.75, hexToRgba(p.accentColor, 0.75 * Math.min(1, fx)));
          lg.addColorStop(1, hexToRgba(iceHex, 0.95 * Math.min(1, fx)));
          ctx.strokeStyle = lg;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(startX, laneY);
          ctx.lineTo(startX + fillW, laneY);
          ctx.stroke();

          if (!motionOff && distMoved > 16 && wallSec - lastSpawnSec > 0.06) {
            lastSpawnSec = wallSec;
            lastFrontierX = fr.x;
            lastFrontierY = fr.y;
            spawnSpark(
              fr.x,
              laneY,
              "dot",
              -(18 + Math.random() * 28),
              (Math.random() - 0.5) * 26,
              2.2 + Math.random() * 1.8,
              0.48 + Math.random() * 0.28,
              Math.random() > 0.5,
            );
          }

          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          if (glowSprite) {
            const sz = (34 + audio.vocal * 18) * Math.max(0.5, glow * 0.75);
            ctx.globalAlpha = Math.min(0.88, 0.65 * fx);
            ctx.drawImage(glowSprite, fr.x - sz / 2, laneY - sz / 2, sz, sz);
          }
          ctx.restore();
        }
      }

      // ================================================================
      // K-04: VERTICAL SCROLL (Calligraphy Ink Ripples + Drifting Petals / Gold Leaf)
      // ================================================================
      else if (style === "vertical_scroll") {
        // Subtle traditional scroll ruling hairlines (skipped when Couture frame owns top/bottom borders)
        if (!p.isCoutureSurface) {
          ctx.strokeStyle = hexToRgba(p.accentColor, 0.14 * fx);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(22, 14);
          ctx.lineTo(width - 22, 14);
          ctx.moveTo(22, height - 14);
          ctx.lineTo(width - 22, height - 14);
          ctx.stroke();
        }

        // Spawn gentle ink ripple & drifting petal at vertical singing brush tip
        if (fr.active && !motionOff && fr.progress > 0.01 && fr.progress < 0.995) {
          if (distMoved > 22 && wallSec - lastSpawnSec >= 0.22) {
            lastSpawnSec = wallSec;
            lastFrontierX = fr.x;
            lastFrontierY = fr.y;
            spawnWave(fr.x, fr.y, "ink", 36 + audio.vocal * 24, 0.95);
            spawnSpark(
              fr.x + (Math.random() - 0.5) * 14,
              fr.y,
              "petal",
              -(18 + Math.random() * 24),
              14 + Math.random() * 20,
              4.2 + Math.random() * 2.8,
              2.4 + Math.random() * 1.4,
              Math.random() > 0.45,
            );
          }
        }
        // Ambient occasional drifting petal on beat
        if (audio.isBeat && !motionOff && sparks.length < 36) {
          spawnSpark(
            width * (0.65 + Math.random() * 0.35),
            Math.random() * height * 0.35,
            "petal",
            -(22 + Math.random() * 28),
            16 + Math.random() * 20,
            4.5 + Math.random() * 3,
            3.0 + Math.random() * 1.5,
            true,
          );
        }
      }

      // ================================================================
      // K-05: EDITORIAL SPLIT (Vertical Audio Energy Column + Architectural Ruler)
      // ================================================================
      else if (style === "editorial_split") {
        const barX = p.isCoutureSurface ? 32 : 12;
        const barTop = p.isCoutureSurface ? 44 : 18;
        const barBot = p.isCoutureSurface ? 32 : 18;
        const barH = Math.max(36, height - barTop - barBot);
        const segs = 14;
        const segGap = 3;
        const segH = (barH - (segs - 1) * segGap) / segs;
        const litSegs = Math.round(segs * Math.min(1, 0.15 + audio.energy * 0.95));

        for (let i = 0; i < segs; i++) {
          const fromBottom = segs - 1 - i;
          const y = barTop + fromBottom * (segH + segGap);
          const lit = i < litSegs;
          ctx.fillStyle = lit
            ? hexToRgba(i > segs * 0.72 ? p.secondaryColor : p.accentColor, (0.55 + audio.beatPulse * 0.35) * Math.min(1, fx))
            : hexToRgba(p.accentColor, 0.12 * fx);
          ctx.fillRect(barX, y, 4, Math.max(2, segH));
        }

        // Top editorial ruler ticks (strictly inset inside Couture frame)
        const rulerY = p.isCoutureSurface ? 34 : 8;
        const rulerStartX = p.isCoutureSurface ? 54 : 28;
        const rulerEndX = p.isCoutureSurface ? width - 54 : width - 20;
        ctx.strokeStyle = hexToRgba(p.accentColor, (p.isCoutureSurface ? 0.16 : 0.22) * fx);
        ctx.lineWidth = 1;
        for (let x = rulerStartX; x < rulerEndX; x += 24) {
          const tall = (x - rulerStartX) % 96 === 0;
          ctx.beginPath();
          ctx.moveTo(x, rulerY);
          ctx.lineTo(x, tall ? rulerY + 6 : rulerY + 3);
          ctx.stroke();
        }

        if (glowSprite && fr.active) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const sz = 44 * Math.max(0.5, glow * 0.7);
          ctx.globalAlpha = Math.min(0.65, 0.35 * fx);
          ctx.drawImage(glowSprite, fr.x - sz / 2, fr.y - sz / 2, sz, sz);
          ctx.restore();
        }
      }

      // ================================================================
      // K-06: CINEMA SCOPE (Anamorphic Horizontal Lens Flare + Letterbox Micro-Dust)
      // ================================================================
      else if (style === "cinema_scope") {
        // Fine 2.35:1 top & bottom cinema hairlines (skipped when Couture shell owns top/bottom borders)
        if (!p.isCoutureSurface) {
          ctx.strokeStyle = hexToRgba(p.accentColor, 0.22 * fx);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(24, 10.5);
          ctx.lineTo(width - 24, 10.5);
          ctx.moveTo(24, height - 10.5);
          ctx.lineTo(width - 24, height - 10.5);
          ctx.stroke();
        }

        // Anamorphic lens flare gliding smoothly along the active singing frontier
        if (fr.active && beamSprite && glowSprite) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const flareW = Math.min(width * 0.72, 260 + audio.vocal * 160);
          const flareH = 14 + audio.vocal * 8;
          ctx.globalAlpha = Math.min(0.75, (0.28 + audio.vocal * 0.34) * fx * Math.max(0.4, glow * 0.65));
          ctx.drawImage(beamSprite, fr.x - flareW / 2, fr.y - flareH / 2, flareW, flareH);

          const bokeh = 38 + audio.vocal * 16;
          ctx.globalAlpha = Math.min(0.6, 0.28 * fx * Math.max(0.4, glow * 0.7));
          ctx.drawImage(glowSprite, fr.x - bokeh / 2, fr.y - bokeh / 2, bokeh, bokeh);
          ctx.restore();
        }

        // Slow cinema film dust motes
        for (let i = 0; i < 12; i++) {
          const d = ambientDust[i];
          if (!motionOff) {
            d.x += 0.008 * dt;
            if (d.x > 1.03) d.x = -0.03;
          }
          const a = (0.1 + 0.14 * Math.sin(wallSec * 1.6 + d.phase)) * Math.min(1, fx);
          ctx.fillStyle = hexToRgba(iceHex, Math.max(0, a));
          ctx.beginPath();
          ctx.arc(d.x * width, d.y * height, d.size * 0.65, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ================================================================
      // K-07: WAVEFORM HORIZON (Real 32-Band Mirrored Bezier FFT Horizon + Frontier Crest)
      // ================================================================
      else if (style === "waveform_horizon") {
        const measuredY = horizonAnchorYRef?.current;
        const horizonY =
          typeof measuredY === "number" && Number.isFinite(measuredY)
            ? measuredY
            : fr.lineH > 8
              ? Math.min(height - 34, fr.lineY + fr.lineH + 14)
              : height * 0.62;
        const padX = Math.max(p.isCoutureSurface ? 32 : 20, width * 0.055);
        const spanW = Math.max(60, width - padX * 2);
        const count = 32;
        const maxAmp = (16 + audio.energy * 22) * Math.min(1.4, fx);

        const ptsTop: [number, number][] = [];
        const ptsBot: [number, number][] = [];

        for (let i = 0; i < count; i++) {
          const t = i / (count - 1);
          const x = padX + t * spanW;
          const mirrorIdx = Math.min(31, Math.round(Math.abs(t - 0.5) * 2 * 26));
          const bandVal = audio.bands[mirrorIdx] ?? 0;
          const edgeTaper = Math.sin(t * Math.PI);

          // Gaussian singing frontier boost directly beneath the active syllable
          let frontierBoost = 0;
          if (fr.active) {
            const dist = (x - fr.x) / Math.max(40, spanW * 0.09);
            frontierBoost = Math.exp(-dist * dist) * (0.42 + audio.vocal * 0.45);
          }

          const amp = (bandVal * 0.85 + frontierBoost) * edgeTaper * maxAmp;
          ptsTop.push([x, horizonY - amp]);
          ptsBot.push([x, horizonY + amp * 0.58]);
        }

        // Translucent dual-tone wave body
        const wg = ctx.createLinearGradient(padX, horizonY, padX + spanW, horizonY);
        wg.addColorStop(0, hexToRgba(p.accentColor, 0.06));
        wg.addColorStop(0.5, hexToRgba(p.secondaryColor, 0.34 * Math.min(1, fx)));
        wg.addColorStop(1, hexToRgba(p.accentColor, 0.06));

        ctx.beginPath();
        ctx.moveTo(ptsTop[0][0], horizonY);
        for (let i = 0; i < count - 1; i++) {
          const mx = (ptsTop[i][0] + ptsTop[i + 1][0]) * 0.5;
          const my = (ptsTop[i][1] + ptsTop[i + 1][1]) * 0.5;
          ctx.quadraticCurveTo(ptsTop[i][0], ptsTop[i][1], mx, my);
        }
        ctx.lineTo(ptsTop[count - 1][0], horizonY);
        for (let i = count - 1; i > 0; i--) {
          const mx = (ptsBot[i][0] + ptsBot[i - 1][0]) * 0.5;
          const my = (ptsBot[i][1] + ptsBot[i - 1][1]) * 0.5;
          ctx.quadraticCurveTo(ptsBot[i][0], ptsBot[i][1], mx, my);
        }
        ctx.closePath();
        ctx.fillStyle = wg;
        ctx.fill();

        // Crisp glowing upper waveform line
        const sg = ctx.createLinearGradient(padX, horizonY, padX + spanW, horizonY);
        sg.addColorStop(0, hexToRgba(p.accentColor, 0.25));
        sg.addColorStop(0.5, hexToRgba(iceHex, 0.92 * Math.min(1, fx)));
        sg.addColorStop(1, hexToRgba(p.accentColor, 0.25));
        ctx.strokeStyle = sg;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ptsTop[0][0], ptsTop[0][1]);
        for (let i = 0; i < count - 1; i++) {
          const mx = (ptsTop[i][0] + ptsTop[i + 1][0]) * 0.5;
          const my = (ptsTop[i][1] + ptsTop[i + 1][1]) * 0.5;
          ctx.quadraticCurveTo(ptsTop[i][0], ptsTop[i][1], mx, my);
        }
        ctx.stroke();

        // Glowing bead riding the crest at frontierX
        if (fr.active && glowSprite) {
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const sz = (36 + audio.vocal * 22) * Math.max(0.5, glow * 0.78);
          ctx.globalAlpha = Math.min(0.92, 0.75 * fx);
          ctx.drawImage(glowSprite, fr.x - sz / 2, horizonY - sz / 2, sz, sz);
          ctx.restore();
        }
      }

      // ================================================================
      // K-08: DEPTH CASCADE (Volumetric Stage Spotlight Cones + Illuminated Dust)
      // ================================================================
      else if (style === "depth_cascade") {
        ctx.save();
        // Clip spotlight cones strictly inside Couture frame bounds and feather both ends
        // so beams glow organically with zero straight clipping seams.
        if (p.isCoutureSurface) {
          const clipX = 20;
          const clipTop = 22;
          const clipBot = 18;
          const clipW = Math.max(10, width - clipX * 2);
          const clipH = Math.max(10, height - clipTop - clipBot);
          const r = 14;
          ctx.beginPath();
          ctx.moveTo(clipX + r, clipTop);
          ctx.lineTo(clipX + clipW - r, clipTop);
          ctx.quadraticCurveTo(clipX + clipW, clipTop, clipX + clipW, clipTop + r);
          ctx.lineTo(clipX + clipW, clipTop + clipH - r);
          ctx.quadraticCurveTo(clipX + clipW, clipTop + clipH, clipX + clipW - r, clipTop + clipH);
          ctx.lineTo(clipX + r, clipTop + clipH);
          ctx.quadraticCurveTo(clipX, clipTop + clipH, clipX, clipTop + clipH - r);
          ctx.lineTo(clipX, clipTop + r);
          ctx.quadraticCurveTo(clipX, clipTop, clipX + r, clipTop);
          ctx.closePath();
          ctx.clip();
        }
        ctx.globalCompositeOperation = "lighter";
        const sway = Math.sin(wallSec * 0.9) * width * (p.isCoutureSurface ? 0.04 : 0.06);
        const beamAlpha = (0.09 + audio.vocal * 0.09) * Math.min(1.4, fx);
        const coneTop = p.isCoutureSurface ? 24 : 0;
        const coneBot = p.isCoutureSurface ? height - 20 : height;

        for (const dir of [-1, 1]) {
          const topX = width * (0.5 + dir * (p.isCoutureSurface ? 0.21 : 0.28)) + sway * dir;
          const botX = width * 0.5 + sway * 0.35;
          const spread = width * (p.isCoutureSurface ? 0.26 : 0.34);
          const g = ctx.createLinearGradient(topX, coneTop, botX, coneBot);
          if (p.isCoutureSurface) {
            g.addColorStop(0, hexToRgba(dir < 0 ? p.accentColor : p.secondaryColor, 0));
            g.addColorStop(0.2, hexToRgba(dir < 0 ? p.accentColor : p.secondaryColor, beamAlpha));
            g.addColorStop(0.7, hexToRgba(p.accentColor, beamAlpha * 0.32));
            g.addColorStop(1, hexToRgba(p.accentColor, 0));
          } else {
            g.addColorStop(0, hexToRgba(dir < 0 ? p.accentColor : p.secondaryColor, beamAlpha));
            g.addColorStop(0.65, hexToRgba(p.accentColor, beamAlpha * 0.35));
            g.addColorStop(1, hexToRgba(p.accentColor, 0));
          }
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(topX - 18, coneTop);
          ctx.lineTo(topX + 18, coneTop);
          ctx.lineTo(botX + spread, coneBot);
          ctx.lineTo(botX - spread, coneBot);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Floating spotlight dust
        for (const d of ambientDust) {
          if (!motionOff) {
            d.y += d.vy * 0.45 * dt;
            d.x += Math.sin(wallSec * 0.9 + d.phase) * 0.01 * dt;
            if (d.y < -0.04) {
              d.y = 1.04;
              d.x = Math.random();
            }
          }
          const centerDist = Math.abs(d.x - 0.5) * 2;
          const lit = Math.max(0, 1 - centerDist * 1.25);
          const a = lit * (0.28 + audio.energy * 0.32) * Math.min(1, fx);
          if (a > 0.02) {
            ctx.fillStyle = hexToRgba(iceHex, a);
            ctx.beginPath();
            ctx.arc(d.x * width, d.y * height, d.size * 0.85, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // ================================================================
      // K-09: KINETIC SLANT (Diagonal Speed Slashes + Beat Starbursts + Angled Sparks)
      // ================================================================
      else if (style === "kinetic_slant") {
        if (audio.isBeat && !motionOff) {
          spawnWave(width * 0.5, height * 0.5, "slash", width * 0.78, 0.38);
        }
        if (fr.active && !motionOff && distMoved > 18 && wallSec - lastSpawnSec > 0.065) {
          lastSpawnSec = wallSec;
          lastFrontierX = fr.x;
          lastFrontierY = fr.y;
          spawnSpark(
            fr.x,
            fr.y,
            "star",
            -(35 + Math.random() * 55),
            -(14 + Math.random() * 28),
            3.5 + Math.random() * 3.5,
            0.46 + Math.random() * 0.25,
            Math.random() > 0.45,
          );
        }

        // Beat corner 4-point starbursts
        if (audio.beatPulse > 0.15) {
          const r = (9 + audio.beatPulse * 14) * Math.min(1.3, fx);
          drawFourPointStar(ctx, 26, 24, r, p.accentColor, audio.beatPulse * 0.85);
          drawFourPointStar(ctx, width - 26, height - 24, r * 0.85, p.secondaryColor, audio.beatPulse * 0.75);
        }
      }

      // ================================================================
      // K-10: VINYL MARQUEE (Restrained Audiophile Acoustic Rim Aura + Fine Strobe Arc)
      // ================================================================
      else if (style === "vinyl_marquee") {
        const anchor = vinylAnchorRef?.current;
        const cx = anchor?.cx ?? Math.min(72, width * 0.14);
        const cy = anchor?.cy ?? height * 0.5;
        const baseR = anchor?.radius ?? Math.min(53, height * 0.36);
        const clampedFx = Math.min(1.2, fx);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";

        // 1. Soft breathing ambient platter glow (warm, restrained, never spiky)
        const auraR = baseR + 10 + (audio.bass * 5 + audio.energy * 3) * clampedFx;
        const auraGrad = ctx.createRadialGradient(cx, cy, baseR * 0.85, cx, cy, auraR + 10);
        auraGrad.addColorStop(0, hexToRgba(p.accentColor, 0));
        auraGrad.addColorStop(
          0.45,
          hexToRgba(p.accentColor, (0.09 + audio.energy * 0.12) * Math.min(1, fx)),
        );
        auraGrad.addColorStop(
          0.78,
          hexToRgba(p.secondaryColor, (0.04 + audio.vocal * 0.06) * Math.min(1, fx)),
        );
        auraGrad.addColorStop(1, hexToRgba(p.secondaryColor, 0));
        ctx.fillStyle = auraGrad;
        ctx.beginPath();
        ctx.arc(cx, cy, auraR + 10, 0, Math.PI * 2);
        ctx.fill();

        // 2. Smooth 48-point acoustic breathing hairline ring (max +3.5px whisper modulation)
        const pts = 48;
        const ringR = baseR + 4.5;
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const idx = i % pts;
          const ang = (idx / pts) * Math.PI * 2;
          const bVal = audio.bands[Math.floor((idx / pts) * 24)] ?? 0;
          const harmonic =
            Math.sin(ang * 3 + wallSec * 0.85) * 0.55 +
            Math.cos(ang * 5 - wallSec * 0.6) * 0.35;
          const r = ringR + (bVal * 2.8 + harmonic * (0.65 + audio.energy * 0.9)) * clampedFx;
          const x = cx + Math.cos(ang) * r;
          const y = cy + Math.sin(ang) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        const ringGrad = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
        ringGrad.addColorStop(0, hexToRgba(p.accentColor, (0.34 + audio.vocal * 0.24) * Math.min(1, fx)));
        ringGrad.addColorStop(0.5, hexToRgba(iceHex, (0.24 + audio.energy * 0.22) * Math.min(1, fx)));
        ringGrad.addColorStop(1, hexToRgba(p.secondaryColor, (0.28 + audio.bass * 0.22) * Math.min(1, fx)));
        ctx.strokeStyle = ringGrad;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // 3. Delicate rotating optical strobe reflection arc (110° sweep)
        const arcStart = wallSec * 0.42;
        ctx.strokeStyle = hexToRgba(p.accentColor, (0.22 + audio.beatPulse * 0.28) * Math.min(1, fx));
        ctx.lineWidth = 0.85;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(cx, cy, baseR + 9.5, arcStart, arcStart + Math.PI * 0.58);
        ctx.stroke();
        ctx.restore();

        // 4. Subtle warm micro-glint rising along the active lyric frontier
        if (fr.active && !motionOff && distMoved > 32 && wallSec - lastSpawnSec > 0.26) {
          lastSpawnSec = wallSec;
          lastFrontierX = fr.x;
          lastFrontierY = fr.y;
          spawnSpark(
            fr.x,
            fr.y - 4,
            "dot",
            (Math.random() - 0.5) * 14,
            -(14 + Math.random() * 18),
            1.8 + Math.random() * 1.4,
            1.2 + Math.random() * 0.5,
            Math.random() > 0.5,
          );
        }
      }

      // ================================================================
      // SHARED PARTICLE / WAVE UPDATES & RENDERING
      // ================================================================

      // 1. Shockwaves / ink ripples / kinetic slashes
      for (let i = waves.length - 1; i >= 0; i--) {
        const w = waves[i];
        w.age += dt;
        if (w.age >= w.life) {
          waves.splice(i, 1);
          continue;
        }
        const t = w.age / w.life;
        const ease = 1 - Math.pow(1 - t, 3);
        const alpha = (1 - t) * Math.min(1, fx);

        if (w.kind === "diamond") {
          const r = 12 + ease * w.maxRadius;
          ctx.strokeStyle = hexToRgba(p.accentColor, alpha * 0.72);
          ctx.lineWidth = 1.6 * (1 - t * 0.5);
          ctx.beginPath();
          ctx.moveTo(w.x, w.y - r);
          ctx.lineTo(w.x + r, w.y);
          ctx.lineTo(w.x, w.y + r);
          ctx.lineTo(w.x - r, w.y);
          ctx.closePath();
          ctx.stroke();
        } else if (w.kind === "ink") {
          const r = 6 + ease * w.maxRadius;
          ctx.strokeStyle = hexToRgba(p.accentColor, alpha * 0.48);
          ctx.lineWidth = 2.2 * (1 - t * 0.65);
          ctx.beginPath();
          ctx.arc(w.x, w.y, r, 0, Math.PI * 2);
          ctx.stroke();
        } else if (w.kind === "slash") {
          const sweepX = -width * 0.15 + ease * width * 1.3;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          const sg = ctx.createLinearGradient(sweepX - 80, height, sweepX + 80, 0);
          sg.addColorStop(0, hexToRgba(p.accentColor, 0));
          sg.addColorStop(0.5, hexToRgba(iceHex, alpha * 0.85));
          sg.addColorStop(1, hexToRgba(p.secondaryColor, 0));
          ctx.strokeStyle = sg;
          ctx.lineWidth = 3.5 * (1 - t * 0.6);
          ctx.beginPath();
          ctx.moveTo(sweepX - 90, height + 10);
          ctx.lineTo(sweepX + 90, -10);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 2. Origami butterflies (K-02)
      for (let i = butterflies.length - 1; i >= 0; i--) {
        const b = butterflies[i];
        b.age += dt;
        if (b.age >= b.life) {
          butterflies.splice(i, 1);
          continue;
        }
        const sway = Math.cos(b.age * b.swirlFreq + b.phase) * b.swirlAmp;
        b.x += (b.vx + sway) * dt;
        b.y += b.vy * dt;
        b.vy -= 5 * dt;

        b.wakeAccum += dt;
        if (b.wakeAccum >= 0.065) {
          b.wakeAccum = 0;
          spawnSpark(
            b.x,
            b.y,
            "square",
            (Math.random() - 0.5) * 14,
            6 + Math.random() * 10,
            2.4,
            0.55,
            false,
          );
        }

        const t = b.age / b.life;
        const fade = t < 0.14 ? t / 0.14 : Math.max(0, 1 - (t - 0.14) / 0.86);
        const flap = 0.28 + 0.76 * Math.abs(Math.sin(b.age * b.flapSpeed + b.phase));
        const angle = Math.atan2(b.vy, b.vx + sway) + Math.PI / 2;

        drawMorphoButterfly(ctx, b.x, b.y, {
          scale: b.scale * (0.86 + 0.34 * Math.sin(t * Math.PI)),
          flap,
          rot: angle * 0.62,
          accent: p.accentColor,
          secondary: p.secondaryColor,
          ice: iceHex,
          alpha: fade * Math.min(1, fx),
          fillAlpha: 0.36,
          strokeWidth: 1.4,
          detailed: false,
        });
      }

      // 3. Sparks / wake squares / petals / stars
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.age += dt;
        if (s.age >= s.life) {
          sparks.splice(i, 1);
          continue;
        }
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.rot += s.vrot * dt;
        const t = s.age / s.life;
        const alpha = (1 - t) * Math.min(1, fx);
        const col = s.useSecondary ? p.secondaryColor : p.accentColor;

        if (s.kind === "square") {
          ctx.fillStyle = hexToRgba(col, alpha * 0.78);
          ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
        } else if (s.kind === "dot") {
          ctx.fillStyle = hexToRgba(col, alpha * 0.88);
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.size * (1 - t * 0.4), 0, Math.PI * 2);
          ctx.fill();
        } else if (s.kind === "star") {
          drawFourPointStar(ctx, s.x, s.y, s.size * (1 - t * 0.35), col, alpha * 0.92);
        } else if (s.kind === "petal") {
          ctx.save();
          ctx.translate(s.x + Math.sin(s.age * 3.2 + s.rot) * 6, s.y);
          ctx.rotate(s.rot);
          ctx.fillStyle = hexToRgba(col, alpha * 0.72);
          ctx.beginPath();
          ctx.ellipse(0, 0, s.size, s.size * 0.46, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Zero idle CPU/GPU when paused and all particles & shockwaves have settled!
      const idleSettled =
        !p.isPlayingOrDemo &&
        butterflies.length === 0 &&
        sparks.length === 0 &&
        waves.length === 0 &&
        audio.energy < 0.015 &&
        audio.beatPulse < 0.015;

      if (!motionOff && !idleSettled) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        rafId = 0;
      }
    };

    const wakeLoop = () => {
      if (motionOff) {
        renderFrame(performance.now());
        return;
      }
      if (!rafId) {
        lastPerf = performance.now();
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };
    wakeLoopRef.current = wakeLoop;

    if (motionOff) {
      renderFrame(performance.now());
    } else {
      rafId = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      wakeLoopRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [disabled, frontierRef, spectrumFrameRef, lastSpectrumPerfRef, vinylAnchorRef]);

  if (disabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full ${layerClassName}`}
    />
  );
};
