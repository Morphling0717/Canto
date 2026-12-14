import React, { useEffect, useRef } from "react";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";

interface RemoteLivingBackdropProps {
  coverUrl?: string | null;
  theme: "nocturne" | "playbill";
  isPlaying: boolean;
  ecoMode: boolean;
  suspended?: boolean;
  spectrumFeed: RemoteSpectrumFeed;
}

/**
 * Full-bleed GPU-composited OKLab Living Stage Backdrop for Canto Mobile PWA:
 * - Zero Pixi/Three dependency & zero redundant `filter: blur()` on soft radial orbs
 * - Smoothly decays back to scale(1) on silence and suspends completely when fullscreen teleprompter opens
 * - Uses `crossOrigin="anonymous"` so cover art shares a unified CORS cache with OKLab extraction
 */
export const RemoteLivingBackdrop: React.FC<RemoteLivingBackdropProps> = React.memo(
  ({ coverUrl, theme, isPlaying, ecoMode, suspended = false, spectrumFeed }) => {
    const bassOrbRef = useRef<HTMLDivElement | null>(null);
    const secondaryOrbRef = useRef<HTMLDivElement | null>(null);
    const isNocturne = theme === "nocturne";

    useEffect(() => {
      const resetOrbs = () => {
        if (bassOrbRef.current) {
          bassOrbRef.current.style.transform = "translate3d(0, 0, 0) scale3d(1, 1, 1)";
        }
        if (secondaryOrbRef.current) {
          secondaryOrbRef.current.style.transform = "translate3d(0, 0, 0) scale3d(1, 1, 1)";
        }
      };

      if (ecoMode || suspended) {
        resetOrbs();
        return;
      }

      let smoothBass = 0;
      let smoothRms = 0;
      let decayRaf = 0;

      const paintOrbs = () => {
        if (bassOrbRef.current) {
          const s = 1 + smoothBass * 0.16;
          bassOrbRef.current.style.transform = `translate3d(0, 0, 0) scale3d(${s.toFixed(3)}, ${s.toFixed(3)}, 1)`;
        }
        if (secondaryOrbRef.current) {
          const s2 = 1 + smoothRms * 0.12;
          secondaryOrbRef.current.style.transform = `translate3d(0, 0, 0) scale3d(${s2.toFixed(3)}, ${s2.toFixed(3)}, 1)`;
        }
      };

      const startDecayToRest = () => {
        if (decayRaf) return;
        const step = () => {
          smoothBass *= 0.84;
          smoothRms *= 0.84;
          if (smoothBass < 0.004 && smoothRms < 0.004) {
            smoothBass = 0;
            smoothRms = 0;
            paintOrbs();
            decayRaf = 0;
            return;
          }
          paintOrbs();
          decayRaf = window.requestAnimationFrame(step);
        };
        decayRaf = window.requestAnimationFrame(step);
      };

      const unsub = spectrumFeed.subscribe((t) => {
        if (!t.active) {
          if (smoothBass > 0.004 || smoothRms > 0.004) {
            startDecayToRest();
          }
          return;
        }
        if (decayRaf) {
          window.cancelAnimationFrame(decayRaf);
          decayRaf = 0;
        }
        smoothBass += (t.bass - smoothBass) * (t.bass > smoothBass ? 0.36 : 0.16);
        smoothRms += (t.rms - smoothRms) * (t.rms > smoothRms ? 0.28 : 0.14);
        paintOrbs();
      });

      return () => {
        unsub();
        if (decayRaf) window.cancelAnimationFrame(decayRaf);
      };
    }, [ecoMode, suspended, spectrumFeed]);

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
        {/* Layer 1: Soft blurred live album artwork wash */}
        {coverUrl && (
          <div
            key={coverUrl}
            className="absolute inset-0 transition-opacity duration-700 ease-out"
            style={{
              opacity: isNocturne
                ? isPlaying
                  ? 0.28
                  : 0.17
                : isPlaying
                  ? 0.16
                  : 0.1,
            }}
          >
            <img
              src={coverUrl}
              alt=""
              crossOrigin="anonymous"
              referrerPolicy="no-referrer"
              decoding="async"
              className="h-full w-full scale-[1.18] object-cover blur-[32px] saturate-[1.45]"
            />
          </div>
        )}

        {/* Layer 2: Dual smooth-falloff OKLab ambient chroma orbs (zero Gaussian blur pass) */}
        <div
          ref={bassOrbRef}
          className="absolute -left-[24%] -top-[16%] h-[62vh] w-[92vw] rounded-full will-change-transform"
          style={{
            background: isNocturne
              ? "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.34) 0%, rgba(var(--canto-ambient-rgb), 0.16) 36%, rgba(var(--canto-ambient-rgb), 0.04) 62%, transparent 78%)"
              : "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.24) 0%, rgba(var(--canto-ambient-rgb), 0.10) 40%, rgba(var(--canto-ambient-rgb), 0.02) 66%, transparent 78%)",
          }}
        />
        <div
          ref={secondaryOrbRef}
          className="absolute -bottom-[18%] -right-[20%] h-[56vh] w-[86vw] rounded-full will-change-transform"
          style={{
            background: isNocturne
              ? "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.26) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.11) 38%, rgba(var(--canto-ambient-secondary-rgb), 0.03) 64%, transparent 78%)"
              : "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.19) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.08) 42%, transparent 76%)",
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
  },
);
RemoteLivingBackdrop.displayName = "RemoteLivingBackdrop";
