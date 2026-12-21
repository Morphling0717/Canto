import { chromium } from "playwright-core";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import { resolve } from "path";

export const VIEWPORT = { width: 1280, height: 800 };
export const DPR = 2;

export function findLocalBrowserExecutable() {
  const candidates = [
    process.env.CANTO_CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    "未找到本机 Chrome 或 Edge 浏览器，请设置环境变量 CANTO_CHROME_PATH 指向 chrome.exe。",
  );
}

/**
 * Screen-Studio-style deterministic Timeline Director.
 * Records 2x Retina UI keyframes alongside exact cursor, click-ripple,
 * spring-camera zoom, floating caption pill, and keycap HUD tracks.
 */
export class TutorialDirector {
  constructor({ page, cdp, tmpDir, slug, title, viewport = VIEWPORT }) {
    this.page = page;
    this.cdp = cdp;
    this.tmpDir = tmpDir;
    this.slug = slug;
    this.title = title;
    this.viewport = viewport;

    this.timeMs = 0;
    this.cursor = { x: viewport.width / 2, y: viewport.height / 2 };
    this.camera = { zoom: 1.0, cx: viewport.width / 2, cy: viewport.height / 2 };
    this.caption = null;

    this.frames = []; // { t: number, file: string }
    this.cursorKeys = [
      {
        t: 0,
        x: viewport.width / 2,
        y: viewport.height / 2,
        ctrlX: viewport.width / 2,
        ctrlY: viewport.height / 2,
        ease: "hold",
      },
    ];
    this.cameraKeys = [{ t: 0, zoom: 1.0, cx: viewport.width / 2, cy: viewport.height / 2 }];
    this.clicks = []; // { t, x, y, kind: "click" | "drag_start" | "drag_end" }
    this.captions = []; // { t, step, text }
    this.keycaps = []; // { t, durationMs, keys: string[], label?: string }
    this.highlights = []; // { t, durationMs, x, y, w, h }
    this.redactions = []; // { x, y, w, h, label?: string }

    this.frameIdx = 0;
    this.srcDir = resolve(tmpDir, "src");
    rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(this.srcDir, { recursive: true });
  }

  async captureNow(atMs = this.timeMs) {
    const file = resolve(this.srcDir, `src_${String(this.frameIdx++).padStart(4, "0")}.png`);
    await this.page.screenshot({
      path: file,
      type: "png",
      animations: "allow",
    });
    this.frames.push({ t: Math.round(atMs), file });
    return file;
  }

  /** Wait in real DOM time so CSS/React settles, without advancing movie time unless requested. */
  async settleDom(ms = 140) {
    await this.page.waitForTimeout(ms);
  }

  /** Advance movie timeline while holding the current frame. */
  hold(durationMs) {
    this.timeMs += Math.max(0, Math.round(durationMs));
  }

  /** Capture a live animated burst (e.g., scrolling lyrics, live PV, video playback). */
  async captureBurst(durationMs, captureFps = 10) {
    const stepMs = Math.max(50, Math.round(1000 / captureFps));
    const count = Math.max(1, Math.round(durationMs / stepMs));
    const startT = this.timeMs;
    for (let i = 0; i < count; i++) {
      await this.captureNow(startT + i * stepMs);
      if (i < count - 1) {
        await this.page.waitForTimeout(stepMs);
      }
    }
    this.timeMs = startT + durationMs;
  }

  setCaption(step, text) {
    this.caption = text ? { step, text } : null;
    this.captions.push({ t: Math.round(this.timeMs), step: step ?? "", text: text ?? "" });
  }

  showKeycap(keys, label = "", durationMs = 1150) {
    this.keycaps.push({
      t: Math.round(this.timeMs),
      durationMs,
      keys: Array.isArray(keys) ? keys : [keys],
      label,
    });
  }

  highlightBox(box, durationMs = 1100) {
    if (!box) return;
    this.highlights.push({
      t: Math.round(this.timeMs),
      durationMs,
      x: box.x,
      y: box.y,
      w: box.width,
      h: box.height,
    });
  }

  /** Resolve a Playwright Locator or CSS selector to its center + bounding box. */
  async resolveTarget(target, { offsetX = 0, offsetY = 0, timeout = 8000 } = {}) {
    const loc = typeof target === "string" ? this.page.locator(target).first() : target.first();
    await loc.waitFor({ state: "visible", timeout });
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 2500 });
    } catch {
      // fixed elements don't need scroll
    }
    const box = await loc.boundingBox();
    if (!box) {
      throw new Error(`目标元素无可见包围盒: ${String(target)}`);
    }
    return {
      loc,
      box,
      x: box.x + box.width / 2 + offsetX,
      y: box.y + box.height / 2 + offsetY,
    };
  }

  /** Smoothly animate cursor along a gentle quadratic Bezier arc. */
  moveCursorTo(x, y, durationMs = 420) {
    const sx = this.cursor.x;
    const sy = this.cursor.y;
    const dx = x - sx;
    const dy = y - sy;
    const dist = Math.hypot(dx, dy);
    // Gentle perpendicular bow so cursor feels human, never robotic straight line
    const bend = Math.min(58, Math.max(12, dist * 0.14)) * (dy >= 0 ? -1 : 1);
    const nx = dist > 1 ? -dy / dist : 0;
    const ny = dist > 1 ? dx / dist : 0;
    const ctrlX = (sx + x) / 2 + nx * bend;
    const ctrlY = (sy + y) / 2 + ny * bend;

    this.cursorKeys.push({ t: Math.round(this.timeMs), x: sx, y: sy, ctrlX: sx, ctrlY: sy, ease: "hold" });
    this.timeMs += Math.max(80, Math.round(durationMs));
    this.cursorKeys.push({ t: Math.round(this.timeMs), x, y, ctrlX, ctrlY, ease: "bezier" });
    this.cursor = { x, y };
  }

  /** Push a camera zoom/pan keyframe at the current timeline position. */
  setCamera(zoom, cx = 640, cy = 400) {
    this.camera = { zoom, cx, cy };
    this.cameraKeys.push({ t: Math.round(this.timeMs), zoom, cx, cy });
  }

  /** Strict assertion: fail loudly if a critical UI target is not visible. */
  async assertVisible(target, desc = "", timeout = 6000) {
    const loc = typeof target === "string" ? this.page.locator(target).first() : target.first();
    try {
      await loc.waitFor({ state: "visible", timeout });
    } catch {
      throw new Error(`[${this.slug}] 断言失败（元素不可见）: ${desc || String(target)}`);
    }
    return loc;
  }

  /** Strict assertion: fail loudly if expected text does not appear in the live UI. */
  async assertText(textOrRegex, desc = "", timeout = 5000) {
    const loc = this.page.getByText(textOrRegex).first();
    try {
      await loc.waitFor({ state: "visible", timeout });
    } catch {
      throw new Error(`[${this.slug}] 断言失败（未看到预期文本 ${String(textOrRegex)}）: ${desc}`);
    }
    return loc;
  }

  /**
   * Move pointer away from the left BreathingStageSpine so its 164px hover drawer
   * collapses cleanly back to 46px before clicking any top-left toolbar controls.
   */
  async retractSpine({ waitMs = 340, capture = true } = {}) {
    const safeX = Math.round(this.viewport.width * 0.52);
    const safeY = Math.round(this.viewport.height * 0.5);
    await this.page.mouse.move(safeX, safeY);
    await this.settleDom(waitMs);
    if (capture) {
      await this.captureNow(this.timeMs);
    }
  }

  /** Navigate via the left vertical spine and automatically retract it afterward. */
  async clickSpineNav(
    navLabel,
    { caption = null, step = null, holdMs = 320, moveMs = 420 } = {},
  ) {
    const navSel = `aside[aria-label="歌匣空间导航竖脊"] button[title*="${navLabel}"]`;
    await this.assertVisible(navSel, `左侧导航「${navLabel}」`);
    await this.clickTarget(navSel, {
      zoom: 1.0,
      moveMs,
      preClickMs: 120,
      settleMs: 260,
      holdMs: 80,
      caption,
      step,
    });
    await this.retractSpine({ waitMs: 360, capture: true });
    if (holdMs > 0) this.hold(holdMs);
  }

  /** Smooth zoom-out back to full stage overview. */
  zoomOut(holdMs = 550) {
    this.setCamera(1.0, this.viewport.width / 2, this.viewport.height / 2);
    if (holdMs > 0) this.hold(holdMs);
  }

  /**
   * Move mouse smoothly to element, zoom in (optional), show hover + click ripple,
   * execute real click, capture post-click UI, and hold for viewer comprehension.
   */
  async clickTarget(
    target,
    {
      zoom = 1.72,
      zoomFocus = null,
      moveMs = 440,
      preClickMs = 140,
      settleMs = 220,
      holdMs = 900,
      caption = null,
      step = null,
      highlight = true,
      offsetX = 0,
      offsetY = 0,
      useForce = false,
      captureBurstAfterMs = 0,
    } = {},
  ) {
    if (caption !== null) {
      this.setCaption(step, caption);
    }

    const { loc, box, x, y } = await this.resolveTarget(target, { offsetX, offsetY });
    const fx = zoomFocus?.x ?? x;
    const fy = zoomFocus?.y ?? y;

    // Start zooming in slightly as cursor glides toward target (signature Screen-Studio feel!)
    if (zoom > 1.01) {
      this.setCamera(zoom, fx, fy);
    }
    this.moveCursorTo(x, y, moveMs);

    // Real hover so CSS hover states highlight naturally
    await this.page.mouse.move(x, y);
    await this.settleDom(90);
    await this.captureNow(this.timeMs);

    if (highlight) {
      // End golden box cleanly as the click ripple peaks so it never lingers on empty space after modals close / routes change
      this.highlightBox(box, Math.min(Math.max(380, preClickMs + 260), 520));
    }

    this.hold(preClickMs);
    this.clicks.push({ t: Math.round(this.timeMs), x, y, kind: "click" });

    // Trigger real click on the live React app
    if (useForce) {
      await loc.click({ force: true });
    } else {
      await this.page.mouse.click(x, y);
    }
    await this.settleDom(settleMs);
    await this.captureNow(this.timeMs + 40);

    if (captureBurstAfterMs > 0) {
      await this.captureBurst(captureBurstAfterMs, 10);
      const rem = holdMs - captureBurstAfterMs;
      if (rem > 0) this.hold(rem);
    } else if (holdMs > 0) {
      this.hold(holdMs);
    }

    return { loc, box, x, y };
  }

  /** Click an input and visibly type characters step-by-step. */
  async typeInto(
    target,
    text,
    {
      zoom = 1.55,
      caption = null,
      step = null,
      clear = true,
      holdMs = 520,
    } = {},
  ) {
    const resolved = await this.resolveTarget(target);
    const focusX = resolved.box.x + Math.min(resolved.box.width * 0.35, 210);
    const focusY = resolved.box.y + resolved.box.height / 2;
    const { loc } = await this.clickTarget(target, {
      zoom,
      zoomFocus: { x: focusX, y: focusY },
      offsetX: -Math.min(resolved.box.width * 0.28, 130),
      highlight: false,
      caption,
      step,
      moveMs: 420,
      holdMs: 180,
    });
    if (clear) {
      await loc.fill("");
      await this.settleDom(60);
    }
    // Type in visible chunks so user sees input filling naturally
    const chars = Array.from(text);
    const chunkSize = Math.max(1, Math.ceil(chars.length / 5));
    for (let i = 0; i < chars.length; i += chunkSize) {
      const piece = chars.slice(i, i + chunkSize).join("");
      await loc.type(piece, { delay: 18 });
      this.hold(110);
      await this.captureNow(this.timeMs);
    }
    if (holdMs > 0) this.hold(holdMs);
  }

  /** Press a keyboard shortcut with real DOM event + floating Keycap HUD. */
  async pressShortcut(
    playwrightKey,
    {
      keys = [],
      label = "",
      caption = null,
      step = null,
      settleMs = 260,
      holdMs = 1100,
    } = {},
  ) {
    if (caption !== null) this.setCaption(step, caption);
    this.showKeycap(keys.length ? keys : [playwrightKey], label, Math.max(1050, holdMs));
    await this.page.keyboard.press(playwrightKey);
    await this.settleDom(settleMs);
    await this.captureNow(this.timeMs + 40);
    this.hold(holdMs);
  }

  /** Drag a DOM element smoothly by (dx, dy) while capturing intermediate frames! */
  async dragTarget(
    target,
    dx,
    dy,
    {
      zoom = 1.45,
      caption = null,
      step = null,
      dragMs = 760,
      steps = 8,
      holdMs = 650,
    } = {},
  ) {
    if (caption !== null) this.setCaption(step, caption);
    const { x, y } = await this.resolveTarget(target);
    if (zoom > 1.01) this.setCamera(zoom, x + dx * 0.5, y + dy * 0.5);
    this.moveCursorTo(x, y, 380);
    await this.page.mouse.move(x, y);
    await this.settleDom(80);
    await this.captureNow(this.timeMs);

    this.clicks.push({ t: Math.round(this.timeMs), x, y, kind: "drag_start" });
    await this.page.mouse.down();
    const stepMs = Math.round(dragMs / steps);
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const nx = x + dx * ease;
      const ny = y + dy * ease;
      await this.page.mouse.move(nx, ny);
      await this.settleDom(45);
      this.cursorKeys.push({ t: Math.round(this.timeMs), x: this.cursor.x, y: this.cursor.y, ctrlX: this.cursor.x, ctrlY: this.cursor.y, ease: "hold" });
      this.timeMs += stepMs;
      this.cursorKeys.push({ t: Math.round(this.timeMs), x: nx, y: ny, ctrlX: (this.cursor.x + nx) / 2, ctrlY: (this.cursor.y + ny) / 2, ease: "bezier" });
      this.cursor = { x: nx, y: ny };
      await this.captureNow(this.timeMs);
    }
    await this.page.mouse.up();
    await this.settleDom(160);
    await this.captureNow(this.timeMs + 40);
    if (holdMs > 0) this.hold(holdMs);
  }

  /** Smoothly drag a range <input> slider to a target ratio (0..1) while capturing live frames. */
  async dragSliderTo(
    target,
    targetRatio,
    {
      zoom = 1.65,
      zoomFocus = null,
      caption = null,
      step = null,
      moveMs = 380,
      dragMs = 640,
      steps = 6,
      holdMs = 700,
    } = {},
  ) {
    if (caption !== null) this.setCaption(step, caption);
    const { loc, box } = await this.resolveTarget(target);
    const curVal = Number(await loc.inputValue());
    const min = Number((await loc.getAttribute("min")) ?? 0);
    const max = Number((await loc.getAttribute("max")) ?? 100);
    const curRatio = max > min ? Math.max(0, Math.min(1, (curVal - min) / (max - min))) : 0.5;
    const clampedTarget = Math.max(0.02, Math.min(0.98, targetRatio));

    const startX = box.x + Math.max(6, Math.min(box.width - 6, box.width * curRatio));
    const endX = box.x + Math.max(6, Math.min(box.width - 6, box.width * clampedTarget));
    const midY = box.y + box.height / 2;

    if (zoom > 1.01) {
      this.setCamera(zoom, zoomFocus?.x ?? (startX + endX) / 2, zoomFocus?.y ?? midY);
    }
    this.moveCursorTo(startX, midY, moveMs);
    await this.page.mouse.move(startX, midY);
    await this.settleDom(90);
    await this.captureNow(this.timeMs);

    this.clicks.push({ t: Math.round(this.timeMs), x: startX, y: midY, kind: "drag_start" });
    await this.page.mouse.down();
    const stepMs = Math.round(dragMs / steps);
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const ease = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      const nx = startX + (endX - startX) * ease;
      const nextVal = Math.round(min + (max - min) * (curRatio + (clampedTarget - curRatio) * ease));
      await this.page.mouse.move(nx, midY);
      await loc.fill(String(nextVal));
      await this.settleDom(45);
      this.cursorKeys.push({
        t: Math.round(this.timeMs),
        x: this.cursor.x,
        y: this.cursor.y,
        ctrlX: this.cursor.x,
        ctrlY: this.cursor.y,
        ease: "hold",
      });
      this.timeMs += stepMs;
      this.cursorKeys.push({
        t: Math.round(this.timeMs),
        x: nx,
        y: midY,
        ctrlX: (this.cursor.x + nx) / 2,
        ctrlY: midY,
        ease: "bezier",
      });
      this.cursor = { x: nx, y: midY };
      await this.captureNow(this.timeMs);
    }
    await this.page.mouse.up();
    await this.settleDom(150);
    await this.captureNow(this.timeMs + 40);
    if (holdMs > 0) this.hold(holdMs);
  }

  exportTimeline() {
    const timeline = {
      slug: this.slug,
      title: this.title,
      viewport: this.viewport,
      dpr: DPR,
      durationMs: Math.max(1500, Math.round(this.timeMs)),
      frames: this.frames,
      cursorKeys: this.cursorKeys,
      cameraKeys: this.cameraKeys,
      clicks: this.clicks,
      captions: this.captions,
      keycaps: this.keycaps,
      highlights: this.highlights,
      redactions: this.redactions,
    };
    const file = resolve(this.tmpDir, "timeline.json");
    writeFileSync(file, JSON.stringify(timeline, null, 2), "utf8");
    return timeline;
  }
}

export async function launchDirectorBrowser() {
  const executablePath = findLocalBrowserExecutable();
  return chromium.launch({
    executablePath,
    headless: true,
    args: [
      "--disable-gpu-sandbox",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--font-render-hinting=none",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
}
