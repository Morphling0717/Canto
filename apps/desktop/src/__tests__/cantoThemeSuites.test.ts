import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalizeDanmakuLayoutId,
  CANTO_COLOR_PALETTES,
  CANTO_THEME_SUITES,
  computeRelativeLuminance,
  DANMAKU_LAYOUT_PRESETS,
  getDanmakuLayoutMeta,
  isCanonicalDanmakuPresetSize,
  isExternalCantoThemeId,
  isLightSurface,
  isSimpleCustomizableTheme,
  normalizeCantoThemeId,
  resolveCantoSurfaceTokens,
  resolveCoutureColorVars,
  resolveDanmakuVisualConfig,
  resolveOverlayBoardConfig,
  SIMPLE_THEME_STARTER_PRESETS,
} from "../components/theme/cantoThemeSuites.ts";

describe("Unified 10-theme suite engine (9 styled + Simple customizable) & lossless migration", () => {
  it("exposes exactly 10 unique built-in themes (7 dark + 2 light + simple) and 4 simple starter presets", () => {
    assert.equal(CANTO_THEME_SUITES.length, 10);
    const ids = new Set(CANTO_THEME_SUITES.map((t) => t.id));
    assert.equal(ids.size, 10);
    for (const suite of [
      "nocturne",
      "morpho",
      "velvet_lace",
      "astral",
      "sakura",
      "cyber",
      "prism",
      "playbill",
      "pastel",
      "simple",
    ]) {
      assert.ok(ids.has(suite as never), `missing built-in theme ${suite}`);
    }
    const lightSuites = CANTO_THEME_SUITES.filter((t) => t.polarity === "light");
    const darkSuites = CANTO_THEME_SUITES.filter((t) => t.polarity === "dark");
    assert.equal(darkSuites.length, 8);
    assert.equal(lightSuites.length, 2);
    assert.equal(SIMPLE_THEME_STARTER_PRESETS.length, 4);
    assert.equal(isSimpleCustomizableTheme("simple"), true);
    assert.equal(isSimpleCustomizableTheme("nocturne"), false);
    assert.equal(isSimpleCustomizableTheme("prism"), false);
    assert.ok(CANTO_COLOR_PALETTES.length >= 10);
  });

  it("validates external declarative theme IDs (`ext:<pack_id>`) and migrates legacy bundled Prism + custom_card", () => {
    assert.equal(isExternalCantoThemeId("ext:starlight-demo"), true);
    assert.equal(isExternalCantoThemeId("ext:custom_01"), true);
    assert.equal(isExternalCantoThemeId("ext:../evil"), false);
    assert.equal(isExternalCantoThemeId("nocturne"), false);
    assert.equal(normalizeCantoThemeId("ext:starlight-demo"), "ext:starlight-demo");
    assert.equal(normalizeCantoThemeId("ext:canto-prism-cathedral"), "prism");
    assert.equal(normalizeCantoThemeId("prism"), "prism");
    assert.equal(normalizeCantoThemeId("custom_card"), "simple");
    assert.equal(normalizeCantoThemeId("simple"), "simple");
  });

  it("locks styled themes to native palettes while unlocking full per-module custom colors strictly on `simple`", () => {
    assert.equal(isLightSurface("playbill"), true);
    assert.equal(isLightSurface("pastel"), true);
    assert.equal(isLightSurface("nocturne"), false);
    assert.equal(isLightSurface("prism"), false);
    assert.equal(isLightSurface("transparent", "#ffffff"), false);
    // Styled theme ignores custom bg override and remains native dark
    assert.equal(isLightSurface("nocturne", "#fff7f9", "custom"), false);
    assert.equal(isLightSurface("nocturne", "#fff7f9", "theme_native"), false);
    // Simple theme adapts polarity dynamically from user's chosen bg_color
    assert.equal(isLightSurface("simple", "#ffffff", "custom"), true);
    assert.equal(isLightSurface("simple", "#10141f", "custom"), false);
    assert.ok(computeRelativeLuminance("#ffffff") > 0.99);
    assert.ok(computeRelativeLuminance("#000000") < 0.01);

    // Styled themes always lock to native palette even if caller passes colorMode="custom" or coverPalette
    const lockedNocturne = resolveCoutureColorVars({
      theme: "nocturne",
      colorMode: "custom",
      accentColor: "#22d3ee",
      ornamentHueSync: true,
    });
    assert.equal(lockedNocturne.colorMode, "theme_native");
    assert.equal(lockedNocturne.accent, "#d946ef");
    assert.equal(lockedNocturne.ornamentFilter, "none");

    const lockedMorpho = resolveCoutureColorVars({
      theme: "morpho",
      colorMode: "cover_auto",
      coverPalette: { primary: "#fb923c", secondary: "#fde68a" },
    });
    assert.equal(lockedMorpho.colorMode, "theme_native");
    assert.equal(lockedMorpho.accent, "#c084fc");

    // Simple theme honors user custom accent & secondary colors
    const customSimple = resolveCoutureColorVars({
      theme: "simple",
      colorMode: "custom",
      accentColor: "#22d3ee",
      secondaryColor: "#fb7185",
    });
    assert.equal(customSimple.colorMode, "custom");
    assert.equal(customSimple.accent, "#22d3ee");
    assert.equal(customSimple.secondary, "#fb7185");
    assert.equal(customSimple.ornamentFilter, "none");

    // Contrast auto-guard on dark & light surfaces
    const guardedDark = resolveCantoSurfaceTokens({
      theme: "nocturne",
      colorMode: "custom",
      bgOpacity: 0.9,
      textColor: "#1f1a16",
      mutedColor: "#201810",
    });
    assert.equal(guardedDark.isLight, false);
    assert.ok(computeRelativeLuminance(guardedDark.textPrimary) > 0.8);

    const guardedLight = resolveCantoSurfaceTokens({
      theme: "playbill",
      colorMode: "custom",
      bgOpacity: 0.92,
      textColor: "#ffffff",
    });
    assert.equal(guardedLight.isLight, true);
    assert.equal(guardedLight.textPrimary, "#231914");

    const pastelLight = resolveCantoSurfaceTokens({
      theme: "pastel",
      bgOpacity: 0.92,
    });
    assert.equal(pastelLight.isLight, true);
    assert.equal(pastelLight.textPrimary, "#2e1936");

    // Simple light surface resolves custom text, frame, and card module colors
    const simpleLightBoard = resolveOverlayBoardConfig({
      theme: "simple",
      bg_color: "#f8fafc",
      frame_border_color: "#cbd5e1",
      card_bg_color: "#ffffff",
      card_border_color: "#e2e8f0",
      accent_color: "#2563eb",
      text_color: "#0f172a",
    });
    assert.equal(simpleLightBoard.theme, "simple");
    assert.equal(simpleLightBoard.color_mode, "custom");
    assert.equal(simpleLightBoard.frame_border_color, "#cbd5e1");
    assert.equal(simpleLightBoard.card_bg_color, "#ffffff");
    assert.equal(simpleLightBoard.card_border_color, "#e2e8f0");
    assert.equal(simpleLightBoard.text_color, "#0f172a");

    // Simple danmaku resolves gift_card_bg_color & module colors
    const simpleDanmaku = resolveDanmakuVisualConfig({
      theme: "simple",
      bg_color: "#111622",
      frame_border_color: "#334155",
      card_bg_color: "#1e293b",
      card_border_color: "#475569",
      gift_card_bg_color: "#2e1065",
    });
    assert.equal(simpleDanmaku.theme, "simple");
    assert.equal(simpleDanmaku.color_mode, "custom");
    assert.equal(simpleDanmaku.frame_border_color, "#334155");
    assert.equal(simpleDanmaku.card_bg_color, "#1e293b");
    assert.equal(simpleDanmaku.card_border_color, "#475569");
    assert.equal(simpleDanmaku.gift_card_bg_color, "#2e1065");
  });

  it("losslessly and idempotently migrates legacy Song Board configs", () => {
    const legacyBar = resolveOverlayBoardConfig({
      theme: "bar",
      opacity: 0.84,
      accent_color: "#38bdf8",
    });
    assert.equal(legacyBar.board_layout, "broadcast_bar");
    assert.equal(legacyBar.theme, "astral");
    assert.equal(legacyBar.bg_opacity, 0.84);
    assert.equal(legacyBar.text_opacity, 1.0);
    assert.equal(legacyBar.show_stage_frame, true);
    assert.equal(legacyBar.show_now_playing, true);
    assert.equal(legacyBar.show_cover, true);

    // Idempotent second pass
    const pass2 = resolveOverlayBoardConfig(legacyBar);
    assert.deepEqual(pass2, legacyBar);

    const legacyVinyl = resolveOverlayBoardConfig({ theme: "vinyl", opacity: 0.9 });
    assert.equal(legacyVinyl.board_layout, "turntable_deck");
    assert.equal(legacyVinyl.theme, "velvet_lace");

    const legacyTransparent = resolveOverlayBoardConfig({ theme: "transparent", opacity: 0.9 });
    assert.equal(legacyTransparent.theme, "morpho");
    assert.equal(legacyTransparent.show_stage_frame, false);
    assert.equal(legacyTransparent.bg_opacity, 0);
  });

  it("losslessly and idempotently migrates legacy Danmaku skins to 8 spatial layouts x 8 Couture suites", () => {
    const bubble = resolveDanmakuVisualConfig({ skin: "bubble", overlay_opacity: 0.72 });
    assert.equal(bubble.overlay_layout, "duet_dialog");
    assert.equal(bubble.theme, "morpho");
    assert.equal(bubble.card_bg_opacity, 0.72);
    assert.equal(bubble.text_opacity, 1.0);
    assert.equal(bubble.panel_bg_opacity, 0.36);
    assert.equal(bubble.show_stage_frame, true);
    assert.equal(bubble.frame_opacity, 0.95);
    assert.equal(bubble.show_stage_header, true);
    assert.equal(bubble.show_online_count, true);
    assert.equal(bubble.avatar_mode, "theme");
    assert.equal(bubble.enable_stage_tilt, false);

    // Explicit 0.0 panel_bg_opacity stays 0.0 while keeping independent outer stage frame
    const explicitTransparentBg = resolveDanmakuVisualConfig({
      theme: "morpho",
      panel_bg_opacity: 0,
    });
    assert.equal(explicitTransparentBg.overlay_layout, "signature");
    assert.equal(explicitTransparentBg.panel_bg_opacity, 0);
    assert.equal(explicitTransparentBg.show_stage_frame, true);
    assert.equal(explicitTransparentBg.frame_opacity, 0.95);

    const minimal = resolveDanmakuVisualConfig({ skin: "minimal" });
    assert.equal(minimal.overlay_layout, "floating_stream");
    assert.equal(minimal.theme, "morpho");
    assert.equal(minimal.show_stage_frame, false);
    assert.equal(minimal.panel_bg_opacity, 0);

    const pastel = resolveDanmakuVisualConfig({ skin: "vtuber_pastel" });
    assert.equal(pastel.overlay_layout, "signature");
    assert.equal(pastel.theme, "pastel");

    const compact = resolveDanmakuVisualConfig({ skin: "compact_ticker" });
    assert.equal(compact.overlay_layout, "orbital_compact");
    assert.equal(compact.theme, "astral");

    // Round-trip idempotency
    assert.deepEqual(resolveDanmakuVisualConfig(pastel), pastel);
  });

  it("exposes all 7 active spatial Danmaku layout engines with retired broadcast_ribbon migration", () => {
    assert.equal(DANMAKU_LAYOUT_PRESETS.length, 7);
    assert.deepEqual(
      DANMAKU_LAYOUT_PRESETS.map((p) => p.code),
      ["DM-01", "DM-02", "DM-03", "DM-04", "DM-05", "DM-07", "DM-08"],
    );

    assert.equal(canonicalizeDanmakuLayoutId("card"), "signature");
    assert.equal(canonicalizeDanmakuLayoutId("broadcast_ribbon"), "signature");
    assert.equal(canonicalizeDanmakuLayoutId("bubble"), "duet_dialog");
    assert.equal(canonicalizeDanmakuLayoutId("compact"), "orbital_compact");
    assert.equal(canonicalizeDanmakuLayoutId("stream"), "floating_stream");

    for (const lt of ["spotlight_split", "depth_cascade", "vertical_scroll", "orbital_compact"] as const) {
      const res = resolveDanmakuVisualConfig({ overlay_layout: lt, theme: "sakura" });
      assert.equal(res.overlay_layout, lt);
      assert.equal(res.theme, "sakura");
    }

    const migratedRibbon = resolveDanmakuVisualConfig({
      overlay_layout: "broadcast_ribbon",
      stage_padding_scale: 1.35,
      ceremony_fx_mode: "guard_only",
      animate_bilibili_emots: false,
    });
    assert.equal(migratedRibbon.overlay_layout, "signature");
    assert.equal(migratedRibbon.stage_padding_scale, 1.35);
    assert.equal(migratedRibbon.ceremony_fx_mode, "guard_only");
    assert.equal(migratedRibbon.animate_bilibili_emots, false);

    assert.deepEqual(getDanmakuLayoutMeta("vertical_scroll").recommendedSize, { w: 720, h: 460 });
    assert.equal(isCanonicalDanmakuPresetSize(480, 720), true);
    assert.equal(isCanonicalDanmakuPresetSize(720, 460), true);
    assert.equal(isCanonicalDanmakuPresetSize(960, 240), false);
    assert.equal(isCanonicalDanmakuPresetSize(520, 810), false);
  });
});
