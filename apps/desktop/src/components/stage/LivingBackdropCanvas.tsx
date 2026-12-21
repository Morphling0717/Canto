import React, { useEffect, useState } from "react";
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
 * - Uses pre-softened multi-stop radial gradients (zero fullscreen blur-[110px] GPU passes!)
 * - Pauses aura drift animation cleanly when paused or window hidden (0 idle GPU composition)
 * - Standby mode paints a lush emerald-bronze architectural wash so the screen is NEVER flat dead gray
 */
export const LivingBackdropCanvas: React.FC<LivingBackdropCanvasProps> = React.memo(({
  coverUrl,
  serverPort,
  isPlaying,
  blurDeep = false,
}) => {
  const theme = useStageThemeStore((s) => s.theme);
  const coverAuraEnabled = useStageThemeStore((s) => s.coverAuraEnabled);
  const isNocturne = theme === "nocturne";
  const [docHidden, setDocHidden] = useState(
    () => typeof document !== "undefined" && document.hidden,
  );

  useEffect(() => {
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const animPlayState: React.CSSProperties["animationPlayState"] =
    isPlaying && !docHidden ? "running" : "paused";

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
            className="h-full w-full scale-[1.22] object-cover blur-[44px] saturate-[1.48]"
            fallback={null}
          />
        </div>
      )}

      {/* Layer 2: Dual pre-softened OKLab chroma orbs (zero fullscreen CSS Gaussian blur!) */}
      {coverAuraEnabled && (
        <>
          <div
            className="canto-aura-a absolute -left-[18%] -top-[22%] h-[88vh] w-[72vw] rounded-full transition-colors duration-1000"
            style={{
              animationPlayState: animPlayState,
              background: isNocturne
                ? "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.30) 0%, rgba(var(--canto-ambient-rgb), 0.16) 28%, rgba(var(--canto-ambient-rgb), 0.06) 52%, transparent 74%)"
                : "radial-gradient(circle at center, rgba(var(--canto-ambient-rgb), 0.24) 0%, rgba(var(--canto-ambient-rgb), 0.12) 30%, rgba(var(--canto-ambient-rgb), 0.04) 54%, transparent 74%)",
            }}
          />
          <div
            className="canto-aura-b absolute -bottom-[26%] -right-[14%] h-[84vh] w-[68vw] rounded-full transition-colors duration-1000"
            style={{
              animationPlayState: animPlayState,
              background: isNocturne
                ? "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.23) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.11) 30%, rgba(var(--canto-ambient-secondary-rgb), 0.035) 54%, transparent 74%)"
                : "radial-gradient(circle at center, rgba(var(--canto-ambient-secondary-rgb), 0.19) 0%, rgba(var(--canto-ambient-secondary-rgb), 0.09) 30%, rgba(var(--canto-ambient-secondary-rgb), 0.025) 54%, transparent 74%)",
            }}
          />
        </>
      )}

      {/* Layer 3: Theatrical overhead stage spotlight cone (softened alpha stops, no heavy filter) */}
      <div
        className="canto-stage-beam absolute left-[40%] top-[-18%] h-[92vh] w-[60vw] origin-top"
        style={{
          animationPlayState: animPlayState,
          background: isNocturne
            ? "conic-gradient(from 180deg at 50% 0%, transparent 144deg, rgba(255, 248, 232, 0.02) 160deg, rgba(255, 248, 232, 0.045) 174deg, rgba(var(--canto-ambient-rgb), 0.07) 182deg, rgba(255, 248, 232, 0.035) 190deg, rgba(255, 248, 232, 0.015) 202deg, transparent 216deg)"
            : "conic-gradient(from 180deg at 50% 0%, transparent 142deg, rgba(255, 255, 255, 0.14) 160deg, rgba(255, 255, 255, 0.36) 178deg, rgba(var(--canto-ambient-rgb), 0.10) 186deg, rgba(255, 255, 255, 0.12) 200deg, transparent 218deg)",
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
});
LivingBackdropCanvas.displayName = "LivingBackdropCanvas";
