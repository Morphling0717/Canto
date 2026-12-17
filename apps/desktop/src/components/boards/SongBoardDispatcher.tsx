import React from "react";
import { ScaledStageBox } from "../ScaledStageBox";
import { BoardBroadcastBar } from "./BoardBroadcastBar";
import { BoardCyberHud } from "./BoardCyberHud";
import { BoardGlass } from "./BoardGlass";
import { BoardInkBlossom } from "./BoardInkBlossom";
import { BoardOrbital } from "./BoardOrbital";
import { BoardTurntable } from "./BoardTurntable";
import { useBoardAudio } from "./useBoardAudio";
import type { SongBoardProps } from "./boardTypes";

export type SongBoardDispatcherProps = Omit<SongBoardProps, "audioRef">;

const AUDIO_ENABLED_THEMES = new Set(["firefly", "cyber", "bar"]);

/**
 * Dispatches OBS `?widget=board` to one of the 6 architecturally distinct Song Boards,
 * wrapped in `ScaledStageBox` for 100% WYSIWYG scaling between Darkroom preview and OBS Browser Source.
 */
export const SongBoardDispatcher: React.FC<SongBoardDispatcherProps> = (props) => {
  const theme = props.overlay.theme || "firefly";
  const wantsLiveAudio =
    props.animOn &&
    props.status === "playing" &&
    AUDIO_ENABLED_THEMES.has(theme);
  const audioRef = useBoardAudio(wantsLiveAudio, props.serverPort, props.stageSource);

  const fullProps: SongBoardProps = {
    ...props,
    audioRef,
  };

  const effectiveWidth =
    theme === "bar"
      ? Math.max(props.cardWidth, 640)
      : theme === "vinyl"
      ? Math.max(props.cardWidth, 580)
      : props.cardWidth;

  let boardNode: React.ReactNode;
  switch (theme) {
    case "glass":
      boardNode = <BoardGlass {...fullProps} />;
      break;
    case "vinyl":
      boardNode = <BoardTurntable {...fullProps} />;
      break;
    case "bar":
      boardNode = <BoardBroadcastBar {...fullProps} />;
      break;
    case "cyber":
      boardNode = <BoardCyberHud {...fullProps} />;
      break;
    case "sakura":
      boardNode = <BoardInkBlossom {...fullProps} />;
      break;
    case "firefly":
    default:
      boardNode = <BoardOrbital {...fullProps} />;
      break;
  }

  return (
    <ScaledStageBox
      widthPx={effectiveWidth}
      scale={props.overlay.scale || 1}
      fitViewport={props.isLiveObs}
      stableRefHeightPx={Math.round(effectiveWidth * 1.15)}
      viewportPadding={24}
    >
      {boardNode}
    </ScaledStageBox>
  );
};
