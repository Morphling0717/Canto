# `theme.json` 配置参考（`declarative:v2`）

主题包根目录必须包含 UTF-8 编码（无 BOM）的 `theme.json`。本文列出 `themeApiVersion: 2`（`renderMode: "declarative:v2"`）支持的所有字段、类型约束与默认值。

---

## 一、完整配置示例

```json
{
  "$schema": "../../schema/canto-theme-v2.schema.json",
  "themeApiVersion": 2,
  "renderMode": "declarative:v2",
  "id": "demo-medallion-theme",
  "name": "星云圆窗",
  "subtitle": "三源配套异形蕾丝边框主题",
  "version": "1.0.0",
  "author": "YourName",
  "license": "MIT",
  "description": "适用于弹幕姬、点歌板与逐字歌词的三源主题包示例。",
  "polarity": "dark",
  "baseSuite": "canvas",
  "targets": ["danmaku", "board", "lyrics"],
  "emblemLabel": "STARLIGHT STAGE",
  "ambientPreset": "custom",
  "variants": [
    { "id": "full", "label": "完整外框", "description": "显示底幕、边框与全部装饰挂件", "frameless": false },
    { "id": "hollow", "label": "镂空外框", "description": "隐藏底幕，仅保留外框与挂件", "frameless": false },
    { "id": "frameless", "label": "无框气泡", "description": "隐藏外框与底幕，仅渲染消息卡片", "frameless": true }
  ],
  "tokens": {
    "accent": "#818cf8",
    "secondary": "#67e8f9",
    "bgColor": "#15163a",
    "textColor": "#f8fafc",
    "mutedColor": "#c7d2fe",
    "strokeColor": "#08091c",
    "cardBg": "rgba(18, 20, 54, 0.86)",
    "borderColor": "rgba(165, 180, 252, 0.52)",
    "headerBg": "rgba(17, 19, 48, 0.90)",
    "headerText": "#e0e7ff",
    "monumentBg": "linear-gradient(135deg, rgba(67, 56, 202, 0.90), rgba(23, 25, 68, 0.94))",
    "monumentBorder": "#a5b4fc",
    "monumentText": "#f8fafc",
    "governorBg": "linear-gradient(135deg, #eef2ff 0%, #e0f2fe 52%, #f3e8ff 100%)",
    "governorText": "#1e1b4b",
    "governorBorder": "#fde68a",
    "amountBg": "linear-gradient(90deg, #4f46e5, #0891b2)",
    "amountText": "#fef9c3",
    "karaokeFill": "#a5f3fc",
    "karaokeGlow": "#818cf8"
  },
  "layers": [
    {
      "id": "dome-bg",
      "plane": "backdrop",
      "src": "./assets/dome-oval.svg",
      "targets": ["danmaku"],
      "orientations": ["portrait"],
      "variants": ["full"],
      "anchor": "stretch",
      "objectFit": "fill"
    },
    {
      "id": "lace-frame",
      "plane": "frame",
      "src": "./assets/lace-oval.svg",
      "targets": ["danmaku"],
      "orientations": ["portrait"],
      "anchor": "stretch",
      "objectFit": "fill"
    },
    {
      "id": "top-bow",
      "plane": "breakout",
      "src": "./assets/top-bow.png",
      "anchor": "top-center",
      "y": "4px",
      "width": "132px",
      "motion": "crown_float"
    }
  ],
  "components": {
    "cardOrnament": "./assets/star-seal.png",
    "governorCrest": "./assets/star-seal.png",
    "giftSeal": "./assets/star-seal.png",
    "superChatSeal": "./assets/star-seal.png",
    "guardSeal": "./assets/star-seal.png",
    "blindBoxSeal": "./assets/star-seal.png",
    "boardHeroOrnament": "./assets/star-seal.png",
    "vinylCenterLabel": "./assets/star-seal.png"
  },
  "fonts": [
    {
      "family": "CustomTitleFont",
      "src": "./fonts/CustomTitleFont.woff2",
      "weight": "100 900",
      "style": "normal"
    }
  ],
  "typography": {
    "displayFont": "\"CustomTitleFont\", \"Microsoft YaHei UI\", sans-serif",
    "bodyFont": "\"HarmonyOS Sans SC\", \"Microsoft YaHei UI\", sans-serif",
    "monoFont": "\"JetBrains Mono\", Consolas, monospace"
  },
  "fx": {
    "sprites": ["star4", "prism", "orb"],
    "choreography": "spiral_vortex",
    "colors": ["#a5b4fc", "#67e8f9", "#fde68a"],
    "gravityScale": 0.7,
    "speedScale": 1.1,
    "sizeScale": 1.05,
    "shockwaveRing": true
  },
  "styles": ["./theme.css"]
}
```

---

## 二、顶层元数据字段

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `themeApiVersion` | `1 \| 2` | **是** | — | 协议版本号，新主题填 `2`。 |
| `renderMode` | `"declarative:v2"` | **是** | — | 渲染模式声明，新主题填 `"declarative:v2"`（向下兼容 `"declarative:v1"`）。 |
| `id` | `string` | **是** | — | 主题唯一 ID，正则 `^[a-z0-9][a-z0-9_-]{1,31}$`（2~32 位小写字母、数字、`-`、`_`）。不能与内置主题 ID（`nocturne`、`morpho`、`velvet_lace`、`astral`、`sakura`、`cyber`、`playbill`、`pastel`）或保留字（`canvas`、`default`、`builtin`、`api` 等）冲突。安装后运行时 ID 为 `ext:<id>`。 |
| `name` | `string` | **是** | — | 界面显示的主题名称。 |
| `subtitle` | `string` | 否 | `""` | 简短副标题，显示在主题选择卡片上。 |
| `version` | `string` | 否 | `"1.0.0"` | 版本号（语义化版本格式，同 `id` 重新导入时会覆盖更新）。 |
| `author` | `string` | 否 | `""` | 作者名称。 |
| `license` | `string` | 否 | `""` | 许可证或授权说明（如 `"MIT"`、`"CC-BY-NC-4.0"`）。 |
| `description` | `string` | 否 | `""` | 主题详细描述。 |
| `polarity` | `"dark" \| "light"` | 否 | `"dark"` | 明暗极性。暗色背景填 `"dark"`，浅色背景**必须**填 `"light"`。宿主会根据该字段自动调整无框文字描边色、状态栏对比度，并在该主题包被停用或卸载时回退至相同极性的内置主题（亮色回退至 `pastel`，暗色回退至 `nocturne`）。 |
| `baseSuite` | `"canvas"` 或内置主题 ID | 否 | `"canvas"` (`v2`) | 基础模板。**推荐填 `"canvas"`（空白基础模板）**，不包含任何内置皮肤的遗留图片或私有样式。如果只想基于某套内置皮肤做微调改色，也可以填对应内置主题 ID。 |
| `targets` | `Array<"danmaku" \| "board" \| "lyrics">` | 否 | 三项全开 | 声明支持的直播源：`danmaku`（弹幕姬）、`board`（点歌板）、`lyrics`（逐字歌词）。 |
| `emblemLabel` | `string` | 否 | `""` | 顶部标题栏默认文案（用户未在设置中填写自定义标题时使用）。 |
| `ambientPreset` | `string` | 否 | `"none"` | 内置特效母题映射，自定义主题一般填 `"custom"` 或 `"none"`。 |

---

## 三、子变体配置（`variants`，最多 6 个）

单个主题包内可定义最多 6 个可选变体。启用该主题后，右侧设置面板会自动渲染变体切换按钮：

| 字段 | 类型 | 必填 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `string` | **是** | 变体标识（小写字母、数字、`-`、`_`，最长 24 字符）。数组第一项为默认变体。 |
| `label` | `string` | **是** | 按钮显示文案（如 `"完整外框"`、`"无框气泡"`）。 |
| `description` | `string` | 否 | 辅助说明文案。 |
| `frameless` | `boolean` | 否 | 设为 `true` 时，切换到该变体会自动隐藏外框、底板以及所有 `layers` 图层，仅保留内部消息卡片。 |

变体可通过两种方式控制表现：
1. 在 `layers[i].variants` 数组中指定该图层仅在哪些变体下渲染；
2. 在 `theme.css` 中使用 `:root[data-canto-variant="<变体ID>"]` 编写条件样式。

---

## 四、颜色与渐变变量（`tokens`）

`tokens` 中声明的值经过格式校验后，会自动作为 `--canto-pack-*` CSS 变量注入在直播源根节点上。

> 支持 `#hex`、`rgb()`、`rgba()`、`hsl()`，部分背景字段支持 `linear-gradient()` / `radial-gradient()`。出于安全隔离原因，值内不允许包含 `;`、`{`、`}`、`<`、`>`、`\` 或 `url()`。

| 字段 | 映射的 CSS 变量 | 用途 |
| :--- | :--- | :--- |
| `accent` | `--canto-pack-accent` | 主强调色（高亮边框、徽章、进度条起点色） |
| `secondary` | `--canto-pack-secondary` | 辅助强调色（双色渐变终点、点歌人标识、盲盒正收益颜色） |
| `bgColor` | `--canto-pack-bg` | 默认矩形底板背景色（若使用 SVG 异形底板，可在 CSS 中将默认底板设为透明） |
| `textColor` | `--canto-pack-text` | 主要正文字色（浅色主题建议使用深色文字，保证与 `cardBg` 对比度 >= 4.5:1） |
| `mutedColor` | `--canto-pack-muted` | 次要信息字色（时间戳、歌手名、队列序号等） |
| `strokeColor` | `--canto-pack-stroke` | 透明无框模式下的文字外描边颜色 |
| `cardBg` | `--canto-pack-card-bg` | 普通弹幕卡片、点歌板卡片与待播列表项的背景色 |
| `borderColor` | `--canto-pack-border` | 默认内框及普通卡片边框色 |
| `headerBg` / `headerText` | `--canto-pack-header-bg` / `-text` | *(可选)* 顶部标题胶囊的背景与文字颜色 |
| `monumentBg` / `monumentBorder` / `monumentText` | `--canto-pack-monument-*` | *(可选)* 付费与特殊事件卡片（SC、上舰、礼物、盲盒、红包）的背景、边框与文字色 |
| `governorBg` / `governorBorder` / `governorText` | `--canto-pack-governor-*` | *(可选)* 总督（`guardLevel = 1`）弹幕卡片的专属背景、边框与文字色 |
| `amountBg` / `amountText` | `--canto-pack-amount-*` | *(可选)* 金额标签（如 `¥50`）的背景与文字色 |
| `karaokeFill` / `karaokeGlow` | `--canto-pack-karaoke-*` | *(可选)* 逐字歌词卡拉 OK 扫光填充色与发光色 |

---

## 五、图层配置（`layers`，最多 24 层）

`layers` 用于声明背景底纹、异形外框、氛围光效和边角装饰挂件，按 `plane` 分为四个独立 Z 轴层级，确保用户在面板中调节「底板透明度」时不会把边框或文字一起变淡：

### 1. 四个渲染层级（`plane`）

| `plane` 值 | `z-index` | 关联的面板开关 / 滑杆 | 常见用途 |
| :--- | :--- | :--- | :--- |
| `"backdrop"` | `2` | 跟随「底板透明度」(`bgOpacity`) | 背景纹理、网格，或非矩形主题的圆形/椭圆 SVG 背景底幕（位于文字下方） |
| `"frame"` | `11` | 跟随「显示外框」与「外框透明度」 | 矢量外框、镂空蕾丝环（声明了 `frame` 层或 `nineSliceFrame` 后，默认矩形线框会自动隐藏） |
| `"ambient"` | `14` | 跟随「显示外框」与「常驻循环动效」 | 扫描线、旋转流光环等动态氛围层（关闭动效或弹幕高频降级时自动暂停/隐藏） |
| `"breakout"` | `29` | 跟随「显示外框」、「角标装饰」与「饰件缩放 (`0.6x~1.4x`)」 | 位于内容层上方的前景装饰挂件（如顶部蝴蝶结、边角花朵、王冠等） |

### 2. 单图层属性说明

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | `string` | `"layer-<i>"` | 图层 ID，渲染为 `data-canto-pack-layer="<id>"`，方便在 CSS 中定位。 |
| `plane` | `string` | `"breakout"` | `"backdrop"` \| `"frame"` \| `"ambient"` \| `"breakout"`。 |
| `src` | `string` | *(可选)* | 包内图片相对路径（`.png` / `.webp` / `.svg`）。省略时渲染为空 `<div>`，可配合 `className` 用纯 CSS 绘制光效。 |
| `anchor` | `string` | `"top-left"` | 定位锚点：`"top-left"`、`"top-center"`、`"top-right"`、`"center-left"`、`"center"`、`"center-right"`、`"bottom-left"`、`"bottom-center"`、`"bottom-right"`、`"inset"`（按 `inset` 四周内缩铺满）、`"stretch"`（100% 铺满容器）。 |
| `x` / `y` | `string` | `"8px"` | 相对锚点的偏移量（如 `"12px"`、`"4%"`）。注意保留适当正偏移，避免图片超出画布最外沿被视口裁切。 |
| `inset` | `string` | `"16px"` | `anchor: "inset"` 时的四边内缩值（如 `"24px 16px 16px 16px"`）。 |
| `width` / `height` | `string` | `"auto"` | CSS 宽高（如 `"128px"`、`"80%"`）。 |
| `flipX` / `flipY` | `boolean` | `false` | 水平 / 垂直翻转。对称边角装饰只需打包一张图片，其余三个角通过翻转复用即可。 |
| `rotateDeg` | `number` | `0` | 初始旋转角度（`-360` ~ `360`）。 |
| `opacity` | `number` | `1.0` | 图层不透明度（`0` ~ `1`）。 |
| `blendMode` | `string` | `"normal"` | `mix-blend-mode`：`"normal"`、`"screen"`、`"multiply"`、`"overlay"`、`"soft-light"`、`"plus-lighter"`。 |
| `objectFit` | `string` | `"contain"` | `"contain"` \| `"cover"` \| `"fill"` \| `"none"`。 |
| `motion` | `string` | `"none"` | 内置循环微动效预设：`"none"`、`"crown_float"`、`"butterfly_hero"`、`"butterfly_mini"`、`"bow_sway"`、`"branch_sway"`、`"tassel_pendulum"`、`"sugar_float"`、`"twinkle"`、`"lace_breathe"`、`"laser_sweep"`、`"visor_pulse"`。 |
| `className` | `string` | — | 自定义 CSS 类名。宿主使用 CSS 独立变换属性（`translate` / `scale` / `rotate`）处理锚点与镜像，因此你在 CSS `@keyframes` 中使用 `transform` 不会覆盖图层的定位。 |
| `targets` | `string[]` | `[]`（全部） | 按直播源过滤，如 `["danmaku"]` 或 `["board"]`。 |
| `orientations` | `string[]` | `[]`（全部） | 按画幅方向过滤：`"portrait"`（竖屏弹幕与竖排歌词 `K-04`）、`"handscroll"`（`DM-05` 竖排横卷）、`"landscape"`（点歌板与横版逐字歌词）、`"ribbon"`（兼容旧版横幅声明，保留于 Schema）。 |
| `layouts` | `string[]` | `[]`（全部） | 按具体布局 ID 过滤（如 `["signature", "depth_cascade"]`）。 |
| `variants` | `string[]` | `[]`（全部） | 按当前选中的 `variants[i].id` 过滤。 |

---

## 六、九宫格边框与组件图标插槽（`components`）

### 1. `components.nineSliceFrame`（CSS `border-image` 九宫格边框）
适合四角带有固定比例雕花、且需要在任意宽高比矩形窗口下保持边角不变形的边框：
- `src`: 九宫格图片路径（`.png` / `.webp` / `.svg`）。
- `slice`: `border-image-slice` 切分数值（不含单位，如 `"48"`）。
- `width`: 渲染边框宽度（如 `"24px"`）。
- `inset`: 边框距离画布边缘的内缩距离（默认 `"14px"`）。
- `repeat`: 边线延展方式：`"stretch"`（默认）、`"round"`（自动整数平铺花纹）、`"repeat"`、`"space"`。

### 2. 组件级小图标插槽

| 字段 | 对应的 CSS 变量 | 渲染位置 |
| :--- | :--- | :--- |
| `cardOrnament` | `--canto-card-ornament-url` | 弹幕卡片角部小装饰图 |
| `governorCrest` | `--canto-crest-governor-url` | 总督弹幕昵称前的专属图标 |
| `admiralBadge` | — | 提督弹幕昵称前的专属图标 |
| `captainBadge` | — | 舰长弹幕昵称前的专属图标 |
| `fanBadge` | — | 粉丝团弹幕昵称前的专属图标 |
| `giftSeal` | `--canto-seal-gift-url` | 礼物卡片左侧图标（未设置时回退显示平台礼物原图） |
| `superChatSeal` | `--canto-seal-sc-url` | SC 醒目留言卡片左侧图标 |
| `guardSeal` | `--canto-seal-guard-url` | 上舰开通卡片左侧图标 |
| `blindBoxSeal` | `--canto-seal-blindbox-url` | 盲盒卡片左侧图标 |
| `redPocketSeal` | `--canto-seal-redpocket-url` | 红包卡片左侧图标 |
| `boardHeroOrnament` | `--canto-board-hero-ornament-url` | 点歌板当前播放卡片右上角装饰图 |
| `vinylCenterLabel` | `--canto-vinyl-center-url` | 点歌板圆形黑胶封面中心的盘芯贴纸 |

---

## 七、自定义字体（`fonts` 与 `typography`）

- **`fonts`**（最多 6 个，仅支持 `.woff2` 格式，宿主自动注入作用域安全的 `@font-face`）：
  - `family`: 字体族名称（字母、数字、`-`、`_`，2~40 字符）。
  - `src`: 包内 `.woff2` 文件相对路径。
  - `weight`: 字重范围（默认 `"100 900"`）。
  - `style`: `"normal"` \| `"italic"` \| `"oblique"`。
- **`typography`**：
  - `displayFont` -> `--canto-font-display`（标题、曲名）
  - `bodyFont` -> `--canto-font-body`（弹幕正文、歌词）
  - `monoFont` -> `--canto-font-mono`（时间戳、金额、进度时间码）

---

## 八、事件粒子效果（`fx`）

收到付费礼物、SC、上舰或切歌时按需唤醒粒子渲染（静止状态下不占用 WebGL 上下文）：

| 字段 | 类型 / 范围 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `sprites` | `string[]`（1~4 项） | `["star4"]` | 可选内置发光精灵：`"butterfly"`、`"star4"`、`"note"`、`"petal"`、`"ribbon"`、`"prism"`、`"orb"`、`"ring"`、`"heart"`、`"snowflake"`、`"feather"`、`"crown"` |
| `customSprites` | `string[]`（最多 4 项） | `[]` | 自定义粒子贴图相对路径数组，如 `["./assets/feather.svg"]`（支持 `.png` / `.webp` / `.svg`，会在礼物/SC/上舰粒子爆发时混入发射） |
| `choreography` | `string` | `"float_up"` | 运动轨迹：`"float_up"`（上浮）、`"petal_fall"`（斜向飘落）、`"radial_firework"`（中心散射）、`"spiral_vortex"`（螺旋上升）、`"ribbon_shower"`（彩带飘洒） |
| `colors` | `string[]`（最多 5 色） | 取主副强调色 | 粒子染色色板（`#RRGGBB`） |
| `gravityScale` | `0.2` ~ `2.5` | `1.0` | 重力加速度倍率 |
| `speedScale` | `0.4` ~ `2.0` | `1.0` | 初速度倍率 |
| `sizeScale` | `0.5` ~ `1.8` | `1.0` | 粒子尺寸倍率 |
| `shockwaveRing` | `boolean` | `true` | 高价值事件触发时是否显示中心扩散光环 |

---

## 八（补充）、曲面安全遮罩（`stageMask`）与礼物/上舰聚光灯装饰（`ceremony`）

### 1. `stageMask`（异形内腔裁切遮罩，可选）
如果你做的是圆形、椭圆、花环或异形画卷边框，可以通过 `stageMask` 为对应画幅绑定一张与舞台等比例（`0..100%`）的不透明区域遮罩图（白色不透明区域显示内容，透明区域自动裁切），确保在任意窗口宽度下内部卡片都不会刺破弧形花边：
- `portrait`: 竖屏弹幕（`DM-01..04/07`）与竖排歌词（`K-04`）使用的遮罩图路径。
- `handscroll`: 竖排横卷弹幕（`DM-05`）使用的遮罩图路径。
- `landscape`: 横版点歌板与逐字歌词使用的遮罩图路径。

### 2. `ceremony`（主题自制礼物与上舰特效，可选）
歌匣默认优先播放 B 站官方的透明大航海/全屏礼物动画；当用户在弹幕姬调色台将「礼物与上舰大特效方案」切换为 **「主题作者自制优先」** 时，宿主会优先播放你在 `ceremony` 中定义的自制特效（未覆盖的礼物会自动回退播放 B 站官方动画）。支持两种制作方式：

- **方式 A：自制全屏透明动画（`ceremony.animations`，推荐）**：
  - 支持三种资源类型：
    - `kind: "vap"`：腾讯 VAP v2 双区透明视频（包内 `.mp4` + 配套 `.json`，同 B 站官方透明视频格式；若 JSON 中声明了 `srcTag: "live.guard.purchase.animation.own"`，歌匣会自动把上舰观众的真实头像与昵称铭牌合成进你的视频帧中！）。
    - `kind: "webm_alpha"`：带透明通道的 VP9 `.webm` 视频（AE / Blender 导出后用 ffmpeg 转为 `libvpx-vp9 -pix_fmt yuva420p`）。
    - `kind: "image"`：包内动态 `.webp` / `.png` / `.svg`，配合 `durationMs`（`1200 ~ 15000` 毫秒）播放。
  - 可分别指定 5 个触发槽位：`guardCaptain`（舰长）、`guardAdmiral`（提督）、`guardGovernor`（总督）、`giftHighValue`（通用高额付费礼物与盲盒）、`giftMap`（按纯数字 B 站礼物 ID 精确覆写，最多 16 个，例如 `"32092"`）。
- **方式 B：自定义聚光灯法阵与贴图**：
  - `preferCustom`: 布尔值，设为 `true` 时调色台会提示用户当前主题含作者自制特效。
  - `giftHaloAsset`: 礼物 / 盲盒原画背后的旋转装饰光环图片（`.svg` / `.png` / `.webp`）。
  - `guardHaloAsset`: 大航海上舰用户头像背后的徽章环或羽翼托架图片。
  - `giftBurstWebp` / `guardBurstWebp` / `scBurstWebp`: 触发礼物、上舰或高额 SC 时围绕中心叠播的动态特效图。

---

## 九、样式表加载（`styles` / `styleCss`）

- 单文件可直接填 `"styles": ["./theme.css"]`（兼容旧字段 `"styleCss": "./theme.css"`）。
- 多文件拆分最多支持 **8 个 `.css` 文件**，按数组顺序依次合并并自动隔离至当前主题作用域。CSS 内支持通过相对路径 `url("./assets/xxx.png")` 引用包内图片。
