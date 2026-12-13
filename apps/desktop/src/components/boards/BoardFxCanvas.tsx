import React, { useEffect, useRef } from "react";
import { hexToRgba } from "./boardTypes";
import type { BoardAudioState } from "./useBoardAudio";

export type BoardFxMode = "orbital" | "cyber_scope" | "sakura_petals" | "bar_wave";

export interface BoardFxCanvasProps {
  mode: BoardFxMode;
  primary: string;
  secondary: string;
  isPlaying: boolean;
  animOn: boolean;
  demoClockLoop?: boolean;
  audioRef: React.MutableRefObject<BoardAudioState>;
  className?: string;
}

interface OrbitDust {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  alpha: number;
  tilt: number;
  tint: boolean;
}

interface BeatRipple {
  r: number;
  maxR: number;
  alpha: number;
}

interface Petal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  flip: number;
  vflip: number;
  swayPhase: number;
  isGold: boolean;
}

/**
 * Lightweight HiDPI transparent Canvas 2D FX renderer shared across the redesigned OBS Song Boards.
 * Pure Canvas 2D (zero Pixi/Three/WebGL bundle bloat, 100% OBS alpha-clean, stops rAF when static).
 */
export const BoardFxCanvas: React.FC<BoardFxCanvasProps> = ({
  mode,
  primary,
  secondary,
  isPlaying,
  animOn,
  demoClockLoop = false,
  audioRef,
  className = "pointer-events-none absolute inset-0 h-full w-full",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cfgRef = useRef({ primary, secondary, isPlaying, animOn, demoClockLoop });
  cfgRef.current = { primary, secondary, isPlaying, animOn, demoClockLoop };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let cssW = Math.max(1, canvas.clientWidth || 300);
    let cssH = Math.max(1, canvas.clientHeight || 120);
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const syncSize = () => {
      const nextW = Math.max(1, Math.round(canvas.clientWidth || 1));
      const nextH = Math.max(1, Math.round(canvas.clientHeight || 1));
      const nextDpr = Math.min(2, window.devicePixelRatio || 1);
      if (
        nextW !== cssW ||
        nextH !== cssH ||
        nextDpr !== dpr ||
        canvas.width !== Math.round(nextW * nextDpr) ||
        canvas.height !== Math.round(nextH * nextDpr)
      ) {
        cssW = nextW;
        cssH = nextH;
        dpr = nextDpr;
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    syncSize();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncSize) : null;
    ro?.observe(canvas);

    // Pre-seed deterministic-feeling particles
    const dusts: OrbitDust[] = Array.from({ length: 26 }, (_, i) => ({
      angle: (i / 26) * Math.PI * 2 + (i % 3) * 0.4,
      radius: 42 + (i % 7) * 16 + Math.random() * 14,
      speed: (0.18 + (i % 5) * 0.07) * (i % 2 === 0 ? 1 : -0.7),
      size: 1.1 + (i % 4) * 0.65,
      alpha: 0.35 + (i % 5) * 0.12,
      tilt: 0.45 + (i % 4) * 0.16,
      tint: i % 3 === 0,
    }));

    const ripples: BeatRipple[] = [];

    const petals: Petal[] = Array.from({ length: 16 }, (_, i) => ({
      x: Math.random() * cssW,
      y: Math.random() * cssH,
      vx: -(10 + Math.random() * 16),
      vy: 12 + Math.random() * 18,
      size: i % 4 === 0 ? 2.2 + Math.random() * 1.8 : 4.2 + Math.random() * 3.8,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 1.8,
      flip: Math.random() * Math.PI * 2,
      vflip: 1.4 + Math.random() * 1.8,
      swayPhase: Math.random() * Math.PI * 2,
      isGold: i % 4 === 0,
    }));

    const smoothBands = new Float32Array(32);
    let lastPerf = performance.now();
    let beatCooldown = 0;
    let rafId = 0;
    let stopped = false;

    const render = (now: number) => {
      if (stopped) return;
      syncSize();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastPerf) / 1000));
      lastPerf = now;
      const t = now / 1000;

      const { primary: pCol, secondary: sCol, isPlaying: playing, animOn: animate, demoClockLoop: demo } =
        cfgRef.current;
      const audio = audioRef.current;
      const audioFresh = audio.active && now - audio.lastRecvPerf < 450;
      const activeMotion = animate && (playing || demo);

      // Update smoothed FFT bands
      const lerp = 1 - Math.exp(-16 * dt);
      let beat = 0;
      if (audioFresh) {
        beat = Math.min(1, Math.max(0, audio.beatPulse));
        audio.beatPulse *= Math.pow(0.08, dt);
        for (let i = 0; i < 32; i++) {
          const v = Math.min(1, Math.max(0, audio.bands[i] || 0));
          smoothBands[i] += (v - smoothBands[i]) * lerp;
        }
      } else if (activeMotion) {
        // Gentle musical synthesis when playing silent gap or Darkroom demo sample
        const synthBeat = Math.pow(Math.max(0, Math.sin(t * 3.8)), 6) * 0.72;
        beat = synthBeat;
        for (let i = 0; i < 32; i++) {
          const u = i / 31;
          const v =
            0.22 +
            0.26 * Math.sin(t * 4.2 + i * 0.45) * (1 - u * 0.45) +
            0.2 * Math.cos(t * 2.5 - i * 0.3) +
            synthBeat * 0.35 * (1 - u * 0.7);
          smoothBands[i] += (Math.min(1, Math.max(0.04, v)) - smoothBands[i]) * lerp;
        }
      } else {
        for (let i = 0; i < 32; i++) {
          smoothBands[i] += (0.06 - smoothBands[i]) * lerp;
        }
      }

      ctx.clearRect(0, 0, cssW, cssH);

      if (mode === "orbital") {
        // Center orbit behind the left-hero cover monolith
        const cx = Math.min(cssW * 0.2, 86);
        const cy = Math.min(cssH * 0.28, 108);

        // Subtle tilted elliptical orbital guide rings
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.22);
        ctx.strokeStyle = hexToRgba(pCol, 0.16);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, 74, 34, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = hexToRgba(sCol, 0.11);
        ctx.beginPath();
        ctx.ellipse(0, 0, 114, 54, 0.35, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Spawn beat radial shockwave rings
        beatCooldown = Math.max(0, beatCooldown - dt);
        if (activeMotion && beat > 0.34 && beatCooldown <= 0) {
          beatCooldown = 0.34;
          ripples.push({ r: 34, maxR: 138 + beat * 40, alpha: 0.42 + beat * 0.24 });
        }

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          rp.r += 105 * dt;
          const progress = rp.r / rp.maxR;
          if (progress >= 1) {
            ripples.splice(i, 1);
            continue;
          }
          const a = rp.alpha * Math.pow(1 - progress, 1.6);
          ctx.strokeStyle = hexToRgba(pCol, a);
          ctx.lineWidth = 1.6 * (1 - progress * 0.5);
          ctx.beginPath();
          ctx.arc(cx, cy, rp.r, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Orbiting constellation dust particles
        for (const d of dusts) {
          if (activeMotion) {
            d.angle += d.speed * dt * (1 + beat * 1.4);
          }
          const x = cx + Math.cos(d.angle) * d.radius * 1.55;
          const y = cy + Math.sin(d.angle) * d.radius * d.tilt;
          const twinkle = 0.65 + 0.35 * Math.sin(t * 2.8 + d.angle * 3);
          const a = d.alpha * twinkle;
          const col = d.tint ? sCol : pCol;
          const gr = d.size * 2.8;
          const grad = ctx.createRadialGradient(x, y, 0, x, y, gr);
          grad.addColorStop(0, hexToRgba("#ffffff", a * 0.95));
          grad.addColorStop(0.45, hexToRgba(col, a * 0.7));
          grad.addColorStop(1, hexToRgba(col, 0));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(x, y, gr, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      } else if (mode === "cyber_scope") {
        // Real-time dual-trace fluorescent oscilloscope inside Cyber HUD header
        const midY = cssH * 0.5;
        const padX = 4;
        const usableW = Math.max(20, cssW - padX * 2);
        const pts = 32;

        // Subtle oscilloscope grid
        ctx.strokeStyle = hexToRgba(pCol, 0.14);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padX, midY);
        ctx.lineTo(cssW - padX, midY);
        ctx.stroke();

        // Neon secondary echo bars
        const barW = Math.max(1.5, usableW / pts - 1.5);
        for (let i = 0; i < pts; i++) {
          const amp = Math.min(1, smoothBands[i]) * (cssH * 0.42);
          const x = padX + (i / pts) * usableW;
          ctx.fillStyle = hexToRgba(sCol, 0.26);
          ctx.fillRect(x, midY - amp, barW, amp * 2);
        }

        // Crisp glowing primary oscilloscope trace
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = pCol;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < pts; i++) {
          const u = i / (pts - 1);
          const x = padX + u * usableW;
          const sign = i % 2 === 0 ? -1 : 1;
          const env = Math.sin(u * Math.PI);
          const y = midY + sign * Math.min(1, smoothBands[i]) * (cssH * 0.44) * (0.35 + 0.65 * env);
          if (i === 0) ctx.moveTo(x, y);
          else {
            const prevU = (i - 1) / (pts - 1);
            const prevX = padX + prevU * usableW;
            const prevSign = (i - 1) % 2 === 0 ? -1 : 1;
            const prevEnv = Math.sin(prevU * Math.PI);
            const prevY =
              midY +
              prevSign *
                Math.min(1, smoothBands[i - 1]) *
                (cssH * 0.44) *
                (0.35 + 0.65 * prevEnv);
            ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
          }
        }
        ctx.stroke();
        ctx.restore();
      } else if (mode === "sakura_petals") {
        // Gentle 3D-tumbling diagonal Sakura petals + warm gold ink flecks
        for (const p of petals) {
          if (activeMotion) {
            p.x += (p.vx + Math.sin(t * 1.4 + p.swayPhase) * 9) * dt;
            p.y += p.vy * dt;
            p.rot += p.vrot * dt;
            p.flip += p.vflip * dt;
            if (p.y > cssH + 16 || p.x < -16) {
              p.x = Math.random() * (cssW + 60);
              p.y = -10 - Math.random() * 24;
            }
          }
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(Math.max(0.24, Math.abs(Math.cos(p.flip))), 1);
          if (p.isGold) {
            ctx.fillStyle = hexToRgba("#f6c977", 0.55);
            ctx.beginPath();
            ctx.moveTo(0, -p.size);
            ctx.lineTo(p.size * 0.65, 0);
            ctx.lineTo(0, p.size);
            ctx.lineTo(-p.size * 0.65, 0);
            ctx.closePath();
            ctx.fill();
          } else {
            // Organic notched cherry-blossom petal
            const grad = ctx.createRadialGradient(0, -p.size * 0.3, 0.5, 0, 0, p.size * 1.2);
            grad.addColorStop(0, "rgba(255, 241, 246, 0.72)");
            grad.addColorStop(0.55, hexToRgba(pCol, 0.56));
            grad.addColorStop(1, hexToRgba(sCol, 0.25));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(0, p.size);
            ctx.bezierCurveTo(p.size * 0.9, p.size * 0.3, p.size * 0.85, -p.size * 0.75, 0, -p.size * 0.5);
            ctx.bezierCurveTo(-p.size * 0.85, -p.size * 0.75, -p.size * 0.9, p.size * 0.3, 0, p.size);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }
      } else if (mode === "bar_wave") {
        // Silky mirrored miniature waveform filament inside Broadcast Ribbon
        const midY = cssH * 0.5;
        const pts = 24;
        const half = pts / 2;
        const grad = ctx.createLinearGradient(0, 0, cssW, 0);
        grad.addColorStop(0, hexToRgba(pCol, 0.15));
        grad.addColorStop(0.5, "#ffffff");
        grad.addColorStop(1, hexToRgba(sCol, 0.2));

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const u = i / pts;
          const mirrorIdx = Math.abs(i - half);
          const bandIdx = Math.min(31, Math.floor((mirrorIdx / half) * 24));
          const env = Math.sin(u * Math.PI);
          const amp = Math.min(1, smoothBands[bandIdx]) * (cssH * 0.44) * env;
          const x = u * cssW;
          const y = midY - amp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.strokeStyle = hexToRgba(pCol, 0.45);
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        for (let i = 0; i <= pts; i++) {
          const u = i / pts;
          const mirrorIdx = Math.abs(i - half);
          const bandIdx = Math.min(31, Math.floor((mirrorIdx / half) * 24));
          const env = Math.sin(u * Math.PI);
          const amp = Math.min(1, smoothBands[bandIdx]) * (cssH * 0.36) * env;
          const x = u * cssW;
          const y = midY + amp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Stop rAF when static or paused (zero idle GPU!)
      if (!activeMotion && ripples.length === 0) {
        return;
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [mode, primary, secondary, isPlaying, animOn, demoClockLoop, audioRef]);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
};
