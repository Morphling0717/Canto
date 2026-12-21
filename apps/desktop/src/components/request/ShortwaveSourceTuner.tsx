import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  REQUEST_SOURCE_CHANNELS,
  type RequestSourceChannel,
} from "../../data/requestSources";

export { REQUEST_SOURCE_CHANNELS, type RequestSourceChannel };

interface ShortwaveSourceTunerProps {
  value: string;
  onChange: (next: string) => void;
  compact?: boolean;
}

/**
 * Braun / Nagra Shortwave Radio Frequency Tuner:
 * - Physical analog ruler ticks + sliding glowing luminous tuning needle
 * - Smooth spring glide across all 10 broadcast audio/video channels
 * - Native Dark Titanium & Daylight Silver Aluminum contrast
 */
export const ShortwaveSourceTuner: React.FC<ShortwaveSourceTunerProps> = ({
  value,
  onChange,
  compact = false,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [needle, setNeedle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = () => {
    const rail = railRef.current;
    const btn = btnRefs.current[value];
    if (!rail || !btn) return;
    setNeedle({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    measure();
  }, [value, compact]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(rail);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [value, compact]);

  const activeCh =
    REQUEST_SOURCE_CHANNELS.find((c) => c.id === value) ?? REQUEST_SOURCE_CHANNELS[0];

  return (
    <div
      className={`rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-glass)] backdrop-blur-2xl select-none transition-all duration-300 ${
        compact ? "px-3 py-2" : "px-4 py-3"
      }`}
    >
      {/* Top Analog Scale Header */}
      {!compact && (
        <div className="mb-1.5 flex items-center justify-between px-1">
          <div className="canto-mono flex items-center gap-2 text-[9px] tracking-[0.22em] text-[var(--canto-ink-muted)]">
            <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
            <span>SIGNAL TUNER // BAND {activeCh.freq} MHz</span>
          </div>
          <span className="text-[11px] text-[var(--canto-ink-secondary)]">{activeCh.hint}</span>
        </div>
      )}

      {/* Precision Tick Scale + Sliding Luminous Needle Track */}
      <div className="relative overflow-x-auto pb-0.5 [scrollbar-width:none]">
        <div
          ref={railRef}
          className={`relative inline-grid min-w-full grid-cols-10 items-stretch ${
            compact ? "pt-2.5" : "pt-3.5"
          }`}
        >
          {/* Analog Tick Mark Ruler */}
          <div
            aria-hidden="true"
            className="canto-tuner-scale pointer-events-none absolute inset-x-1 top-0 h-3 opacity-80"
          />

          {/* Sliding Luminous Needle & Active Channel Aperture */}
          {needle.ready && (
            <>
              <div
                aria-hidden="true"
                style={{
                  transform: `translate3d(${needle.left + needle.width / 2 - 1}px, 0, 0)`,
                }}
                className="pointer-events-none absolute top-0 z-20 h-3.5 w-[2px] rounded-full bg-[var(--canto-accent)] shadow-[0_0_10px_var(--canto-accent)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              />
              <div
                aria-hidden="true"
                style={{
                  transform: `translate3d(${needle.left}px, 0, 0)`,
                  width: `${needle.width}px`,
                }}
                className={`pointer-events-none absolute bottom-0 z-0 rounded-lg border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  compact ? "top-2.5" : "top-3.5"
                }`}
              />
            </>
          )}

          {REQUEST_SOURCE_CHANNELS.map((ch) => {
            const active = ch.id === value;
            return (
              <button
                key={ch.id}
                ref={(el) => {
                  btnRefs.current[ch.id] = el;
                }}
                type="button"
                onClick={() => onChange(ch.id)}
                title={`${ch.label} (${ch.freq}) · ${ch.hint}`}
                className={`relative z-10 flex min-w-[60px] flex-col items-center justify-center rounded-lg px-1.5 transition-colors ${
                  compact ? "py-1" : "py-1.5"
                } ${
                  active
                    ? "text-[var(--canto-ink)]"
                    : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {!compact && (
                  <span
                    className={`canto-mono text-[8px] tracking-[0.08em] ${
                      active ? "text-[var(--canto-accent)]" : "opacity-55"
                    }`}
                  >
                    {ch.freq}
                  </span>
                )}
                <span
                  className={`truncate ${
                    compact ? "text-[11px]" : "mt-0.5 text-[11px]"
                  } ${active ? "font-semibold" : "font-normal"}`}
                >
                  {ch.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
