import React, { useEffect, useRef } from "react";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";

interface RemoteLivingBackdropProps {
  coverUrl?: string | null;
  theme: "nocturne" | "playbill";
  isPlaying: boolean;
  ecoMode: boolean;
  spectrumFeed: RemoteSpectrumFeed;
}

/**
 * Full-bleed GPU-composited OKLab Living Stage Backdrop for Canto Mobile PWA:
 * - Zero Pixi/Three dependency (pure CSS composited layers + rAF bass breathing ref)
 * - Cross-fading blurred cover art wash + dual drifting OKLab ambient chroma orbs
 * - Subtle bass-reactive halo expansion driven directly from `/ws/spectrum` (0 React re-renders)
 * - Clean static architectural paper/titanium fallback when `ecoMode` is enabled
 */
export const RemoteLivingBackdrop: React.FC<RemoteLivingBackdropProps> = ({
  coverUrl,
  theme,
  isPlaying,
  ecoMode,
  spectrumFeed,
}) => {
  const bassOrbRef = useRef<HTMLDivElement | null>(null);
  const secondaryOrbRef = useRef<HTMLDivElement | null>(null);
  const isNocturne = theme === "nocturne";

  useEffect(() => {
    if (ecoMode) {
      if (bassOrbRef.current) {
        bassOrbRef.current.style.transform = "translate3d(0, 0, 0) scale3d(1, 1, 1)";
      }
      if (secondaryOrbRef.current) {
        secondaryOrbRef.current.style.transform = "translate3d(0, 0, 0) scale3d(1, 1, 1)";
      }
      return;
    }

    let smoothBass = 0;
    let smoothRms = 0;
    const unsub = spectrumFeed.subscribe((t) => {
      const targetBass = t.active ? t.bass : 0;
      const targetRms = t.active ? t.rms : 0;
      smoothBass += (targetBass - smoothBass) * (targetBass > smoothBass ? 0.36 : 0.14);
      smoothRms += (targetRms - smoothRms) * (targetRms > smoothRms ? 0.28 : 0.12);

      if (bassOrbRef.current) {
        const s = 1 + smoothBass * 0.17;
        bassOrbRef.current.style.transform = `translate3d(0, 0, 0) scale3d(${s.toFixed(3)}, ${s.toFixed(3)}, 1)`;
      }
      if (secondaryOrbRef.current) {
        const s2 = 1 + smoothRms * 0.13;
        secondaryOrbRef.current.style.transform = `translate3d(0, 0, 0) scale3d(${s2.toFixed(3)}, ${s2.toFixed(3)}, 1)`;
      }
    });
    return unsub;
  }, [ecoMode, spectrumFeed]);

  if (ecoMode) {
    return (
      <div
        className="pointer-events-none fixed inset-0 z-0 select-none"
        style={{ backgroundColor: "var(--canto-bg)" }}
        aria-hidden="true"
      />
    );
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
      style={{ backgroundColor: "var(--canto-bg)" }}
      aria-hidden="true"
    >
      {/* Layer 1: Ultra-blurred live album artwork wash */}
      {coverUrl && (
        <div
          key={coverUrl}
          className="absolute inset-0 transition-opacity duration-1000 ease-out"
          style={{
            opacity: isNocturne
              ? isPlaying
                ? 0.32
                : 0.19
              : isPlaying
                ? 0.17
                : 0.11,
          }}
        >
          <img
            src={coverUrl}
            alt=""
            className="h-full w-full scale-[1.24] object-cover blur-[58px] saturate-[1.55]"
            referrerPolicy="no-referrer"
          />
        </div>
      )}

      {/* Layer 2: Dual OKLab ambient chroma orbs breathing subtly with Rust bass telemetry */}
      <div
        ref={bassOrbRef}
        className="absolute -left-[22%] -top-[14%] h-[58vh] w-[84vw] rounded-full will-change-transform"
        style={{
          background: isNocturne
            ? "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.36) 0%, rgba(var(--canto-ambient-rgb), 0.12) 48%, transparent 74%)"
            : "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.25) 0%, rgba(var(--canto-ambient-rgb), 0.08) 50%, transparent 74%)",
          filter: "blur(56px)",
        }}
      />
      <div
        ref={secondaryOrbRef}
        className="absolute -bottom-[16%] -right-[18%] h-[52vh] w-[78vw] rounded-full will-change-transform"
        style={{
          background: isNocturne
            ? "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.27) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.08) 48%, transparent 74%)"
            : "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.20) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.06) 50%, transparent 74%)",
          filter: "blur(64px)",
        }}
      />

      {/* Layer 3: Soft theatrical vignette for crisp legibility */}
      <div
        className="absolute inset-0"
        style={{
          background: isNocturne
            ? "radial-gradient(ellipse 92% 76% at 50% 28%, rgba(9,11,14,0.18) 0%, rgba(9,11,14,0.68) 66%, rgba(6,8,11,0.92) 100%)"
            : "radial-gradient(ellipse 92% 78% at 50% 28%, rgba(244,241,234,0.22) 0%, rgba(241,237,228,0.68) 68%, rgba(233,228,218,0.92) 100%)",
        }}
      />
    </div>
  );
};
