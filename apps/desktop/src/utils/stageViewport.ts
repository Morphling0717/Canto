import React, { useContext, useEffect, useState } from "react";

export interface StageViewportSize {
  w: number;
  h: number;
}

/**
 * Optional virtual viewport override provided by `SpoutHudAtlas` tiles so each packed
 * overlay widget (`StageCompositeView`, `ScaledStageBox`) lays out identically to an
 * independent `w × h` browser window.
 */
export const StageViewportContext = React.createContext<StageViewportSize | null>(null);

export function useStageViewport(trackWindowResize = true): StageViewportSize {
  const override = useContext(StageViewportContext);
  const [winSize, setWinSize] = useState<StageViewportSize>(() =>
    typeof window !== "undefined"
      ? {
          w: Math.max(1, window.innerWidth || 1920),
          h: Math.max(1, window.innerHeight || 1080),
        }
      : { w: 1920, h: 1080 },
  );

  useEffect(() => {
    if (override || !trackWindowResize || typeof window === "undefined") return;
    const sync = () => {
      setWinSize({
        w: Math.max(1, window.innerWidth || 1920),
        h: Math.max(1, window.innerHeight || 1080),
      });
    };
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [override, trackWindowResize]);

  return override ?? winSize;
}
