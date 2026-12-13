import React from "react";
import { useStageThemeStore } from "../../theme/stageTheme";
import { CoverImage } from "../CoverImage";

interface LivingBackdropCanvasProps {
  coverUrl?: string | null;
  serverPort: number;
  isPlaying: boolean;
  blurDeep?: boolean;
}

/**
 * Full-bleed 100vw x 100vh Living Soundstage Atmosphere Backdrop:
 * - Zero Pixi/Three dependency (100% native GPU CSS layers)
 * - Cross-fading ultra-blurred album artwork + dual slow-drifting OKLab chroma orbs
 * - Overhead volumetric stage light beam cone + cinema darkroom / daylight gallery vignette
 * - Standby mode paints a lush emerald-bronze architectural wash so the screen is NEVER flat dead gray
 */
export const LivingBackdropCanvas: React.FC<LivingBackdropCanvasProps> = ({
  coverUrl,
  serverPort,
  isPlaying,
  blurDeep = false,
}) => {
  const theme = useStageThemeStore((s) => s.theme);
  const coverAuraEnabled = useStageThemeStore((s) => s.coverAuraEnabled);
  const isNocturne = theme === "nocturne";

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
      style={{ backgroundColor: "var(--canto-bg)" }}
      aria-hidden="true"
    >
      {/* Layer 1: Full-bleed blurred album artwork atmosphere */}
      {coverAuraEnabled && coverUrl && (
        <div
          key={coverUrl}
          className="absolute inset-0 transition-opacity duration-1000 ease-out"
          style={{
            opacity: isNocturne
              ? blurDeep
                ? 0.24
                : isPlaying
                ? 0.42
                : 0.30
              : blurDeep
              ? 0.14
              : isPlaying
              ? 0.24
              : 0.17,
          }}
        >
          <CoverImage
            src={coverUrl}
            alt=""
            serverPort={serverPort}
            className="h-full w-full scale-[1.28] object-cover blur-[72px] saturate-[1.55]"
            fallback={null}
          />
        </div>
      )}

      {/* Layer 2: Dual slow-drifting OKLab chroma orbs (lush emerald+brass fallback on standby) */}
      {coverAuraEnabled && (
        <>
          <div
            className="canto-aura-a absolute -left-[14%] -top-[18%] h-[78vh] w-[62vw] rounded-full blur-[96px] transition-colors duration-1000"
            style={{
              background: isNocturne
                ? "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.34) 0%, rgba(var(--canto-ambient-rgb), 0.11) 46%, transparent 74%)"
                : "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.28) 0%, rgba(var(--canto-ambient-rgb), 0.09) 48%, transparent 74%)",
            }}
          />
          <div
            className="canto-aura-b absolute -bottom-[22%] -right-[10%] h-[74vh] w-[58vw] rounded-full blur-[110px] transition-colors duration-1000"
            style={{
              background: isNocturne
                ? "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.26) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.08) 48%, transparent 74%)"
                : "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.22) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.06) 50%, transparent 74%)",
            }}
          />
        </>
      )}

      {/* Layer 3: Theatrical overhead stage spotlight cone */}
      <div
        className="canto-stage-beam absolute left-[42%] top-[-16%] h-[88vh] w-[56vw] origin-top"
        style={{
          background: isNocturne
            ? "conic-gradient(from 180deg at 50% 0%, transparent 152deg, rgba(255, 248, 232, 0.055) 174deg, rgba(var(--canto-ambient-rgb), 0.085) 182deg, rgba(255, 248, 232, 0.04) 190deg, transparent 208deg)"
            : "conic-gradient(from 180deg at 50% 0%, transparent 150deg, rgba(255, 255, 255, 0.45) 178deg, rgba(var(--canto-ambient-rgb), 0.12) 184deg, transparent 210deg)",
          filter: "blur(26px)",
        }}
      />

      {/* Layer 4: Cinema Darkroom / Daylight Paper Vignette */}
      <div
        className="absolute inset-0 transition-opacity duration-500"
        style={{
          background: isNocturne
            ? blurDeep
              ? "radial-gradient(circle at 50% 42%, rgba(9,11,14,0.38) 0%, rgba(7,9,12,0.88) 100%)"
              : "radial-gradient(ellipse 84% 78% at 44% 46%, rgba(9,11,14,0.08) 0%, rgba(8,10,13,0.58) 70%, rgba(5,7,10,0.88) 100%)"
            : blurDeep
            ? "radial-gradient(circle at 50% 42%, rgba(242,239,232,0.45) 0%, rgba(235,230,220,0.90) 100%)"
            : "radial-gradient(ellipse 88% 82% at 44% 46%, rgba(242,239,232,0.12) 0%, rgba(240,236,227,0.56) 72%, rgba(231,226,216,0.88) 100%)",
        }}
      />
    </div>
  );
};
