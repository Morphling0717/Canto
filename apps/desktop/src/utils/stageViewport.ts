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

/**
 * Cumulative vector zoom scale applied by ancestor `ScaledStageBox` / `StageCompositeView`
 * wrappers so Canvas 2D children (`LyricStageFxCanvas`, `SpectrumStage`, `MiniSpectrumBars`)
 * can match their backing store pixel density 1:1 with the physical zoomed size.
 */
export const StageRenderScaleContext = React.createContext<number>(1);

/**
 * True strictly inside Spout2 standalone widget channels (`?spout=1` for `board` / `lyrics` /
 * `spectrum`), instructing `ScaledStageBox` to crisp-fill the configured Spout2 canvas at
 * native vector resolution instead of rendering a small card inside empty transparent space.
 * Always `false` for OBS Browser Sources and Darkroom previews (100% backwards-compatible).
 */
export const SpoutWidgetFillContext = React.createContext<boolean>(false);

/**
 * True strictly inside `StageCompositeView` child widgets (`board` / `lyrics` / `spectrum` / `video`)
 * so `ScaledStageBox` NEVER applies duplicate `fitViewport` or `fillSpoutCanvas` shrinking on top of
 * `StageCompositeView`'s canonical `resScale * placement.scale` transform.
 */
export const StageCompositeChildContext = React.createContext<boolean>(false);

export function useStageRenderScale(): number {
  const s = useContext(StageRenderScaleContext);
  return Number.isFinite(s) && s > 0 ? s : 1;
}

export function useSpoutWidgetFill(): boolean {
  return useContext(SpoutWidgetFillContext);
}

export function useStageCompositeChild(): boolean {
  return useContext(StageCompositeChildContext);
}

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
