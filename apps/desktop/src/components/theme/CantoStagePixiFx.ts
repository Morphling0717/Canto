/**
 * Demand-Driven PixiJS 8 WebGL2 2D Effects Backend.
 *
 * Strictly imported dynamically via `import("./CantoStagePixiFx")` ONLY when
 * `fx_quality === "full"` AND a real particle/celebration event triggers!
 *
 * Hard invariants:
 * - Single shared `PIXI.Application` + single 512×256 procedural glow atlas per host.
 * - Theme changes NEVER destroy/recreate the WebGL context or re-bake textures.
 * - Premultiplied-alpha-safe `normal` blend with white-core optical falloff sprites
 *   so OBS, Spout2 Straight, and Shoost UnityBlendCompat render clean edges.
 * - Automatically stops `app.ticker` after `idleSleepMs` (default 300ms) with 0 particles
 *   or when `paused` / `document.hidden` is true.
 * - Explicit ownership teardown ONLY on host unmount or downgrade out of `full`.
 */
import * as PIXI from "pixi.js";
import {
  FX_ATLAS_CELL,
  FX_SPRITE_RECTS,
  bakeCantoFxAtlasCanvas,
  stepFxParticles,
  type FxParticle,
  type FxSpriteKind,
} from "./cantoFxAtlas";

function hexToPixiColor(hex: string): number {
  const clean = (hex || "").replace("#", "").trim();
  if (clean.length === 3) {
    const exp = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    const parsed = parseInt(exp, 16);
    if (Number.isFinite(parsed)) return parsed;
  } else if (clean.length >= 6) {
    const parsed = parseInt(clean.slice(0, 6), 16);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0xffffff;
}

export interface PixiFxRendererOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  resolution?: number;
  idleSleepMs?: number;
  onContextLost: () => void;
  onTickerStateChange?: (running: boolean) => void;
}

export class CantoStagePixiFx {
  private app: PIXI.Application | null = null;
  private rootContainer: PIXI.Container | null = null;
  private atlasTexture: PIXI.Texture | null = null;
  private frameTextures = new Map<FxSpriteKind, PIXI.Texture>();
  private customTextures = new Map<string, PIXI.Texture | null>();
  private spritePool: PIXI.Sprite[] = [];
  private particles: FxParticle[] = [];
  private destroyed = false;
  private paused = false;
  private idleMs = 0;
  private readonly idleSleepMs: number;
  private readonly onContextLost: () => void;
  private readonly onTickerStateChange?: (running: boolean) => void;
  private boundContextLost: ((ev: Event) => void) | null = null;
  private boundCanvas: HTMLCanvasElement | null = null;

  private constructor(opts: PixiFxRendererOptions) {
    this.idleSleepMs = opts.idleSleepMs ?? 300;
    this.onContextLost = opts.onContextLost;
    this.onTickerStateChange = opts.onTickerStateChange;
  }

  static async create(opts: PixiFxRendererOptions): Promise<CantoStagePixiFx> {
    const inst = new CantoStagePixiFx(opts);
    await inst.init(opts.canvas, opts.width, opts.height, opts.resolution);
    return inst;
  }

  private async init(canvas: HTMLCanvasElement, width: number, height: number, resolutionOverride?: number): Promise<void> {
    const app = new PIXI.Application();
    const dpr = Math.min(
      2,
      Math.max(
        1,
        resolutionOverride ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1),
      ),
    );
    await app.init({
      canvas,
      width: Math.max(16, Math.round(width)),
      height: Math.max(16, Math.round(height)),
      backgroundAlpha: 0,
      premultipliedAlpha: true,
      antialias: true,
      resolution: dpr,
      autoDensity: true,
      autoStart: false,
      powerPreference: "high-performance",
      preference: "webgl",
    });

    if (this.destroyed) {
      app.destroy(false, { children: true, texture: true });
      return;
    }

    this.app = app;
    this.boundCanvas = canvas;
    this.boundContextLost = (ev: Event) => {
      ev.preventDefault();
      if (!this.destroyed) {
        this.onContextLost();
      }
    };
    canvas.addEventListener("webglcontextlost", this.boundContextLost, false);

    // Bake ONE procedural white/pearlescent 512x256 texture atlas shared across all 14 themes
    const atlasCanvas = bakeCantoFxAtlasCanvas();
    if (!atlasCanvas) {
      throw new Error("Unable to bake procedural FX atlas");
    }
    const baseTex = PIXI.Texture.from(atlasCanvas);
    this.atlasTexture = baseTex;

    for (const [kind, pos] of Object.entries(FX_SPRITE_RECTS) as [
      FxSpriteKind,
      { col: number; row: number },
    ][]) {
      const frame = new PIXI.Rectangle(
        pos.col * FX_ATLAS_CELL,
        pos.row * FX_ATLAS_CELL,
        FX_ATLAS_CELL,
        FX_ATLAS_CELL,
      );
      this.frameTextures.set(
        kind,
        new PIXI.Texture({
          source: baseTex.source,
          frame,
        }),
      );
    }

    const container = new PIXI.Container();
    app.stage.addChild(container);
    this.rootContainer = container;

    app.ticker.add(this.handleTick, this);
    app.ticker.stop();
    this.onTickerStateChange?.(false);
  }

  resize(width: number, height: number): void {
    if (this.destroyed || !this.app) return;
    const w = Math.max(16, Math.round(width));
    const h = Math.max(16, Math.round(height));
    if (this.app.screen.width !== w || this.app.screen.height !== h) {
      this.app.renderer.resize(w, h);
    }
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!this.app || this.destroyed) return;
    if (paused) {
      if (this.app.ticker.started) {
        this.app.ticker.stop();
        this.onTickerStateChange?.(false);
      }
    } else if (this.particles.length > 0 && !this.app.ticker.started) {
      this.idleMs = 0;
      this.app.ticker.start();
      this.onTickerStateChange?.(true);
    }
  }

  /**
   * Theme switch / reset: clears ONLY active particles without destroying WebGL context or atlas!
   */
  clearParticles(): void {
    this.particles.length = 0;
    for (const sp of this.spritePool) {
      sp.visible = false;
    }
    if (this.app && !this.destroyed) {
      this.app.renderer.render(this.app.stage);
      if (this.app.ticker.started) {
        this.app.ticker.stop();
        this.onTickerStateChange?.(false);
      }
    }
  }

  addParticles(incoming: FxParticle[], maxTotalParticles: number): void {
    if (this.destroyed || !this.app) return;
    const cap = Math.max(0, maxTotalParticles);
    for (const p of incoming) {
      if (this.particles.length >= cap) break;
      this.particles.push(p);
    }
    if (this.particles.length > 0 && !this.paused) {
      this.idleMs = 0;
      if (!this.app.ticker.started) {
        this.app.ticker.start();
        this.onTickerStateChange?.(true);
      }
    }
  }

  getActiveParticleCount(): number {
    return this.particles.length;
  }

  private handleTick(ticker: PIXI.Ticker): void {
    if (this.destroyed || !this.app || !this.rootContainer) return;
    const dtSec = Math.min(0.05, Math.max(0.001, ticker.deltaMS / 1000));
    const alive = stepFxParticles(this.particles, dtSec);

    // Ensure pooled sprites match particle count
    while (this.spritePool.length < this.particles.length) {
      const sp = new PIXI.Sprite();
      sp.anchor.set(0.5);
      sp.blendMode = "normal";
      sp.visible = false;
      this.rootContainer.addChild(sp);
      this.spritePool.push(sp);
    }

    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      const sp = this.spritePool[i];
      const customTex = p.customSpriteUrl ? this.getCustomTexture(p.customSpriteUrl) : null;
      const tex = customTex ?? this.frameTextures.get(p.kind);
      if (!tex) {
        sp.visible = false;
        continue;
      }
      if (sp.texture !== tex) sp.texture = tex;

      const progress = Math.min(1, p.ageMs / Math.max(1, p.lifeMs));
      const fadeIn = Math.min(1, progress * 7);
      const fadeOut = Math.max(0, 1 - Math.pow(progress, 1.85));
      const twinkle =
        p.kind === "star4" ? 0.72 + 0.28 * Math.sin(p.phase) : 1.0;

      const texDenom = customTex ? Math.max(16, customTex.width || FX_ATLAS_CELL) : FX_ATLAS_CELL;
      const baseScale = p.size / texDenom;
      let sx = baseScale;
      const sy = baseScale;
      if (p.kind === "butterfly") {
        sx = baseScale * (0.34 + 0.66 * Math.abs(Math.sin(p.phase)));
      } else if (p.kind === "petal" || p.kind === "ribbon") {
        sx = baseScale * (0.45 + 0.55 * Math.cos(p.phase));
      }

      sp.visible = true;
      sp.position.set(p.x, p.y);
      sp.scale.set(sx, sy);
      sp.rotation = p.rot;
      sp.tint = customTex ? 0xffffff : hexToPixiColor(p.colorHex);
      sp.alpha = Math.max(0, Math.min(1, p.alpha * fadeIn * fadeOut * twinkle));
    }

    for (let i = this.particles.length; i < this.spritePool.length; i += 1) {
      this.spritePool[i].visible = false;
    }

    if (!alive) {
      this.idleMs += ticker.deltaMS;
      if (this.idleMs >= this.idleSleepMs) {
        this.app.renderer.render(this.app.stage);
        this.app.ticker.stop();
        this.onTickerStateChange?.(false);
      }
    } else {
      this.idleMs = 0;
    }
  }

  private getCustomTexture(url: string): PIXI.Texture | null {
    if (this.customTextures.has(url)) {
      return this.customTextures.get(url) ?? null;
    }
    if (typeof Image === "undefined") return null;
    if (this.customTextures.size >= 16) {
      for (const tex of this.customTextures.values()) {
        try {
          tex?.destroy(true);
        } catch {
          // ignore
        }
      }
      this.customTextures.clear();
    }
    this.customTextures.set(url, null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (this.destroyed) return;
      try {
        this.customTextures.set(url, PIXI.Texture.from(img));
      } catch {
        // fallback to builtin sprite
      }
    };
    img.src = url;
    return null;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.particles.length = 0;
    this.spritePool.length = 0;
    for (const tex of this.customTextures.values()) {
      try {
        tex?.destroy(true);
      } catch {
        // ignore
      }
    }
    this.customTextures.clear();
    if (this.boundCanvas && this.boundContextLost) {
      this.boundCanvas.removeEventListener("webglcontextlost", this.boundContextLost, false);
    }
    this.boundCanvas = null;
    this.boundContextLost = null;

    if (this.app) {
      try {
        this.app.ticker.remove(this.handleTick, this);
        this.app.ticker.stop();
      } catch {
        // ignore
      }
      this.onTickerStateChange?.(false);
      for (const tex of this.frameTextures.values()) {
        try {
          tex.destroy(false);
        } catch {
          // ignore
        }
      }
      this.frameTextures.clear();
      if (this.atlasTexture) {
        try {
          this.atlasTexture.destroy(true);
        } catch {
          // ignore
        }
        this.atlasTexture = null;
      }
      try {
        // Keep the DOM element managed by React (removeView = false); destroy children & GPU buffers
        this.app.destroy(false, { children: true, texture: true });
      } catch {
        // ignore
      }
      this.app = null;
      this.rootContainer = null;
    }
  }
}
