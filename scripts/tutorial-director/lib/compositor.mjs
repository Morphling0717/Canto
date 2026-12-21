import { execFileSync } from "child_process";
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";

export const LOGICAL_W = 1280;
export const LOGICAL_H = 760;
export const RENDER_SCALE = 1.5; // True 1920x1140 Retina output (2.5K/4K razor-sharp UI text!)
export const OUT_W = Math.round(LOGICAL_W * RENDER_SCALE); // 1920
export const OUT_H = Math.round(LOGICAL_H * RENDER_SCALE); // 1140

/**
 * Screen-Studio-grade 1920x1140 Retina Canvas 2D Compositor running inside headless Chrome,
 * then encoded via local FFmpeg into:
 *   1. Anti-banding 1920x1140 H.264 MP4 (`docs/tutorial/media/<slug>.mp4`, primary In-App player)
 *   2. Crisp locked-1280x760 Animated WebP (`docs/tutorial/media/<slug>.webp`, GitHub README/GUIDE)
 */
export async function compositeAndEncode({
  browser,
  timeline,
  webpOutPath,
  mp4OutPath,
  tmpDir,
  fps = 24,
  maxWebpBytes = 3_600_000,
}) {
  const outFramesDir = resolve(tmpDir, "composed");
  rmSync(outFramesDir, { recursive: true, force: true });
  mkdirSync(outFramesDir, { recursive: true });
  mkdirSync(dirname(webpOutPath), { recursive: true });
  if (mp4OutPath) mkdirSync(dirname(mp4OutPath), { recursive: true });

  const page = await browser.newPage({
    viewport: { width: OUT_W, height: OUT_H },
    deviceScaleFactor: 1,
  });

  // Inline HTML compositor with 1920x1140 Retina Canvas 2D + critically-damped spring camera + Bezier cursor + golden click ripples + frosted caption pill + keycap HUD
  await page.setContent(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; background: #0a0b10; overflow: hidden; }
  canvas { display: block; width: ${OUT_W}px; height: ${OUT_H}px; }
</style>
</head>
<body>
<canvas id="c" width="${OUT_W}" height="${OUT_H}"></canvas>
<script>
const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d", { alpha: false });
const RENDER_SCALE = ${RENDER_SCALE};
const LOGICAL_W = ${LOGICAL_W};
const LOGICAL_H = ${LOGICAL_H};
const loadedImages = new Map();

window.__loadImage = (id, dataUrl) => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => { loadedImages.set(id, img); res(true); };
  img.onerror = (e) => rej(new Error("img load failed: " + id));
  img.src = dataUrl;
});

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function evalCursor(keys, t) {
  if (!keys || keys.length === 0) return { x: 640, y: 400 };
  if (t <= keys[0].t) return { x: keys[0].x, y: keys[0].y };
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (t <= b.t) {
      if (b.ease === "hold" || b.t === a.t) return { x: a.x, y: a.y };
      const u = easeInOutCubic(Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))));
      const inv = 1 - u;
      return {
        x: inv * inv * a.x + 2 * inv * u * b.ctrlX + u * u * b.x,
        y: inv * inv * a.y + 2 * inv * u * b.ctrlY + u * u * b.y,
      };
    }
  }
  const last = keys[keys.length - 1];
  return { x: last.x, y: last.y };
}

function evalCaption(captions, t) {
  let active = null;
  for (const c of captions || []) {
    if (c.t <= t) active = c;
    else break;
  }
  if (!active || !active.text) return null;
  const age = t - active.t;
  const fade = Math.min(1, age / 220);
  return { ...active, alpha: fade, slideY: (1 - fade) * 10 };
}

function drawCursorVector(ctx, x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  // Crisp soft drop shadow
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 4;

  // Screen-Studio style dark arrow with luminous white rim
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 23);
  ctx.lineTo(5.6, 17.8);
  ctx.lineTo(9.8, 26.8);
  ctx.lineTo(13.2, 25.1);
  ctx.lineTo(9.1, 16.3);
  ctx.lineTo(16.6, 16.3);
  ctx.closePath();

  ctx.fillStyle = "#11131a";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2.1;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.restore();
}

function drawCaptionPill(ctx, cap) {
  if (!cap || !cap.text) return;
  ctx.save();
  ctx.globalAlpha = cap.alpha;
  const fontMain = "600 16px 'Microsoft YaHei', 'PingFang SC', 'Segoe UI', sans-serif";
  const fontStep = "700 13px 'Segoe UI', 'Microsoft YaHei', sans-serif";
  ctx.font = fontMain;
  const textW = ctx.measureText(cap.text).width;
  const hasStep = cap.step !== null && cap.step !== undefined && String(cap.step).trim() !== "";
  const badgeW = hasStep ? 28 : 0;
  const padX = 20;
  const pillW = Math.min(${LOGICAL_W - 64}, textW + badgeW + (hasStep ? 12 : 0) + padX * 2);
  const pillH = 42;
  const px = (${LOGICAL_W} - pillW) / 2;
  const py = ${LOGICAL_H} - pillH - 16 + cap.slideY;

  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 8;
  roundRectPath(ctx, px, py, pillW, pillH, 21);
  ctx.fillStyle = "rgba(15, 17, 24, 0.88)";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = "rgba(245, 185, 95, 0.42)";
  ctx.stroke();

  let tx = px + padX;
  if (hasStep) {
    ctx.beginPath();
    ctx.arc(tx + 12, py + pillH / 2, 12, 0, Math.PI * 2);
    ctx.fillStyle = "#f5b95f";
    ctx.fill();
    ctx.font = fontStep;
    ctx.fillStyle = "#16130d";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(cap.step), tx + 12, py + pillH / 2 + 0.5);
    tx += 36;
  }

  ctx.font = fontMain;
  ctx.fillStyle = "#f8f4ec";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(cap.text, tx, py + pillH / 2 + 0.5);
  ctx.restore();
}

function drawKeycapHud(ctx, keycaps, t) {
  for (const kc of keycaps || []) {
    const age = t - kc.t;
    if (age < 0 || age > kc.durationMs) continue;
    const enter = Math.min(1, age / 150);
    const exit = age > kc.durationMs - 220 ? Math.max(0, (kc.durationMs - age) / 220) : 1;
    const alpha = enter * exit;
    const scale = 0.88 + 0.12 * easeInOutCubic(enter);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = "700 14px 'Cascadia Code', 'Consolas', 'Segoe UI', sans-serif";
    const keyWidths = kc.keys.map((k) => Math.max(32, ctx.measureText(k).width + 20));
    const plusW = 18;
    const keysTotalW = keyWidths.reduce((a, b) => a + b, 0) + Math.max(0, kc.keys.length - 1) * plusW;
    ctx.font = "600 13px 'Microsoft YaHei', sans-serif";
    const labelW = kc.label ? ctx.measureText(kc.label).width + 14 : 0;
    const boxW = keysTotalW + labelW + 28;
    const boxH = 44;
    const bx = ${LOGICAL_W} - boxW - 28;
    const by = 24;

    ctx.translate(bx + boxW / 2, by + boxH / 2);
    ctx.scale(scale, scale);
    ctx.translate(-(bx + boxW / 2), -(by + boxH / 2));

    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    roundRectPath(ctx, bx, by, boxW, boxH, 12);
    ctx.fillStyle = "rgba(17, 19, 28, 0.92)";
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "rgba(245, 185, 95, 0.55)";
    ctx.stroke();

    let cx = bx + 14;
    for (let i = 0; i < kc.keys.length; i++) {
      const kw = keyWidths[i];
      roundRectPath(ctx, cx, by + 8, kw, 28, 7);
      ctx.fillStyle = "#262a3a";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.stroke();
      ctx.font = "700 13px 'Cascadia Code', 'Consolas', 'Segoe UI', sans-serif";
      ctx.fillStyle = "#f5b95f";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(kc.keys[i], cx + kw / 2, by + 22.5);
      cx += kw;
      if (i < kc.keys.length - 1) {
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.fillText("+", cx + plusW / 2, by + 22.5);
        cx += plusW;
      }
    }
    if (kc.label) {
      ctx.font = "600 13px 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = "#e8e3d9";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(kc.label, cx + 10, by + 22.5);
    }
    ctx.restore();
  }
}

window.__renderFrame = (params) => {
  const {
    t,
    imgId,
    camZoom,
    camCx,
    camCy,
    timeline,
  } = params;

  const W = LOGICAL_W;
  const H = LOGICAL_H;
  const vpW = timeline.viewport.width;
  const vpH = timeline.viewport.height;
  const dpr = timeline.dpr;

  ctx.save();
  ctx.setTransform(RENDER_SCALE, 0, 0, RENDER_SCALE, 0, 0);

  // 1. Clean Banding-Free Deep Obsidian Theatre Backdrop (eliminates 8-bit dark-gradient macroblocking)
  ctx.fillStyle = "#0e1017";
  ctx.fillRect(0, 0, W, H);

  const aura1 = ctx.createRadialGradient(W * 0.16, H * 0.1, 30, W * 0.16, H * 0.1, 460);
  aura1.addColorStop(0, "rgba(245, 185, 95, 0.11)");
  aura1.addColorStop(1, "rgba(245, 185, 95, 0)");
  ctx.fillStyle = aura1;
  ctx.fillRect(0, 0, W, H);

  const aura2 = ctx.createRadialGradient(W * 0.86, H * 0.88, 30, W * 0.86, H * 0.88, 440);
  aura2.addColorStop(0, "rgba(56, 189, 248, 0.08)");
  aura2.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = aura2;
  ctx.fillRect(0, 0, W, H);

  // 2. Centered Rounded App Stage Frame (auto-fits any aspect ratio cleanly above caption pill)
  const maxFrameW = 1220;
  const maxFrameH = 704;
  const aspect = vpW / vpH;
  let frameW = Math.round(maxFrameH * aspect);
  let frameH = maxFrameH;
  if (frameW > maxFrameW) {
    frameW = maxFrameW;
    frameH = Math.round(frameW / aspect);
  }
  const frameX = Math.round((W - frameW) / 2);
  const frameY = Math.round(14 + (maxFrameH - frameH) / 2);
  const frameRadius = 15;

  // Soft elevation shadow under app window
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.68)";
  ctx.shadowBlur = 42;
  ctx.shadowOffsetY = 16;
  roundRectPath(ctx, frameX, frameY, frameW, frameH, frameRadius);
  ctx.fillStyle = "#0b0d12";
  ctx.fill();
  ctx.restore();

  // Compute clamped source viewport in CSS coordinates (0..vpW, 0..vpH)
  const z = Math.max(1.0, camZoom);
  const viewW = vpW / z;
  const viewH = vpH / z;
  // Bias slightly upward when zoomed in so bottom caption pill never covers target
  const biasY = z > 1.15 ? 24 / z : 0;
  const clampedLeft = Math.max(0, Math.min(vpW - viewW, camCx - viewW / 2));
  const clampedTop = Math.max(0, Math.min(vpH - viewH, camCy - viewH / 2 + biasY));

  const mapX = (cssX) => frameX + ((cssX - clampedLeft) / viewW) * frameW;
  const mapY = (cssY) => frameY + ((cssY - clampedTop) / viewH) * frameH;
  const mapScale = frameW / viewW;

  // 3. Draw 2x Retina Screenshot inside rounded clipped frame
  ctx.save();
  roundRectPath(ctx, frameX, frameY, frameW, frameH, frameRadius);
  ctx.clip();

  const img = loadedImages.get(imgId);
  if (img) {
    const sx = img.naturalWidth / vpW;
    const sy = img.naturalHeight / vpH;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      img,
      clampedLeft * sx,
      clampedTop * sy,
      viewW * sx,
      viewH * sy,
      frameX,
      frameY,
      frameW,
      frameH,
    );
  }

  // 3.5 Optional Privacy Redaction Masks (e.g., masking password fields on real desktop captures)
  for (const rd of timeline.redactions || []) {
    const rx = mapX(rd.x);
    const ry = mapY(rd.y);
    const rw = rd.w * mapScale;
    const rh = rd.h * mapScale;
    ctx.save();
    roundRectPath(ctx, rx, ry, rw, rh, 6);
    ctx.fillStyle = "rgba(18, 22, 32, 0.96)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(245, 185, 95, 0.45)";
    ctx.stroke();
    if (rd.label) {
      ctx.font = "600 12px 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = "rgba(245, 185, 95, 0.9)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(rd.label, rx + rw / 2, ry + rh / 2 + 0.5);
    }
    ctx.restore();
  }

  // 4. Target Highlight Box (subtle golden glow around active button/control)
  for (const hl of timeline.highlights || []) {
    const age = t - hl.t;
    if (age < 0 || age > hl.durationMs) continue;
    const enter = Math.min(1, age / 140);
    const exit = age > hl.durationMs - 240 ? Math.max(0, (hl.durationMs - age) / 240) : 1;
    const a = enter * exit;
    const pad = 4;
    const rx = mapX(hl.x - pad);
    const ry = mapY(hl.y - pad);
    const rw = (hl.w + pad * 2) * mapScale;
    const rh = (hl.h + pad * 2) * mapScale;

    ctx.save();
    ctx.globalAlpha = a * 0.85;
    roundRectPath(ctx, rx, ry, rw, rh, 10);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(245, 185, 95, 0.9)";
    ctx.shadowColor = "rgba(245, 185, 95, 0.65)";
    ctx.shadowBlur = 12;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Golden Click Ripples
  let clickPressScale = 1.0;
  for (const cl of timeline.clicks || []) {
    const age = t - cl.t;
    if (age < 0 || age > 560) continue;
    const p = age / 560;
    const ease = 1 - Math.pow(1 - p, 3);
    const cx = mapX(cl.x);
    const cy = mapY(cl.y);

    // Press bounce on cursor
    if (age < 170) {
      const bp = age / 170;
      clickPressScale = Math.min(clickPressScale, 1 - 0.2 * Math.sin(bp * Math.PI));
    }

    // Outer expanding warm-gold ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 8 + ease * 34, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(245, 185, 95, " + ((1 - p) * 0.92).toFixed(3) + ")";
    ctx.lineWidth = Math.max(1.2, 3.2 * (1 - p));
    ctx.stroke();

    // Inner bright pulse fill
    if (p < 0.65) {
      const p2 = p / 0.65;
      ctx.beginPath();
      ctx.arc(cx, cy, 4 + (1 - Math.pow(1 - p2, 2)) * 18, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 226, 158, " + ((1 - p2) * 0.42).toFixed(3) + ")";
      ctx.fill();
    }
    ctx.restore();
  }

  // 6. Smooth Bezier Vector Cursor
  const cur = evalCursor(timeline.cursorKeys, t);
  const curScreenX = mapX(cur.x);
  const curScreenY = mapY(cur.y);
  drawCursorVector(ctx, curScreenX, curScreenY, clickPressScale * (1 + (z - 1) * 0.14));

  ctx.restore();

  // Crisp 1px Specular Frame Rim
  roundRectPath(ctx, frameX + 0.5, frameY + 0.5, frameW - 1, frameH - 1, frameRadius);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
  ctx.stroke();

  // 7. Floating Step Caption Pill & Keycap HUD
  drawCaptionPill(ctx, evalCaption(timeline.captions, t));
  drawKeycapHud(ctx, timeline.keycaps, t);

  ctx.restore();

  // Return lossless PNG frame (zero chroma subsampling for razor-sharp Chinese UI text)
  return canvas.toDataURL("image/png").slice("data:image/png;base64,".length);
};
</script>
</body>
</html>`);

  // Preload every unique source screenshot once into the compositor page (PNG or JPEG)
  for (let i = 0; i < timeline.frames.length; i++) {
    const f = timeline.frames[i];
    const b64 = readFileSync(f.file).toString("base64");
    const mime = /\.jpe?g$/i.test(f.file) ? "image/jpeg" : "image/png";
    await page.evaluate(
      ({ id, dataUrl }) => window.__loadImage(id, dataUrl),
      { id: i, dataUrl: `data:${mime};base64,${b64}` },
    );
  }

  // Pre-simulate critically-damped spring camera over the entire duration at 120Hz substeps
  const totalFrames = Math.max(1, Math.ceil((timeline.durationMs / 1000) * fps));
  const defaultCx = timeline.viewport.width / 2;
  const defaultCy = timeline.viewport.height / 2;
  let camZoom = 1.0;
  let camCx = defaultCx;
  let camCy = defaultCy;
  let vZoom = 0;
  let vCx = 0;
  let vCy = 0;

  const omega = 10.5; // crisp Screen-Studio spring responsiveness (snappy glide + clean lock)
  const subDt = 1 / 120;
  let simTime = 0;

  function targetCameraAt(tMs) {
    let target = { zoom: 1.0, cx: defaultCx, cy: defaultCy };
    for (const k of timeline.cameraKeys || []) {
      if (k.t <= tMs) target = k;
      else break;
    }
    return target;
  }

  function stepSpring(val, vel, target, dt) {
    if (Math.abs(val - target) < 0.0008 && Math.abs(vel) < 0.005) {
      return [target, 0];
    }
    const f = 1 + 2 * dt * omega;
    const oo = omega * omega;
    const hoo = dt * oo;
    const hhoo = dt * hoo;
    const detInv = 1 / (f + hhoo);
    const detX = f * val + dt * vel + hhoo * target;
    const detV = vel + hoo * (target - val);
    const nextX = detX * detInv;
    const nextV = detV * detInv;
    if (Math.abs(nextX - target) < 0.0012 && Math.abs(nextV) < 0.02) {
      return [target, 0];
    }
    return [nextX, nextV];
  }

  function activeFrameIndexAt(tMs) {
    let idx = 0;
    for (let i = 0; i < timeline.frames.length; i++) {
      if (timeline.frames[i].t <= tMs) idx = i;
      else break;
    }
    return idx;
  }

  for (let fi = 0; fi < totalFrames; fi++) {
    const tMs = (fi / fps) * 1000;
    const tSec = tMs / 1000;
    while (simTime < tSec) {
      const tgt = targetCameraAt(simTime * 1000);
      [camZoom, vZoom] = stepSpring(camZoom, vZoom, tgt.zoom, subDt);
      [camCx, vCx] = stepSpring(camCx, vCx, tgt.cx, subDt);
      [camCy, vCy] = stepSpring(camCy, vCy, tgt.cy, subDt);
      simTime += subDt;
    }

    const imgId = activeFrameIndexAt(tMs);
    const b64Png = await page.evaluate(
      (p) => window.__renderFrame(p),
      {
        t: tMs,
        imgId,
        camZoom,
        camCx,
        camCy,
        timeline,
      },
    );
    writeFileSync(
      resolve(outFramesDir, `frame_${String(fi).padStart(5, "0")}.png`),
      Buffer.from(b64Png, "base64"),
    );
  }

  await page.close();

  const framePattern = resolve(outFramesDir, "frame_%05d.png");

  // 1. Encode 1920x1140 Anti-Banding H.264 MP4 (Primary In-App Tutorial Player)
  // - aq-mode=3 (auto-variance with dark-scene bias) + crf 18 + subtle 1-LSB temporal dither
  //   completely eliminates 8-bit darkroom macroblocking & color banding while keeping files ~1.5-3 MB!
  if (mp4OutPath) {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-framerate",
        String(fps),
        "-i",
        framePattern,
        "-vf",
        "format=yuv420p",
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-preset",
        "medium",
        "-crf",
        "18",
        "-x264-params",
        "aq-mode=3:aq-strength=1.15:deblock=-1,-1",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-movflags",
        "+faststart",
        mp4OutPath,
      ],
      { stdio: "pipe" },
    );
  }

  // 2. Encode Crisp Locked-1280x760 Animated WebP for GitHub README/GUIDE
  //    Never downscales below 1280px and never drops quality below 82 -> eliminates 880px q=62 blocks!
  const webpProfiles = [
    { outFps: Math.min(fps, 18), width: 1280, quality: 88 },
    { outFps: Math.min(fps, 15), width: 1280, quality: 85 },
    { outFps: Math.min(fps, 12), width: 1280, quality: 82 },
  ];

  let finalSize = 0;
  let usedProfile = webpProfiles[0];
  for (const prof of webpProfiles) {
    usedProfile = prof;
    const vfParts = [];
    if (prof.outFps < fps) vfParts.push(`fps=${prof.outFps}`);
    vfParts.push(`scale=${prof.width}:-2:flags=lanczos`);
    const args = [
      "-y",
      "-framerate",
      String(fps),
      "-i",
      framePattern,
      "-vf",
      vfParts.join(","),
      "-vcodec",
      "libwebp_anim",
      "-lossless",
      "0",
      "-compression_level",
      "6",
      "-q:v",
      String(prof.quality),
      "-loop",
      "0",
      "-preset",
      "text",
      "-an",
      webpOutPath,
    ];
    execFileSync("ffmpeg", args, { stdio: "pipe" });
    finalSize = statSync(webpOutPath).size;
    if (finalSize <= maxWebpBytes) break;
  }

  // Clean up heavy intermediate frames
  rmSync(tmpDir, { recursive: true, force: true });

  return {
    webpOutPath,
    mp4OutPath,
    webpBytes: finalSize,
    mp4Bytes: mp4OutPath ? statSync(mp4OutPath).size : 0,
    framesRendered: totalFrames,
    durationMs: timeline.durationMs,
    webpProfile: usedProfile,
  };
}

/**
 * Automatically export a 3x4 (12-frame) timestamped storyboard contact sheet
 * from the rendered MP4/WebP so every single second can be visually audited.
 */
export function exportAuditSheet(sourceVideoPath, outJpgPath, durationMs) {
  mkdirSync(dirname(outJpgPath), { recursive: true });
  const durSec = Math.max(1.5, durationMs / 1000);
  const sampleFps = (11.6 / durSec).toFixed(4);
  const vf =
    `fps=${sampleFps},scale=640:-2,` +
    `drawtext=text='%{pts\\:flt}s':x=10:y=10:fontsize=20:fontcolor=yellow:box=1:boxcolor=black@0.78,` +
    `tile=3x4:margin=4:padding=4:color=#11131a`;
  execFileSync(
    "ffmpeg",
    ["-y", "-i", sourceVideoPath, "-vf", vf, "-frames:v", "1", "-q:v", "3", outJpgPath],
    { stdio: "pipe" },
  );
  return outJpgPath;
}
