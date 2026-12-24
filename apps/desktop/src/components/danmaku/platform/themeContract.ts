import type React from "react";
import type {
  CantoColorMode,
  DanmakuAvatarMode,
  DanmakuBubbleWidthMode,
  DanmakuMessageAlign,
  FxQualityTier,
} from "../../../types";
import type {
  ActivitySummary,
  DanmakuEvent,
  DanmakuEventKind,
  FloodState,
  PinnedSuperChatItem,
  RoomRuntimeMeta,
} from "./eventContract";

export type RuntimeFeatureCapability =
  | "pinned_super_chat"
  | "activity_ticker"
  | "room_meta"
  | "pixi_fx"
  | "canvas_fx";

export interface ThemeSupportedSettings {
  frameOpacity: boolean;
  surfaceOpacity: boolean;
  avatarToggle: boolean;
  medalToggle: boolean;
  timestampToggle: boolean;
  bubbleWidth: boolean;
  messageAlign: boolean;
  stageHeader: boolean;
}

export interface ThemeVariantDescriptor {
  id: string;
  label: string;
  description: string;
  hasVisibleFrame?: boolean;
}

export interface ThemeAssetInventory {
  frames?: readonly string[];
  ornaments?: readonly string[];
  badges?: readonly string[];
  icons?: readonly string[];
  backgrounds?: readonly string[];
  fonts?: readonly string[];
}

export interface ThemeManifest {
  id: string;
  name: string;
  subtitle: string;
  version: string;
  themeApiVersion: 1;
  author: string;
  license: string;
  trustLevel: "builtin" | "external-declarative";
  renderer: string;
  designSummary: string;
  architectureHighlights: readonly string[];
  assets: ThemeAssetInventory;
  capabilities: {
    supportedEvents: readonly DanmakuEventKind[];
    runtimeFeatures: readonly RuntimeFeatureCapability[];
  };
  supportedSettings: ThemeSupportedSettings;
  variants?: readonly ThemeVariantDescriptor[];
}

export interface ThemeRuntimeSettings {
  fontScale: number;
  nameFontScale: number;
  bodyFontScale: number;
  giftFontScale: number;
  metaFontScale: number;
  statusFontScale: number;
  fontWeight: number;
  letterSpacing: number;
  lineHeight: number;
  textOpacity: number;
  surfaceOpacity: number;
  cardBgOpacity: number;
  frameOpacity: number;
  showStageFrame: boolean;
  showStageHeader: boolean;
  stageTitle: string;
  showOrnaments: boolean;
  ornamentScale: number;
  ambientMotionEnabled: boolean;
  ornamentHueSync: boolean;
  colorMode: CantoColorMode;
  accentColor: string;
  accentSecondaryColor: string;
  nameColor?: string;
  textColor?: string;
  metaColor?: string;
  strokeColor?: string;
  bgColor: string;
  frameBorderColor?: string;
  cardBgColor?: string;
  cardBorderColor?: string;
  giftCardBgColor?: string;
  cornerRadius?: number;
  coverPalette?: { primary: string; secondary: string } | null;
  cardPadding: number;
  stagePaddingScale: number;
  enableStageTilt: boolean;
  stageTiltDeg: number;
  stageWidthPx: number;
  stageHeightPx: number;
  strokeWidth: number;
  textShadowStrength: number;
  highlightLatest: boolean;
  tierStylingEnabled: boolean;
  respectUserNameColor: boolean;
  bubbleWidthMode: DanmakuBubbleWidthMode;
  bubbleWidthPct: number;
  messageAlign: DanmakuMessageAlign;
  messageGapPx: number;
  avatarSizePx: number;
  avatarMode: DanmakuAvatarMode;
  motionEnabled: boolean;
  fxQuality: FxQualityTier;
  showAvatar: boolean;
  showMedal: boolean;
  showTimestamp: boolean;
  showOnlineCount: boolean;
  /** True automatically when both Bilibili and Douyin are simultaneously active */
  showPlatformBadge?: boolean;
  currentRoomMedalOnly: boolean;
  freezeDynamicStickers: boolean;
  activeThemeId?: string;
  variantId?: string;
  isSpout?: boolean;
}

export interface ThemeFxBurstRequest {
  themeId: string;
  intensity: "gentle" | "celebration" | "grand";
  colors: readonly string[];
  motif: "star" | "butterfly" | "petal" | "spark";
  originYRatio?: number;
}

export interface ThemeFxController {
  emitBurst: (request: ThemeFxBurstRequest) => void;
}

export interface ThemeRendererProps {
  streamEvents: readonly DanmakuEvent[];
  pinnedSuperChats: readonly PinnedSuperChatItem[];
  latestActivity: ActivitySummary | null;
  roomMeta: RoomRuntimeMeta | null;
  floodState: FloodState;
  settings: ThemeRuntimeSettings;
  auditionFlash?: string | null;
  isEventFresh?: (eventId: string) => boolean;
  fx: ThemeFxController;
}

export interface RegisteredDanmakuTheme {
  manifest: ThemeManifest;
  Renderer: React.ComponentType<ThemeRendererProps>;
}
