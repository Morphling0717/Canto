import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import proc from "node:process";
import {
  buildTextShadowCss,
  resolveCantoSurfaceTokens,
  resolveDanmakuVisualConfig,
  resolveOverlayBoardConfig,
} from "../components/theme/cantoThemeSuites";
import { resolveDanmakuThemeKit } from "../components/danmaku/platform/CoutureDanmakuKit";

function collectDir(dir: string, exts: readonly string[], out: string[]): void {
  let entries: ReturnType<typeof fs.readdirSync>;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDir(full, exts, out);
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
}

describe("Component controls full-range effectiveness regression guards", () => {
  const desktopDir = proc.cwd();
  const srcDir = path.join(desktopDir, "src");

  it("never caps Song Board marquee font size below 36px across any theme or layout", () => {
    const boardFiles: string[] = [];
    collectDir(path.join(srcDir, "components", "boards"), [".ts", ".tsx"], boardFiles);

    const violations: string[] = [];
    const capRe = /maxFontSizePx\s*=\s*\{?\s*(\d+(?:\.\d+)?)\s*\}?/g;
    for (const file of boardFiles) {
      const content = fs.readFileSync(file, "utf8");
      let m: RegExpExecArray | null;
      while ((m = capRe.exec(content)) !== null) {
        const cap = Number(m[1]);
        if (Number.isFinite(cap) && cap < 36) {
          violations.push(`${path.relative(desktopDir, file)}: maxFontSizePx=${cap}`);
        }
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found marquee maxFontSizePx caps below UI slider max (36px):\n${violations.join("\n")}`,
    );
  });

  it("never silently caps or hardcodes Danmaku avatar size across DM-01 themes or DM-02..DM-08 engines", () => {
    const dmFiles: string[] = [
      path.join(srcDir, "components", "danmaku", "platform", "CoutureDanmakuKit.tsx"),
    ];
    collectDir(path.join(srcDir, "components", "danmaku", "platform", "themes"), [".tsx"], dmFiles);
    collectDir(path.join(srcDir, "components", "danmaku", "layouts"), [".tsx"], dmFiles);

    const violations: string[] = [];
    const cappedAvatarRe = /sizePx=\{\s*(?:Math\.(?:min|max)\([^}]*(?:avatarSizePx|avatar_size)|\d+\s*)\}/g;

    for (const file of dmFiles) {
      const content = fs.readFileSync(file, "utf8");
      let m: RegExpExecArray | null;
      while ((m = cappedAvatarRe.exec(content)) !== null) {
        violations.push(`${path.relative(desktopDir, file)}: ${m[0]}`);
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found capped or hardcoded Avatar sizePx in Danmaku renderers:\n${violations.join("\n")}`,
    );
  });

  it("wires card padding, card opacity, name scale, gift scale, and ornament scale in all 8 bespoke DM-01 theme stylesheets", () => {
    const themesDir = path.join(srcDir, "components", "danmaku", "platform", "themes");
    const themeCssFiles = [
      "nocturne/nocturne.css",
      "morpho/morpho.css",
      "velvet_lace/velvetLace.css",
      "astral/astral.css",
      "sakura/sakura.css",
      "cyber/cyber.css",
      "playbill/playbill.css",
      "pastel/pastel.css",
    ];
    const requiredVars = [
      "--canto-card-padding",
      "--canto-card-opacity",
      "--canto-name-scale",
      "--canto-gift-scale",
      "--couture-ornament-scale",
    ];

    const missing: string[] = [];
    for (const rel of themeCssFiles) {
      const full = path.join(themesDir, rel);
      const css = fs.readFileSync(full, "utf8");
      for (const v of requiredVars) {
        if (!css.includes(v)) {
          missing.push(`${rel} missing ${v}`);
        }
      }
    }

    assert.deepEqual(
      missing,
      [],
      `Missing CSS variable wiring in DM-01 theme stylesheets:\n${missing.join("\n")}`,
    );
  });

  it("contains no duplicate animate_bilibili_emots toggle in DanmakuGradingBank", () => {
    const bankPath = path.join(srcDir, "components", "darkroom", "DanmakuGradingBank.tsx");
    const content = fs.readFileSync(bankPath, "utf8");
    const matches = content.match(/onUpdateDanmaku\(\{\s*animate_bilibili_emots\s*:/g) ?? [];
    assert.equal(
      matches.length,
      1,
      `Expected exactly 1 animate_bilibili_emots toggle handler, found ${matches.length}`,
    );
  });

  it("scales clamp() min/max font bounds proportionally by lyricsFontScale in Folia visualizers and wires Monet", () => {
    const visDir = path.join(srcDir, "folia-effect", "vendor", "components", "visualizer");
    const clampVisFiles = [
      "hanabi/VisualizerHanabi.tsx",
      "lumiere/VisualizerLumiere.tsx",
      "machi/VisualizerMachi.tsx",
      "metaphor/VisualizerMetaphor.tsx",
      "nebbia/VisualizerNebbia.tsx",
      "sonnet/VisualizerSonnet.tsx",
      "tempera/VisualizerTempera.tsx",
    ];

    const violations: string[] = [];
    for (const rel of clampVisFiles) {
      const content = fs.readFileSync(path.join(visDir, rel), "utf8");
      if (/clamp\(\s*\d+(?:\.\d+)?rem\s*,/.test(content)) {
        violations.push(`${rel} has unscaled clamp(Nrem, ...)`);
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found unscaled clamp() rem bounds in Folia visualizers:\n${violations.join("\n")}`,
    );

    const monet = fs.readFileSync(path.join(visDir, "monet/VisualizerMonet.tsx"), "utf8");
    assert.match(monet, /lyricsFontScale/, "VisualizerMonet must honor props.lyricsFontScale");
  });

  it("keeps Rust config.rs sanitize() bounds aligned with UI slider ranges", () => {
    const configRsPath = path.resolve(desktopDir, "..", "..", "crates", "firefly-core", "src", "config.rs");
    const rs = fs.readFileSync(configRsPath, "utf8");

    assert.match(rs, /impl\s+VideoWidgetConfig[\s\S]*fn\s+sanitize/);
    assert.match(rs, /impl\s+SpectrumWidgetConfig[\s\S]*fn\s+sanitize/);
    assert.match(rs, /self\.video\.sanitize\(\)/);
    assert.match(rs, /self\.spectrum\.sanitize\(\)/);
    assert.match(rs, /self\.cover_scale\s*=\s*clamp_f32\(self\.cover_scale,\s*0\.6,\s*1\.5/);
    assert.match(rs, /self\.sub_font_scale\s*=\s*clamp_f32\([\s\S]{0,60}0\.55,\s*1\.5/);
    assert.match(rs, /self\.desktop_opacity\s*=\s*clamp_f32\(self\.desktop_opacity,\s*0\.15,\s*1\.0/);
  });

  it("produces honest zero/full-range values in shared token and theme resolvers", () => {
    // 1. Cover scale honors 0.6..1.5 without silent 0.7..1.4 clamp
    const boardMin = resolveOverlayBoardConfig({ cover_scale: 0.6 });
    const boardMax = resolveOverlayBoardConfig({ cover_scale: 1.5 });
    assert.equal(boardMin.cover_scale, 0.6);
    assert.equal(boardMax.cover_scale, 1.5);

    // 2. Transparent surface no longer forces fake stroke floor when user sets stroke_width = 0
    const tokensTransparent = resolveCantoSurfaceTokens({
      theme: "nocturne",
      bgOpacity: 0,
      cardBgOpacity: 0,
      strokeWidth: 0,
      textShadowStrength: 0,
    });
    assert.equal(tokensTransparent.textStrokeCss, undefined);
    assert.equal(tokensTransparent.textShadowCss, "none");
    assert.equal(tokensTransparent.innerCardBg, "transparent");
    assert.equal(tokensTransparent.innerCardBorder, "transparent");

    // 3. Text shadow stays monotonic from 0 -> 0.75 -> 1.5 (and honors 0 = none)
    assert.equal(buildTextShadowCss(0, "#000000", 0, false, true), "none");
    const sMid = buildTextShadowCss(0, "#000000", 0.75, false, false);
    const sMax = buildTextShadowCss(0, "#000000", 1.5, false, false);
    assert.notEqual(sMid, "none");
    assert.notEqual(sMax, sMid);

    // 4. Danmaku spatial theme kit honors card_bg_opacity = 0% cleanly (no 0.18 floor!)
    for (const theme of ["nocturne", "playbill", "pastel", "simple"] as const) {
      const dmCfg = resolveDanmakuVisualConfig({ theme, card_bg_opacity: 0 });
      assert.equal(dmCfg.card_bg_opacity, 0);
      const kit = resolveDanmakuThemeKit(dmCfg, tokensTransparent);
      assert.equal(kit.monumentBg, "transparent", `${theme} monumentBg should be transparent at 0%`);
      assert.equal(kit.heroCardBg, "transparent", `${theme} heroCardBg should be transparent at 0%`);
    }
  });
});
