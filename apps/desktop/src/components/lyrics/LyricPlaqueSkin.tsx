import React from "react";
import type { CantoColorMode, LyricThemeSkin } from "../../types";
import { CantoPlaqueSurface } from "../theme/CantoPlaqueSurface";

export interface LyricPlaqueSkinProps {
  theme: LyricThemeSkin | string;
  accentColor: string;
  secondaryColor: string;
  bgColor?: string;
  frameBorderColor?: string;
  colorMode?: CantoColorMode | string;
  coverPalette?: { primary: string; secondary: string } | null;
  /** Completely independent interior backdrop opacity (`0.0..1.0`). Never fades children or outer frame! */
  bgOpacity: number;
  showStageFrame?: boolean;
  frameOpacity?: number;
  showOrnaments?: boolean;
  ornamentScale?: number;
  showStageHeader?: boolean;
  stageTitle?: string;
  ambientMotionEnabled?: boolean;
  ornamentHueSync?: boolean;
  backdropBlur?: number;
  cornerRadius?: number;
  cardPadding: number;
  enableAnimations: boolean;
  isLiveObs?: boolean;
  align: "left" | "center" | "right";
  orientation?: "portrait" | "handscroll" | "ribbon" | "landscape";
  layoutId?: string;
  children: React.ReactNode;
}

/**
 * Thin lyrics adapter over the shared 8-suite High-Couture `CantoPlaqueSurface`, keeping
 * `03 逐字歌词` 100% visually unified with `01 点歌板` and `07 弹幕姬` with hollow-frame support.
 */
export const LyricPlaqueSkin: React.FC<LyricPlaqueSkinProps> = ({
  theme,
  accentColor,
  secondaryColor,
  bgColor,
  frameBorderColor,
  colorMode = "theme_native",
  coverPalette = null,
  bgOpacity,
  showStageFrame = true,
  frameOpacity = 0.95,
  showOrnaments = true,
  ornamentScale = 1.0,
  showStageHeader = false,
  stageTitle = "",
  ambientMotionEnabled = true,
  ornamentHueSync = false,
  backdropBlur = 0,
  cornerRadius = 18,
  cardPadding,
  enableAnimations,
  isLiveObs = false,
  align,
  orientation = "landscape",
  layoutId = "",
  children,
}) => (
  <CantoPlaqueSurface
    mode="lyrics"
    theme={theme}
    accentColor={accentColor}
    secondaryColor={secondaryColor}
    bgColor={bgColor}
    frameBorderColor={frameBorderColor}
    colorMode={colorMode}
    coverPalette={coverPalette}
    bgOpacity={bgOpacity}
    textOpacity={1}
    showStageFrame={showStageFrame}
    frameOpacity={frameOpacity}
    showOrnaments={showOrnaments}
    ornamentScale={ornamentScale}
    showStageHeader={showStageHeader}
    stageTitle={stageTitle}
    ambientMotionEnabled={ambientMotionEnabled}
    ornamentHueSync={ornamentHueSync}
    backdropBlur={backdropBlur}
    cornerRadius={cornerRadius}
    cardPadding={cardPadding}
    enableAnimations={enableAnimations}
    isLiveObs={isLiveObs}
    align={align}
    orientation={orientation}
    layoutId={layoutId}
  >
    {children}
  </CantoPlaqueSurface>
);
