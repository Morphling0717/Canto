#!/usr/bin/env node
/**
 * Extracts the matching `## v<version>` section from `docs/DEVLOG.md` and composes
 * a clean, human-readable GitHub Release body (eliminating stale hardcoded notes in release.yml).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = { version: "", outPath: "" };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--version" && argv[i + 1]) out.version = argv[++i].trim();
    else if (argv[i] === "--out" && argv[i + 1]) out.outPath = argv[++i].trim();
  }
  if (!out.version) {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "apps/desktop/package.json"), "utf8"),
    );
    out.version = String(pkg.version || "").trim();
  }
  return out;
}

const { version, outPath } = parseArgs(process.argv);
if (!version) {
  console.error("[release-notes] Could not determine version.");
  process.exit(1);
}

const devlogPath = path.join(repoRoot, "docs/DEVLOG.md");
let extractedSection = "";
if (fs.existsSync(devlogPath)) {
  const devlog = fs.readFileSync(devlogPath, "utf8").replace(/\r\n/g, "\n");
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const headerRe = new RegExp(`^##\\s+v${escaped}(?:\\b|（|\\().*$`, "m");
  const match = headerRe.exec(devlog);
  if (match && match.index !== undefined) {
    const start = match.index + match[0].length;
    const rest = devlog.slice(start);
    const nextIdx = rest.search(/\n##\s+v\d+\.\d+\.\d+/);
    extractedSection = (nextIdx >= 0 ? rest.slice(0, nextIdx) : rest)
      .replace(/\n---\s*$/, "")
      .trim();
  }
}

const body = [
  `## 歌匣 · Canto v${version}`,
  "",
  "**歌匣 · Canto** 是一款面向 B 站主播、唱见与虚拟主播打造的**剧场式直播自动点歌、点专辑、点视频与文字 PV 舞台工作台**，原生 Rust + Tauri v2 驱动，安装包小巧，双击即用。",
  "",
  "> [!TIP]",
  `> - **直接下载安装**：下方提供 \`Canto_${version}_x64-setup.exe\` 与简体中文 \`.msi\` 两种 64 位安装包，任选其一即可。`,
  "> - **无损覆盖升级**：已安装旧版本的主播可直接点击软件右上角「检查更新」或运行安装包覆盖升级，歌单、点歌规则、黑名单、OBS/Spout2 排版与登录态均 **100% 完整保留**。",
  "",
  extractedSection ||
    `完整变更记录请查看仓库内的 [docs/DEVLOG.md](https://github.com/Morphling0717/Canto/blob/v${version}/docs/DEVLOG.md)。`,
  "",
  "---",
  "",
  "本项目基于 **GNU AGPL-3.0** 开源；18 套内置文字 PV 特效字幕移植并适配自开源项目 [Folia](https://github.com/chthollyphile/folia-major)。遇到问题欢迎通过「规则 → 系统 → 一键导出脱敏诊断包」附带日志前往 [Issues](https://github.com/Morphling0717/Canto/issues) 反馈！",
  "",
].join("\n");

if (outPath) {
  const absOut = path.resolve(repoRoot, outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, body, "utf8");
  console.log(
    `[release-notes] Wrote ${body.length} chars for v${version} (${extractedSection ? "matched DEVLOG.md" : "fallback template"}) -> ${absOut}`,
  );
} else {
  process.stdout.write(body);
}
