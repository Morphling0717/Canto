import React, { useEffect, useRef } from "react";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";

interface RemoteVuMeterProps {
  spectrumFeed: RemoteSpectrumFeed;
  isPlaying: boolean;
  ecoMode: boolean;
  measuredLufs?: number | null;
}

const BAR_COUNT = 22;

/**
 * Recessed Obsidian OLED Stereo VU & 22-Band Micro-Oscilloscope Strip:
 * - Zero React re-renders: reads live Rust `/ws/spectrum` telemetry directly in Canvas 2D
 * - Auto-idles its rAF loop completely once needles decay to zero on silence or Eco mode
 * - Styled as an authentic Nagra / Braun recessed dark OLED bezel across both Nocturne & Playbill themes
 */
export const RemoteVuMeter: React.FC<RemoteVuMeterProps> = ({
  spectrumFeed,
  isPlaying,
  ecoMode,
  measuredLufs,
}) => {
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
    let holdDecayL = 0;
    let holdDecayR = 0;
    let width = 260;
    let height = 28;
    let rafId = 0;
    let running = false;

    const resolveAccent = () => {
      const val = getComputedStyle(document.documentElement)
        .getPropertyValue("--canto-accent")
        .trim();
      return val || "#dfb05b";
    };

    const resize = () => {
      const rect = host.getBoundingClientRect();
      width = Math.max(140, Math.floor(rect.width));
      height = Math.max(24, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFrame(false);
    };

    const drawFrame = (advancePhysics: boolean) => {
      const t = spectrumFeed.getLatest();
      const activeSignal = !ecoMode && t.active;

      let residual = 0;
      if (advancePhysics) {
        const targetL = activeSignal ? t.peakL : 0;
        const targetR = activeSignal ? t.peakR : 0;

        smoothL += (targetL - smoothL) * (targetL > smoothL ? 0.48 : 0.16);
        smoothR += (targetR - smoothR) * (targetR > smoothR ? 0.48 : 0.16);

        if (smoothL >= holdL) {
          holdL = smoothL;
          holdDecayL = 16;
        } else if (holdDecayL > 0) {
          holdDecayL -= 1;
        } else {
          holdL = Math.max(0, holdL - 0.018);
        }

        if (smoothR >= holdR) {
          holdR = smoothR;
          holdDecayR = 16;
        } else if (holdDecayR > 0) {
          holdDecayR -= 1;
        } else {
          holdR = Math.max(0, holdR - 0.018);
        }

        residual = Math.max(smoothL, smoothR, holdL, holdR);

        for (let i = 0; i < BAR_COUNT; i += 1) {
          const srcIdx = Math.min(31, Math.floor((i / BAR_COUNT) * 28));
          const raw = activeSignal ? (t.bands[srcIdx] ?? 0) / 255 : 0;
          const cur = smoothBands[i];
          const next = cur + (raw - cur) * (raw > cur ? 0.45 : 0.18);
          smoothBands[i] = next < 0.004 ? 0 : next;
          if (smoothBands[i] > residual) residual = smoothBands[i];
        }
      }

      ctx.clearRect(0, 0, width, height);

      // Subtle OLED scanline baseline
      ctx.fillStyle = "rgba(244, 241, 234, 0.06)";
      ctx.fillRect(0, Math.floor(height / 2), width, 1);

      const accent = resolveAccent();

      // Left block: Stereo L/R Peak Meter (approx 42% width)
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
        if (activeSignal || residual > 0.008) {
          rafId = window.requestAnimationFrame(tick);
        } else {
          running = false;
        }
      }
    };

    const tick = () => {
      drawFrame(true);
    };

    const ensureLoop = () => {
      if (!running) {
        running = true;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const unsub = spectrumFeed.subscribe((t) => {
      if (ecoMode) {
        drawFrame(false);
        return;
      }
      if (t.active || running) {
        ensureLoop();
      }
    });

    if (!ecoMode && isPlaying) {
      ensureLoop();
    }

    return () => {
      unsub();
      ro.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [spectrumFeed, isPlaying, ecoMode]);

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

      <div className="canto-mono shrink-0 text-right text-[9px] font-medium text-[#dfb05b]/90">
        {measuredLufs != null && Number.isFinite(measuredLufs)
          ? `${measuredLufs.toFixed(1)} LUFS`
          : isPlaying
            ? "LIVE"
            : "IDLE"}
      </div>
    </div>
  );
};
