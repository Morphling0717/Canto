/**
 * Renders an authentic 1920x1080 transparent Canto Foreground Stage overlay
 * (Song Request Board top-right + Karaoke Lyrics bottom-center + Audio Spectrum)
 * as raw premultiplied BGRA bytes (`target/tutorial-tmp/canto_stage_fg.bgra`)
 * for live Spout2 feeding into real Shoost v0.17.2!
 */
import { mkdirSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { launchDirectorBrowser } from "./lib/director.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../..");
const OUT_BGRA = resolve(REPO_ROOT, "target/tutorial-tmp/canto_stage_fg.bgra");
const OUT_PNG = resolve(REPO_ROOT, "target/tutorial-tmp/canto_stage_fg.png");
const W = 1920;
const H = 1080;

const HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${W}px;
    height: ${H}px;
    background: transparent !important;
    overflow: hidden;
    font-family: "Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif;
    color: #f8f5ef;
    -webkit-font-smoothing: antialiased;
  }

  /* Top-right Song Request Board (authentic Canto Firefly Glass look) */
  .board {
    position: absolute;
    top: 42px;
    right: 46px;
    width: 418px;
    border-radius: 22px;
    background: linear-gradient(155deg, rgba(16, 19, 29, 0.88), rgba(11, 13, 20, 0.82));
    border: 1.5px solid rgba(245, 185, 95, 0.42);
    box-shadow: 0 22px 54px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.14);
    padding: 20px 22px 18px;
  }
  .board-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 14px;
  }
  .board-title {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 17px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: #fff8eb;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #f5b95f;
    box-shadow: 0 0 12px #f5b95f;
  }
  .pill {
    font-size: 12px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 999px;
    background: rgba(245, 185, 95, 0.18);
    border: 1px solid rgba(245, 185, 95, 0.45);
    color: #f5b95f;
  }
  .now-card {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px 14px;
    border-radius: 15px;
    background: linear-gradient(135deg, rgba(245, 185, 95, 0.18), rgba(56, 189, 248, 0.1));
    border: 1px solid rgba(245, 185, 95, 0.35);
    margin-bottom: 14px;
  }
  .disc {
    width: 52px;
    height: 52px;
    border-radius: 50%;
    background: radial-gradient(circle at 35% 35%, #f5b95f 0%, #2a375e 52%, #0e1426 100%);
    border: 2px solid rgba(255, 255, 255, 0.35);
    box-shadow: 0 0 18px rgba(245, 185, 95, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    font-weight: 800;
    color: #16130d;
  }
  .now-title { font-size: 18px; font-weight: 800; color: #ffffff; }
  .now-sub { font-size: 13px; color: rgba(244, 240, 232, 0.78); margin-top: 2px; }
  .q-list { display: flex; flex-direction: column; gap: 8px; }
  .q-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    border-radius: 11px;
    background: rgba(255, 255, 255, 0.055);
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 14px;
  }
  .q-row.sc {
    background: linear-gradient(90deg, rgba(245, 185, 95, 0.22), rgba(245, 185, 95, 0.06));
    border-color: rgba(245, 185, 95, 0.45);
  }
  .q-left { display: flex; align-items: center; gap: 10px; font-weight: 700; }
  .q-idx { font-size: 12px; color: #f5b95f; width: 20px; }
  .q-tag {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.18);
    color: #7dd3fc;
  }
  .q-tag.gold {
    background: #f5b95f;
    color: #18130a;
  }

  /* Bottom-center Morpho-Stage Karaoke Lyrics + Audio Spectrum */
  .lyrics-wrap {
    position: absolute;
    left: 50%;
    bottom: 62px;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: 1120px;
  }
  .spectrum {
    display: flex;
    align-items: flex-end;
    justify-content: center;
    gap: 6px;
    height: 36px;
  }
  .bar {
    width: 6px;
    border-radius: 999px;
    background: linear-gradient(180deg, #38bdf8, #f5b95f);
    box-shadow: 0 0 12px rgba(56, 189, 248, 0.55);
  }
  .lyric-plaque {
    padding: 18px 46px 20px;
    border-radius: 999px;
    background: linear-gradient(90deg, rgba(12, 16, 28, 0) 0%, rgba(12, 16, 28, 0.84) 16%, rgba(12, 16, 28, 0.84) 84%, rgba(12, 16, 28, 0) 100%);
    text-align: center;
  }
  .lyric-main {
    font-size: 46px;
    font-weight: 900;
    letter-spacing: 0.05em;
    line-height: 1.24;
    text-shadow: 0 4px 20px rgba(0, 0, 0, 0.82), 0 0 28px rgba(56, 189, 248, 0.35);
    white-space: nowrap;
  }
  .sung {
    background: linear-gradient(90deg, #f5b95f 0%, #fff0c4 52%, #38bdf8 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    filter: drop-shadow(0 0 14px rgba(245, 185, 95, 0.45));
  }
  .unsung {
    color: rgba(248, 245, 239, 0.72);
  }
  .lyric-next {
    margin-top: 6px;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 0.06em;
    color: rgba(226, 232, 240, 0.72);
    text-shadow: 0 2px 10px rgba(0, 0, 0, 0.85);
  }
</style>
</head>
<body>
  <div class="board">
    <div class="board-head">
      <div class="board-title"><span class="dot"></span>歌匣点歌台 · CANTO</div>
      <span class="pill">ON AIR · 3 待播</span>
    </div>
    <div class="now-card">
      <div class="disc">晴</div>
      <div>
        <div class="now-title">晴天 · 周杰伦</div>
        <div class="now-sub">正在播放 · 01:18 / 04:29 · +2K</div>
      </div>
    </div>
    <div class="q-list">
      <div class="q-row sc">
        <div class="q-left"><span class="q-idx">01</span><span>夜曲 · 周杰伦</span></div>
        <span class="q-tag gold">SC ¥50 置顶</span>
      </div>
      <div class="q-row">
        <div class="q-left"><span class="q-idx">02</span><span>打上花火 · 米津玄師</span></div>
        <span class="q-tag">星尘舰长</span>
      </div>
      <div class="q-row">
        <div class="q-left"><span class="q-idx">03</span><span>稻香 · 周杰伦</span></div>
        <span class="q-tag">一杯乌龙茶</span>
      </div>
    </div>
  </div>

  <div class="lyrics-wrap">
    <div class="spectrum" id="spec"></div>
    <div class="lyric-plaque">
      <div class="lyric-main">
        <span class="sung">吹着前奏望着天空 </span><span class="unsung">我想起花瓣试着掉落</span>
      </div>
      <div class="lyric-next">为你翘课的那一天 花落的那一天</div>
    </div>
  </div>
  <script>
    const heights = [10, 18, 26, 16, 32, 24, 36, 28, 20, 34, 26, 18, 30, 22, 14, 28, 36, 24, 18, 26, 14, 10];
    const spec = document.getElementById("spec");
    for (const h of heights) {
      const d = document.createElement("div");
      d.className = "bar";
      d.style.height = h + "px";
      spec.appendChild(d);
    }
  </script>
</body>
</html>`;

async function main() {
  mkdirSync(dirname(OUT_BGRA), { recursive: true });
  const browser = await launchDirectorBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.setContent(HTML, { waitUntil: "load" });
    await page.waitForTimeout(150);
    // Capture true transparent PNG (omitBackground: true)
    const pngBuf = await page.screenshot({ path: OUT_PNG, type: "png", omitBackground: true });
    // Decode PNG to premultiplied BGRA bytes via Canvas 2D inside browser!
    const bgraB64 = await page.evaluate(async (b64) => {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = "data:image/png;base64," + b64;
      });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
      const bgra = new Uint8Array(rgba.length);
      for (let i = 0; i < rgba.length; i += 4) {
        const a = rgba[i + 3] / 255;
        // Premultiplied BGRA for Canto's FxShaderPipeline::render_post_fx(src_premul)
        bgra[i] = Math.round(rgba[i + 2] * a);
        bgra[i + 1] = Math.round(rgba[i + 1] * a);
        bgra[i + 2] = Math.round(rgba[i] * a);
        bgra[i + 3] = rgba[i + 3];
      }
      // Chunked base64 encode
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bgra.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bgra.subarray(i, i + chunk));
      }
      return btoa(bin);
    }, pngBuf.toString("base64"));

    const raw = Buffer.from(bgraB64, "base64");
    writeFileSync(OUT_BGRA, raw);
    console.log(`[OK] Exported 1920x1080 premul BGRA (${raw.length} bytes) -> ${OUT_BGRA}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[ERROR]", err);
  process.exit(1);
});
