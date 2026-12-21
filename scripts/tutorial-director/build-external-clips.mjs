/**
 * Builds and composites the two REAL-SOFTWARE Screen-Studio animated tutorial clips:
 *   1. docs/tutorial/media/ext-obs-websocket.webp  (real OBS Studio 32.0.1 live capture)
 *   2. docs/tutorial/media/ext-shoost-layers.webp  (real Shoost v0.17.2 live 3-layer Spout2 capture)
 *
 * Uses the exact same Canvas 2D compositor, spring camera, Bezier vector cursor,
 * golden click ripples, frosted bottom caption pill, and 12-frame audit storyboard as 01..10.
 */
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { launchDirectorBrowser } from "./lib/director.mjs";
import { compositeAndEncode, exportAuditSheet } from "./lib/compositor.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const CAP_ROOT = resolve(REPO_ROOT, "target/tutorial-desktop-captures");
const MEDIA_DIR = resolve(REPO_ROOT, "docs/tutorial/media");
const AUDIT_DIR = resolve(REPO_ROOT, "target/tutorial-audit");
const TMP_ROOT = resolve(REPO_ROOT, "target/tutorial-tmp");

class DesktopTimelineBuilder {
  constructor({ slug, title, width = 1400, height = 835 }) {
    this.slug = slug;
    this.title = title;
    this.viewport = { width, height };
    this.timeMs = 0;
    this.cursor = { x: width / 2, y: height / 2 };
    this.frames = [];
    this.cursorKeys = [
      { t: 0, x: width / 2, y: height / 2, ctrlX: width / 2, ctrlY: height / 2, ease: "hold" },
    ];
    this.cameraKeys = [{ t: 0, zoom: 1.0, cx: width / 2, cy: height / 2 }];
    this.clicks = [];
    this.captions = [];
    this.keycaps = [];
    this.highlights = [];
    this.redactions = [];
  }

  setFrame(file, atMs = this.timeMs) {
    this.frames.push({ t: Math.round(atMs), file });
  }

  hold(ms) {
    this.timeMs += Math.max(0, Math.round(ms));
  }

  caption(step, text) {
    this.captions.push({ t: Math.round(this.timeMs), step: String(step), text });
  }

  camera(zoom, cx = this.viewport.width / 2, cy = this.viewport.height / 2) {
    this.cameraKeys.push({ t: Math.round(this.timeMs), zoom, cx, cy });
  }

  zoomOut(holdMs = 450) {
    this.camera(1.0, this.viewport.width / 2, this.viewport.height / 2);
    if (holdMs > 0) this.hold(holdMs);
  }

  moveTo(x, y, durationMs = 420) {
    const sx = this.cursor.x;
    const sy = this.cursor.y;
    const dx = x - sx;
    const dy = y - sy;
    const dist = Math.hypot(dx, dy);
    const bend = Math.min(54, Math.max(10, dist * 0.14)) * (dy >= 0 ? -1 : 1);
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : 0;
    const ctrlX = (sx + x) / 2 + nx * bend;
    const ctrlY = (sy + y) / 2 + ny * bend;

    this.cursorKeys.push({ t: Math.round(this.timeMs), x: sx, y: sy, ctrlX: sx, ctrlY: sy, ease: "hold" });
    this.timeMs += Math.max(80, Math.round(durationMs));
    this.cursorKeys.push({ t: Math.round(this.timeMs), x, y, ctrlX, ctrlY, ease: "bezier" });
    this.cursor = { x, y };
  }

  highlight(box, durationMs = 760) {
    if (!box) return;
    this.highlights.push({
      t: Math.round(this.timeMs),
      durationMs,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
    });
  }

  clickAndShow({
    x,
    y,
    box = null,
    nextFrame = null,
    zoom = 1.65,
    focus = null,
    moveMs = 440,
    preClickMs = 150,
    holdMs = 680,
    step = null,
    text = null,
  }) {
    if (text !== null) this.caption(step ?? "", text);
    if (zoom !== null && zoom !== undefined) this.camera(zoom, focus?.x ?? x, focus?.y ?? y);
    this.moveTo(x, y, moveMs);
    if (box) this.highlight(box, Math.min(480, preClickMs + 260));
    this.hold(preClickMs);
    this.clicks.push({ t: Math.round(this.timeMs), x, y, kind: "click" });
    if (nextFrame) this.setFrame(nextFrame, this.timeMs + 45);
    if (holdMs > 0) this.hold(holdMs);
  }

  build() {
    return {
      slug: this.slug,
      title: this.title,
      viewport: this.viewport,
      dpr: 2,
      durationMs: Math.max(2000, Math.round(this.timeMs)),
      frames: this.frames,
      cursorKeys: this.cursorKeys,
      cameraKeys: this.cameraKeys,
      clicks: this.clicks,
      captions: this.captions,
      keycaps: this.keycaps,
      highlights: this.highlights,
      redactions: this.redactions,
    };
  }
}

function buildObsTimeline() {
  const obsDir = resolve(CAP_ROOT, "obs");
  const fMain = resolve(obsDir, "r01_main.png");
  const fTools = resolve(obsDir, "r02_tools.png");
  const fHoverWs = resolve(obsDir, "r03_hover_ws.png");
  const fDialog = resolve(obsDir, "r04_dialog.png");

  const tb = new DesktopTimelineBuilder({
    slug: "ext-obs-websocket",
    title: "OBS Studio 实机开启 WebSocket 设置",
  });

  // 0. Real OBS Studio 32.0.1 overview
  tb.setFrame(fMain, 0);
  tb.caption("1", "打开 OBS Studio 顶部菜单，点「工具」找到 WebSocket 服务器设置");
  tb.hold(420);

  // 1. Click 工具(T) -> Tools dropdown opens
  tb.clickAndShow({
    x: 368,
    y: 31,
    box: { x: 345, y: 20, w: 46, h: 22 },
    nextFrame: fTools,
    zoom: 1.75,
    focus: { x: 410, y: 120 },
    moveMs: 460,
    holdMs: 340,
    step: "1",
    text: "点击顶部菜单「工具(T)」，展开 OBS 内置工具列表",
  });

  // 2. Glide down to WebSocket 服务器设置 (show real blue hover!) then click to open dialog
  tb.caption("2", "点最下方的「WebSocket 服务器设置」（只需开一次，以后自动连）");
  tb.moveTo(415, 220, 420);
  tb.setFrame(fHoverWs, tb.timeMs);
  tb.highlight({ x: 348, y: 209, w: 138, h: 24 }, 420);
  tb.hold(240);
  tb.clicks.push({ t: Math.round(tb.timeMs), x: 415, y: 220, kind: "click" });
  tb.setFrame(fDialog, tb.timeMs + 50);
  tb.hold(260);

  // 3. Zoom nicely onto the real OBS WebSocket dialog & spotlight 3 key settings
  tb.caption("3", "勾选「开启 WebSocket 服务器」，服务器端口保持默认 4455 不用改");
  tb.camera(1.56, 700, 360);
  tb.moveTo(573, 241, 440);
  tb.highlight({ x: 564, y: 230, w: 140, h: 22 }, 920);
  tb.hold(760);

  tb.moveTo(620, 355, 360);
  tb.highlight({ x: 568, y: 341, w: 390, h: 28 }, 880);
  tb.hold(700);

  tb.caption("4", "开身份认证就把密码填进歌匣（不想填密码可取消勾选「开启身份认证」）");
  tb.moveTo(610, 384, 340);
  tb.highlight({ x: 564, y: 374, w: 96, h: 20 }, 920);
  tb.hold(820);

  // 4. Click 确定 -> return to main OBS window
  tb.clickAndShow({
    x: 835,
    y: 661,
    box: { x: 810, y: 648, w: 50, h: 26 },
    nextFrame: fMain,
    zoom: 1.48,
    focus: { x: 740, y: 540 },
    moveMs: 400,
    holdMs: 300,
    step: "5",
    text: "点「确定」保存生效，回到歌匣点「一键加进 OBS」即可自动建源！",
  });

  // 5. Spotlight bottom 源 panel showing the 5 real auto-created Canto browser sources!
  tb.caption("6", "建源成功后，点歌板、逐字歌词、特效字幕与视频源会全部自动出现在下方「源」里");
  tb.camera(1.62, 390, 710);
  tb.moveTo(360, 710, 440);
  tb.highlight({ x: 264, y: 650, w: 256, h: 132 }, 1100);
  tb.hold(1050);

  tb.zoomOut(460);
  return tb.build();
}

function buildShoostTimeline() {
  const sDir = resolve(CAP_ROOT, "shoost");
  const f01 = resolve(sDir, "01_initial.jpg");
  const f02 = resolve(sDir, "02_settings_unchecked.jpg");
  const f03 = resolve(sDir, "03_settings_checked.jpg");
  const f04 = resolve(sDir, "04_layer1_spout_mode.jpg");
  const f05 = resolve(sDir, "05_layer1_dropdown.jpg");
  const f06 = resolve(sDir, "06_layer1_bg_active.jpg");
  const f07 = resolve(sDir, "07_layer3_spout_mode.jpg");
  const f08 = resolve(sDir, "08_layer3_dropdown.jpg");
  const f09 = resolve(sDir, "09_sandwich_complete.jpg");
  const f10 = resolve(sDir, "10_sandwich_motion.jpg");

  const tb = new DesktopTimelineBuilder({
    slug: "ext-shoost-layers",
    title: "Shoost 实机配置 Spout2 三层皮套夹心",
  });

  // 0. Initial Shoost window (default 3 layers)
  tb.setFrame(f01, 0);
  tb.caption("1", "打开 Shoost，先点右上角「设置」开启 Spout 捕获开关（只需开一次）");
  tb.hold(420);

  // 1. Click 设置 -> check Spout捕获
  tb.clickAndShow({
    x: 1285,
    y: 38,
    box: { x: 1244, y: 24, w: 80, h: 28 },
    nextFrame: f02,
    zoom: 1.62,
    focus: { x: 1220, y: 180 },
    moveMs: 420,
    holdMs: 320,
    step: "1",
    text: "在「设置 → Spout设置」里勾选「Spout捕获」",
  });

  tb.clickAndShow({
    x: 1382,
    y: 306,
    box: { x: 1044, y: 294, w: 350, h: 24 },
    nextFrame: f03,
    zoom: 1.68,
    focus: { x: 1230, y: 280 },
    moveMs: 420,
    holdMs: 620,
    step: "1",
    text: "已勾选「Spout捕获」✓ 现在所有图层都能直接接收歌匣的透明画面了",
  });

  // 2. Click 图层 tab -> return to Layers panel
  tb.clickAndShow({
    x: 1075,
    y: 38,
    box: { x: 1042, y: 24, w: 72, h: 28 },
    nextFrame: f01,
    zoom: 1.38,
    focus: { x: 1140, y: 420 },
    moveMs: 420,
    holdMs: 260,
    step: "2",
    text: "切回「图层」，先把最底层「图层 1 [背景]」切换为 Spout捕获",
  });

  // 3. Switch Layer 1 [背景] to Spout捕获 -> open dropdown -> pick Canto - Stage BG!
  tb.clickAndShow({
    x: 1170,
    y: 691,
    box: { x: 1158, y: 678, w: 24, h: 26 },
    nextFrame: f04,
    zoom: 1.66,
    focus: { x: 1220, y: 690 },
    moveMs: 400,
    holdMs: 280,
    step: "2",
    text: "点「图层 1 [背景]」左箭头切到「Spout捕获」，点开下拉列表",
  });

  tb.clickAndShow({
    x: 1260,
    y: 714,
    box: { x: 1158, y: 702, w: 224, h: 24 },
    nextFrame: f05,
    zoom: 1.72,
    focus: { x: 1220, y: 720 },
    moveMs: 320,
    holdMs: 340,
    step: "2",
    text: "最底层（皮套背后）选择「Canto - Stage BG」",
  });

  tb.clickAndShow({
    x: 1235,
    y: 766,
    box: { x: 1162, y: 754, w: 204, h: 24 },
    nextFrame: f06,
    zoom: 1.32,
    focus: { x: 900, y: 460 },
    moveMs: 300,
    holdMs: 740,
    step: "3",
    text: "皮套身后立刻亮起实时舞台流光！「图层 2」保留你的虚拟皮套在正中间",
  });

  // 4. Switch Layer 3 (top foreground) to Spout捕获 -> open dropdown -> pick Canto - Stage!
  tb.clickAndShow({
    x: 1170,
    y: 140,
    box: { x: 1158, y: 128, w: 24, h: 26 },
    nextFrame: f07,
    zoom: 1.66,
    focus: { x: 1220, y: 180 },
    moveMs: 420,
    holdMs: 260,
    step: "4",
    text: "再把最上层「图层 3」切到「Spout捕获」，准备放前景点歌板与歌词",
  });

  tb.clickAndShow({
    x: 1260,
    y: 162,
    box: { x: 1158, y: 150, w: 224, h: 24 },
    nextFrame: f08,
    zoom: 1.72,
    focus: { x: 1220, y: 190 },
    moveMs: 300,
    holdMs: 340,
    step: "4",
    text: "最上层（皮套前面）选择「Canto - Stage」",
  });

  tb.clickAndShow({
    x: 1235,
    y: 190,
    box: { x: 1162, y: 178, w: 204, h: 24 },
    nextFrame: f09,
    zoom: 1.68,
    focus: { x: 1220, y: 190 },
    moveMs: 280,
    holdMs: 260,
    step: "5",
    text: "三层夹心完成！点歌板与逐字歌词浮在皮套前、舞台流光在皮套后，60帧零绿幕！",
  });

  // Smooth zoom-out to breathtaking full-canvas 3-layer sandwich finale with live aurora motion!
  tb.zoomOut(900);
  tb.setFrame(f10, tb.timeMs);
  tb.hold(750);
  tb.setFrame(f09, tb.timeMs);
  tb.hold(600);

  return tb.build();
}

async function main() {
  const timelines = [buildObsTimeline(), buildShoostTimeline()];
  const browser = await launchDirectorBrowser();
  try {
    for (const tl of timelines) {
      const webpOutPath = resolve(MEDIA_DIR, `${tl.slug}.webp`);
      const mp4OutPath = resolve(MEDIA_DIR, `${tl.slug}.mp4`);
      const auditPath = resolve(AUDIT_DIR, `${tl.slug}.jpg`);
      const tmpDir = resolve(TMP_ROOT, `compose-${tl.slug}`);

      const res = await compositeAndEncode({
        browser,
        timeline: tl,
        webpOutPath,
        mp4OutPath,
        tmpDir,
        fps: 24,
      });
      exportAuditSheet(mp4OutPath, auditPath, res.durationMs);
      console.log(
        `[OK] ${tl.slug} (${tl.title}) | ${(res.durationMs / 1000).toFixed(1)}s | ` +
          `WebP ${(res.webpBytes / 1024).toFixed(0)} KB (${res.webpProfile.outFps}fps q=${res.webpProfile.quality}) | ` +
          `MP4 ${(res.mp4Bytes / 1024).toFixed(0)} KB | Audit -> ${auditPath}`,
      );
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[ERROR]", err);
  process.exit(1);
});
