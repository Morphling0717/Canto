import type React from "react";
import type { SongBoardProps } from "../boardTypes";
import type { CoutureShellThemeId } from "../../lyrics/platform/lyricsThemeContract";

export interface CoutureBoardManifest {
  id: CoutureShellThemeId;
  name: string;
  subtitle: string;
  assets: readonly string[];
}

export interface RegisteredCoutureBoard {
  manifest: CoutureBoardManifest;
  Renderer: React.FC<SongBoardProps>;
}
