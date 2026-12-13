import React, { useEffect, useRef } from "react";
import {
  hexToRgba,
  type ActiveWordAnchor,
  type TeleprompterFxLevel,
  type TeleprompterPalette,
  type TeleprompterPresetId,
} from "./teleprompterTypes";
import type { TeleprompterAudioState } from "./useTeleprompterSpectrum";

export interface TeleprompterFxCanvasProps {
  preset: TeleprompterPresetId;
  fxLevel: TeleprompterFxLevel;
  palette: TeleprompterPalette;
  isPlaying: boolean;
  audioRef: React.MutableRefObject<TeleprompterAudioState>;
  anchorRef: React.MutableRefObject<ActiveWordAnchor>;
}

interface FxParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  age: number;
  life: number;
  color: string;
  kind: "star" | "dot" | "leaf" | "spark";
  rot: number;
  vrot: number;
  phase: number;
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rot: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  const inner = r * 0.28;
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : inner;
    const ang = (i * Math.PI) / 4;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawGoldLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rot: number,
  flip: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(Math.max(0.25, Math.abs(Math.cos(flip))), 1);
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.65, -size * 0.15);
  ctx.lineTo(size * 0.2, size);
  ctx.lineTo(-size * 0.7, size * 0.25);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Zero-React-rerender 60fps Canvas 2D acoustic & particle FX layer for Canto Live Kinetic Teleprompter.
 * Strictly pure Canvas 2D (zero Pixi/Three/WebGL bundle weight, transparent alpha-clean on Windows WebView2).
 */
export const TeleprompterFxCanvas: React.FC<TeleprompterFxCanvasProps> = ({
  preset,
  fxLevel,
  palette,
  isPlaying,
  audioRef,
  anchorRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cfgRef = useRef({ preset, fxLevel, palette, isPlaying });
  cfgRef.current = { preset, fxLevel, palette, isPlaying };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const disabled = preset === "studio" || fxLevel === "off";
    if (disabled) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let cssW = Math.max(1, window.innerWidth);
    let cssH = Math.max(1, window.innerHeight);
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const resize = () => {
      cssW = Math.max(1, window.innerWidth);
      cssH = Math.max(1, window.innerHeight);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const particles: FxParticle[] = [];
    const smoothBands = new Float32Array(32);
    const initAnchor = anchorRef.current;
    let lastWordSeq = initAnchor.wordSeq;
    let lastLineSeq = initAnchor.lineSeq;
    let lineFlash = 0;
    let smoothHeadX =
      initAnchor.active && initAnchor.lineWidth > 10
        ? initAnchor.x + initAnchor.width * Math.max(0, Math.min(1, initAnchor.progress))
        : cssW * 0.5;
    let smoothLineY =
      initAnchor.active && initAnchor.lineWidth > 10 ? initAnchor.lineY : cssH * 0.56;
    let smoothLineLeft =
      initAnchor.active && initAnchor.lineWidth > 10 ? initAnchor.lineLeft : cssW * 0.22;
    let smoothLineWidth =
      initAnchor.active && initAnchor.lineWidth > 10 ? initAnchor.lineWidth : cssW * 0.56;
    let ambientTimer = 0;
    let lastPerf = performance.now();
    let rafId = 0;
    let stopped = false;

    const maxParticles = fxLevel === "vivid" ? 84 : 38;
    const intensity = fxLevel === "vivid" ? 1 : 0.56;

    const pushParticle = (p: FxParticle) => {
      if (particles.length >= maxParticles) {
        particles.shift();
      }
      particles.push(p);
    };

    const spawnWordBurst = (
      mode: TeleprompterPresetId,
      hx: number,
      hy: number,
      pal: TeleprompterPalette,
      beat: number,
    ) => {
      const count =
        mode === "prism"
          ? Math.round((fxLevel === "vivid" ? 7 : 3) + beat * 4)
          : mode === "atelier"
          ? Math.round((fxLevel === "vivid" ? 4 : 2) + beat * 2)
          : mode === "cyber"
          ? Math.round((fxLevel === "vivid" ? 6 : 3) + beat * 3)
          : Math.round((fxLevel === "vivid" ? 3 : 2) + beat * 2);

      for (let i = 0; i < count; i++) {
        const angle = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
        const speed =
          mode === "cyber"
            ? 38 + Math.random() * 88
            : mode === "atelier"
            ? 14 + Math.random() * 28
            : 26 + Math.random() * 64;
        const pick = Math.random();
        const color =
          mode === "atelier"
            ? pick < 0.55
              ? pal.primary
              : pick < 0.85
              ? "#fde68a"
              : pal.secondary
            : pick < 0.45
            ? pal.primary
            : pick < 0.78
            ? pal.secondary
            : "#ffffff";

        pushParticle({
          x: hx + (Math.random() - 0.5) * 18,
          y: hy + (Math.random() - 0.5) * 14,
          vx:
            mode === "cyber"
              ? (Math.random() - 0.5) * 110
              : Math.cos(angle) * speed * (mode === "atelier" ? 0.55 : 0.9),
          vy:
            mode === "atelier"
              ? -(18 + Math.random() * 34)
              : Math.sin(angle) * speed - (mode === "prism" ? 16 : 6),
          size:
            mode === "prism"
              ? 2.4 + Math.random() * 4.4
              : mode === "atelier"
              ? 2.2 + Math.random() * 3.8
              : mode === "cyber"
              ? 1.8 + Math.random() * 3.0
              : 2.0 + Math.random() * 3.2,
          alpha: (0.72 + Math.random() * 0.28) * intensity,
          age: 0,
          life:
            mode === "atelier"
              ? 1.2 + Math.random() * 0.9
              : mode === "cyber"
              ? 0.38 + Math.random() * 0.34
              : 0.65 + Math.random() * 0.55,
          color,
          kind:
            mode === "prism"
              ? i % 2 === 0
                ? "star"
                : "dot"
              : mode === "atelier"
              ? "leaf"
              : mode === "cyber"
              ? "spark"
              : "dot",
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 3.6,
          phase: Math.random() * Math.PI * 2,
        });
      }
    };

    const drawPrism = (
      tSec: number,
      pal: TeleprompterPalette,
      beat: number,
      vocal: number,
      hasAnchor: boolean,
    ) => {
      const y = smoothLineY + 5;
      const left = smoothLineLeft;
      const w = Math.max(120, smoothLineWidth);
      const right = left + w;
      const hx = Math.max(left, Math.min(right, smoothHeadX));

      // Subtle prismatic aurora filament right below the active line
      const grad = ctx.createLinearGradient(left, y, right, y);
      grad.addColorStop(0, hexToRgba(pal.primary, 0));
      grad.addColorStop(0.18, hexToRgba(pal.primary, (0.24 + vocal * 0.25) * intensity));
      grad.addColorStop(0.5, hexToRgba("#ffffff", (0.48 + beat * 0.35 + lineFlash * 0.4) * intensity));
      grad.addColorStop(0.82, hexToRgba(pal.secondary, (0.24 + vocal * 0.25) * intensity));
      grad.addColorStop(1, hexToRgba(pal.secondary, 0));

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.4 + beat * 1.4 + lineFlash * 1.1;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();

      // Luminous traveling prism bead synchronized with sung syllable head
      if (hasAnchor) {
        const radius = (22 + beat * 18 + vocal * 12) * intensity;
        const glow = ctx.createRadialGradient(hx, y, 0.5, hx, y, radius);
        glow.addColorStop(0, hexToRgba("#ffffff", 0.85 * intensity));
        glow.addColorStop(0.28, hexToRgba(pal.primary, 0.52 * intensity));
        glow.addColorStop(0.68, hexToRgba(pal.secondary, 0.16 * intensity));
        glow.addColorStop(1, hexToRgba(pal.secondary, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(hx, y, radius, 0, Math.PI * 2);
        ctx.fill();

        // Delicate diamond flare at bead center
        ctx.fillStyle = hexToRgba("#ffffff", (0.78 + beat * 0.2) * intensity);
        drawFourPointStar(ctx, hx, y, 4.5 + beat * 3.5, tSec * 0.9);
      }

      // Line transition horizontal ripple wave
      if (lineFlash > 0.02) {
        const span = w * (1 - lineFlash * 0.5);
        const cx = left + w * 0.5;
        const rGrad = ctx.createLinearGradient(cx - span * 0.5, y, cx + span * 0.5, y);
        rGrad.addColorStop(0, hexToRgba(pal.primary, 0));
        rGrad.addColorStop(0.5, hexToRgba("#ffffff", lineFlash * 0.65 * intensity));
        rGrad.addColorStop(1, hexToRgba(pal.secondary, 0));
        ctx.strokeStyle = rGrad;
        ctx.lineWidth = 3.2 * lineFlash;
        ctx.beginPath();
        ctx.moveTo(cx - span * 0.5, y);
        ctx.lineTo(cx + span * 0.5, y);
        ctx.stroke();
      }
      ctx.restore();
    };

    const drawKineticRibbon = (
      tSec: number,
      pal: TeleprompterPalette,
      beat: number,
      audioActive: boolean,
      playing: boolean,
    ) => {
      const spanW = Math.max(220, Math.min(cssW - 64, smoothLineWidth + 56));
      const cx = smoothLineLeft + smoothLineWidth * 0.5;
      const startX = Math.max(28, Math.min(cssW - 28 - spanW, cx - spanW * 0.5));
      const baseY = Math.min(cssH - 22, smoothLineY + 13);
      const halfCount = 24;
      const totalPts = halfCount * 2;
      const maxAmp = (16 + beat * 11) * intensity;

      const buildPoints = (scale: number, phaseOffset: number, sign: number) => {
        const pts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i <= totalPts; i++) {
          const u = i / totalPts; // 0..1
          const mirrorIdx = Math.abs(i - halfCount); // 0 at center, halfCount at edges
          const bandIdx = Math.min(31, Math.floor((mirrorIdx / halfCount) * 26));
          // Taper cleanly at edges using Hann window
          const edgeEnv = Math.sin(u * Math.PI);
          let energy = 0;
          if (audioActive) {
            energy = smoothBands[bandIdx];
          } else if (playing) {
            // Silky harmonic vocal fallback when external player has silent gap
            energy =
              0.22 +
              0.18 * Math.sin(tSec * 4.4 + mirrorIdx * 0.55 + phaseOffset) +
              0.12 * Math.cos(tSec * 2.7 - mirrorIdx * 0.32);
          } else {
            energy = 0.08 + 0.05 * Math.sin(tSec * 1.4 + mirrorIdx * 0.4);
          }
          const amp = Math.min(1, Math.max(0.04, energy)) * edgeEnv * maxAmp * scale;
          const x = startX + u * spanW;
          const y = baseY + sign * amp;
          pts.push({ x, y });
        }
        return pts;
      };

      const traceSmooth = (pts: Array<{ x: number; y: number }>) => {
        if (pts.length < 2) return;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) * 0.5;
          const my = (pts[i].y + pts[i + 1].y) * 0.5;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x, last.y);
      };

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const upperOuter = buildPoints(1.0, 0, -1);
      const lowerOuter = buildPoints(0.62, 0.7, 1);

      // Filled translucent vocal acoustic ribbon between upper & mirrored lower wave
      ctx.beginPath();
      ctx.moveTo(upperOuter[0].x, upperOuter[0].y);
      for (let i = 1; i < upperOuter.length - 1; i++) {
        const mx = (upperOuter[i].x + upperOuter[i + 1].x) * 0.5;
        const my = (upperOuter[i].y + upperOuter[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(upperOuter[i].x, upperOuter[i].y, mx, my);
      }
      ctx.lineTo(upperOuter[upperOuter.length - 1].x, upperOuter[upperOuter.length - 1].y);
      for (let i = lowerOuter.length - 1; i >= 1; i--) {
        const mx = (lowerOuter[i].x + lowerOuter[i - 1].x) * 0.5;
        const my = (lowerOuter[i].y + lowerOuter[i - 1].y) * 0.5;
        ctx.quadraticCurveTo(lowerOuter[i].x, lowerOuter[i].y, mx, my);
      }
      ctx.closePath();

      const fillGrad = ctx.createLinearGradient(startX, baseY - maxAmp, startX + spanW, baseY + maxAmp);
      fillGrad.addColorStop(0, hexToRgba(pal.primary, 0.02));
      fillGrad.addColorStop(0.25, hexToRgba(pal.primary, 0.16 * intensity));
      fillGrad.addColorStop(0.5, hexToRgba(pal.secondary, (0.24 + beat * 0.14) * intensity));
      fillGrad.addColorStop(0.75, hexToRgba(pal.primary, 0.16 * intensity));
      fillGrad.addColorStop(1, hexToRgba(pal.secondary, 0.02));
      ctx.fillStyle = fillGrad;
      ctx.fill();

      // Luminous upper crest stroke
      const strokeGrad = ctx.createLinearGradient(startX, baseY, startX + spanW, baseY);
      strokeGrad.addColorStop(0, hexToRgba(pal.primary, 0));
      strokeGrad.addColorStop(0.18, hexToRgba(pal.primary, 0.72 * intensity));
      strokeGrad.addColorStop(0.5, hexToRgba("#ffffff", (0.85 + beat * 0.15) * intensity));
      strokeGrad.addColorStop(0.82, hexToRgba(pal.secondary, 0.72 * intensity));
      strokeGrad.addColorStop(1, hexToRgba(pal.secondary, 0));

      ctx.strokeStyle = strokeGrad;
      ctx.lineWidth = 1.8 + beat * 1.1;
      traceSmooth(upperOuter);
      ctx.stroke();

      // Secondary mirrored lower echo stroke
      ctx.strokeStyle = hexToRgba(pal.secondary, 0.36 * intensity);
      ctx.lineWidth = 1.1;
      traceSmooth(lowerOuter);
      ctx.stroke();

      ctx.restore();
    };

    const drawAtelierWash = (
      tSec: number,
      pal: TeleprompterPalette,
      beat: number,
      vocal: number,
    ) => {
      const cx = smoothLineLeft + smoothLineWidth * 0.5;
      const cy = smoothLineY - 14;
      const rx = Math.max(130, smoothLineWidth * 0.56);
      const ry = 32 + vocal * 10 + beat * 6;

      // Subtle breathing gilded ink-wash aura behind active serif line
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const aura = ctx.createRadialGradient(0, 0, 8, 0, 0, rx);
      aura.addColorStop(0, hexToRgba(pal.primary, (0.14 + vocal * 0.08 + beat * 0.05) * intensity));
      aura.addColorStop(0.55, hexToRgba(pal.secondary, 0.06 * intensity));
      aura.addColorStop(1, hexToRgba(pal.primary, 0));
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Brushed calligraphy gold-leaf hairline rule under active line
      const y = smoothLineY + 6;
      const left = smoothLineLeft + 6;
      const right = smoothLineLeft + Math.max(100, smoothLineWidth) - 6;
      const brushGrad = ctx.createLinearGradient(left, y, right, y);
      brushGrad.addColorStop(0, hexToRgba(pal.primary, 0));
      brushGrad.addColorStop(0.14, hexToRgba(pal.primary, 0.34 * intensity));
      brushGrad.addColorStop(0.5, hexToRgba("#fef08a", (0.55 + Math.sin(tSec * 2) * 0.1 + lineFlash * 0.3) * intensity));
      brushGrad.addColorStop(0.86, hexToRgba(pal.secondary, 0.34 * intensity));
      brushGrad.addColorStop(1, hexToRgba(pal.secondary, 0));

      ctx.save();
      ctx.strokeStyle = brushGrad;
      ctx.lineWidth = 1.2 + lineFlash * 0.8;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();

      // Tiny brushed diamond seal at left/right ends
      ctx.fillStyle = hexToRgba(pal.primary, 0.48 * intensity);
      drawFourPointStar(ctx, left + 10, y, 2.8, Math.PI / 4);
      drawFourPointStar(ctx, right - 10, y, 2.8, Math.PI / 4);
      ctx.restore();
    };

    const drawCyberScanner = (
      tSec: number,
      pal: TeleprompterPalette,
      beat: number,
      bass: number,
      hasAnchor: boolean,
    ) => {
      const y = smoothLineY + 6;
      const left = smoothLineLeft - 8;
      const w = Math.max(140, smoothLineWidth + 16);
      const right = left + w;
      const hx = Math.max(left, Math.min(right, smoothHeadX));

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // Base tactical rail
      ctx.strokeStyle = hexToRgba(pal.primary, 0.22 * intensity);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();

      // Calibration micro-ticks along rail
      ctx.strokeStyle = hexToRgba(pal.primary, 0.3 * intensity);
      ctx.beginPath();
      for (let x = left; x <= right; x += 22) {
        const major = Math.round((x - left) / 22) % 4 === 0;
        ctx.moveTo(x, y - (major ? 3.5 : 1.8));
        ctx.lineTo(x, y + (major ? 3.5 : 1.8));
      }
      ctx.stroke();

      // Laser active scan progress segment up to sung head
      if (hasAnchor) {
        const laserGrad = ctx.createLinearGradient(left, y, hx, y);
        laserGrad.addColorStop(0, hexToRgba(pal.secondary, 0.25 * intensity));
        laserGrad.addColorStop(0.75, hexToRgba(pal.primary, 0.8 * intensity));
        laserGrad.addColorStop(1, hexToRgba("#ffffff", 0.95 * intensity));

        ctx.strokeStyle = laserGrad;
        ctx.lineWidth = 2.2 + beat * 1.2;
        ctx.beginPath();
        ctx.moveTo(left, y);
        ctx.lineTo(hx, y);
        ctx.stroke();

        // Dual-chroma plasma crosshair flare at live syllable head
        const flareR = (16 + beat * 14) * intensity;
        const flare = ctx.createRadialGradient(hx, y, 0.5, hx, y, flareR);
        flare.addColorStop(0, hexToRgba("#ffffff", 0.92 * intensity));
        flare.addColorStop(0.35, hexToRgba(pal.primary, 0.55 * intensity));
        flare.addColorStop(1, hexToRgba(pal.secondary, 0));
        ctx.fillStyle = flare;
        ctx.beginPath();
        ctx.arc(hx, y, flareR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp vertical laser needle
        ctx.strokeStyle = hexToRgba("#ffffff", 0.82 * intensity);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(hx, y - 7 - beat * 4);
        ctx.lineTo(hx, y + 6 + beat * 2);
        ctx.stroke();
      }

      // Corner HUD framing brackets flanking the active lyric line
      const topY = smoothLineY - 38;
      const botY = y + 3;
      const brk = 8;
      ctx.strokeStyle = hexToRgba(pal.primary, (0.36 + beat * 0.28 + lineFlash * 0.35) * intensity);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      // Left-top corner
      ctx.moveTo(left - 6, topY + brk);
      ctx.lineTo(left - 6, topY);
      ctx.lineTo(left - 6 + brk, topY);
      // Right-bottom corner
      ctx.moveTo(right + 6 - brk, botY);
      ctx.lineTo(right + 6, botY);
      ctx.lineTo(right + 6, botY - brk);
      ctx.stroke();

      // Bass-peak RGB horizontal scanline glitch streak
      if (bass > 0.52 || beat > 0.35 || lineFlash > 0.25) {
        const glitchY = topY + ((Math.sin(tSec * 29.3) * 0.5 + 0.5) * (botY - topY));
        const alpha = Math.min(0.45, Math.max(beat * 0.38, lineFlash * 0.45)) * intensity;
        ctx.fillStyle = hexToRgba(pal.secondary, alpha);
        ctx.fillRect(left + 12, glitchY, w * 0.42, 1.3);
        ctx.fillStyle = hexToRgba(pal.primary, alpha);
        ctx.fillRect(left + w * 0.46, glitchY + 2, w * 0.38, 1.2);
      }

      ctx.restore();
    };

    const renderFrame = (now: number) => {
      if (stopped) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastPerf) / 1000));
      lastPerf = now;
      const tSec = now / 1000;

      const { preset: mode, palette: pal, isPlaying: playing } = cfgRef.current;
      const audio = audioRef.current;
      const anchor = anchorRef.current;

      // Decay audio smoothly if no fresh WS frame arrived recently
      const audioFresh = audio.active && now - audio.lastRecvPerf < 420;
      const beat = audioFresh ? Math.min(1, Math.max(0, audio.beatPulse)) : 0;
      const bass = audioFresh ? Math.min(1, Math.max(0, audio.bass)) : 0;
      const vocal = audioFresh ? Math.min(1, Math.max(0, audio.vocal)) : 0;
      if (audioFresh) {
        audio.beatPulse *= Math.pow(0.08, dt);
      }

      // Smoothly interpolate FFT bands for liquid Bezier ribbon
      const bandLerp = 1 - Math.exp(-15 * dt);
      for (let i = 0; i < 32; i++) {
        const target = audioFresh ? audio.bands[i] || 0 : 0;
        smoothBands[i] += (target - smoothBands[i]) * bandLerp;
      }

      // Smoothly track active syllable head and active line box
      const posLerp = 1 - Math.exp(-18 * dt);
      if (anchor.active && anchor.lineWidth > 10) {
        const targetHeadX = anchor.x + anchor.width * Math.max(0, Math.min(1, anchor.progress));
        smoothHeadX += (targetHeadX - smoothHeadX) * posLerp;
        smoothLineY += (anchor.lineY - smoothLineY) * (1 - Math.exp(-12 * dt));
        smoothLineLeft += (anchor.lineLeft - smoothLineLeft) * (1 - Math.exp(-12 * dt));
        smoothLineWidth += (anchor.lineWidth - smoothLineWidth) * (1 - Math.exp(-12 * dt));
      } else {
        smoothHeadX += (cssW * 0.5 - smoothHeadX) * (1 - Math.exp(-6 * dt));
        smoothLineY += (cssH * 0.58 - smoothLineY) * (1 - Math.exp(-6 * dt));
        smoothLineLeft += (cssW * 0.24 - smoothLineLeft) * (1 - Math.exp(-6 * dt));
        smoothLineWidth += (cssW * 0.52 - smoothLineWidth) * (1 - Math.exp(-6 * dt));
      }

      // Trigger syllable burst whenever active word advances
      if (anchor.wordSeq !== lastWordSeq) {
        lastWordSeq = anchor.wordSeq;
        if (playing && anchor.active) {
          const hx = anchor.x + anchor.width * Math.max(0.15, Math.min(0.95, anchor.progress));
          const hy = anchor.y + anchor.height * 0.46;
          spawnWordBurst(mode, hx, hy, pal, beat);
        }
      }

      // Trigger line-change luminous ripple
      if (anchor.lineSeq !== lastLineSeq) {
        lastLineSeq = anchor.lineSeq;
        lineFlash = 1;
      }
      lineFlash *= Math.exp(-5.2 * dt);

      // Gentle ambient trail particles while singing
      ambientTimer += dt;
      const emitInterval =
        mode === "atelier"
          ? fxLevel === "vivid"
            ? 0.14
            : 0.28
          : mode === "prism"
          ? fxLevel === "vivid"
            ? 0.085
            : 0.18
          : mode === "cyber"
          ? 0.13
          : 0.18;

      if (playing && ambientTimer >= emitInterval) {
        ambientTimer = 0;
        if (mode === "atelier") {
          // Gently rising gold-leaf ember across the active line width
          const rx = smoothLineLeft + Math.random() * Math.max(120, smoothLineWidth);
          pushParticle({
            x: rx,
            y: smoothLineY + 4 + (Math.random() - 0.5) * 14,
            vx: (Math.random() - 0.5) * 12,
            vy: -(16 + Math.random() * 24),
            size: 2.0 + Math.random() * 3.0,
            alpha: (0.55 + Math.random() * 0.35) * intensity,
            age: 0,
            life: 1.5 + Math.random() * 1.1,
            color: Math.random() < 0.6 ? pal.primary : "#fde68a",
            kind: "leaf",
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 2.2,
            phase: Math.random() * Math.PI * 2,
          });
        } else if (mode === "prism" && anchor.active) {
          // Soft luminous trail stardust from current sweeping syllable
          pushParticle({
            x: smoothHeadX + (Math.random() - 0.5) * 10,
            y: anchor.y + anchor.height * (0.35 + Math.random() * 0.35),
            vx: (Math.random() - 0.5) * 22,
            vy: -(16 + Math.random() * 26),
            size: 1.8 + Math.random() * 2.8,
            alpha: 0.68 * intensity,
            age: 0,
            life: 0.55 + Math.random() * 0.45,
            color: Math.random() < 0.5 ? pal.primary : "#ffffff",
            kind: Math.random() < 0.45 ? "star" : "dot",
            rot: Math.random() * Math.PI,
            vrot: (Math.random() - 0.5) * 3.0,
            phase: Math.random() * Math.PI * 2,
          });
        } else if (mode === "kinetic" && beat > 0.22) {
          // Harmonic spark popping off FFT ribbon peak
          const cx = smoothLineLeft + smoothLineWidth * (0.25 + Math.random() * 0.5);
          pushParticle({
            x: cx,
            y: smoothLineY + 8,
            vx: (Math.random() - 0.5) * 30,
            vy: -(24 + beat * 38),
            size: 2.0 + Math.random() * 2.6,
            alpha: 0.72 * intensity,
            age: 0,
            life: 0.6 + Math.random() * 0.35,
            color: Math.random() < 0.5 ? pal.primary : pal.secondary,
            kind: "dot",
            rot: 0,
            vrot: 0,
            phase: 0,
          });
        }
      }

      // Clear full canvas with crisp transparent alpha
      ctx.clearRect(0, 0, cssW, cssH);

      // Render preset-specific luminous canvas layer
      if (mode === "prism") {
        drawPrism(tSec, pal, beat, vocal, anchor.active);
      } else if (mode === "kinetic") {
        drawKineticRibbon(tSec, pal, beat, audioFresh, playing);
      } else if (mode === "atelier") {
        drawAtelierWash(tSec, pal, beat, vocal);
      } else if (mode === "cyber") {
        drawCyberScanner(tSec, pal, beat, bass, anchor.active);
      }

      // Update & draw particles
      if (particles.length > 0) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.age += dt;
          if (p.age >= p.life) {
            particles.splice(i, 1);
            continue;
          }
          const u = p.age / p.life;
          const fade = u < 0.15 ? u / 0.15 : Math.pow(1 - (u - 0.15) / 0.85, 1.4);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.kind === "leaf") {
            p.x += Math.sin(tSec * 2.6 + p.phase) * 14 * dt;
            p.vy *= Math.pow(0.7, dt);
          } else if (p.kind === "spark") {
            p.vx *= Math.pow(0.08, dt);
            p.vy *= Math.pow(0.18, dt);
          } else {
            p.vx *= Math.pow(0.32, dt);
            p.vy += 12 * dt; // soft micro-gravity
          }
          p.rot += p.vrot * dt;

          const a = Math.max(0, Math.min(1, p.alpha * fade));
          if (a <= 0.01) continue;

          if (p.kind === "star") {
            ctx.fillStyle = hexToRgba(p.color, a);
            drawFourPointStar(ctx, p.x, p.y, p.size * (0.7 + 0.5 * (1 - u)), p.rot);
          } else if (p.kind === "leaf") {
            ctx.fillStyle = hexToRgba(p.color, a);
            drawGoldLeaf(ctx, p.x, p.y, p.size, p.rot, tSec * 3.5 + p.phase);
          } else if (p.kind === "spark") {
            ctx.strokeStyle = hexToRgba(p.color, a);
            ctx.lineWidth = Math.max(1, p.size * 0.55);
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045);
            ctx.stroke();
          } else {
            const r = p.size * (0.65 + 0.45 * (1 - u));
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.2);
            g.addColorStop(0, hexToRgba("#ffffff", a * 0.9));
            g.addColorStop(0.45, hexToRgba(p.color, a * 0.72));
            g.addColorStop(1, hexToRgba(p.color, 0));
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // Zero idle CPU/GPU when paused and all particles & flashes have settled!
      if (!playing && particles.length === 0 && lineFlash < 0.02) {
        return;
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [preset, fxLevel, isPlaying, palette.primary, palette.secondary, audioRef, anchorRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full"
    />
  );
};
