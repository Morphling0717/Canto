import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  StageRenderScaleContext,
  useSpoutWidgetFill,
  useStageCompositeChild,
  useStageRenderScale,
  useStageViewport,
} from "../utils/stageViewport";

export interface ScaledStageBoxProps {
  /** Explicit unscaled CSS width (px) for the inner widget content */
  widthPx: number;
  /** Optional explicit unscaled CSS height (px), e.g. for canvas-based spectrum */
  heightPx?: number;
  /** User-configured scale factor (e.g. `0.5` .. `2.0`) */
  scale: number;
  /**
   * When true (live OBS Browser Source), smoothly shrinks `effectiveScale` if the browser
   * source viewport becomes smaller than `naturalSize * scale` so UI NEVER clips or overlaps.
   * Never upscales beyond `scale` unless `fillSpoutCanvas` is active.
   */
  fitViewport?: boolean;
  /**
   * Optional override for Spout2 HiDPI auto-fill (defaults to `SpoutWidgetFillContext`).
   * When active, scales the widget crisply via vector `zoom` to fill the Spout2 canvas
   * instead of leaving a tiny widget surrounded by empty transparent air.
   */
  fillSpoutCanvas?: boolean;
  /**
   * Stable reference height (in unscaled CSS px) used during `fillSpoutCanvas` so dynamic
   * widgets (e.g. Song Board queue growth or 1->2 line lyrics wrap) NEVER jump in size.
   */
  stableRefHeightPx?: number;
  /** Upper bound for Spout2 auto-fill vector zoom (default `3.0`) */
  maxAutoFillScale?: number;
  /**
   * Viewport padding to reserve:
   * - In normal OBS `fitViewport` mode: total horizontal/vertical padding (default `16`).
   * - In `fillSpoutCanvas` mode: per-side breathing margin (minimum `20px` per side).
   */
  viewportPadding?: number;
  /** Minimum auto-fit scale floor to keep text legible */
  minScale?: number;
  /** Optional notification when the resolved effective scale changes (for Canvas 2D backing DPR) */
  onEffectiveScaleChange?: (effectiveScale: number) => void;
  className?: string;
  children: React.ReactNode;
}

/**
 * Layout-accurate, vector-sharp scaling container for OBS & Spout2 overlay widgets
 * (`board`, `video`, `lyrics`, `spectrum`).
 *
 * - Upscaling (`effScale > 1.001`) uses Chromium native CSS `zoom`, which re-rasterizes vector
 *   text, SVG strokes, and borders at true physical pixels instead of bilinearly stretching a
 *   1x compositor bitmap (eliminating the classic `transform: scale(>1)` blur).
 * - Downscaling (`effScale < 0.999`, e.g. compact Darkroom thumbnails) keeps `transform: scale`
 *   so Chromium's minimum font-size clamp never distorts tiny previews.
 * - Publishes cumulative render scale through `StageRenderScaleContext` so Canvas 2D descendants
 *   match physical pixel density 1:1.
 */
export const ScaledStageBox: React.FC<ScaledStageBoxProps> = ({
  widthPx,
  heightPx,
  scale,
  fitViewport = false,
  fillSpoutCanvas,
  stableRefHeightPx,
  maxAutoFillScale = 3.0,
  viewportPadding = 16,
  minScale = 0.1,
  onEffectiveScaleChange,
  className = "",
  children,
}) => {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: widthPx,
    h: heightPx ?? 0,
  });
  const isCompositeChild = useStageCompositeChild();
  const spoutFillCtx = useSpoutWidgetFill();
  const shouldFillSpout = isCompositeChild ? false : (fillSpoutCanvas ?? spoutFillCtx);
  const effectiveFitViewport = isCompositeChild ? false : fitViewport;
  const parentRenderScale = useStageRenderScale();
  const viewport = useStageViewport(effectiveFitViewport || shouldFillSpout);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return;

    const measure = () => {
      const w = el.offsetWidth || widthPx;
      const h = el.offsetHeight || heightPx || 0;
      setNaturalSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [widthPx, heightPx]);

  const safeUserScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const natW = Math.max(1, naturalSize.w || widthPx);
  const natH = naturalSize.h || heightPx || 0;

  let effScale = safeUserScale;
  if (shouldFillSpout && viewport.w > 0 && viewport.h > 0) {
    const sidePad = Math.max(20, viewportPadding);
    const availW = Math.max(80, viewport.w - sidePad * 2);
    const availH = Math.max(60, viewport.h - sidePad * 2);
    const refH = Math.max(natH, stableRefHeightPx ?? 0);
    const fitW = availW / natW;
    const fitH = refH > 0 ? availH / refH : maxAutoFillScale;
    const autoScale = Math.min(maxAutoFillScale, fitW, fitH);
    effScale = Math.max(minScale, autoScale);
  } else if (effectiveFitViewport && viewport.w > 0 && viewport.h > 0) {
    const availW = Math.max(80, viewport.w - viewportPadding);
    const availH = Math.max(60, viewport.h - viewportPadding);
    const fitW = availW / (natW * safeUserScale);
    const fitH = natH > 0 ? availH / (natH * safeUserScale) : 1;
    const fit = Math.min(1, fitW, fitH);
    effScale = Math.max(minScale, safeUserScale * fit);
  }

  // Round lightly so `zoom` stays deterministic and avoids sub-0.1% oscillation
  const roundedScale = Math.round(effScale * 1000) / 1000;
  const useVectorZoom = roundedScale > 1.001;
  const useTransformShrink = roundedScale < 0.999;
  const nextRenderScale = parentRenderScale * (useVectorZoom ? roundedScale : 1);

  useEffect(() => {
    onEffectiveScaleChange?.(nextRenderScale);
  }, [nextRenderScale, onEffectiveScaleChange]);

  const hasMeasuredH = natH > 0;
  const outerW = Math.ceil(natW * roundedScale);
  const outerH = hasMeasuredH ? Math.ceil(natH * roundedScale) : undefined;

  return (
    <div
      className={`relative shrink-0 ${className}`}
      style={{
        width: `${outerW}px`,
        height: outerH ? `${outerH}px` : undefined,
      }}
    >
      <div
        ref={innerRef}
        style={{
          position: hasMeasuredH ? "absolute" : "relative",
          top: 0,
          left: 0,
          width: `${widthPx}px`,
          height: heightPx ? `${heightPx}px` : undefined,
          zoom: useVectorZoom ? roundedScale : undefined,
          transform: useTransformShrink ? `scale(${roundedScale})` : undefined,
          transformOrigin: useTransformShrink ? "top left" : undefined,
        }}
      >
        <StageRenderScaleContext.Provider value={nextRenderScale}>
          {children}
        </StageRenderScaleContext.Provider>
      </div>
    </div>
  );
};
