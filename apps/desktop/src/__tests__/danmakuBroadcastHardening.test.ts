import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import proc from "node:process";

import type { ChatFeedItem } from "../types.ts";
import {
  doesTickerMatchEnterMode,
  filterDanmakuFeedItems,
  isSongCommandText,
  mergeActivityBurst,
  selectPriorityBoundedItems,
} from "../components/danmaku/danmakuStreamPolicy.ts";
import {
  computeRelativeLuminance,
  computeSafeTiltTransform,
  resolveCantoSurfaceTokens,
  resolveDanmakuVisualConfig,
} from "../components/theme/cantoThemeSuites.ts";
import { adaptRuntimeSettings } from "../components/danmaku/platform/danmakuPresentationAdapter.ts";
import {
  computeWcagContrast,
  ensureReadableForeground,
  resolveDanmakuThemeKit,
  resolveSpatialItemGeometry,
} from "../components/danmaku/platform/CoutureDanmakuKit.tsx";

const DANMAKU_SRC_DIR = path.resolve(proc.cwd(), "src/components/danmaku");

function walkFiles(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function makeChat(id: string, text: string, guardLevel = 0): ChatFeedItem {
  return {
    id,
    seq: Number(id.replace(/\D/g, "")) || 1,
    room_id: 1001,
    timestamp_ms: 1_700_000_000_000,
    kind: "danmaku",
    text,
    emots: [],
    user: { uid: id, name: `用户${id}`, is_admin: false, guard_level: guardLevel },
  };
}

function makeSc(id: string, message: string): ChatFeedItem {
  return {
    id,
    seq: 100,
    room_id: 1001,
    timestamp_ms: 1_700_000_000_000,
    kind: "super_chat",
    sc_id: 9001,
    message,
    price_cny: 100,
    duration_secs: 300,
    start_time_ms: 1_700_000_000_000,
    end_time_ms: 1_700_000_300_000,
    money: {
      confirmed_spend_milli_cny: 100_000,
      free_coin: 0,
      currency_status: "paid",
      confidence: "verified",
    },
    user: { uid: "sc1", name: "点歌老板", is_admin: false, guard_level: 1 },
  };
}

function makeGift(id: string, milliCny: number | null, free = false): ChatFeedItem {
  return {
    id,
    seq: 101,
    room_id: 1001,
    timestamp_ms: 1_700_000_000_000,
    kind: "gift",
    gift_id: 1,
    gift_name: free ? "辣条" : "小花花",
    action: "投喂",
    num: 1,
    money: free
      ? { free_coin: 100, currency_status: "free", confidence: "verified" }
      : {
          confirmed_spend_milli_cny: milliCny ?? undefined,
          free_coin: 0,
          currency_status: "paid",
          confidence: "verified",
        },
    user: { uid: "g1", name: "投喂观众", is_admin: false, guard_level: 0 },
  };
}

function makeEnter(id: string, name: string, guardLevel = 0): ChatFeedItem {
  return {
    id,
    seq: 102,
    room_id: 1001,
    timestamp_ms: 1_700_000_000_000,
    kind: "interact",
    action: "enter",
    user: { uid: id, name, is_admin: false, guard_level: guardLevel },
  };
}

describe("Phase B Danmaku Broadcast Hardening", () => {
  it("reactively filters song commands, min gift spend, and 4 enter_mode tiers", () => {
    assert.equal(isSongCommandText("点歌 夜に駆ける"), true);
    assert.equal(isSongCommandText("点歌：晴天"), true);
    assert.equal(isSongCommandText("点歌:晴天"), true);
    assert.equal(isSongCommandText("点w歌 晴天"), true);
    assert.equal(isSongCommandText("取消点歌"), true);
    assert.equal(isSongCommandText("音量 80"), true);
    assert.equal(isSongCommandText("升2调"), true);
    assert.equal(isSongCommandText("变调 +2"), true);
    assert.equal(isSongCommandText("我想点一首夜に駆ける可以吗"), false);
    // Ordinary #1 / #666 viewer messages MUST NEVER be swallowed by hide_song_commands!
    assert.equal(isSongCommandText("#1 冲冲冲"), false);
    assert.equal(isSongCommandText("#666"), false);

    const items: ChatFeedItem[] = [
      makeChat("c1", "主播唱得太棒了！"),
      makeChat("c2", "点歌 夜に駆ける"),
      makeGift("g-free", null, true),
      makeGift("g-small", 1_000, false),
      makeGift("g-big", 50_000, false),
      makeEnter("e-normal", "路人甲", 0),
      makeEnter("e-guard", "星海舰长", 3),
    ];

    const baseCfg = resolveDanmakuVisualConfig({
      hide_song_commands: true,
      show_free_gifts: false,
      min_gift_milli_cny: 10_000,
      enter_mode: "guard_only",
    });

    const filtered = filterDanmakuFeedItems(items, baseCfg);
    assert.deepEqual(
      filtered.map((x) => x.id),
      ["c1", "g-big", "e-guard"],
    );

    const allEnter = filterDanmakuFeedItems(
      items,
      resolveDanmakuVisualConfig({ ...baseCfg, enter_mode: "all", hide_song_commands: false }),
    );
    assert.ok(allEnter.some((x) => x.id === "e-normal"));
    assert.ok(allEnter.some((x) => x.id === "c2"));
  });

  it("protects paid monuments from being evicted by chat floods (V2.3 priority window)", () => {
    const items: ChatFeedItem[] = [
      makeSc("sc-early", "这首超级长的留言绝对不能被刷屏挤出视野"),
      makeGift("gift-early", 50_000, false),
    ];
    for (let i = 1; i <= 40; i++) {
      items.push(makeChat(`chat-${i}`, `刷屏弹幕 #${i}`));
    }

    const bounded = selectPriorityBoundedItems(items, 12);
    assert.equal(bounded.length, 12);
    assert.equal(bounded[0].id, "sc-early");
    assert.equal(bounded[1].id, "gift-early");
    assert.equal(bounded[bounded.length - 1].id, "chat-40");
  });

  it("enforces enter_mode and 4s burst aggregation for welcome ticker pills", () => {
    const e1 = makeEnter("e1", "观众甲", 0);
    const e2 = makeEnter("e2", "观众乙", 0);
    const eGuard = makeEnter("e3", "总督大人", 1);

    assert.equal(doesTickerMatchEnterMode(e1, "off"), false);
    assert.equal(doesTickerMatchEnterMode(e1, "guard_only"), false);
    assert.equal(doesTickerMatchEnterMode(eGuard, "guard_only"), true);
    assert.equal(doesTickerMatchEnterMode(e1, "ticker"), true);

    const b1 = mergeActivityBurst(null, e1, 10_000, 4000);
    assert.equal(b1?.latestText, "观众甲 进入了直播间");
    assert.equal(b1?.count, 1);

    const b2 = mergeActivityBurst(b1, e2, 12_500, 4000);
    assert.equal(b2?.count, 2);
    assert.equal(b2?.latestText, "观众乙 等 2 人进入了直播间");

    // Outside 4s window resets burst count cleanly
    const b3 = mergeActivityBurst(b2, eGuard, 15_000, 4000);
    assert.equal(b3?.count, 1);
    assert.equal(b3?.latestText, "总督大人 进入了直播间");
  });

  it("forwards all Phase B Couture parity controls through adaptRuntimeSettings", () => {
    const resolved = resolveDanmakuVisualConfig({
      theme: "morpho",
      show_ornaments: false,
      ornament_scale: 1.25,
      ambient_motion_enabled: false,
      ornament_hue_sync: true,
      avatar_mode: "always",
      show_online_count: false,
      status_font_scale: 1.35,
      enable_stage_tilt: true,
    });
    const rt = adaptRuntimeSettings(resolved, false, false);
    assert.equal(rt.showOrnaments, false);
    assert.equal(rt.ornamentScale, 1.25);
    assert.equal(rt.ambientMotionEnabled, false);
    assert.equal(rt.ornamentHueSync, true);
    assert.equal(rt.avatarMode, "always");
    assert.equal(rt.showOnlineCount, false);
    assert.equal(rt.statusFontScale, 1.35);
    assert.equal(rt.enableStageTilt, true);
  });

  it("STATIC GUARD: zero text-overflow ellipsis, line-clamp, or Tailwind truncate in Danmaku renderers", () => {
    const files = walkFiles(DANMAKU_SRC_DIR, [".ts", ".tsx", ".css"]);
    assert.ok(files.length >= 20, `expected >= 20 danmaku files, found ${files.length}`);

    const violations: string[] = [];
    const patterns: Array<{ label: string; regex: RegExp }> = [
      { label: "CSS text-overflow: ellipsis", regex: /text-overflow\s*:\s*ellipsis/i },
      { label: "JS textOverflow ellipsis", regex: /textOverflow\s*:\s*["']ellipsis["']/ },
      { label: "CSS -webkit-line-clamp", regex: /-webkit-line-clamp/i },
      { label: "Tailwind line-clamp-*", regex: /\bline-clamp-\d+\b/ },
      { label: "Tailwind truncate class", regex: /className=(?:\{`[^`]*|["'][^"']*)\btruncate\b/ },
    ];

    for (const file of files) {
      const rel = path.relative(DANMAKU_SRC_DIR, file);
      // Exclude pure UI control panel widgets if any exist; all files inside components/danmaku are display renderers
      const content: string = fs.readFileSync(file, "utf8");
      const lines: string[] = content.split(/\r?\n/);
      lines.forEach((line: string, idx: number) => {
        for (const pat of patterns) {
          if (pat.regex.test(line)) {
            violations.push(`${rel}:${idx + 1} [${pat.label}] -> ${line.trim()}`);
          }
        }
      });
    }

    assert.deepEqual(
      violations,
      [],
      `Found prohibited text truncation in Danmaku renderers:\n${violations.join("\n")}`,
    );
  });

  it("computes aspect-safe tilt transforms that stay strictly inscribed across portrait, handscroll, and ribbon", () => {
    assert.equal(computeSafeTiltTransform(0, 960, 240), undefined);
    assert.equal(computeSafeTiltTransform(0.02, 480, 720), undefined);

    for (const [w, h] of [
      [480, 720],
      [720, 460],
      [960, 240],
    ] as const) {
      for (const deg of [-6, -2.5, -1.25, 1.5, 4.5, 6]) {
        const tf = computeSafeTiltTransform(deg, w, h);
        assert.ok(tf, `expected non-empty transform for ${deg}deg on ${w}x${h}`);
        const m = tf!.match(/rotate\((-?[\d.]+)deg\) scale\(([\d.]+)\)/);
        assert.ok(m, `unexpected transform syntax: ${tf}`);
        const rotRad = (Math.abs(Number(m![1])) * Math.PI) / 180;
        const sc = Number(m![2]);
        const bboxW = (w * Math.cos(rotRad) + h * Math.sin(rotRad)) * sc;
        const bboxH = (w * Math.sin(rotRad) + h * Math.cos(rotRad)) * sc;
        assert.ok(bboxW <= w - 1, `rotated width ${bboxW} exceeds ${w} at ${deg}deg`);
        assert.ok(bboxH <= h - 1, `rotated height ${bboxH} exceeds ${h} at ${deg}deg`);
      }
    }
  });

  it("guarantees WCAG >= 4.5:1 foreground contrast and zero dark monument boxes on Playbill & Pastel light suites", () => {
    // Even if custom mode injects pale lavender/white colors onto light themes, text stays readable!
    const safeLight = ensureReadableForeground("#e9d5ff", true, "#8c1d3d");
    assert.ok(
      computeWcagContrast(computeRelativeLuminance(safeLight), 0.89) >= 4.5,
      `expected WCAG >= 4.5:1 for ${safeLight} on light surface`,
    );

    for (const lightTheme of ["playbill", "pastel"] as const) {
      const cfg = resolveDanmakuVisualConfig({
        theme: lightTheme,
        color_mode: "custom",
        accent_color: "#f5d0fe",
        accent_secondary_color: "#e9d5ff",
        text_color: "#ffffff",
        card_bg_opacity: 0.9,
        panel_bg_opacity: 0.8,
      });
      const tokens = resolveCantoSurfaceTokens({
        theme: cfg.theme,
        accentColor: cfg.accent_color,
        secondaryColor: cfg.accent_secondary_color,
        textColor: cfg.text_color,
        bgOpacity: 0.9,
        colorMode: cfg.color_mode,
      });
      const kit = resolveDanmakuThemeKit(cfg, tokens);

      assert.equal(kit.isLight, true);
      assert.ok(kit.motifAsset && kit.scAsset && kit.guardAsset && kit.giftAsset, `${lightTheme} must wire all 4 @2x assets`);
      assert.ok(
        !kit.monumentBg.includes("rgba(12, 10, 26") && !kit.monumentBg.includes("rgba(14, 10, 28"),
        `${lightTheme} monumentBg must never use dark obsidian fill`,
      );
      for (const [label, hex] of [
        ["textPrimary", kit.textPrimary],
        ["textAccent", kit.textAccent],
        ["textSecondary", kit.textSecondary],
        ["textGold", kit.textGold],
        ["monumentText", kit.monumentText],
      ] as const) {
        const cr = computeWcagContrast(computeRelativeLuminance(hex), 0.89);
        assert.ok(
          cr >= 4.5,
          `${lightTheme}.${label} (${hex}) contrast ${cr.toFixed(2)} < 4.5 on light surface`,
        );
      }
    }
  });

  it("resolves unified bubble width and horizontal alignment geometry for DM-02..DM-08", () => {
    const customRight = resolveDanmakuVisualConfig({
      bubble_width_mode: "custom",
      bubble_width_pct: 72,
      message_align: "right",
    });
    const g1 = resolveSpatialItemGeometry(customRight);
    assert.equal(g1.width, "72%");
    assert.equal(g1.alignSelf, "flex-end");
    assert.equal(g1.isRight, true);

    const fitCenter = resolveDanmakuVisualConfig({
      bubble_width_mode: "fit",
      bubble_width_pct: 84,
      message_align: "center",
    });
    const g2 = resolveSpatialItemGeometry(fitCenter);
    assert.equal(g2.width, "fit-content");
    assert.equal(g2.maxWidth, "84%");
    assert.equal(g2.alignSelf, "center");
    assert.equal(g2.isCenter, true);
  });
});
