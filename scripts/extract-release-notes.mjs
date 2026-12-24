#!/usr/bin/env node
/**
 * Extracts the matching `## v<version>` section from user-facing `docs/RELEASE_NOTES.md`
 * and outputs:
 *   1. Clean Markdown for GitHub Releases (`--out <path>` or stdout)
 *   2. Optional clean plain-text notes for the in-app updater popup (`--plain-out <path>`),
 *      stripped of raw Markdown syntax and kept comfortably under the 2400-char manifest cap.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = { version: "", outPath: "", plainOutPath: "", strict: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--version" && argv[i + 1]) out.version = argv[++i].trim();
    else if (argv[i] === "--out" && argv[i + 1]) out.outPath = argv[++i].trim();
    else if (argv[i] === "--plain-out" && argv[i + 1]) out.plainOutPath = argv[++i].trim();
    else if (argv[i] === "--strict") out.strict = true;
  }
  if (!out.version) {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "apps/desktop/package.json"), "utf8"),
    );
    out.version = String(pkg.version || "").trim();
  }
  out.version = out.version.replace(/^[vV]/, "");
  return out;
}

function extractVersionSection(filePath, version) {
  if (!fs.existsSync(filePath)) return "";
  const content = fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headerRe = new RegExp(`^##\\s+v${escaped}(?:\\b|（|\\().*$`, "m");
  const match = headerRe.exec(content);
  if (!match || match.index === undefined) return "";
  const start = match.index + match[0].length;
  const rest = content.slice(start);
  const nextIdx = rest.search(/\n##\s+v\d+\.\d+\.\d+/);
  return (nextIdx >= 0 ? rest.slice(0, nextIdx) : rest)
    .replace(/\n---\s*$/, "")
    .trim();
}

function markdownToPlainUpdaterText(md) {
  return md
    .split("\n")
    .map((line) => {
      let s = line.trimEnd();
      if (/^#{1,6}\s+/.test(s)) {
        s = "【" + s.replace(/^#{1,6}\s+/, "").trim() + "】";
      } else if (/^-\s+/.test(s)) {
        s = "• " + s.replace(/^-\s+/, "");
      } else if (/^\s{2,}-\s+/.test(s)) {
        s = "  - " + s.replace(/^\s+-\s+/, "");
      }
      // Strip inline Markdown bold/code/links cleanly for plain-text popup display
      s = s
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1");
      return s;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const { version, outPath, plainOutPath, strict } = parseArgs(process.argv);
if (!version) {
  console.error("[release-notes] Could not determine version.");
  process.exit(1);
}

const releaseNotesPath = path.join(repoRoot, "docs/RELEASE_NOTES.md");
const extractedSection = extractVersionSection(releaseNotesPath, version);

if (strict && !extractedSection) {
  console.error(
    `[release-notes] Missing user-facing "## v${version}" section in docs/RELEASE_NOTES.md`,
  );
  process.exit(1);
}

const isPre = version.includes("-");
const downloadTip = isPre
  ? `> - **Beta 抢先体验版**：下方提供 64 位安装程序 \`Canto_${version}_x64-setup.exe\`（已标记为预发布，不会覆盖正式版自动更新通道，想回退可随时覆盖装回正式版）。`
  : `> - **直接下载安装**：下方提供 \`Canto_${version}_x64-setup.exe\` 与简体中文 \`.msi\` 两种 64 位安装包，任选其一即可。`;

const body = [
  `## 歌匣 · Canto v${version}`,
  "",
  "**歌匣 · Canto** 是一款面向 B 站与抖音双平台主播、唱见与虚拟主播打造的**剧场式直播自动点歌、点专辑、点视频、透明弹幕姬与文字 PV 舞台工作台**，安装包小巧，无需额外安装运行环境，双击即可开播。",
  "",
  "> [!TIP]",
  downloadTip,
  "> - **无损覆盖升级**：已安装旧版本的主播可直接运行安装包覆盖升级，歌单、点歌规则、黑名单、OBS/Spout2 排版与登录态均 **100% 完整保留**。",
  "",
  extractedSection ||
    `本次更新带来多项稳定性与体验优化，详细说明请查看 [更新日志](https://github.com/Morphling0717/Canto/blob/v${version}/docs/RELEASE_NOTES.md)。`,
  "",
  "---",
  "",
  `本项目基于 **GNU AGPL-3.0** 开源；18 套内置文字 PV 特效字幕移植并适配自开源项目 [Folia](https://github.com/chthollyphile/folia-major)。遇到问题可在软件「06 规则 → 系统引擎」里点击「一键导出脱敏诊断包」后前往 [Issues](https://github.com/Morphling0717/Canto/issues) 反馈；开发者可查看 [技术开发日志 (DEVLOG.md)](https://github.com/Morphling0717/Canto/blob/v${version}/docs/DEVLOG.md)。`,
  "",
].join("\n");

const plainBody = extractedSection
  ? `歌匣 · Canto v${version} 更新内容\n\n${markdownToPlainUpdaterText(extractedSection)}\n\n提示：升级会自动保留你的歌单、点歌规则、排版与登录状态。`
  : `歌匣 · Canto v${version} 已发布，带来多项稳定性与体验优化。升级会自动保留你的歌单、点歌规则、排版与登录状态。`;

if (plainBody.length > 2350) {
  console.warn(
    `[release-notes] Warning: plain updater notes are ${plainBody.length} chars (manifest cap is 2400 chars). Consider keeping docs/RELEASE_NOTES.md concise.`,
  );
}

if (outPath) {
  const absOut = path.resolve(repoRoot, outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, body, "utf8");
  console.log(
    `[release-notes] Wrote Markdown (${body.length} chars) for v${version} (${extractedSection ? "matched docs/RELEASE_NOTES.md" : "fallback template"}) -> ${absOut}`,
  );
}

if (plainOutPath) {
  const absPlain = path.resolve(repoRoot, plainOutPath);
  fs.mkdirSync(path.dirname(absPlain), { recursive: true });
  fs.writeFileSync(absPlain, plainBody + "\n", "utf8");
  console.log(
    `[release-notes] Wrote plain updater notes (${plainBody.length} chars) for v${version} -> ${absPlain}`,
  );
}

if (!outPath && !plainOutPath) {
  process.stdout.write(body);
}
