import { readdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { DPR, TutorialDirector, VIEWPORT, launchDirectorBrowser } from "./lib/director.mjs";
import { compositeAndEncode, exportAuditSheet } from "./lib/compositor.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const MEDIA_DIR = resolve(REPO_ROOT, "docs/tutorial/media");
const AUDIT_DIR = resolve(REPO_ROOT, "target/tutorial-audit");
const TMP_ROOT = resolve(REPO_ROOT, "target/tutorial-tmp");
const SCENARIOS_DIR = resolve(__dirname, "scenarios");
const DEV_URL = process.env.CANTO_DEV_URL || "http://127.0.0.1:1420";

function parseArgs(argv) {
  let only = null;
  let fps = 24;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--only" && argv[i + 1]) {
      only = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    } else if (argv[i] === "--fps" && argv[i + 1]) {
      fps = Math.max(12, Math.min(30, Number(argv[++i]) || 24));
    }
  }
  return { only, fps };
}

async function runScenario(browser, scenario, fps) {
  const t0 = Date.now();
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: DPR,
  });
  const page = await context.newPage();

  // Ensure clean Nocturne darkroom theme & dismiss splash/welcome overlays during recording
  await page.addInitScript(() => {
    window.localStorage.setItem("canto.tutorial.v1.seen", "1");
    window.localStorage.setItem(
      "canto-stage-theme-v1",
      JSON.stringify({
        state: {
          theme: "nocturne",
          accentMode: "cover",
          stageView: "cinema",
          queueStyle: "spines",
          spotlightDim: false,
          spotlightStrength: 0.45,
        },
        version: 0,
      }),
    );
  });

  const url = `${DEV_URL}/?tutorial_demo=1&demo_scene=${encodeURIComponent(scenario.demoScene || "default")}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  // Wait for splash screen to finish and main app spine to appear
  await page.locator('aside[aria-label="歌匣空间导航竖脊"]').waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(750);

  const cdp = await context.newCDPSession(page);
  const tmpDir = resolve(TMP_ROOT, scenario.slug);
  const director = new TutorialDirector({
    page,
    cdp,
    tmpDir,
    slug: scenario.slug,
    title: scenario.title,
  });

  await scenario.run(director, page);
  const timeline = director.exportTimeline();
  await context.close();

  const webpOutPath = resolve(MEDIA_DIR, `${scenario.slug}.webp`);
  const mp4OutPath = resolve(MEDIA_DIR, `${scenario.slug}.mp4`);
  const result = await compositeAndEncode({
    browser,
    timeline,
    webpOutPath,
    mp4OutPath,
    tmpDir,
    fps,
  });

  const auditPath = resolve(AUDIT_DIR, `${scenario.slug}.jpg`);
  exportAuditSheet(mp4OutPath, auditPath, result.durationMs);

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `[OK] ${scenario.slug} (${scenario.title}) | ${(result.durationMs / 1000).toFixed(1)}s | ` +
      `WebP ${(result.webpBytes / 1024).toFixed(0)} KB (${result.webpProfile.outFps}fps q=${result.webpProfile.quality}) | ` +
      `MP4 ${(result.mp4Bytes / 1024).toFixed(0)} KB | Audit 12-frame -> ${auditPath} | ${elapsed}s`,
  );
  return result;
}

async function main() {
  const { only, fps } = parseArgs(process.argv.slice(2));
  const files = readdirSync(SCENARIOS_DIR)
    .filter((f) => f.endsWith(".mjs"))
    .sort();

  const scenarios = [];
  for (const f of files) {
    const mod = await import(pathToFileURL(resolve(SCENARIOS_DIR, f)).href);
    const sc = mod.default;
    if (!sc?.slug) continue;
    if (only && !only.some((k) => sc.id === k || sc.slug === k)) continue;
    scenarios.push(sc);
  }

  if (scenarios.length === 0) {
    console.error("没有匹配到任何教程剧本。");
    process.exit(1);
  }

  console.log(`正在渲染 ${scenarios.length} 段歌匣教程动图 (fps=${fps})...`);
  const browser = await launchDirectorBrowser();
  try {
    for (const sc of scenarios) {
      await runScenario(browser, sc, fps);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[ERROR]", err);
  process.exit(1);
});
