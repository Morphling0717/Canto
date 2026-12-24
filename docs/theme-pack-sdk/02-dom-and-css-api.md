# DOM 结构与 CSS 变量参考

主题包中的 CSS 在加载时会自动加上属性作用域 `[data-canto-ext-theme="<主题ID>"]`，不会污染宿主界面或其他主题。

使用 `baseSuite: "canvas"` 时，默认样式由低优先级语义类编写，直接通过普通属性选择器即可覆盖，通常不需要写 `!important`。

---

## 一、根节点上下文属性与 `:root` 复合选择器

每个直播源的最外层容器都会挂载一组 `data-canto-*` 状态属性：

```html
<div
  data-canto-ext-theme="canto-prism-cathedral"
  data-canto-source="danmaku"
  data-canto-layout="signature"
  data-canto-orientation="portrait"
  data-canto-variant="stained_cathedral"
  data-canto-polarity="dark"
  data-canto-hollow="false"
  data-canto-motion="on"
  data-canto-playing="true"
>
  <!-- 直播源内容 -->
</div>
```

### `:root[...]` 选择器重写规则

要在 `theme.css` 中匹配上述根节点属性，请以 **`:root`** 开头书写复合选择器。CSS 作用域编译器会将 `:root` 直接替换为同节点的 `[data-canto-ext-theme="<id>"]`（中间不加空格）：

| `theme.css` 中的写法 | 编译后的实际选择器 |
| :--- | :--- |
| `:root { --card-radius: 16px; }` | `[data-canto-ext-theme="my-id"] { --card-radius: 16px; }` |
| `:root[data-canto-source="board"] [data-canto-part="hero-card"]` | `[data-canto-ext-theme="my-id"][data-canto-source="board"] [data-canto-part="hero-card"]` |
| `:root[data-canto-orientation="ribbon"] [data-canto-part="chat-card"]` | `[data-canto-ext-theme="my-id"][data-canto-orientation="ribbon"] [data-canto-part="chat-card"]` |
| `:root[data-canto-variant="hollow"] [data-canto-part="stage-backdrop"]` | `[data-canto-ext-theme="my-id"][data-canto-variant="hollow"] [data-canto-part="stage-backdrop"]` |

> **注意**：不要省略 `:root` 直接写 `[data-canto-layout="..."] .card`，否则编译器会按常规后代选择器处理（在前面加空格），导致无法匹配根节点本身。

### 根节点属性取值表

| 属性名 | 可选值 | 含义 |
| :--- | :--- | :--- |
| `data-canto-source` | `"danmaku"` \| `"board"` \| `"lyrics"` | 当前直播源类型 |
| `data-canto-orientation` | `"portrait"` \| `"handscroll"` \| `"landscape"` \| `"ribbon"` | 容器方向：竖屏弹幕/竖排歌词、竖排横卷（`DM-05`）、横版点歌板/歌词（`"ribbon"` 为兼容旧版保留值） |
| `data-canto-layout` | **弹幕姬**：`"signature"` (`DM-01`) / `"spotlight_split"` (`DM-02`) / `"duet_dialog"` (`DM-03`) / `"depth_cascade"` (`DM-04`) / `"vertical_scroll"` (`DM-05`) / `"orbital_compact"` (`DM-07`) / `"floating_stream"` (`DM-08`)<br>**点歌板**：`"orbital_timeline"` (`BRD-01`) / `"turntable_deck"` (`BRD-02`) / `"card_bento"` (`BRD-03`) / `"broadcast_bar"` (`BRD-04`) / `"editorial_scroll"` (`BRD-05`) / `"tactical_hud"` (`BRD-06`) | 当前激活的布局 ID |
| `data-canto-variant` | `theme.json` 中 `variants[i].id`（未定义时为 `"default"`） | 当前选中的主题子变体 |
| `data-canto-polarity` | `"dark"` \| `"light"` | 主题明暗极性 |
| `data-canto-hollow` | `"true"` \| `"false"` | 底板不透明度是否为 `0%`（镂空模式） |
| `data-canto-playing` | `"true"` \| `"false"` | 点歌板 / 逐字歌词当前是否处于播放状态 |
| `data-canto-motion` | `"on"` \| `"off"` | 用户是否开启了动画开关 |

---

## 二、公共 CSS 变量列表

### 1. 来自 `theme.json` 的静态变量

| CSS 变量名 | 对应 `theme.json` 字段 | 说明 |
| :--- | :--- | :--- |
| `--canto-pack-accent` | `tokens.accent` | 主强调色 |
| `--canto-pack-secondary` | `tokens.secondary` | 辅助强调色 |
| `--canto-pack-bg` | `tokens.bgColor` | 默认底板背景色 |
| `--canto-pack-text` | `tokens.textColor` | 主要正文字色 |
| `--canto-pack-muted` | `tokens.mutedColor` | 次要信息字色 |
| `--canto-pack-stroke` | `tokens.strokeColor` | 无框模式文字描边色 |
| `--canto-pack-card-bg` | `tokens.cardBg` | 普通卡片背景色 |
| `--canto-pack-border` | `tokens.borderColor` | 默认边框色 |
| `--canto-pack-header-bg` / `-text` | `tokens.headerBg` / `headerText` | 顶部标题栏背景与文字色 |
| `--canto-pack-monument-bg` / `-border` / `-text` | `tokens.monument*` | 付费与特殊事件卡片背景、边框、文字色 |
| `--canto-pack-governor-bg` / `-border` / `-text` | `tokens.governor*` | 总督弹幕卡片背景、边框、文字色 |
| `--canto-pack-amount-bg` / `-text` | `tokens.amount*` | 金额标签背景与文字色 |
| `--canto-pack-karaoke-fill` / `-glow` | `tokens.karaoke*` | 逐字歌词扫光填充与发光色 |
| `--canto-font-display` / `-body` / `-mono` | `typography.*` | 标题、正文、等宽字体栈 |
| `--canto-card-ornament-url` | `components.cardOrnament` | 卡片角标图片 `url("...")` |
| `--canto-crest-governor-url` | `components.governorCrest` | 总督图标 `url("...")` |
| `--canto-seal-gift-url` / `-sc-url` / `-guard-url` / `-blindbox-url` / `-redpocket-url` | `components.*Seal` | 各类付费事件图标 `url("...")` |
| `--canto-board-hero-ornament-url` / `--canto-vinyl-center-url` | `components.board*` / `vinyl*` | 点歌板主卡角标与黑胶中心贴纸 `url("...")` |

### 2. 宿主运行时动态变量（用户设置与实时音频能量）

| CSS 变量名 | 取值范围 / 示例 | 说明 |
| :--- | :--- | :--- |
| `--canto-audio-level` | `0.000` ~ `1.000` | **全频段实时音量（RMS，30Hz 更新）**，挂载在 `01 点歌板` 与 `03 逐字歌词` 根节点；停止播放时归零。 |
| `--canto-audio-bass` | `0.000` ~ `1.000` | **低频鼓点能量（Bass，30Hz 更新）**，挂载在 `01 点歌板` 与 `03 逐字歌词` 根节点，可在 CSS `calc()` 中驱动阴影或缩放。 |
| `--canto-surface-opacity` | `0` ~ `1` | 用户设置的弹幕底板不透明度 |
| `--canto-bubble-pct` | `55%` ~ `100%` | 用户设置的弹幕气泡宽度比例 |
| `--canto-item-gap` | `4px` ~ `20px` | 用户设置的弹幕间距 |
| `--canto-status-px` / `--canto-name-px` / `--canto-body-px` / `--canto-gift-px` / `--canto-meta-px` | 如 `14px` | 用户在面板独立调节的五类字号（状态栏、昵称、正文、礼物卡、时间戳）。编写自定义样式时建议保留字号继承，避免写死固定 `font-size` 导致面板字号滑杆失效。 |
| `--couture-ornament-scale` | `0.6` ~ `1.4` | 用户设置的 `breakout` 装饰挂件缩放比例 |

---

## 三、`07 弹幕姬` DOM 结构与 `data-canto-part` 选择器

### 1. 外层容器与图层节点

```html
<div class="canto-canvas-stage" data-canto-canvas-root="true">
  <div data-canto-part="stage-backdrop"></div>
  <div data-canto-part="stage-frame"></div>
  <div data-canto-part="stage-header">
    <span data-canto-part="header-spark">✦</span>
    <span>STAGE TITLE</span>
    <span data-canto-part="header-spark">✦</span>
  </div>

  <div data-canto-part="stage-viewport">
    <!-- 顶部置顶 SC 倒计时胶囊栏 -->
    <div data-canto-part="pinned-bar">
      <div data-canto-part="pinned-pill" data-canto-price-tier="mid">...</div>
    </div>

    <!-- 消息滚动容器 -->
    <div data-canto-part="stream">
      <!-- 弹幕卡片与特殊事件卡片 -->
    </div>

    <!-- 底部状态栏（进房提示 + 在线人数） -->
    <div data-canto-part="status-bar">
      <div data-canto-part="welcome-pill" data-canto-welcome-pill="true">...</div>
      <div data-canto-part="online-pill" data-canto-online-pill="true">...</div>
    </div>
  </div>
</div>

<!-- theme.json 中声明的 layers 图层 -->
<div data-canto-pack-plane="backdrop">
  <div data-canto-pack-layer="dome-oval-portrait"><img ... /></div>
</div>
<div data-canto-pack-plane="frame">
  <div data-canto-part="nine-slice-frame"></div>
  <div data-canto-pack-layer="lace-oval-portrait"><img ... /></div>
</div>
<div data-canto-pack-plane="ambient">...</div>
<div data-canto-pack-plane="breakout">
  <img data-canto-pack-layer="star-bow-portrait" ... />
</div>
```

> **`DM-01` 容器常用布局变量**：在 `:root` 上设置 `--canto-viewport-padding`（默认 `52px 24px 22px 24px`）、`--canto-stage-inset`（默认 `18px 14px 14px 14px`）、`--canto-stage-radius`、`--canto-header-top` 可直接调整内边距与边框位置。

### 2. 普通聊天弹幕卡片（`[data-canto-part="chat-card"]`）

每条聊天弹幕带有观众身份等级 `data-canto-tier` 与房间角色 `data-canto-role`：

```html
<article data-canto-event="chat" data-canto-tier="governor" data-canto-role="viewer">
  <div class="canto-canvas-item-box">
    <div
      data-canto-part="chat-card"
      data-canto-tier="governor"
      data-canto-role="viewer"
      data-canto-reply="true"
      data-canto-latest="true"
    >
      <img data-canto-part="card-ornament" />
      <div data-canto-part="avatar-frame">...</div>
      <div>
        <div data-canto-part="identity-bar">
          <img data-canto-part="tier-crest" />
          <span data-canto-part="nameplate">观众昵称</span>
          <span data-canto-part="role-badge" data-canto-role="broadcaster">主播</span>
          <span data-canto-part="tier-badge" data-canto-tier="governor">♛ 总督</span>
          <span data-canto-part="fan-medal">...</span>
        </div>
        <div data-canto-part="reply-chip">↳ 回复 @某人</div>
        <div data-canto-part="message-body">弹幕正文</div>
        <div data-canto-part="timestamp">21:45</div>
      </div>
    </div>
  </div>
</article>
```

- **`data-canto-tier` 取值**：
  - `"normal"`：普通观众
  - `"fan"`：佩戴粉丝勋章观众
  - `"captain"`：舰长（`guardLevel = 3`）
  - `"admiral"`：提督（`guardLevel = 2`）
  - `"governor"`：总督（`guardLevel = 1`）
- **`data-canto-role` 取值**：`"viewer"`（普通观众）、`"moderator"`（房管）、`"broadcaster"`（主播本人）。

### 3. 付费与特殊事件卡片（`[data-canto-part="monument"]`）

礼物、SC、上舰、盲盒、红包共用独立的大卡片结构，按 `data-canto-event` 和金额档位 `data-canto-price-tier` 区分：

```html
<div
  data-canto-part="monument"
  data-canto-event="super_chat"
  data-canto-price-tier="high"
>
  <div data-canto-part="monument-header">
    <span data-canto-part="monument-tag">✦ 醒目留言 SC</span>
    <span data-canto-part="amount-pill">¥100</span>
  </div>
  <div data-canto-part="monument-body">
    <img data-canto-part="monument-seal" />
    <div>
      <div data-canto-part="monument-user">用户名</div>
      <div data-canto-part="monument-headline">SC 留言或礼物名称数量</div>
    </div>
  </div>
  <!-- 仅 blind_box 事件渲染：原价 · 开出价值 · 盈亏差额 -->
  <div data-canto-part="blindbox-ledger">...</div>
</div>
```

- **`data-canto-event` 取值**：`"gift"`、`"super_chat"`、`"guard"`、`"blind_box"`、`"red_pocket"`。
- **`data-canto-price-tier` 取值**：`"free"`（免费礼物）、`"low"`（`< ¥30`）、`"mid"`（`¥30 ~ ¥99.9`）、`"high"`（`¥100 ~ ¥499.9`）、`"epic"`（`>= ¥500`）。

---

## 四、`01 点歌板` 选择器（`data-canto-source="board"`）

| 选择器 | 对应节点 |
| :--- | :--- |
| `[data-canto-part="board-backdrop"]` | 点歌板默认矩形底板 |
| `[data-canto-part="board-frame"]` | 点歌板默认矩形边框 |
| `[data-canto-part="board-header"]` | 顶部标题胶囊（当存在 `top-center` 装饰挂件时自动隐藏以避免遮挡） |
| `[data-canto-part="board-viewport"]` | 内容区内边距容器 |
| `[data-canto-part="hero-card"]` | 当前播放歌曲主卡片 |
| `[data-canto-part="hero-ornament"]` | 主卡片右上角装饰图 |
| `[data-canto-part="cover-frame"]` | 专辑封面容器 |
| `[data-canto-part="vinyl-center"]` | 圆形黑胶模式下的中心盘芯贴纸 |
| `[data-canto-part="now-badge"]` / `[data-canto-part="source-badge"]` / `[data-canto-part="requester-badge"]` | 播放状态标签、音源平台标签、点歌人标签 |
| `[data-canto-part="song-artist"]` | 歌手名称 |
| `[data-canto-part="progress-track"]` / `[data-canto-part="progress-fill"]` | 播放进度条轨道与已播放填充条 |
| `[data-canto-part="embedded-lyrics"]` | 点歌板内嵌单行实时歌词区域 |
| `[data-canto-part="queue-section"]` / `[data-canto-part="queue-header"]` | 待播列表分区与表头 |
| `[data-canto-part="queue-row"]` | 单条待播歌曲（下一首带有 `[data-canto-queue-next="true"]`） |
| `[data-canto-part="marquee-bar"]` | 底部点歌指令滚动条 |

---

## 五、`03 逐字歌词` 选择器（`data-canto-source="lyrics"`）

- 逐字卡拉 OK 扫光颜色与发光自动读取 `tokens.karaokeFill` 与 `tokens.karaokeGlow`。
- 外壳样式可通过以下选择器定制：
  - `:root[data-canto-source="lyrics"] .canto-couture-shell`：歌词外框根容器（调整 `padding` 控制歌词与边框的间距）
  - `:root[data-canto-source="lyrics"] .canto-couture-layer-bg`：歌词默认矩形底板
  - `:root[data-canto-source="lyrics"] .canto-couture-layer-frame`：歌词默认矩形线框
  - `:root[data-canto-source="lyrics"] .canto-couture-layer-content`：歌词文本内容层
