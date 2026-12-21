/**
 * Generic Screen-Studio Compositor runner for REAL desktop software recordings
 * (e.g., OBS Studio 32.0.1 & Shoost v0.17.2 captured via Antigravity computer-use).
 *
 * Usage:
 *   node scripts/tutorial-director/composite-desktop-clip.mjs <timeline-json-path>
 */
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { launchDirectorBrowser } from "./lib/director.mjs";
import { compositeAndEncode, exportAuditSheet } from "./lib/compositor.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const MEDIA_DIR = resolve(REPO_ROOT, "docs/tutorial/media");
const MP4_DIR = resolve(REPO_ROOT, "target/tutorial-mp4");
const AUDIT_DIR = resolve(REPO_ROOT, "target/tutorial-audit");
const TMP_ROOT = resolve(REPO_ROOT, "target/tutorial-tmp");

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    console.error("Usage: node composite-desktop-clip.mjs <timeline.json>");
    process.exit(1);
  }
  const timeline = JSON.parse(readFileSync(inputPath, "utf8"));
  const slug = timeline.slug;
  const fps = timeline.fps || 24;
  const webpOutPath = resolve(MEDIA_DIR, `${slug}.webp`);
  const mp4OutPath = resolve(MP4_DIR, `${slug}.mp4`);
  const auditPath = resolve(AUDIT_DIR, `${slug}.jpg`);
  const tmpDir = resolve(TMP_ROOT, `compose-${slug}`);

  const browser = await launchDirectorBrowser();
  try {
    const result = await compositeAndEncode({
      browser,
      timeline,
      webpOutPath,
      mp4OutPath,
      tmpDir,
      fps,
    });
    exportAuditSheet(mp4OutPath, auditPath, result.durationMs);
    console.log(
      `[OK] ${slug} (${timeline.title}) | ${(result.durationMs / 1000).toFixed(1)}s | ` +
        `WebP ${(result.webpBytes / 1024).toFixed(0)} KB (${result.webpProfile.outFps}fps q=${result.webpProfile.quality}) | ` +
        `MP4 ${(result.mp4Bytes / 1024).toFixed(0)} KB | Audit -> ${auditPath}`,
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[ERROR]", err);
  process.exit(1);
});
