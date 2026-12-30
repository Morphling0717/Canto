import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import proc from "node:process";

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

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

describe("Zero-truncation & clean-copy regression guardrails", () => {
  const desktopDir = proc.cwd();
  const srcDir = path.join(desktopDir, "src");

  it("enforces zero truncate / ellipsis / line-clamp across all live overlay & desktop floating renderers", () => {
    const liveDirs = [
      path.join(srcDir, "components", "boards"),
      path.join(srcDir, "components", "danmaku"),
      path.join(srcDir, "components", "lyrics"),
      path.join(srcDir, "components", "teleprompter"),
      path.join(srcDir, "folia-effect"),
      path.resolve(desktopDir, "..", "..", "theme-packs", "examples"),
    ];
    const liveFiles = [
      path.join(srcDir, "components", "LyricStage.tsx"),
      path.join(srcDir, "components", "ObsOverlayView.tsx"),
      path.join(srcDir, "desktop-lyrics-main.tsx"),
      path.join(srcDir, "desktop-danmaku-main.tsx"),
    ];

    const files: string[] = [...liveFiles];
    for (const dir of liveDirs) {
      collectDir(dir, [".ts", ".tsx", ".css"], files);
    }

    const violations: string[] = [];
    const forbidden = /\btruncate\b|text-overflow\s*:\s*ellipsis|line-clamp-\d+/;

    for (const file of files) {
      const normalized = file.replace(/\\/g, "/");
      // Desktop control-panel modal (not a live broadcast overlay)
      if (normalized.endsWith("/components/lyrics/LyricPickerPopover.tsx")) continue;
      if (normalized.includes(".test.")) continue;

      const raw = fs.readFileSync(file, "utf8");
      const cleaned = stripComments(raw);
      const lines = cleaned.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (forbidden.test(line)) {
          violations.push(`${path.relative(desktopDir, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    assert.deepEqual(
      violations,
      [],
      `Found forbidden text truncation in live renderers:\n${violations.join("\n")}`,
    );
  });

  it("enforces zero '高定' marketing copy across all non-test frontend source files", () => {
    const files: string[] = [];
    collectDir(srcDir, [".ts", ".tsx", ".css"], files);

    const hits: string[] = [];
    for (const file of files) {
      if (file.includes(".test.")) continue;
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes("高定")) {
          hits.push(`${path.relative(desktopDir, file)}:${idx + 1}: ${line.trim()}`);
        }
      });
    }

    assert.deepEqual(
      hits,
      [],
      `Found leftover '高定' copy in frontend source:\n${hits.join("\n")}`,
    );
  });

  it("enforces zero coined metaphors, chuuni jargon, or debug labels across all non-test frontend source files", () => {
    const bannedTerms = [
      "盒匣",
      "曲目册",
      "空册",
      "灌录",
      "条匣",
      "叠翻匣",
      "声匣弧轨",
      "剧场主景",
      "放映室",
      "调色台",
      "导播舱",
      "导播机柜",
      "散景指挥舱",
      "短波调谐",
      "播控策略闸",
      "声景提词",
      "萤幕点歌台",
      "T15 安全保护",
      "SkipOnReach",
      "溢丢",
      "即将演艺",
      "待播数据栈",
      "待播数据包",
      "静候第一束追光",
    ] as const;

    const files: string[] = [];
    collectDir(srcDir, [".ts", ".tsx"], files);

    const hits: string[] = [];
    for (const file of files) {
      if (file.includes(".test.")) continue;
      // Ignore third-party Folia vendor directory
      const normalized = file.replace(/\\/g, "/");
      if (normalized.includes("/folia-effect/vendor/")) continue;

      const cleaned = stripComments(fs.readFileSync(file, "utf8"));
      const lines = cleaned.split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const term of bannedTerms) {
          if (line.includes(term)) {
            hits.push(`${path.relative(desktopDir, file)}:${idx + 1} [${term}]: ${line.trim()}`);
          }
        }
      });
    }

    assert.deepEqual(
      hits,
      [],
      `Found banned coined/obscure UI copy in frontend source:\n${hits.join("\n")}`,
    );
  });
});
