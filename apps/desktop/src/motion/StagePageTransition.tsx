import React, { useLayoutEffect, useRef } from "react";
import { EASE_CURTAIN_OPEN, EASE_IRIS_IN, SPRING_SILK } from "./springLinear";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "./useUiMotionStore";

export type NavTab = "stage" | "search" | "playlists" | "overlay" | "room" | "rules";

interface StagePageTransitionProps {
  tab: NavTab;
  active?: boolean;
  isLegacyDarkPage?: boolean;
  children: React.ReactNode;
}

/**
 * Choreographs distinct GPU-composited entrance animations per workspace:
 * - M-03 (`overlay` 放映室): Darkroom horizontal aperture iris wipe
 * - M-04 (`search` 点播): Spotlight gentle drop-in
 * - M-05 (`playlists` 曲目册): 3D Vinyl folio tilt-unfold
 * - Editorial Sheet (`room` / `rules`): Archival sheet vertical settle
 * - `stage` (台前): Gentle focal breath return (keeps backstage <video> mounted underneath!)
 */
export const StagePageTransition: React.FC<StagePageTransitionProps> = ({
  tab,
  active = true,
  isLegacyDarkPage = false,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const motionLevel = useUiMotionStore(resolveEffectiveMotionLevel);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || !active || motionLevel === "off") return;

    let anim: Animation | null = null;

    if (motionLevel === "reduced") {
      anim = el.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 150,
        easing: "ease-out",
      });
    } else if (tab === "overlay") {
      // M-03: Darkroom Iris Aperture
      anim = el.animate(
        [
          {
            opacity: 0.25,
            clipPath: "inset(0% 10% 0% 10%)",
            transform: "scale(0.986)",
          },
          {
            opacity: 1,
            clipPath: "inset(0% 0% 0% 0%)",
            transform: "scale(1)",
          },
        ],
        {
          duration: 420,
          easing: EASE_IRIS_IN,
        },
      );
    } else if (tab === "search") {
      // M-04: Spotlight Drop-In
      anim = el.animate(
        [
          { opacity: 0, transform: "translate3d(0, -14px, 0) scale(0.994)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        {
          duration: Math.min(400, SPRING_SILK.durationMs),
          easing: SPRING_SILK.easing,
        },
      );
    } else if (tab === "playlists") {
      // M-05: Vinyl Folio 3D Tilt-Unfold
      anim = el.animate(
        [
          {
            opacity: 0,
            transform: "perspective(1300px) rotateY(-4.5deg) translate3d(20px, 0, 0) scale(0.988)",
            transformOrigin: "left center",
          },
          {
            opacity: 1,
            transform: "perspective(1300px) rotateY(0deg) translate3d(0, 0, 0) scale(1)",
            transformOrigin: "left center",
          },
        ],
        {
          duration: 430,
          easing: EASE_CURTAIN_OPEN,
        },
      );
    } else if (tab === "stage") {
      // Focal Return to Stage
      anim = el.animate(
        [
          { opacity: 0.72, transform: "scale(0.988)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        {
          duration: 340,
          easing: EASE_CURTAIN_OPEN,
        },
      );
    } else {
      // Editorial Dossier Sheet Rise (`room` / `rules`)
      anim = el.animate(
        [
          { opacity: 0, transform: "translate3d(0, 14px, 0) scale(0.992)" },
          { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        ],
        {
          duration: 360,
          easing: EASE_CURTAIN_OPEN,
        },
      );
    }

    return () => {
      anim?.cancel();
    };
  }, [tab, active, motionLevel]);

  return (
    <div
      ref={containerRef}
      className={`h-full w-full overflow-hidden ${isLegacyDarkPage ? "canto-legacy-dark-well" : ""}`}
    >
      {children}
    </div>
  );
};
