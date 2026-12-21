import React from "react";
import { useStageThemeStore, type StageViewMode } from "../theme/stageTheme";
import type { StageSnapshot } from "../types";
import { CantoCarouselView } from "./stage/CantoCarouselView";
import { CinemaStageView } from "./stage/CinemaStageView";

interface StageDashboardProps {
  snapshot: StageSnapshot;
  videoSeekSignal?: { seq: number; trackId: string; secs: number } | null;
  previewVideoRef: React.RefObject<HTMLVideoElement | null>;
  onSelectStageView: (next: StageViewMode) => void;
  onOpenSearch?: () => void;
  onOpenRackDrawer?: () => void;
  onLocateNowPlaying?: () => void;
  onOpenVideoInBrowser?: () => void;
  onOpenTutorial?: () => void;
}

/**
 * 『歌匣 · Canto』Original Dual-Mode Soundstage Orchestrator:
 * - Mode A (`cinema`): Open atmospheric Cinema Stage with monumental 3D Canto Case + A/B Vinyl-Spine/Poster Queue
 * - Mode B (`carousel`): 100% Original 3D Swept Record-Chest Carousel (History <- Top-Lifting Vinyl Playhead -> Queue)
 */
export const StageDashboard: React.FC<StageDashboardProps> = ({
  snapshot,
  videoSeekSignal = null,
  previewVideoRef,
  onSelectStageView,
  onOpenSearch,
  onOpenRackDrawer,
  onLocateNowPlaying,
  onOpenVideoInBrowser,
  onOpenTutorial,
}) => {
  const stageView = useStageThemeStore((s) => s.stageView);

  if (stageView === "carousel") {
    return (
      <CantoCarouselView
        snapshot={snapshot}
        videoSeekSignal={videoSeekSignal}
        previewVideoRef={previewVideoRef}
        onReturnCinema={() => onSelectStageView("cinema")}
      />
    );
  }

  return (
    <CinemaStageView
      snapshot={snapshot}
      videoSeekSignal={videoSeekSignal}
      previewVideoRef={previewVideoRef}
      onOpenCarousel={() => onSelectStageView("carousel")}
      onOpenSearch={onOpenSearch}
      onOpenRackDrawer={onOpenRackDrawer}
      onLocateNowPlaying={onLocateNowPlaying}
      onOpenVideoInBrowser={onOpenVideoInBrowser}
      onOpenTutorial={onOpenTutorial}
    />
  );
};
