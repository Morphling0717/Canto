# 安全限制、性能建议与发布检查清单

为防止第三方主题包引入脚本安全问题或拖慢 OBS / 显卡帧率，Canto 在导入和热重载主题包时会在 Rust 后端进行静态校验。本文列出具体配额、语法限制与常见报错处理方式。

---

## 一、文件与资源配额限制

| 检查项 | 上限值 | 说明 |
| :--- | :--- | :--- |
| 包内文件总数 | `<= 120` | 建议合并零散小图标，对称边角使用 `flipX` / `flipY` 复用 |
| 单文件未压缩大小 | `<= 8 MB` | 适用于位图、子集化 `.woff2` 字体以及自制透明 `.mp4` / `.webm` 礼物动画 |
| 整包未压缩总大小 | `<= 32 MB` | 压缩包体积上限 `24 MB`，超出后导入会被拒绝 |
| 单张位图宽高（PNG / WebP） | `<= 2048 × 2048 px` | 超大尺寸纹理请按 `@2x` 实际显示需求裁剪缩放 |
| 整包位图累计总像素 | `<= 24 MP`（`24,000,000` 像素） | 常规主题包一般在 `0.2 MP ~ 2 MP` 左右 |
| 允许的文件扩展名 | `.json` `.css` `.png` `.webp` `.svg` `.woff2` `.mp4` `.webm` `.txt` `.md`（以及无扩展名的 `LICENSE` / `README`） | 严格校验文件头魔数（MP4 `ftyp` / WebM `EBML`）；禁止包含 `.js`、`.mjs`、`.html`、`.wasm`、`.ttf`、`.otf` 等文件 |
| `layers` 图层数量 | `<= 24` | 四个 `plane` 合计最多 24 层 |
| `variants` 变体数量 | `<= 6` | 最多 6 个子变体 |
| `fonts` 字体数量 | `<= 6` | 仅支持 `.woff2` |
| `styles` 样式表数量 | `<= 8`（合并后 `<= 256 KB`） | 支持拆分为多个模块化 CSS 文件 |

---

## 二、CSS 与 SVG 允许及禁止规则

### 1. CSS 语法校验规则

| 类别 | 允许写法 | 禁止写法（触发拦截报错） |
| :--- | :--- | :--- |
| `@` 规则 | `@keyframes`、`@property --*`、`@media`、`@supports`、`@container`、`@font-face` | `@import`（多文件请改用 `theme.json` 中的 `"styles": [...]`）、`@namespace` |
| `url(...)` 引用 | 包内相对路径（如 `url("./assets/bg.svg")`）或 SVG 内部锚点（如 `url("#mask1")`） | 外部链接（`http:` / `https:` / `//` / `file:` / `javascript:`）以及 `data:` Base64 内联资源（请存为包内独立文件） |
| 定位与 `z-index` | `position: relative / absolute / sticky`，`z-index <= 100` | `position: fixed`（会脱离直播源容器覆盖主界面）、`z-index > 100` |
| 字符转义 | 直接书写 UTF-8 字符（如 `content: "✦";`） | 未注释 CSS 中出现反斜杠 `\`（如 `content: "\2726"`；为防止 CSS 转义绕过校验，统一禁止反斜杠） |

### 2. SVG 文件校验规则
`.svg` 必须为合法 UTF-8 文本并包含 `<svg` 标签，不得包含：
- `<script>`、`<foreignObject>`、`<iframe>`、`<object>`、`<embed>`、`<!ENTITY`
- `on*=` 内联事件属性（如 `onload=`、`onclick=`）
- 指向包外的 `href` / `xlink:href` 或 `data:` URI

---

## 三、直播场景交互与性能注意事项

### 1. 禁止对弹幕与 SC 正文做省略号截断
弹幕姬需要完整显示观众发送的长句与 SC 留言。请**不要**对 `[data-canto-part="message-body"]` 或 `[data-canto-part="monument-headline"]` 设置：
- `text-overflow: ellipsis`
- `white-space: nowrap` + `overflow: hidden`
- `-webkit-line-clamp`
- 会截断多行文本的固定 `max-height`

（底部单行进房提示条已内置自动横向往返滚动组件，超长用户名会自动滚动展示，无需手动加省略号。）

### 2. 适配「关闭动画」开关
当用户在面板中关闭动画（根节点 `data-canto-motion="off"`）或系统开启减弱动画时，建议在 `theme.css` 末尾统一停止自定义循环动画：

```css
:root[data-canto-motion="off"] *,
@media (prefers-reduced-motion: reduce) {
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
  transition-duration: 0.01ms !important;
}
```

### 3. 避免在高频滚动列表项上大量叠加 `backdrop-filter: blur()`
在 OBS Browser Source 与 Windows Graphics Capture（Spout2）环境下，如果给**每一条弹幕卡片**都加上较大半径的 `backdrop-filter: blur(16px)`，同屏 20~30 条消息连续滚动时会产生较高的离屏模糊合成开销。
- 静态外层底板只有一个节点，可以酌情使用轻度滤镜；
- 滚动列表内的单条卡片建议优先使用半透明 `rgba()` / `linear-gradient()` 配合 `inset` 细描边表现层次感，帧率更稳定且透明通道边缘更干净。

---

## 四、常见报错排查

| 报错信息 | 常见原因 | 解决方法 |
| :--- | :--- | :--- |
| `CSS 中不允许使用反斜杠转义 '\'` | CSS 中写了 `content: "\2726"` 等 Unicode 转义 | 改为直接写入对应 UTF-8 字符：`content: "✦"` |
| `CSS z-index 超过 100 上限` | 样式表写了 `z-index: 999` 等过大数值 | 调整到 `1 ~ 100` 范围内 |
| `非法的主题包 id` | `id` 含大写字母、空格，或与内置主题 ID 重名 | 改为带前缀的小写连字符 ID，例如 `"author-night-rose"` |
| `引用的文件 "assets/xxx.png" 不在主题包中` | 路径拼写错误或文件名大小写不匹配 | 核对实际文件名，建议统一使用小写加连字符 |
| `自定义字体仅支持高效的 .woff2 格式` | 包内放入了 `.ttf` 或 `.otf` 字体 | 先将字体转换为 `.woff2`（并建议按需子集化）再放入 `fonts/` |
| 根节点条件样式未生效 | 写成了 `[data-canto-layout="..."] .card`，漏掉了 `:root` | 改为 `:root[data-canto-layout="..."] .card` |

---

## 五、发布前自检清单

1. [ ] 运行 `node scripts/build-theme-packs.mjs --verify <主题目录>` 确认无校验报错。
2. [ ] 依次切换到 `01 点歌板`、`03 逐字歌词`、`07 弹幕姬`，确认三个源的配色、边框与挂件位置正常。
3. [ ] 开启「透明棋盘」背景预览，检查容器上下左右四条最外侧边缘，确认没有挂件或阴影被画布边界切出直线。
4. [ ] 将「底板透明度」拉到 `0%` 测试镂空模式，再关闭「显示外框」（或切换 `frameless: true` 变体）测试无框气泡模式。
5. [ ] 在 `07 弹幕姬` 中切换立式（`DM-01`）、交错对谈（`DM-03`）、竖排横卷（`DM-05`）与无框悬浮（`DM-08`），确认各方向及透明底板下均无遮挡、错位与低对比度文字。
6. [ ] 检查普通观众、粉丝团、舰长、提督、总督以及礼物、盲盒、SC、上舰、红包卡片的文字清晰度与层级区分。
7. [ ] 检查多行长弹幕与长 SC 是否完整换行展示，无省略号或半截裁切。
8. [ ] 若为浅色主题（`polarity: "light"`），确认正文与底部状态栏在浅色背景下清晰易读。
9. [ ] 点击面板「试放礼物/上舰特效」，检查 `fx` 粒子颜色与精灵运动轨迹是否协调。
10. [ ] 确认包内图片与字体具备合法分发授权，并在 `theme.json` 中填写准确的 `author`、`version` 与 `license`。
