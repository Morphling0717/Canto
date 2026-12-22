#!/usr/bin/env node
/**
 * V2.2 Phase 4A Post-Build Bundle Budget & Media-Leak Verification Gate.
 *
 * Checks every hard Phase 4A threshold against `apps/desktop/dist/`:
 * 1. `vendor-react` <= 230 KB raw & <= 72 KB gzip (pure React 19 client only, down from ~453 KB),
 *    with ZERO `renderToStaticMarkup` / `renderToString` SSR leaks.
 * 2. `index.html` initial static JS closure <= 550 KB raw (>= 60% drop from 1,490.3 KB),
 *    and ZERO `StageCompositeView` / `LyricStage` symbols in initial preload chunks.
 * 3. `desktop-lyrics.html` initial static JS closure <= 350 KB raw (decoupled from LyricStage).
 * 4. `remote.html` initial static JS closure <= 380 KB raw (decoupled from ShortwaveSourceTuner).
 * 5. `DIST_MEDIA_LEAK_COUNT = 0` (no tutorial media or video/webp/jpg assets leaked into `dist/`).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.resolve(repoRoot, "apps/desktop/dist");
const assetsDir = path.join(distDir, "assets");

if (!fs.existsSync(assetsDir)) {
  console.error(`[bundle-gate] dist/assets not found: ${assetsDir}`);
  process.exit(1);
}

function extractHtmlJsAssets(htmlPath) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const refs = new Set();
  for (const m of html.matchAll(/(?:src|href)=["']\/?(assets\/[^"']+\.js)["']/g)) {
    refs.add(m[1]);
  }
  return [...refs];
}

function collectStaticJsClosure(initialRelAssets) {
  const visited = new Set();
  const queue = [...initialRelAssets];
  while (queue.length) {
    const rel = queue.shift();
    if (visited.has(rel)) continue;
    visited.add(rel);
    const full = path.join(distDir, rel);
    if (!fs.existsSync(full)) continue;
    const code = fs.readFileSync(full, "utf8");
    for (const m of code.matchAll(/(?:from|import)\s*["'](\.\/[^"']+\.js)["']/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
      if (!visited.has(target)) queue.push(target);
    }
  }
  return [...visited];
}

function measureClosure(relAssets) {
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const rel of relAssets) {
    const full = path.join(distDir, rel);
    if (!fs.existsSync(full)) continue;
    const buf = fs.readFileSync(full);
    rawBytes += buf.length;
    gzipBytes += zlib.gzipSync(buf, { level: 9 }).length;
  }
  return { rawBytes, gzipBytes };
}

function fmtKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

let failed = false;

// 1. Check `vendor-react` size & zero `renderToStaticMarkup` across ALL dist JS files
const allJsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
let ssrLeakHits = 0;
let vendorReactFile = null;
for (const file of allJsFiles) {
  const full = path.join(assetsDir, file);
  const text = fs.readFileSync(full, "utf8");
  if (text.includes("renderToStaticMarkup") || text.includes("renderToString")) {
    console.error(`[bundle-gate] FAIL SSR leak: react-dom/server symbol found in assets/${file}`);
    ssrLeakHits++;
    failed = true;
  }
  if (/^vendor-react-.*\.js$/i.test(file)) {
    vendorReactFile = file;
  }
}

if (!vendorReactFile) {
  console.error("[bundle-gate] FAIL vendor-react chunk not found");
  failed = true;
} else {
  const buf = fs.readFileSync(path.join(assetsDir, vendorReactFile));
  const gz = zlib.gzipSync(buf, { level: 9 }).length;
  const rawOk = buf.length <= 230 * 1024;
  const gzOk = gz <= 72 * 1024;
  console.log(
    `[bundle-gate] ${rawOk && gzOk ? "PASS" : "FAIL"} vendor-react (${vendorReactFile}): raw=${fmtKb(buf.length)} (<=230 KB), gz=${fmtKb(gz)} (<=72 KB), ssrLeaks=${ssrLeakHits}`,
  );
  if (!rawOk || !gzOk) failed = true;
}

// 2. Check static initial JS closures for lightweight entries
const budgets = [
  { page: "index.html", maxRawKb: 550, forbidChunks: [/StageComposite/i, /LyricStage/i, /OverlayStudio/i] },
  { page: "desktop-lyrics.html", maxRawKb: 350, forbidChunks: [/LyricStage/i, /StageComposite/i] },
  { page: "desktop-danmaku.html", maxRawKb: 350, forbidChunks: [/LyricStage/i, /StageComposite/i, /OverlayStudio/i] },
  { page: "remote.html", maxRawKb: 380, forbidChunks: [/ShortwaveSourceTuner/i, /LyricStage/i] },
];

for (const { page, maxRawKb, forbidChunks } of budgets) {
  const htmlPath = path.join(distDir, page);
  const entry = extractHtmlJsAssets(htmlPath);
  const closure = collectStaticJsClosure(entry);
  const { rawBytes, gzipBytes } = measureClosure(closure);
  const sizeOk = rawBytes <= maxRawKb * 1024;
  const forbidden = closure.filter((c) => forbidChunks.some((re) => re.test(c)));
  const ok = sizeOk && forbidden.length === 0;
  console.log(
    `[bundle-gate] ${ok ? "PASS" : "FAIL"} ${page}: raw=${fmtKb(rawBytes)} (<=${maxRawKb} KB), gz=${fmtKb(gzipBytes)} | chunks=[${closure.join(", ")}]`,
  );
  if (forbidden.length > 0) {
    console.error(`[bundle-gate] FAIL ${page} statically pulls forbidden chunks:`, forbidden);
  }
  if (!ok) failed = true;
}

// 3. Check `DIST_MEDIA_LEAK_COUNT = 0` (no tutorial media or video/webp/jpg assets leaked into dist/)
// Built-in Folia effect sprite PNGs (avatar*, happy*, love*, nebbia*, normal*, sleepy*, vibe*)
// are legitimate runtime visualizer textures; everything in docs/tutorial/media/ and any video/jpg/webp/gif is forbidden.
const tutorialMediaDir = path.resolve(repoRoot, "docs/tutorial/media");
const tutorialStems = fs.existsSync(tutorialMediaDir)
  ? fs
      .readdirSync(tutorialMediaDir)
      .map((f) => path.parse(f).name.toLowerCase())
      .filter(Boolean)
  : [];
const FORBIDDEN_MEDIA_EXTS = new Set([".mp4", ".webm", ".webp", ".jpg", ".jpeg", ".gif"]);
const leakedMedia = [];
function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walk(full);
    } else {
      const ext = path.extname(ent.name).toLowerCase();
      const lower = ent.name.toLowerCase();
      const rel = path.relative(distDir, full);
      const isTutorialStem = tutorialStems.some((stem) => lower.startsWith(stem));
      if (FORBIDDEN_MEDIA_EXTS.has(ext) || isTutorialStem || rel.toLowerCase().includes("tutorial")) {
        leakedMedia.push(rel);
      }
    }
  }
}
walk(distDir);
console.log(`[bundle-gate] DIST_MEDIA_LEAK_COUNT=${leakedMedia.length}`);
if (leakedMedia.length > 0) {
  console.error("[bundle-gate] FAIL media files leaked into dist/:", leakedMedia);
  failed = true;
}

if (failed) process.exit(1);
console.log("[bundle-gate] ALL PHASE 4A BUNDLE BUDGET & ISOLATION GATES PASSED.");
