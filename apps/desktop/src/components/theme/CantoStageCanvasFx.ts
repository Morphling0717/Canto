import {
  FX_ATLAS_CELL,
  FX_SPRITE_RECTS,
  bakeCantoFxAtlasCanvas,
  stepFxParticles,
  type FxParticle,
} from "./cantoFxAtlas";

/**
 * Lightweight Canvas 2D FX fallback (`reduced` quality tier OR post-`webglcontextlost` recovery).
 * Always operates on a FRESH `<canvas>` element (never reuses a WebGL-bound canvas).
 * Stops `requestAnimationFrame` immediately when particles finish or when hidden/paused.
 */
export class CantoStageCanvasFx {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private atlas: HTMLCanvasElement | null;
  private tintCanvas: HTMLCanvasElement | null = null;
  private tintCtx: CanvasRenderingContext2D | null = null;
  private customImages = new Map<string, HTMLImageElement>();
  private particles: FxParticle[] = [];
  private rafId: number | null = null;
  private lastTs = 0;
  private width = 16;
  private height = 16;
  private dpr = 1;
  private minDpr = 1;
  private paused = false;
  private destroyed = false;
  private onTickerStateChange?: (running: boolean) => void;

  constructor(
    canvas: HTMLCanvasElement,
    width: number,
    height: number,
    onTickerStateChange?: (running: boolean) => void,
    minDpr = 1,
  ) {
    this.canvas = canvas;
    this.minDpr = Math.min(2, Math.max(1, minDpr));
    this.ctx = canvas.getContext("2d");
    this.atlas = this.ctx ? bakeCantoFxAtlasCanvas() : null;
    this.onTickerStateChange = onTickerStateChange;
    if (this.ctx && typeof document !== "undefined") {
      this.tintCanvas = document.createElement("canvas");
      this.tintCanvas.width = FX_ATLAS_CELL;
      this.tintCanvas.height = FX_ATLAS_CELL;
      this.tintCtx = this.tintCanvas.getContext("2d");
    }
    this.resize(width, height);
  }

  get isUsable(): boolean {
    return this.ctx !== null && this.atlas !== null;
  }

  resize(width: number, height: number): void {
    if (this.destroyed || !this.ctx) return;
    this.width = Math.max(16, Math.round(width));
    this.height = Math.max(16, Math.round(height));
    this.dpr = Math.min(2, Math.max(this.minDpr, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1));
    const pw = Math.round(this.width * this.dpr);
    const ph = Math.round(this.height * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.stopLoop();
    } else if (this.particles.length > 0) {
      this.startLoop();
    }
  }

  clearParticles(): void {
    this.particles.length = 0;
    this.stopLoop();
    if (this.ctx) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  addParticles(incoming: FxParticle[], maxTotalParticles: number): void {
    if (this.destroyed || !this.isUsable) return;
    const cap = Math.max(0, maxTotalParticles);
    for (const p of incoming) {
      if (this.particles.length >= cap) break;
      this.particles.push(p);
    }
    if (this.particles.length > 0 && !this.paused) {
      this.startLoop();
    }
  }

  getActiveParticleCount(): number {
    return this.particles.length;
  }

  private startLoop(): void {
    if (this.rafId !== null || this.destroyed || !this.isUsable) return;
    this.lastTs = performance.now();
    this.onTickerStateChange?.(true);
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
      this.onTickerStateChange?.(false);
    }
  }

  private tick = (now: number): void => {
    this.rafId = null;
    if (this.destroyed || this.paused || !this.ctx || !this.atlas) {
      this.onTickerStateChange?.(false);
      return;
    }

    const dtSec = Math.min(0.05, Math.max(0.001, (now - this.lastTs) / 1000));
    this.lastTs = now;

    const alive = stepFxParticles(this.particles, dtSec);
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      const cell = FX_SPRITE_RECTS[p.kind];
      if (!cell) continue;
      const progress = Math.min(1, p.ageMs / Math.max(1, p.lifeMs));
      const fadeIn = Math.min(1, progress * 7);
      const fadeOut = Math.max(0, 1 - Math.pow(progress, 1.85));
      const twinkle = p.kind === "star4" ? 0.72 + 0.28 * Math.sin(p.phase) : 1.0;
      const alpha = Math.max(0, Math.min(1, p.alpha * fadeIn * fadeOut * twinkle));
      if (alpha <= 0.01) continue;

      let sxScale = 1;
      if (p.kind === "butterfly") {
        sxScale = 0.34 + 0.66 * Math.abs(Math.sin(p.phase));
      } else if (p.kind === "petal" || p.kind === "ribbon") {
        sxScale = 0.45 + 0.55 * Math.cos(p.phase);
      }

      const drawSrc = this.getTintedCell(cell.col * FX_ATLAS_CELL, cell.row * FX_ATLAS_CELL, p.colorHex);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(sxScale, 1);
      const half = p.size * 0.5;
      const customImg = p.customSpriteUrl ? this.getCustomImage(p.customSpriteUrl) : null;
      if (customImg && customImg.complete && customImg.naturalWidth > 0) {
        ctx.drawImage(customImg, -half, -half, p.size, p.size);
      } else if (drawSrc === this.tintCanvas && this.tintCanvas) {
        ctx.drawImage(this.tintCanvas, -half, -half, p.size, p.size);
      } else {
        ctx.drawImage(
          this.atlas,
          cell.col * FX_ATLAS_CELL,
          cell.row * FX_ATLAS_CELL,
          FX_ATLAS_CELL,
          FX_ATLAS_CELL,
          -half,
          -half,
          p.size,
          p.size,
        );
      }
      ctx.restore();
    }

    if (alive) {
      this.rafId = window.requestAnimationFrame(this.tick);
    } else {
      this.onTickerStateChange?.(false);
    }
  };

  private getTintedCell(sx: number, sy: number, colorHex: string): HTMLCanvasElement | null {
    if (!this.tintCanvas || !this.tintCtx || !this.atlas) return null;
    if (!colorHex || colorHex.toLowerCase() === "#ffffff") return null;
    const tctx = this.tintCtx;
    tctx.globalCompositeOperation = "source-over";
    tctx.clearRect(0, 0, FX_ATLAS_CELL, FX_ATLAS_CELL);
    tctx.drawImage(
      this.atlas,
      sx,
      sy,
      FX_ATLAS_CELL,
      FX_ATLAS_CELL,
      0,
      0,
      FX_ATLAS_CELL,
      FX_ATLAS_CELL,
    );
    tctx.globalCompositeOperation = "source-atop";
    tctx.fillStyle = colorHex;
    tctx.fillRect(0, 0, FX_ATLAS_CELL, FX_ATLAS_CELL);
    tctx.globalCompositeOperation = "source-over";
    return this.tintCanvas;
  }

  private getCustomImage(url: string): HTMLImageElement | null {
    if (typeof Image === "undefined") return null;
    const hit = this.customImages.get(url);
    if (hit) return hit;
    if (this.customImages.size >= 16) this.customImages.clear();
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    this.customImages.set(url, img);
    return img;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearParticles();
    this.customImages.clear();
    this.ctx = null;
    this.atlas = null;
    this.tintCanvas = null;
    this.tintCtx = null;
  }
}
