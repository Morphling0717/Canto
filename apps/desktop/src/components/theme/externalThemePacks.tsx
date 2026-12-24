import React, { useEffect, useMemo, useSyncExternalStore } from "react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import type {
  BuiltinCantoThemeId,
  CantoThemeId,
  ThemePackInfo,
  ThemePackLayer,
  ThemePackLayerPlane,
} from "../../types";
import {
  CANTO_THEME_SUITES,
  isExternalCantoThemeId,
  registerExternalThemeMetaResolver,
  type CantoFxMotif,
  type CantoThemeSuiteMeta,
} from "./cantoThemeSuites";
import { BUILTIN_PRISM_PACK } from "./builtinPrismPack";

let cachedPacks: ThemePackInfo[] = [];
let bootStarted = false;
let activeServerPort = 29580;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function resolveThemePackAssetUrl(
  rawUrl: string | undefined | null,
  serverPort = activeServerPort,
): string | undefined {
  if (!rawUrl) return undefined;
  if (
    typeof window !== "undefined" &&
    isTauriRuntime() &&
    rawUrl.startsWith("/theme-packs/")
  ) {
    return `http://127.0.0.1:${serverPort || 29580}${rawUrl}`;
  }
  return rawUrl;
}

function syncScopedStyleSheet(packs: readonly ThemePackInfo[], serverPort: number): void {
  if (typeof document === "undefined") return;
  const styleId = "canto-declarative-theme-packs";
  const enabledCss = packs
    .filter((p) => p.enabled && !p.error && p.scoped_css.trim().length > 0)
    .map((p) => {
      let css = p.scoped_css;
      if (isTauriRuntime()) {
        css = css.replaceAll(
          'url("/theme-packs/',
          `url("http://127.0.0.1:${serverPort || 29580}/theme-packs/`,
        );
      }
      return `/* [ext:${p.id}] ${p.name} v${p.version} (${p.render_mode || "declarative:v1"}) */\n${css}`;
    })
    .join("\n\n");

  let el = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!enabledCss) {
    if (el) el.textContent = "";
    return;
  }
  if (!el) {
    el = document.createElement("style");
    el.id = styleId;
    el.setAttribute("data-canto-ext-theme-css", "declarative:v2");
    document.head.appendChild(el);
  }
  if (el.textContent !== enabledCss) {
    el.textContent = enabledCss;
  }
}

function mapAmbientToFxMotif(preset: string, baseSuite: string): CantoFxMotif {
  switch (preset) {
    case "morpho_flutter":
      return "morpho_butterflies";
    case "nocturne_notes":
      return "nocturne_notes";
    case "velvet_sway":
      return "velvet_ribbons";
    case "astral_orbit":
      return "astral_eclipse";
    case "sakura_petals":
      return "sakura_petals";
    case "cyber_laser":
      return "cyber_sparks";
    case "playbill_tassel":
      return "playbill_gold";
    case "pastel_sugar":
      return "pastel_macarons";
    default:
      return (
        CANTO_THEME_SUITES.find((s) => s.id === baseSuite)?.fxMotif ?? "custom_stardust"
      );
  }
}

export function isLegacyBundledPrismDuplicate(pack: ThemePackInfo): boolean {
  return pack.id === "canto-prism-cathedral" && !pack.has_dev_source;
}

export function getActiveExternalThemePack(
  themeId: string | undefined | null,
): ThemePackInfo | null {
  const norm = (themeId ?? "").trim().toLowerCase();
  if (norm === "prism" || norm === "ext:canto-prism-cathedral") {
    return BUILTIN_PRISM_PACK;
  }
  if (!isExternalCantoThemeId(norm)) return null;
  return (
    cachedPacks.find((p) => p.enabled && !p.error && p.theme_id.toLowerCase() === norm) ??
    null
  );
}

registerExternalThemeMetaResolver((extThemeId: string): CantoThemeSuiteMeta | undefined => {
  const pack = getActiveExternalThemePack(extThemeId);
  if (!pack) return undefined;
  const isLight = pack.polarity === "light";
  return {
    id: pack.theme_id as CantoThemeId,
    code: pack.api_version && pack.api_version >= 2 ? "V2" : "EXT",
    name: pack.name,
    shortName: pack.name,
    group: "couture",
    polarity: isLight ? "light" : "dark",
    badge: isLight ? "浅色工坊" : "主题工坊",
    desc:
      pack.subtitle ||
      pack.description ||
      `外部声明式三源主题包（基座：${pack.base_suite === "canvas" ? "纯净画布底盘" : pack.base_suite}）`,
    accent: pack.tokens.accent,
    secondary: pack.tokens.secondary,
    defaultBgHex: pack.tokens.bg_color,
    isLightDefault: isLight,
    fxMotif: mapAmbientToFxMotif(pack.ambient_preset, pack.base_suite),
    danmakuMotion: isLight ? "paper-unfold" : "morpho-flutter",
    recommendedPaletteId: isLight ? "pastel_tea" : "violet_nebula",
  };
});

export async function refreshExternalThemePacks(
  serverPort = activeServerPort,
): Promise<ThemePackInfo[]> {
  if (serverPort && serverPort > 0) {
    activeServerPort = serverPort;
  }
  try {
    const next = await fireflyApi.listThemePacks();
    cachedPacks = Array.isArray(next) ? next : [];
    syncScopedStyleSheet(cachedPacks, activeServerPort);
    notifyListeners();
    return cachedPacks;
  } catch {
    return cachedPacks;
  }
}

function ensureBootstrapped(serverPort = 29580): void {
  if (serverPort && serverPort > 0 && serverPort !== activeServerPort) {
    activeServerPort = serverPort;
    syncScopedStyleSheet(cachedPacks, activeServerPort);
  }
  if (bootStarted || typeof window === "undefined") return;
  bootStarted = true;
  void refreshExternalThemePacks(activeServerPort);
  fireflyApi.subscribeEvents((ev) => {
    if (ev.event === "config_updated") {
      void refreshExternalThemePacks(activeServerPort);
    }
  });
}

function subscribeStore(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getStoreSnapshot(): ThemePackInfo[] {
  return cachedPacks;
}

export function useExternalThemePacks(serverPort = 29580): readonly ThemePackInfo[] {
  useEffect(() => {
    ensureBootstrapped(serverPort);
  }, [serverPort]);
  return useSyncExternalStore(subscribeStore, getStoreSnapshot, getStoreSnapshot);
}

export function useExternalThemePack(
  themeId: string | undefined | null,
  serverPort = 29580,
): ThemePackInfo | null {
  const packs = useExternalThemePacks(serverPort);
  return useMemo(() => {
    const norm = (themeId ?? "").trim().toLowerCase();
    if (norm === "prism" || norm === "ext:canto-prism-cathedral") {
      return BUILTIN_PRISM_PACK;
    }
    if (!isExternalCantoThemeId(norm)) return null;
    return (
      packs.find((p) => p.enabled && !p.error && p.theme_id.toLowerCase() === norm) ?? null
    );
  }, [packs, themeId]);
}

export function isPureCanvasPack(pack: ThemePackInfo | null | undefined): boolean {
  return Boolean(pack && pack.base_suite?.trim().toLowerCase() === "canvas");
}

export function isExternalVariantFrameless(
  pack: ThemePackInfo | null | undefined,
  variantId?: string | null,
): boolean {
  if (!pack || !pack.variants || pack.variants.length === 0) return false;
  const matched =
    pack.variants.find((v) => v.id === variantId) ?? pack.variants[0];
  return Boolean(matched?.frameless);
}

export function resolveExternalPackVariantId(
  pack: ThemePackInfo | null | undefined,
  requestedVariantId?: string | null,
): string {
  if (!pack || !pack.variants || pack.variants.length === 0) {
    return requestedVariantId || "default";
  }
  return (
    pack.variants.find((v) => v.id === requestedVariantId)?.id ??
    pack.variants[0].id
  );
}

export function resolveBaseCoutureSuite(
  pack: ThemePackInfo | null | undefined,
  fallback: BuiltinCantoThemeId = "nocturne",
): BuiltinCantoThemeId {
  if (!pack) return fallback;
  const candidate = pack.base_suite?.trim().toLowerCase();
  if (CANTO_THEME_SUITES.some((s) => s.id === candidate)) {
    return candidate as BuiltinCantoThemeId;
  }
  return pack.polarity === "light" ? "pastel" : fallback;
}

export function hasCustomPackOrnaments(pack: ThemePackInfo | null | undefined): boolean {
  if (!pack) return false;
  if (isPureCanvasPack(pack)) return true;
  if (pack.layers && pack.layers.length > 0) return true;
  if (pack.components?.nine_slice_frame) return true;
  const o = pack.ornaments;
  return Boolean(
    o.frame_svg ||
      o.top_crest ||
      o.top_left_corner ||
      o.top_right_ornament ||
      o.bottom_garland,
  );
}

export interface PackFrameContext {
  target?: "danmaku" | "board" | "lyrics";
  orientation?: string;
  layoutId?: string;
  variantId?: string;
}

export function hasCustomPackFrame(pack: ThemePackInfo | null | undefined): boolean {
  if (!pack) return false;
  if (isPureCanvasPack(pack)) return true;
  if (pack.ornaments.frame_svg || pack.components?.nine_slice_frame) return true;
  return Boolean(pack.layers?.some((l) => l.plane === "frame"));
}

/**
 * Returns `true` only when the theme pack replaces the 4-sided native rectangular frame box
 * for the given source / orientation / layout / variant context (`frame_svg`, `nine_slice_frame`,
 * or a full-stage `plane === "frame"` layer using `anchor: "stretch"` or `anchor: "inset"` without
 * single-rail fixed `width`/`height`). Side dowels (`width: "8px"`) or top arch crests do NOT
 * suppress the 4-sided native CSS frame box.
 */
export function packReplacesNativeFrameBox(
  pack: ThemePackInfo | null | undefined,
  ctx?: PackFrameContext,
): boolean {
  if (!pack) return false;
  if (pack.ornaments.frame_svg || pack.components?.nine_slice_frame) return true;
  return Boolean(
    pack.layers?.some((l) => {
      if (l.plane !== "frame") return false;
      const isFullBox =
        l.anchor === "stretch" || (l.anchor === "inset" && !l.width && !l.height);
      if (!isFullBox) return false;
      if (ctx?.target && l.targets.length > 0 && !l.targets.includes(ctx.target)) {
        return false;
      }
      if (
        ctx?.orientation &&
        l.orientations.length > 0 &&
        !l.orientations.includes(ctx.orientation)
      ) {
        return false;
      }
      if (ctx?.layoutId && l.layouts.length > 0 && !l.layouts.includes(ctx.layoutId)) {
        return false;
      }
      if (ctx?.variantId && l.variants.length > 0 && !l.variants.includes(ctx.variantId)) {
        return false;
      }
      return true;
    }),
  );
}

export function hasCustomPackTopCrest(
  pack: ThemePackInfo | null | undefined,
  target?: "danmaku" | "board" | "lyrics",
  ctx?: Omit<PackFrameContext, "target">,
): boolean {
  if (!pack) return false;
  if (pack.ornaments.top_crest) return true;
  return Boolean(
    pack.layers?.some(
      (l) =>
        l.plane === "breakout" &&
        l.anchor === "top-center" &&
        (!target || l.targets.length === 0 || l.targets.includes(target)) &&
        (!ctx?.orientation ||
          l.orientations.length === 0 ||
          l.orientations.includes(ctx.orientation)) &&
        (!ctx?.layoutId || l.layouts.length === 0 || l.layouts.includes(ctx.layoutId)) &&
        (!ctx?.variantId || l.variants.length === 0 || l.variants.includes(ctx.variantId)),
    ),
  );
}

/**
 * Builds public `--canto-pack-*` CSS custom properties injected on the active source root
 * (`[data-canto-ext-theme="<id>"]`), giving CSS authors full zero-`!important` token control.
 */
export function buildExternalPackRootCssVars(
  pack: ThemePackInfo | null | undefined,
  serverPort = activeServerPort,
): React.CSSProperties {
  if (!pack) return {};
  const t = pack.tokens;
  const c = pack.components;
  const ty = pack.typography;
  const vars: Record<string, string> = {
    "--canto-pack-accent": t.accent,
    "--canto-pack-secondary": t.secondary,
    "--canto-pack-bg": t.bg_color,
    "--canto-pack-text": t.text_color,
    "--canto-pack-muted": t.muted_color,
    "--canto-pack-stroke": t.stroke_color,
    "--canto-pack-card-bg": t.card_bg,
    "--canto-pack-border": t.border_color,
  };
  if (t.header_bg) vars["--canto-pack-header-bg"] = t.header_bg;
  if (t.header_text) vars["--canto-pack-header-text"] = t.header_text;
  if (t.monument_bg) vars["--canto-pack-monument-bg"] = t.monument_bg;
  if (t.monument_border) vars["--canto-pack-monument-border"] = t.monument_border;
  if (t.monument_text) vars["--canto-pack-monument-text"] = t.monument_text;
  if (t.governor_bg) vars["--canto-pack-governor-bg"] = t.governor_bg;
  if (t.governor_text) vars["--canto-pack-governor-text"] = t.governor_text;
  if (t.governor_border) vars["--canto-pack-governor-border"] = t.governor_border;
  if (t.amount_bg) vars["--canto-pack-amount-bg"] = t.amount_bg;
  if (t.amount_text) vars["--canto-pack-amount-text"] = t.amount_text;
  if (t.karaoke_fill) vars["--canto-pack-karaoke-fill"] = t.karaoke_fill;
  if (t.karaoke_glow) vars["--canto-pack-karaoke-glow"] = t.karaoke_glow;
  if (ty?.display_font) vars["--canto-font-display"] = ty.display_font;
  if (ty?.body_font) vars["--canto-font-body"] = ty.body_font;
  if (ty?.mono_font) vars["--canto-font-mono"] = ty.mono_font;

  const setUrlVar = (name: string, raw?: string | null) => {
    const resolved = resolveThemePackAssetUrl(raw, serverPort);
    if (resolved) vars[name] = `url("${resolved}")`;
  };
  setUrlVar("--canto-card-ornament-url", c?.card_ornament || pack.ornaments.badge_icon);
  setUrlVar("--canto-crest-governor-url", c?.governor_crest);
  setUrlVar("--canto-seal-gift-url", c?.gift_seal);
  setUrlVar("--canto-seal-sc-url", c?.super_chat_seal);
  setUrlVar("--canto-seal-guard-url", c?.guard_seal);
  setUrlVar("--canto-seal-blindbox-url", c?.blind_box_seal);
  setUrlVar("--canto-seal-redpocket-url", c?.red_pocket_seal);
  setUrlVar("--canto-board-hero-ornament-url", c?.board_hero_ornament);
  setUrlVar("--canto-vinyl-center-url", c?.vinyl_center_label);

  return vars as React.CSSProperties;
}

function mapLayerMotionClass(motion?: string | null): string {
  switch (motion) {
    case "crown_float":
      return "canto-pack-anim-crown";
    case "butterfly_hero":
      return "canto-pack-anim-butterfly-hero";
    case "butterfly_mini":
      return "canto-pack-anim-butterfly-mini";
    case "bow_sway":
      return "canto-pack-anim-bow";
    case "branch_sway":
      return "canto-pack-anim-branch";
    case "tassel_pendulum":
      return "canto-pack-anim-tassel";
    case "sugar_float":
      return "canto-pack-anim-sugar";
    case "twinkle":
      return "canto-pack-anim-twinkle";
    case "lace_breathe":
      return "canto-pack-anim-lace";
    case "laser_sweep":
      return "canto-pack-anim-laser";
    case "visor_pulse":
      return "canto-pack-anim-visor";
    default:
      return "";
  }
}

function buildSynthesizedV1Layers(pack: ThemePackInfo): ThemePackLayer[] {
  const out: ThemePackLayer[] = [];
  const o = pack.ornaments;
  if (o.frame_svg) {
    out.push({
      id: "v1-frame-svg",
      plane: "frame",
      src: o.frame_svg,
      targets: [],
      orientations: [],
      layouts: [],
      variants: [],
      anchor: "stretch",
      object_fit: "fill",
    });
  }
  if (o.top_crest) {
    const motion =
      pack.ambient_preset === "nocturne_notes" || pack.ambient_preset === "astral_orbit"
        ? "crown_float"
        : pack.ambient_preset === "cyber_laser"
          ? "visor_pulse"
          : undefined;
    out.push({
      id: "v1-top-crest",
      plane: "breakout",
      src: o.top_crest,
      targets: [],
      orientations: [],
      layouts: [],
      variants: [],
      anchor: "top-center",
      y: "6px",
      width: "152px",
      motion,
    });
  }
  if (o.top_left_corner) {
    const motion =
      pack.ambient_preset === "morpho_flutter"
        ? "butterfly_hero"
        : pack.ambient_preset === "pastel_sugar"
          ? "sugar_float"
          : undefined;
    out.push({
      id: "v1-top-left",
      plane: "breakout",
      src: o.top_left_corner,
      targets: [],
      orientations: [],
      layouts: [],
      variants: [],
      anchor: "top-left",
      x: "8px",
      y: "8px",
      width: "54px",
      motion,
    });
  }
  if (o.top_right_ornament) {
    const motion =
      pack.ambient_preset === "velvet_sway"
        ? "bow_sway"
        : pack.ambient_preset === "sakura_petals"
          ? "branch_sway"
          : pack.ambient_preset === "playbill_tassel"
            ? "tassel_pendulum"
            : undefined;
    out.push({
      id: "v1-top-right",
      plane: "breakout",
      src: o.top_right_ornament,
      targets: [],
      orientations: [],
      layouts: [],
      variants: [],
      anchor: "top-right",
      x: "8px",
      y: "8px",
      width: "58px",
      motion,
    });
  }
  if (o.bottom_garland) {
    out.push({
      id: "v1-bottom-garland",
      plane: "breakout",
      src: o.bottom_garland,
      targets: [],
      orientations: [],
      layouts: [],
      variants: [],
      anchor: "bottom-center",
      y: "12px",
      width: "calc(100% - 72px)",
      height: "18px",
      motion: "lace_breathe",
    });
  }
  return out;
}

function buildLayerAnchorStyle(
  layer: ThemePackLayer,
  ornamentScale: number,
  isBreakout: boolean,
): React.CSSProperties {
  const st: React.CSSProperties = {
    position: "absolute",
    pointerEvents: "none",
    opacity: layer.opacity ?? 1,
    mixBlendMode: (layer.blend_mode || "normal") as React.CSSProperties["mixBlendMode"],
  };

  let tx = "0px";
  let ty = "0px";

  switch (layer.anchor) {
    case "stretch":
      st.inset = "0";
      st.width = layer.width || "100%";
      st.height = layer.height || "100%";
      break;
    case "inset":
      st.inset = layer.inset || "16px";
      if (layer.width) st.width = layer.width;
      if (layer.height) st.height = layer.height;
      break;
    case "top-center":
      st.top = layer.y || "8px";
      st.left = "50%";
      tx = layer.x ? `calc(-50% + ${layer.x})` : "-50%";
      break;
    case "bottom-center":
      st.bottom = layer.y || "10px";
      st.left = "50%";
      tx = layer.x ? `calc(-50% + ${layer.x})` : "-50%";
      break;
    case "center-left":
      st.left = layer.x || "10px";
      st.top = "50%";
      ty = layer.y ? `calc(-50% + ${layer.y})` : "-50%";
      break;
    case "center-right":
      st.right = layer.x || "10px";
      st.top = "50%";
      ty = layer.y ? `calc(-50% + ${layer.y})` : "-50%";
      break;
    case "center":
      st.left = "50%";
      st.top = "50%";
      tx = layer.x ? `calc(-50% + ${layer.x})` : "-50%";
      ty = layer.y ? `calc(-50% + ${layer.y})` : "-50%";
      break;
    case "top-right":
      st.top = layer.y || "8px";
      st.right = layer.x || "8px";
      break;
    case "bottom-left":
      st.bottom = layer.y || "8px";
      st.left = layer.x || "8px";
      break;
    case "bottom-right":
      st.bottom = layer.y || "8px";
      st.right = layer.x || "8px";
      break;
    case "top-left":
    default:
      st.top = layer.y || "8px";
      st.left = layer.x || "8px";
      break;
  }

  if (layer.anchor !== "stretch" && layer.anchor !== "inset") {
    if (layer.width) st.width = layer.width;
    st.height = layer.height || "auto";
  }

  // Use modern CSS individual transform properties (`translate` / `scale` / `rotate`)
  // so author `@keyframes` animating `transform` compose cleanly without colliding!
  if (tx !== "0px" || ty !== "0px") {
    (st as Record<string, string>).translate = `${tx} ${ty}`;
  }
  const baseScale = isBreakout ? ornamentScale : 1;
  const sx = (layer.flip_x ? -1 : 1) * baseScale;
  const sy = (layer.flip_y ? -1 : 1) * baseScale;
  if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) {
    (st as Record<string, string>).scale = `${sx} ${sy}`;
  }
  if (layer.rotate_deg && Math.abs(layer.rotate_deg) > 0.01) {
    (st as Record<string, string>).rotate = `${layer.rotate_deg}deg`;
  }

  return st;
}

export interface ExternalPackSceneLayersProps {
  pack: ThemePackInfo;
  serverPort?: number;
  target: "danmaku" | "board" | "lyrics";
  orientation?: "portrait" | "handscroll" | "ribbon" | "landscape";
  layoutId?: string;
  variantId?: string;
  planes?: readonly ThemePackLayerPlane[];
  bgOpacity?: number;
  showFrame: boolean;
  frameOpacity: number;
  showOrnaments: boolean;
  ornamentScale?: number;
  ambientOn?: boolean;
  ornamentHueSync?: boolean;
}

/**
 * Multi-Plane Responsive Declarative Scene Graph Renderer (`declarative:v2`, backward-compatible with `v1`).
 * Renders up to 24 layers across `backdrop` (z:2), `frame` + 9-Slice `border-image` (z:11),
 * `ambient` (z:14), and `breakout` die-cut ornaments (z:29) with responsive filtering by
 * target source, orientation, layout, and variant!
 */
export const ExternalPackSceneLayers: React.FC<ExternalPackSceneLayersProps> = ({
  pack,
  serverPort = activeServerPort,
  target,
  orientation = "portrait",
  layoutId = "",
  variantId = "",
  planes = ["backdrop", "frame", "ambient", "breakout"],
  bgOpacity = 0.78,
  showFrame,
  frameOpacity,
  showOrnaments,
  ornamentScale = 1,
  ambientOn = true,
  ornamentHueSync = false,
}) => {
  const effectiveVariant = resolveExternalPackVariantId(pack, variantId);
  if (isExternalVariantFrameless(pack, effectiveVariant)) {
    return null;
  }

  const allLayers =
    pack.layers && pack.layers.length > 0
      ? pack.layers
      : buildSynthesizedV1Layers(pack);

  const matched = allLayers.filter((layer) => {
    if (!planes.includes(layer.plane as ThemePackLayerPlane)) return false;
    if (layer.targets.length > 0 && !layer.targets.includes(target)) return false;
    if (layer.orientations.length > 0 && !layer.orientations.includes(orientation)) {
      return false;
    }
    if (
      layer.layouts.length > 0 &&
      layoutId &&
      !layer.layouts.includes(layoutId.toLowerCase())
    ) {
      return false;
    }
    if (
      layer.variants.length > 0 &&
      effectiveVariant &&
      !layer.variants.includes(effectiveVariant.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const scale = Math.max(0.6, Math.min(1.4, ornamentScale || 1));
  const nineSlice = pack.components?.nine_slice_frame;
  const nineSliceUrl = resolveThemePackAssetUrl(nineSlice?.src, serverPort);
  const hueCls = ornamentHueSync ? "canto-ornament-hue-target" : "";

  const renderPlane = (
    plane: ThemePackLayerPlane,
    zIndex: number,
    planeOpacity: number,
  ) => {
    if (planeOpacity <= 0.01) return null;
    const planeLayers = matched.filter((l) => l.plane === plane);
    const includeNineSlice = plane === "frame" && Boolean(nineSlice && nineSliceUrl);
    if (planeLayers.length === 0 && !includeNineSlice) return null;

    return (
      <div
        key={plane}
        aria-hidden="true"
        data-canto-pack-plane={plane}
        data-canto-ambient={ambientOn ? "on" : "off"}
        className={plane === "breakout" || plane === "frame" ? hueCls : undefined}
        style={{
          position: "absolute",
          inset: 0,
          zIndex,
          pointerEvents: "none",
          opacity: planeOpacity,
          ["--couture-ornament-scale" as string]: String(scale),
        }}
      >
        {includeNineSlice && nineSlice && nineSliceUrl && (
          <div
            data-canto-part="nine-slice-frame"
            style={{
              position: "absolute",
              inset: nineSlice.inset || "14px",
              pointerEvents: "none",
              boxSizing: "border-box",
              borderStyle: "solid",
              borderWidth: nineSlice.width || "24px",
              borderImageSource: `url("${nineSliceUrl}")`,
              borderImageSlice: nineSlice.slice || "48",
              borderImageWidth: nineSlice.width || "24px",
              borderImageRepeat: (nineSlice.repeat ||
                "stretch") as React.CSSProperties["borderImageRepeat"],
            }}
          />
        )}
        {planeLayers.map((layer) => {
          const srcUrl = resolveThemePackAssetUrl(layer.src, serverPort);
          const motionCls = ambientOn ? mapLayerMotionClass(layer.motion) : "";
          const anchorStyle = buildLayerAnchorStyle(
            layer,
            scale,
            plane === "breakout",
          );
          if (srcUrl) {
            const isBoxAnchor = layer.anchor === "inset" || layer.anchor === "stretch";
            return (
              <div
                key={layer.id}
                data-canto-pack-layer={layer.id}
                className={layer.class_name || undefined}
                style={
                  isBoxAnchor
                    ? {
                        ...anchorStyle,
                        overflow: "hidden",
                      }
                    : anchorStyle
                }
              >
                <img
                  src={srcUrl}
                  alt=""
                  className={motionCls || undefined}
                  style={{
                    width: "100%",
                    height: isBoxAnchor || layer.height ? "100%" : "auto",
                    display: "block",
                    objectFit: (layer.object_fit ||
                      "contain") as React.CSSProperties["objectFit"],
                  }}
                />
              </div>
            );
          }
          const cls = [motionCls, layer.class_name || ""].filter(Boolean).join(" ");
          return (
            <div
              key={layer.id}
              data-canto-pack-layer={layer.id}
              className={cls || undefined}
              style={anchorStyle}
            />
          );
        })}
      </div>
    );
  };

  return (
    <>
      {planes.includes("backdrop") && bgOpacity > 0.01 && renderPlane("backdrop", 2, bgOpacity)}
      {planes.includes("frame") && showFrame && renderPlane("frame", 11, frameOpacity)}
      {planes.includes("ambient") &&
        showFrame &&
        ambientOn &&
        renderPlane("ambient", 14, frameOpacity)}
      {planes.includes("breakout") &&
        showFrame &&
        showOrnaments &&
        renderPlane("breakout", 29, frameOpacity)}
    </>
  );
};

/** Backward-compatible v1/v2 delegate for call sites passing standard frame props. */
export const ExternalPackOrnamentsOverlay: React.FC<{
  pack: ThemePackInfo;
  serverPort?: number;
  target?: "danmaku" | "board" | "lyrics";
  orientation?: "portrait" | "handscroll" | "ribbon" | "landscape";
  layoutId?: string;
  variantId?: string;
  bgOpacity?: number;
  showFrame: boolean;
  frameOpacity: number;
  showOrnaments: boolean;
  ornamentScale?: number;
  ambientOn?: boolean;
  ornamentHueSync?: boolean;
}> = ({
  pack,
  serverPort = activeServerPort,
  target = "danmaku",
  orientation = "portrait",
  layoutId = "",
  variantId = "",
  bgOpacity = 0.78,
  showFrame,
  frameOpacity,
  showOrnaments,
  ornamentScale = 1,
  ambientOn = true,
  ornamentHueSync = false,
}) => (
  <ExternalPackSceneLayers
    pack={pack}
    serverPort={serverPort}
    target={target}
    orientation={orientation}
    layoutId={layoutId}
    variantId={variantId}
    bgOpacity={bgOpacity}
    showFrame={showFrame}
    frameOpacity={frameOpacity}
    showOrnaments={showOrnaments}
    ornamentScale={ornamentScale}
    ambientOn={ambientOn}
    ornamentHueSync={ornamentHueSync}
  />
);
