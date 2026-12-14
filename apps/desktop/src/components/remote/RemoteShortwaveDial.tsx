import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { REQUEST_SOURCE_CHANNELS } from "../request/ShortwaveSourceTuner";
import { hapticDetent } from "../../remote/remotePhysics";

interface RemoteShortwaveDialProps {
  value: string;
  ecoMode: boolean;
  onChange: (nextId: string) => void;
}

/**
 * Pocket Shortwave Frequency Tuner Dial (Braun / Nagra FM Scale):
 * - Recessed dark-framed frequency readout (`FM 88.0 MHz` + active channel hint)
 * - Horizontal scrollable channel strip with engraved ruler tick marks and a
 *   spring-gliding luminous tuning needle beneath the selected frequency
 */
export const RemoteShortwaveDial: React.FC<RemoteShortwaveDialProps> = React.memo(({
  value,
  ecoMode,
  onChange,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const valueRef = useRef(value);
  valueRef.current = value;
  const [needle, setNeedle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const activeChannel =
    REQUEST_SOURCE_CHANNELS.find((c) => c.id === value) ?? REQUEST_SOURCE_CHANNELS[0];

  const measure = () => {
    const btn = btnRefs.current[valueRef.current];
    if (!btn) return;
    setNeedle({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    measure();
  }, [value]);

  useEffect(() => {
    const btn = btnRefs.current[value];
    const scroller = scrollRef.current;
    if (!btn || !scroller) return;
    const targetLeft = btn.offsetLeft - scroller.clientWidth / 2 + btn.offsetWidth / 2;
    scroller.scrollTo({
      left: Math.max(0, targetLeft),
      behavior: ecoMode ? "auto" : "smooth",
    });
  }, [value, ecoMode]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(track);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/88 backdrop-blur-xl">
      {/* Top Frequency Readout Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--canto-hairline)]/70 px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--canto-accent)] shadow-[0_0_8px_var(--canto-accent)]" />
          <span className="canto-mono text-[10.5px] font-bold tracking-wider text-[var(--canto-accent)]">
            {activeChannel.freq === "AUX" ? "AUX // IN" : `FM ${activeChannel.freq} MHz`}
          </span>
        </div>
        <span className="truncate text-[10px] text-[var(--canto-ink-muted)]">
          {activeChannel.hint}
        </span>
      </div>

      {/* Scrollable Engraved Ruler + Channel Stations */}
      <div
        ref={scrollRef}
        className="relative overflow-x-auto px-2 pb-2 pt-1.5 [scrollbar-width:none]"
      >
        <div ref={trackRef} className="relative inline-flex min-w-full items-stretch gap-1">
          {/* Sliding Luminous Tuning Indicator */}
          {needle.ready && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 top-0 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/14"
              style={{
                width: `${needle.width}px`,
                transform: `translate3d(${needle.left}px, 0, 0)`,
                transition: ecoMode
                  ? "none"
                  : "transform 300ms cubic-bezier(0.22, 1.15, 0.36, 1), width 240ms ease",
              }}
            >
              {/* Center Glowing Hairline Tuning Needle */}
              <span className="absolute -bottom-[5px] left-1/2 h-2 w-[2px] -translate-x-1/2 rounded-full bg-[var(--canto-accent)] shadow-[0_0_8px_var(--canto-accent)]" />
            </div>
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
                onClick={() => {
                  hapticDetent();
                  onChange(ch.id);
                }}
                className={`relative z-10 flex shrink-0 flex-col items-center rounded-xl px-2.5 py-1.5 transition-colors focus:outline-none active:scale-95 ${
                  active
                    ? "text-[var(--canto-accent)]"
                    : "text-[var(--canto-ink-secondary)]"
                }`}
              >
                <span className="canto-mono text-[8.5px] leading-none opacity-65">{ch.freq}</span>
                <span className="mt-1 text-[11.5px] font-semibold leading-none">{ch.label}</span>
              </button>
            );
          })}
        </div>

        {/* Fine Engraved Analog Hash-Marks Strip (matches station track width cleanly) */}
        <div
          aria-hidden="true"
          className="pointer-events-none mt-1.5 h-[5px] w-full opacity-35"
          style={{
            backgroundImage:
              "repeating-linear-gradient(90deg, currentColor 0px, currentColor 1px, transparent 1px, transparent 6px)",
            color: "var(--canto-ink-muted)",
          }}
        />
      </div>
    </div>
  );
});
RemoteShortwaveDial.displayName = "RemoteShortwaveDial";
