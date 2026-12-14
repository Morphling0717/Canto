import React, { useEffect, useRef } from "react";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";

interface RemoteVuMeterProps {
  spectrumFeed: RemoteSpectrumFeed;
  isPlaying: boolean;
  ecoMode: boolean;
  suspended?: boolean;
  measuredLufs?: number | null;
}

const BAR_COUNT = 22;

/**
 * Recessed Obsidian OLED Stereo VU & 22-Band Micro-Oscilloscope Strip:
 * - Zero React re-renders & zero `getComputedStyle` inside rAF (caches `--canto-accent` on mutation)
 * - Frame-rate-independent dt-normalized decay (identical smooth ballistics on 60Hz, 90Hz & 120Hz phones)
 * - Immediately suspends rAF when hidden, idle, in Eco mode, or under fullscreen teleprompter
 */
export const RemoteVuMeter: React.FC<RemoteVuMeterProps> = React.memo(
  ({ spectrumFeed, isPlaying, ecoMode, suspended = false, measuredLufs }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      const canvas = canvasRef.current;
      const host = hostRef.current;
      if (!canvas || !host) return;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const smoothBands = new Float32Array(BAR_COUNT);
      let smoothL = 0;
      let smoothR = 0;
      let holdL = 0;
      let holdR = 0;
      let holdSecL = 0;
      let holdSecR = 0;
      let width = 260;
      let height = 28;
      let rafId = 0;
      let running = false;
      let lastFramePerf = performance.now();

      // Cache `--canto-accent` outside the 60-120fps draw loop (refresh only when root style changes)
      let cachedAccent =
        getComputedStyle(document.documentElement).getPropertyValue("--canto-accent").trim() ||
        "#dfb05b";
      const styleObserver = new MutationObserver(() => {
        cachedAccent =
          getComputedStyle(document.documentElement).getPropertyValue("--canto-accent").trim() ||
          "#dfb05b";
      });
      styleObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["style", "data-canto-theme"],
      });

      const drawFrame = (advancePhysics: boolean, dtSec: number) => {
        const t = spectrumFeed.getLatest();
        const activeSignal = !ecoMode && !suspended && t.active;

        let residual = 0;
        if (advancePhysics) {
          const dt60 = Math.min(2.5, Math.max(0.25, dtSec * 60));
          const targetL = activeSignal ? t.peakL : 0;
          const targetR = activeSignal ? t.peakR : 0;

          const riseK = 1 - Math.pow(1 - 0.48, dt60);
          const fallK = 1 - Math.pow(1 - 0.16, dt60);
          smoothL += (targetL - smoothL) * (targetL > smoothL ? riseK : fallK);
          smoothR += (targetR - smoothR) * (targetR > smoothR ? riseK : fallK);

          if (smoothL >= holdL) {
            holdL = smoothL;
            holdSecL = 0.27;
          } else if (holdSecL > 0) {
            holdSecL -= dtSec;
          } else {
            holdL = Math.max(0, holdL - 1.08 * dtSec);
          }

          if (smoothR >= holdR) {
            holdR = smoothR;
            holdSecR = 0.27;
          } else if (holdSecR > 0) {
            holdSecR -= dtSec;
          } else {
            holdR = Math.max(0, holdR - 1.08 * dtSec);
          }

          residual = Math.max(smoothL, smoothR, holdL, holdR);

          const bandRiseK = 1 - Math.pow(1 - 0.45, dt60);
          const bandFallK = 1 - Math.pow(1 - 0.18, dt60);
          for (let i = 0; i < BAR_COUNT; i += 1) {
            const srcIdx = Math.min(31, Math.floor((i / BAR_COUNT) * 28));
            const raw = activeSignal ? (t.bands[srcIdx] ?? 0) / 255 : 0;
            const cur = smoothBands[i];
            const next = cur + (raw - cur) * (raw > cur ? bandRiseK : bandFallK);
            smoothBands[i] = next < 0.004 ? 0 : next;
            if (smoothBands[i] > residual) residual = smoothBands[i];
          }
        }

        ctx.clearRect(0, 0, width, height);

        // Subtle OLED scanline baseline
        ctx.fillStyle = "rgba(244, 241, 234, 0.06)";
        ctx.fillRect(0, Math.floor(height / 2), width, 1);

        const accent = cachedAccent;

        // Left block: Stereo L/R Peak Meter (~42% width)
        const meterX = 14;
        const meterW = Math.max(54, Math.floor(width * 0.42) - 18);
        const segCount = 14;
        const segGap = 2;
        const segW = Math.max(2, (meterW - (segCount - 1) * segGap) / segCount);

        ctx.font = "600 8px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "rgba(244, 241, 234, 0.48)";
        ctx.fillText("L", 2, height * 0.31);
        ctx.fillText("R", 2, height * 0.72);

        const drawMeterChannel = (level: number, hold: number, cy: number) => {
          const barH = 4;
          const y = Math.round(cy - barH / 2);
          const litCount = Math.round(level * segCount);
          const holdIdx = hold > 0.03 ? Math.min(segCount - 1, Math.floor(hold * segCount)) : -1;

          for (let s = 0; s < segCount; s += 1) {
            const sx = meterX + s * (segW + segGap);
            const ratio = s / (segCount - 1);
            const isLit = s < litCount || s === holdIdx;
            if (isLit) {
              if (ratio >= 0.85) ctx.fillStyle = "#ea5444";
              else if (ratio >= 0.62) ctx.fillStyle = accent;
              else ctx.fillStyle = "#34d399";
            } else {
              ctx.fillStyle = "rgba(244, 241, 234, 0.09)";
            }
            ctx.fillRect(sx, y, segW, barH);
          }
        };

        drawMeterChannel(smoothL, holdL, height * 0.31);
        drawMeterChannel(smoothR, holdR, height * 0.72);

        // Divider
        const specX = meterX + meterW + 10;
        ctx.fillStyle = "rgba(244, 241, 234, 0.10)";
        ctx.fillRect(specX - 5, 4, 1, height - 8);

        // Right block: 22-band mirrored micro-oscilloscope
        const specW = Math.max(40, width - specX - 2);
        const barGap = 1.5;
        const barW = Math.max(1.5, (specW - (BAR_COUNT - 1) * barGap) / BAR_COUNT);
        const midY = height / 2;
        const maxHalfH = Math.max(4, (height - 6) / 2);

        for (let i = 0; i < BAR_COUNT; i += 1) {
          const amp = smoothBands[i];
          const halfH = Math.max(1, amp * maxHalfH);
          const bx = specX + i * (barW + barGap);
          ctx.fillStyle = amp > 0.72 ? "#f4f1ea" : amp > 0.14 ? accent : "rgba(223, 176, 91, 0.32)";
          ctx.fillRect(bx, midY - halfH, barW, halfH * 2);
        }

        if (advancePhysics) {
          if (!suspended && (activeSignal || residual > 0.008)) {
            rafId = window.requestAnimationFrame(tick);
          } else {
            running = false;
          }
        }
      };

      const tick = (now: number) => {
        const dtSec = Math.min(0.08, Math.max(0.004, (now - lastFramePerf) / 1000));
        lastFramePerf = now;
        drawFrame(true, dtSec);
      };

      const ensureLoop = () => {
        if (!running && !suspended && !ecoMode) {
          running = true;
          lastFramePerf = performance.now();
          rafId = window.requestAnimationFrame(tick);
        }
      };

      const resize = () => {
        const rect = host.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        width = Math.max(140, Math.floor(rect.width));
        height = Math.max(24, Math.floor(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawFrame(false, 1 / 60);
      };

      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();

      const unsub = spectrumFeed.subscribe((t) => {
        if (ecoMode || suspended) {
          drawFrame(false, 1 / 60);
          return;
        }
        if (t.active || running) {
          ensureLoop();
        }
      });

      if (!ecoMode && !suspended && isPlaying) {
        ensureLoop();
      }

      return () => {
        unsub();
        styleObserver.disconnect();
        ro.disconnect();
        if (rafId) window.cancelAnimationFrame(rafId);
      };
    }, [spectrumFeed, isPlaying, ecoMode, suspended]);

    return (
      <div
        data-canto-keep-dark="true"
        className="flex h-9 items-center gap-2.5 rounded-xl border border-white/10 bg-[#0b0d12]/95 px-2.5 shadow-inner"
      >
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              ecoMode
                ? "bg-white/30"
                : isPlaying
                  ? "canto-on-air-dot bg-emerald-400"
                  : "bg-amber-400/55"
            }`}
          />
          <span className="canto-mono text-[9px] font-semibold tracking-wider text-white/55">
            {ecoMode ? "ECO" : "VU"}
          </span>
        </div>

        <div ref={hostRef} className="h-7 min-w-0 flex-1">
          <canvas ref={canvasRef} className="block h-full w-full" />
        </div>

        {typeof measuredLufs === "number" && Number.isFinite(measuredLufs) && (
          <span className="canto-mono shrink-0 text-[9px] text-white/50">
            {measuredLufs.toFixed(1)} LUFS
          </span>
        )}
      </div>
    );
  },
);
RemoteVuMeter.displayName = "RemoteVuMeter";
