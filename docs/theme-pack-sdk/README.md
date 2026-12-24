# Canto 主题包开发文档（`declarative:v2`）

本文档介绍如何为 **歌匣（Canto）** 开发自定义主题包（`.canto-theme.zip`）。

Canto 的主题包采用 **纯声明式（Zero-JS）** 方案：只需使用 `theme.json`、标准 CSS 以及常见静态资源（`.png` / `.webp` / `.svg` / `.woff2`），即可同时定制 **`01 点歌板`**、**`03 逐字歌词`** 和 **`07 弹幕姬`** 三个直播源的外观、异形边框、动画与礼物粒子效果。

---

## 文档目录

| 文档 | 说明 |
| :--- | :--- |
| **[`README.md`](./README.md)（本文）** | 整体架构、目录结构、本地开发与热重载流程、命令行打包、官方示例包说明 |
| **[`01-manifest-reference.md`](./01-manifest-reference.md)** | `theme.json` 字段参考（元数据、子变体、颜色变量、`layers` 图层、组件插槽、字体与粒子配置） |
| **[`02-dom-and-css-api.md`](./02-dom-and-css-api.md)** | 三个直播源的 DOM 结构、`data-canto-*` 选择器、公共 CSS 变量与实时音频变量字典 |
| **[`03-art-motion-and-fx-cookbook.md`](./03-art-motion-and-fx-cookbook.md)** | 透明图片导出规范、边缘留白要求，以及异形/圆形边框、九宫格、`@property` 旋转流光等常见实现示例 |
| **[`04-sandbox-limits-and-qa-checklist.md`](./04-sandbox-limits-and-qa-checklist.md)** | 安全沙箱限制、CSS 白名单、常见报错排查、性能优化建议与发布前自检清单 |

---

## 一、布局（Layout）与主题（Theme）的分离机制

在 Canto 中，**布局（信息排列结构）** 与 **主题（视觉样式与装饰资源）** 是相互独立的：

- **`07 弹幕姬`** 提供 7 种排版（立式列表 `DM-01..04/07/08` 与 `vertical-rl` 竖排横卷 `DM-05`）。
- **`01 点歌板`** 提供 6 种排版（主卡片、黑胶唱机、紧凑胶囊、顶部横条等）。
- **`03 逐字歌词`** 提供 10 种排版（双行交错、居中单行、竖排等，带逐字卡拉 OK 扫光）。

开发主题包时，你**不需要**手动实现虚拟滚动、文本换行、盲盒金额计算或歌词时间戳同步：
- 将 `theme.json` 中的 `baseSuite` 设为 `"canvas"`（空白基础模板）后，宿主会提供干净的无装饰语义 DOM 结构；
- 你只需通过 `tokens`（CSS 变量）、`layers`（支持按目标源、横竖方向、布局 ID 过滤的装饰图层）以及 `theme.css` 控制视觉表现，即可同时适配上述三个直播源。

---

## 二、目录结构

一个未打包的主题目录结构如下（打包后为 `<id>.canto-theme.zip`）：

```text
my-theme-pack/
├── theme.json                 # [必需] 主题清单文件
├── theme.css                  # [可选] 主样式表（也可通过 styles 数组拆分为多个 .css 文件）
├── styles/                    # [可选] 模块化拆分的样式表
├── assets/                    # [可选] 图像资源（支持 .png / .webp / .svg）
│   ├── frame.svg              #   矢量边框或异形外框
│   ├── top-ornament.png       #   顶部装饰图
│   ├── corner.png             #   边角装饰图（支持通过 flipX / flipY 镜像复用）
│   └── badge-seal.png         #   卡片角标或 SC / 礼物图标
├── fonts/                     # [可选] 自定义字体文件（仅支持 .woff2，宿主自动生成 @font-face）
│   └── TitleFont.woff2
└── README.md / LICENSE        # [可选] 说明文档与开源/商用授权声明
```

---

## 三、本地开发与热重载（推荐流程）

开发主题包不需要编译 Canto 源码，直接通过桌面客户端挂载本地文件夹即可实时预览：

### 1. 生成可编辑示例工程
1. 打开 Canto 桌面端，切换到 **「04 放映室」**，点击上方 **「主题套装」 → 「导入 / 管理外部主题包 (.zip)」**。
2. 点击 **「官方 8+1 参考示例包」**，任选一套模板点击 **「生成源码」**（例如异形圆窗示例 `canto-prism-cathedral` 或常规矩形示例 `canto-ref-nocturne`）。
3. 客户端会将完整源码解压到本地主题工作区并直接挂载。点击该主题卡片上的 **「打开源码」** 即可用 VS Code 打开编辑。

> 你也可以自己新建一个包含 `theme.json` 的任意本地文件夹，把路径粘贴到面板的输入框中点击 **「挂载开发目录」**。

### 2. 配置 JSON Schema 自动补全
在 `theme.json` 顶部添加 `$schema` 字段（如果基于仓库目录开发，指向 `../../schema/canto-theme-v2.schema.json`；独立目录开发可将 [`theme-packs/schema/canto-theme-v2.schema.json`](../../theme-packs/schema/canto-theme-v2.schema.json) 复制到本地），VS Code 会自动提供字段类型检查、枚举补全与中文注释。

### 3. 修改与热重载
编辑并保存 `theme.json`、`theme.css` 或替换 `assets/` 下的图片后，在主题包管理窗口点击对应卡片的 **「热重载」**：
- 客户端会重新执行静态校验并即时刷新桌面预览、OBS Browser Source 以及 Spout2 输出画面，无需重启软件或刷新 OBS；
- 若 JSON 字段或 CSS 规则不符合沙箱规范，界面上会直接提示具体报错原因。

### 4. 导出 `.canto-theme.zip`
- **客户端导出**：点击主题卡片上的 **「导出 ZIP」**，即可生成 `.canto-theme.zip` 分发包。
- **命令行校验与打包**（适合使用 Git 管理多个主题项目）：
  ```powershell
  # 静态校验单个未压缩主题目录
  node scripts/build-theme-packs.mjs --verify ./my-theme-pack

  # 校验并打包输出 <id>.canto-theme.zip 到指定目录
  node scripts/build-theme-packs.mjs --pack ./my-theme-pack ./dist
  ```

---

## 四、官方参考主题包说明（`theme-packs/examples/`）

仓库的 [`theme-packs/examples/`](../../theme-packs/examples/) 目录下提供了 **9 套完整的 `declarative:v2` 主题包源码**（全部基于 `baseSuite: "canvas"` 从零编写，打包成品位于 [`theme-packs/dist/`](../../theme-packs/dist/)），其中既包含全部 8 套内置主题的独立包版本，也包含 1 套展示**非矩形圆形/椭圆异形窗口**的示例包：

| 目录 / 包 ID | 极性 | 主要实现特点（适合参考的写法） |
| :--- | :--- | :--- |
| **`canto-prism-cathedral`** | 暗色 | **非矩形异形圆窗示例**：彻底隐藏默认矩形底板，针对立式弹幕（椭圆）、点歌板（正圆）、歌词横条（两端半圆弧）分别挂载法线对齐的镂空几何蕾丝 SVG 外环与多边形晶体星云底幕；配合内切安全内边距、`mask-image` 滚动渐隐、`@property` 旋转流光与 `--canto-audio-bass` 低音能量联动 |
| **`canto-ref-nocturne`** | 暗色 | 顶部居中大尺寸挂件、竖条纹渐变底板、`flipX: true` 四角单图镜像复用、斜切八角卡片 |
| **`canto-ref-morpho`** | 暗色 | 矢量尖拱内框（`anchor: "inset"`）、左上与右下双蝴蝶动态挂件、全框/纯无框双变体切换 |
| **`canto-ref-velvet-lace`** | 暗色 | 底部横贯花边图层、双层虚线描边卡片、礼物与 SC 独立印章图标 |
| **`canto-ref-astral`** | 暗色 | `clip-path` 45° 八角切角视窗、背景平面（`plane: "backdrop"`）叠加 SVG 网格底纹 |
| **`canto-ref-sakura`** | 暗色 | 右上角悬垂花枝摆动动效（`motion: "branch_sway"`）、两侧轴线装饰与花瓣飘落粒子（`petal_fall`） |
| **`canto-ref-cyber`** | 暗色 | `clip-path: polygon(...)` 机能斜切直角卡片、`plane: "ambient"` 扫描线动效与等宽字体配置 |
| **`canto-ref-playbill`** | **亮色** | 浅色纸本高对比度深色字、总督卡片采用深酒红反差配色、右上流苏摆动动效 |
| **`canto-ref-pastel`** | **亮色** | 浅色双色描边外框、圆角气泡卡片、柔和投影与浅色状态栏配色 |
