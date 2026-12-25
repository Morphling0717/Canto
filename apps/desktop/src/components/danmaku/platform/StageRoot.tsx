import React, { useEffect, useMemo } from "react";
import {
  buildTextShadowCss,
  computeSafeTiltTransform,
  resolveCoutureColorVars,
} from "../../theme/cantoThemeSuites";
import "../../theme/coutureAmbientMotion.css";
import type {
  ActivitySummary,
  DanmakuEvent,
  FloodState,
  PinnedSuperChatItem,
  RoomRuntimeMeta,
} from "./eventContract";
import type {
  RegisteredDanmakuTheme,
  ThemeFxController,
  ThemeRuntimeSettings,
} from "./themeContract";
import "./primitives/coreRuntime.css";

export interface StageRootProps {
  theme: RegisteredDanmakuTheme;
  streamEvents: readonly DanmakuEvent[];
  pinnedSuperChats: readonly PinnedSuperChatItem[];
  latestActivity: ActivitySummary | null;
  roomMeta: RoomRuntimeMeta | null;
  floodState: FloodState;
  settings: ThemeRuntimeSettings;
  auditionFlash?: string | null;
  isEventFresh?: (eventId: string) => boolean;
  onEmitFxBurst?: (request: Parameters<ThemeFxController["emitBurst"]>[0]) => void;
}

/**
 * Production Frameless Runtime Host (`StageRoot`, Phase 1 + Phase B Parity):
 * - Enforces `isolation: isolate` + `container-type: size` + transparent background so
 *   OBS Browser Source, Darkroom preview, and Spout2 WebView2 render 100% WYSIWYG.
 * - Prewarms declared theme PNG/SVG assets on activation for Zero-CLS rendering.
 * - Broadcasts 3-mode Couture color variables, ornament scale, ambient motion gating,
 *   and safe inset tilt directly to `DM-01` bespoke Theme Renderers.
 * - Draws ZERO forced frames, boxes, or backgrounds.
 */
export const StageRoot: React.FC<StageRootProps> = ({
  theme,
  streamEvents,
  pinnedSuperChats,
  latestActivity,
  roomMeta,
  floodState,
  settings,
  auditionFlash,
  isEventFresh,
  onEmitFxBurst,
}) => {
  const { manifest, Renderer } = theme;

  // Prewarm declared theme assets on activation (Zero-CLS)
  useEffect(() => {
    const urls = [
      ...(manifest.assets.frames ?? []),
      ...(manifest.assets.ornaments ?? []),
      ...(manifest.assets.badges ?? []),
      ...(manifest.assets.icons ?? []),
      ...(manifest.assets.backgrounds ?? []),
    ];
    for (const url of urls) {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    }
  }, [manifest]);

  const fxController = useMemo<ThemeFxController>(
    () => ({
      emitBurst(request) {
        if (!settings.motionEnabled || floodState.active || settings.fxQuality === "minimal") {
          return;
        }
        onEmitFxBurst?.(request);
      },
    }),
    [onEmitFxBurst, settings.motionEnabled, settings.fxQuality, floodState.active],
  );

  const colorVars = useMemo(
    () =>
      resolveCoutureColorVars({
        theme: manifest.id,
        colorMode: settings.colorMode,
        accentColor: settings.accentColor,
        secondaryColor: settings.accentSecondaryColor,
        bgColor: settings.bgColor,
        coverPalette: settings.coverPalette,
        ornamentHueSync: settings.ornamentHueSync,
      }),
    [
      manifest.id,
      settings.colorMode,
      settings.accentColor,
      settings.accentSecondaryColor,
      settings.bgColor,
      settings.coverPalette,
      settings.ornamentHueSync,
    ],
  );

  const resolvedVariant =
    manifest.variants?.find((v) => v.id === settings.variantId)?.id ??
    manifest.variants?.[0]?.id ??
    "default";

  const ambientOn =
    settings.motionEnabled && settings.ambientMotionEnabled && !floodState.active;

  const rootClasses = [
    "canto-platform-stage-root",
    floodState.active ? "canto-flood" : "",
    !settings.motionEnabled ? "canto-motion-off" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const safeOrnScale = Math.max(0.6, Math.min(1.4, settings.ornamentScale || 1));
  const tiltTransform = computeSafeTiltTransform(
    settings.enableStageTilt ? settings.stageTiltDeg : 0,
    settings.stageWidthPx,
    settings.stageHeightPx,
  );
  const isLightTheme = manifest.id === "playbill" || manifest.id === "pastel";
  const resolvedStrokeColor =
    settings.strokeColor?.trim() || (isLightTheme ? "#ffffff" : "#000000");
  const safeStrokeW = Math.max(0, Math.min(4, settings.strokeWidth || 0));
  const safeShadowS = Math.max(0, Math.min(1.5, settings.textShadowStrength ?? 0.45));
  const textShadowCss = buildTextShadowCss(
    safeStrokeW,
    resolvedStrokeColor,
    safeShadowS,
    isLightTheme,
    settings.surfaceOpacity <= 0.01,
  );
  const textStrokeCss =
    safeStrokeW > 0.05
      ? `${safeStrokeW.toFixed(2)}px ${resolvedStrokeColor}`
      : "0px transparent";

  return (
    <section
      className={rootClasses}
      data-canto-stage-root="true"
      data-canto-platform="v1"
      data-theme={manifest.id}
      data-renderer={manifest.renderer}
      data-variant={resolvedVariant}
      data-fx-quality={settings.fxQuality}
      data-flood={floodState.active ? "true" : "false"}
      data-canto-ambient={ambientOn ? "on" : "off"}
      data-canto-ornaments={settings.showOrnaments ? "on" : "off"}
      data-canto-color-mode={colorVars.colorMode}
      data-bubble-width-mode={settings.bubbleWidthMode}
      data-message-align={settings.messageAlign}
      data-canto-card-transparent={settings.cardBgOpacity <= 0.01 ? "true" : "false"}
      style={{
        width: "100%",
        height: "100%",
        position: "relative",
        overflow: "hidden",
        background: "transparent",
        isolation: "isolate",
        containerType: "size",
        ...(colorVars.cssVars as React.CSSProperties),
        ["--couture-ornament-scale" as string]: String(safeOrnScale),
        ["--canto-font-scale" as string]: String(settings.fontScale),
        ["--canto-name-scale" as string]: String(settings.nameFontScale),
        ["--canto-body-scale" as string]: String(settings.bodyFontScale),
        ["--canto-gift-scale" as string]: String(settings.giftFontScale),
        ["--canto-meta-scale" as string]: String(settings.metaFontScale),
        ["--canto-status-scale" as string]: String(settings.statusFontScale),
        ["--canto-card-padding" as string]: String(settings.cardPadding),
        ["--canto-stage-pad-scale" as string]: String(settings.stagePaddingScale ?? 1),
        ["--canto-font-weight" as string]: String(settings.fontWeight),
        ["--canto-letter-spacing" as string]: `${settings.letterSpacing}px`,
        ["--canto-line-height" as string]: String(settings.lineHeight),
        ["--canto-text-opacity" as string]: String(settings.textOpacity),
        ["--canto-card-opacity" as string]: String(settings.cardBgOpacity),
        ["--canto-avatar-size" as string]: `${settings.avatarSizePx}px`,
        ["--canto-text-shadow" as string]: textShadowCss,
        ["--canto-text-stroke" as string]: textStrokeCss,
        ["--canto-bubble-width-pct" as string]: `${Math.max(50, Math.min(100, settings.bubbleWidthPct))}%`,
        ["--canto-message-gap" as string]: `${Math.max(2, Math.min(24, settings.messageGapPx))}px`,
      }}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          transform: tiltTransform,
          transformOrigin: "center center",
          transition: "transform 220ms ease",
        }}
      >
        <Renderer
          streamEvents={streamEvents}
          pinnedSuperChats={pinnedSuperChats}
          latestActivity={latestActivity}
          roomMeta={roomMeta}
          floodState={floodState}
          settings={settings}
          auditionFlash={auditionFlash}
          isEventFresh={isEventFresh}
          fx={fxController}
        />
      </div>
    </section>
  );
};
