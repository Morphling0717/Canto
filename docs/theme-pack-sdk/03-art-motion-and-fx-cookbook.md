# 美术资源规范与常见样式示例

直播叠加源（OBS Browser Source、Spout2 共享纹理、Shoost 等）通常以透明背景直接叠加在 Live2D 模型和动态场景上方，对半透明边缘与容器边界的要求比普通网页更高。本文整理了切图导出注意事项以及几种常用视觉效果的实现写法。

---

## 一、透明美术资源导出规范

### 1. 分辨率建议（`@2x`）
- 考虑到主播在 1080p / 2K 画布中放大局部或开启 Spout2 `2x` 渲染，建议位图按 **CSS 实际显示尺寸的 2 倍（`@2x`）** 导出（例如 CSS 宽度 `130px` 的顶部挂件，导出宽度约 `260px ~ 420px` 即可）。
- 单张 PNG / WebP 最大尺寸限制为 `2048×2048`，整包位图累计像素上限为 `24 MP`。线框、几何花边、底纹建议优先使用 `.svg`。

### 2. 使用 Straight Alpha（非预乘透明通道）避免黑边/灰边
如果半透明羽化或发光图层在导出时混入了画布的黑色或白色背景色，叠加到直播画面上会出现一圈明显的灰边或白边：
- 导出前请关闭软件中的背景底色图层（保持纯透明，**不要把棋盘格画进图片**）；
- 半透明发光像素的 RGB 通道应保持发光本身的颜色（例如淡蓝色发光边缘应为 `rgba(103, 232, 249, 0.25)`，而不是混入黑底后的深灰色），导出为标准 PNG-32 或透明 WebP。

### 3. 画布四边留白（避免装饰图或阴影被视口硬切）
直播源的 DOM 容器有固定宽高边界。如果挂件设置负偏移超出容器（如 `x: "-10px"`），或外框紧贴 `inset: 0` 同时带有 `box-shadow` 外发光，超出视口的部分会被直接截断成一条突兀的直线。
- **建议做法**：
  - 让主边框距离容器四边保留 `14px ~ 34px` 的内缩余量；
  - 前景挂件（`plane: "breakout"`）使用正值偏移（如 `x: "12px", y: "4px"`），使其向内跨过边框形成层次感，同时最外侧像素仍保持在容器边界以内（确保容器最外一圈像素完全透明）。

### 4. 浅色主题对比度
- 浅色背景主题请在 `theme.json` 中设置 `"polarity": "light"`。
- 普通卡片的正文字色 `tokens.textColor` 与卡片底色 `tokens.cardBg` 建议保持 **WCAG >= 4.5:1** 的对比度（如浅暖白底配深褐色或深紫黑色文字）。
- 如果浅色主题中某些特殊卡片（如总督或 SC）使用了深色背景，记得同步将该卡片内的昵称、正文与时间戳改为浅色。

---

## 二、常见进阶样式写法示例

### 示例 1：实现非矩形异形窗口（圆形 / 椭圆蕾丝花窗）

内置主题多为矩形或切角矩形，但你可以完全打破矩形边界，做出圆形、椭圆形、花环镜框或异形画卷（完整源码参考 [`theme-packs/examples/canto-prism-cathedral/`](../../theme-packs/examples/canto-prism-cathedral/)）。

核心思路分为三步：

**第 1 步：在 `theme.css` 中隐藏三个源的默认矩形底板与线框**
```css
[data-canto-part="stage-backdrop"],
[data-canto-part="stage-frame"],
[data-canto-part="board-backdrop"],
[data-canto-part="board-frame"],
.canto-couture-layer-bg,
.canto-couture-layer-frame {
  background: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
}
```

**第 2 步：在 `theme.json` 的 `backdrop` 与 `frame` 层分别挂载异形底幕与异形外框**
之所以把底幕放在 `backdrop` 层、把花边放在 `frame` 层，是为了让面板的「底板透明度」滑杆依然生效——用户把底板拉到 `0%` 时，圆形背景球面消失，镂空蕾丝圆环依然保留：
```json
"layers": [
  {
    "id": "oval-dome",
    "plane": "backdrop",
    "src": "./assets/prism-dome-oval.svg",
    "targets": ["danmaku"],
    "orientations": ["portrait"],
    "anchor": "stretch",
    "objectFit": "fill"
  },
  {
    "id": "oval-lace-ring",
    "plane": "frame",
    "src": "./assets/prism-lace-oval.svg",
    "targets": ["danmaku"],
    "orientations": ["portrait"],
    "anchor": "stretch",
    "objectFit": "fill"
  }
]
```
> **提示**：针对竖屏弹幕（椭圆）、点歌板（接近正圆）和逐字歌词（扁宽横条），建议分别提供对应宽高比的 SVG 外框并通过 `targets` / `orientations` 过滤，这样镂空花边不会因为宽高比差异而被拉扁。

**第 3 步：用容器尺寸单位（`cqw` / `cqh`）与 `stageMask` 适配所有排版与任意宽度**
弹幕姬支持 7 种空间排版、点歌板支持 6 种排版、逐字歌词支持 10 种排版，且主播会自由调节组件宽度（`280px ~ 1200px`）。为了让异形窗口在切换排版或拉宽/缩窄时都不出框、不吃字：
1. **不要在 `[data-canto-part="stream"]` 底部加透明渐隐 `mask-image`**：宿主滚动容器已经内置了「仅在向上溢出时显示顶部 14px 渐隐、底部始终 100% 完整留白」的机制；如果在底部加渐隐遮罩，会导致最新一条弹幕下半截被淡化吃掉。
2. **使用 `cqw` / `cqh` 配合 `stageMask` 控制异形内腔边距**，并叠加 `--canto-stage-pad-scale`（响应设置面板的「框内留白」滑杆）与 `--canto-status-reserve`（为底部进房欢迎条预留高度）：
```css
/* 竖屏弹幕：随容器宽高比例自动贴合椭圆内圈，任意宽度都不偏移 */
:root[data-canto-source="danmaku"][data-canto-layout="signature"] {
  --canto-viewport-padding:
    max(96px, calc(13.8cqh + (6px * var(--canto-stage-pad-scale, 1))))
    calc(10.5cqw + (10px * var(--canto-stage-pad-scale, 1)))
    max(56px, calc(9.2cqh + (8px * var(--canto-stage-pad-scale, 1))))
    calc(10.5cqw + (10px * var(--canto-stage-pad-scale, 1)));
}

/* 点歌板区分正圆主舞台 (BRD-01)、宽画幅分栏版式 (BRD-02/03/05/06) 与扁长广播条 (BRD-04) */
:root[data-canto-source="board"][data-canto-layout="orbital_timeline"] [data-canto-part="hero-card"] { width: 80%; margin: 0 auto; }
:root[data-canto-source="board"]:not([data-canto-layout="orbital_timeline"]):not([data-canto-layout="broadcast_bar"]) {
  --canto-shell-padding: 40px 44px 34px 44px;
  --canto-cavity-radius: 34px;
}
:root[data-canto-source="board"][data-canto-layout="broadcast_bar"] {
  --canto-shell-padding: 24px 52px 22px 52px;
  --canto-cavity-radius: 999px;
}
```

---

### 示例 2：使用 `@property` 实现平滑旋转的流光边框

沙箱支持声明以 `--` 开头的 CSS Houdini `@property` 自定义属性，可用于对 `conic-gradient` 角度做原生 60fps 插值动画：

```css
@property --border-angle {
  syntax: "<angle>";
  inherits: false;
  initial-value: 0deg;
}

@keyframes spin-border {
  to {
    --border-angle: 360deg;
  }
}

[data-canto-part="chat-card"][data-canto-tier="governor"] {
  border: 1.5px solid transparent;
  background:
    linear-gradient(135deg, rgba(36, 20, 78, 0.94), rgba(18, 22, 48, 0.95)) padding-box,
    conic-gradient(from var(--border-angle), #818cf8, #67e8f9, #fde68a, #f472b6, #818cf8) border-box;
  animation: spin-border 6s linear infinite;
}
```

---

### 示例 3：联动实时音频变量（`--canto-audio-bass` / `--canto-audio-level`）

播放音乐时，`01 点歌板` 与 `03 逐字歌词` 根节点会以 30Hz 更新 `--canto-audio-level`（整体音量 `0~1`）与 `--canto-audio-bass`（低频鼓点 `0~1`），可直接在纯 CSS 中实现随节奏变化的发光或微缩放：

```css
:root[data-canto-source="board"][data-canto-playing="true"] [data-canto-part="cover-frame"] {
  scale: calc(1 + var(--canto-audio-bass, 0) * 0.045);
  box-shadow:
    0 0 calc(10px + var(--canto-audio-bass, 0) * 22px) var(--canto-pack-accent),
    0 0 calc(4px + var(--canto-audio-level, 0) * 14px) var(--canto-pack-secondary);
  transition: box-shadow 60ms linear, scale 60ms linear;
}
```

---

### 示例 4：使用 `nineSliceFrame` 实现任意宽高比不拉伸的雕花方框

如果做的是矩形雕花外框，直接拉伸整张图片会导致四角花纹变形。准备一张四角带有固定花纹的 SVG 或 PNG，使用 `components.nineSliceFrame` 即可按九宫格方式切分：

```json
"components": {
  "nineSliceFrame": {
    "src": "./assets/ornate-frame-9slice.svg",
    "slice": "64",
    "width": "24px",
    "inset": "14px",
    "repeat": "round"
  }
}
```

---

### 示例 5：`clip-path` 多边形切角气泡与外层阴影

对卡片本身设置 `clip-path: polygon(...)` 会把元素自身的 `box-shadow` 一并裁掉。需要保留阴影时，可将 `filter: drop-shadow(...)` 写在外层包装节点 `.canto-canvas-item-box` 上：

```css
.canto-canvas-item-box {
  filter: drop-shadow(0 4px 10px rgba(8, 5, 20, 0.4));
}

[data-canto-part="chat-card"] {
  border-radius: 0;
  clip-path: polygon(
    10px 0%, calc(100% - 10px) 0%, 100% 10px,
    100% calc(100% - 10px), calc(100% - 10px) 100%,
    10px 100%, 0% calc(100% - 10px), 0% 10px
  );
}
```

---

### 示例 6：在主题包里自制透明上舰 / 礼物全屏动画（`ceremony.animations`）

如果你希望给自己的主题制作完全原创的上舰或礼物动画（类似 B 站官方全屏动效，且无需写任何 JavaScript），可以在 `theme.json` 中使用 `ceremony.animations`：

```json
"ceremony": {
  "preferCustom": true,
  "animations": {
    "guardCaptain": {
      "kind": "vap",
      "video": "./assets/captain-vap.mp4",
      "layout": "./assets/captain-vap.json"
    },
    "giftHighValue": {
      "kind": "webm_alpha",
      "video": "./assets/starlight-burst.webm",
      "durationMs": 4500
    },
    "giftMap": {
      "32092": {
        "kind": "image",
        "image": "./assets/custom-car.webp",
        "durationMs": 3800
      }
    }
  }
}
```

制作透明视频的小提示：
1. **使用 VP9 透明 WebM（最简单）**：从 AE 导出带透明通道的 PNG 序列或 ProRes 4444，用 ffmpeg 执行 `ffmpeg -i input.mov -c:v libvpx-vp9 -pix_fmt yuva420p -b:v 1.5M -an out.webm` 即可得到极小体积且无黑边的透明视频（单文件上限 `8 MB`）。
2. **使用 VAP 双区透明 MP4 + JSON（兼容 B 站同款格式，支持动态合成观众头像铭牌）**：使用腾讯开源 VAP 工具导出 `mp4 + json`，若需要自动嵌入观众头像和昵称横幅，在 VAP 工程中将动态图层标签命名为 `live.guard.purchase.animation.own` 即可。
