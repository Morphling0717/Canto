# 歌匣 · Canto 开发日志（DEVLOG）

给接手、改代码或纯粹好奇这玩意怎么长成今天这样的程序员看。  
按时间倒序记，只写干货：**做了什么、为什么这么选、踩过哪些真实的坑**。

仓库：https://github.com/Morphling0717/Canto （早期叫萤幕 FireflyStage，`v1.0.0` 正式改名）

---

## 先说几个从头用到现在的架构决定

- **纯 Rust 业务核 + Tauri v2 壳（不带 Node / Python / ffmpeg / mpv 二进制）**  
  核心全部拆在 `crates/` 里，前端只管画 UI 和 OBS/Spout 渲染面。选 WebView2 而不是 egui/Qt 主要是两个现实原因：一是 B 站 BV 审片直接用 `<video>` 就能硬解，不用自己塞 ffmpeg；二是 OBS 浏览器源本身就是网页，预览和真出画共用同一套 React 组件最省事。
- **音频默认 `rodio + symphonia`，`mpv` 只做可选后端**  
  泛用户主播不会自己装 mpv。默认内置纯 Rust 解码 + EBU R128 响度均衡，发版安装包压在 15–18 MB，双击即用。
- **前端 5 个 Vite 入口互相物理隔离**  
  `index.html`（主控台）、`overlay.html`（OBS 轻量源）、`desktop-lyrics.html`（桌面提词窗）、`remote.html`（手机遥控 PWA）绝对不碰 PixiJS / Three.js / Framer Motion；重型图形库全关在 `effect.html` 里，CI 用 `scripts/verify-effect-bundle-isolation.mjs` 硬卡，防止把主界面拖慢。
- **持久化就一个内嵌 SQLite（WAL 模式）**  
  配置、队列、歌单、黑名单、登录态全在一个文件里，不搞一堆零散 JSON，覆盖升级或崩溃重启都不会丢数据。

---

## v2.0.3（2026-12-30）— 全端 UI 文案直白化改造、冗余说明减负与静态禁用词防回潮门禁

长期高频迭代下来，软件 UI 里攒了不少过度包装的隐喻词（如「盒匣 / 曲目册 / 灌录 / 放映室 / 调色台 / 导播舱 / 短波调谐 / 侧脊 / 叠翻匣」）、伪硬件控制台英文码（`SIGNAL TUNER // BAND MHz`、`SYS.CANTO`、`QUEUE_MATRIX`）和反复解释按钮标题的长段灰字，既增加理解成本又显臃肿。这次在不改任何配置键名、持久化 ID、WS 协议字段与 Spout2 发送端名的前提下，把前后端全链路用户可见文案完整梳理了一遍。

### 1. 改造原则与范围（130+ 前端/后端/文档文件）
- **保留与清理边界清晰**：仅保留 9 套内置主题皮肤中文名（去掉英文前缀）与 `极简自定义`，其余导航、页面标题、版式布局、外框变体（`有外框 / 无外框`）、控件标签、直播源内文案、桌面悬浮窗、手机遥控端、新手教程、NSIS 安装提示以及 Rust 托盘/提示文案全部改为日常直白中文。
- **信息减负**：移除设置开关和 50 项快捷键列表下方复读标题的灰字说明，移除面向终端用户暴露的内部实现术语（`T15 安全保护`、`SkipOnReach`、`UIPI`、`RegisterHotKey`、`Ed25519`、`SHA-256`、`溢丢` 等），保留必要的一句操作提示与安全/合规告知。
- **同步文档**：重写 `README.md` 与 `docs/GUIDE.md`，同步修正 `docs/theme-pack-sdk/` 中的界面入口名称及快捷键总数（50 项）与桌面歌词默认键位（`Alt+T`）。

### 2. 防回潮静态门禁与实机核验
- 在 `apps/desktop/src/__tests__/zeroTruncationGuard.test.ts` 新增全仓非测试 `.ts/.tsx` 源码的 24 项自创词/黑话静态扫描守卫（前端单测增至 71/71 全绿），确保后续开发不会再把旧隐喻词或内部调试标签带回界面。
- 全工作区 `cargo clippy --workspace --all-targets -- -D warnings` 0 警告、`cargo test --workspace` 全绿、前端构建与分包体积隔离门禁全通；同时用无头 Chromium 在 2× DPR 下逐页截取并目视核验了主界面 6 大页、侧边栏、快捷键以及赛博点歌板/云朵茶会弹幕直播源。

---

## v2.0.2（2026-12-29）— 弹幕全链路表情词表隔离、图文贴纸零吞字与跨排版边缘隐患清理

收到主播实播截图反馈两处典型问题：一是直播间专属「打call」贴纸被渲染成了 B 站官方动态「打call」表情；二是 `DM-03 交错对谈台` 里观众发了贴纸并打了字，气泡却只显示贴纸把文字吞了，顺带暴露了窄宽下时间折行裁切与气泡尖角竖缝。顺着这两条线索把 `firefly-liveroom`、`firefly-core`、`firefly-server` 和前端全套弹幕渲染器彻底排查了一遍，一次性清掉 12 项同族隐患。

### 1. 表情词表三级隔离与协议解析零丢字（Rust 后端）
- **`room_*` 与无括号 `official_*` 从全局 `by_token` 彻底剥离（`emoticon_catalog.rs`）**：
  - B 站 `GetEmoticons` 接口会同时返回 `pkg_type == 2` 的官方大贴纸（`official_147` `"打call"`、`official_150` `"吃瓜"`，注意 `emoticon_unique` 与 `descript` 均无方括号）以及本房专属表情（`room_<room_id>_<id>`）。此前全局持久化索引一方面把 `room_*` 的中文名写进了 `by_token`，另一方面为无括号词条合成了 `[吃瓜]` / `[打call]` 写入 `by_token`，直接覆盖掉 1 号包「小黄脸」的 28×28 行内静态表情，并在跨房或同名时发生碰撞。
  - 现将磁盘索引 `INDEX_SCHEMA_VERSION` 升至 `4`（启动自动重建历史污染缓存）：`room_*` 绝不进入持久化快照且仅走当房内存 `by_unique` / SHA1；无括号 `official_*` 仅注册进 `by_unique` 与 `by_static_sha1`，禁止合成假 `[...]` 覆盖 `by_token`。
  - **踩坑记录**：过滤 `room_` 前缀时如果直接对 `&str` 切 `&k[..5]`，遇到 `"奏未终"` 这类首字 3 字节 UTF-8 中文会因为字节下标 `5` 落在第二个汉字内部直接 panic；统一改用 `k.as_bytes().get(..5)` 按 ASCII 字节前缀安全比对。
- **本地 `custom-emotes` 命名空间防误伤（`custom_emotes.rs`）**：
  - 本地 `custom-emotes/打call.gif` 的裸别名后缀匹配现在显式跳过带包名下划线的命名空间 token（如 `[其他主播_打call]`、`upower_[...]`、`official_*`），只匹配本房 `room_*` 或无前缀的本房表情名。
- **B 站 `dm_type` 精确分流与抖音 RTF `default_pattern + content` 合并**：
  - `bilibili.rs` 与 `openblive.rs` 严格核对 `extra_json["dm_type"]`（`1` 为独立贴纸，`0` 为普通图文），`info[1]` 为空时回退 `extra_json["content"]`，且 `dm_type == 0` 时仅对带 `[...]` 的完整 token 做行内表情拆分，绝不把 `"我是吃瓜群众"` 按无括号 `"吃瓜"` 切碎。
  - `douyin/pb_webcast.rs` 补齐 `Webcast.Data.Text` 的 `field 2 (default_pattern)` `{0:image}` 槽位替换；当 `rtf` `pieces` 只下发表情片段而观众真实打字在 `WebcastChatMessage.content (f3)` 时做零丢失合并，不再因 `r.emots` 非空而把 `content` 抹空。

### 2. `sticker.label` 权威透传、点歌过滤、TTS 与跨平台特效隔离
- **为什么纯靠前端标点/长度启发式不够用**：很多主播给纯房间贴纸起名叫 `"晚安~"`、`"好耶！"`（自带标点），只靠标点正则会把纯贴纸误判成“附带正文”而在贴纸底下再印一遍 `"晚安~"`；反过来观众发贴纸配一句 5 个字没标点的 `"主播晚上好"` 又会被长度阈值吞掉。现在由 Rust 端在 `DanmakuEmot.label` 直接下发贴纸真实名称，前端 `hasAccompanyingTextWithSticker` 优先剥离 `sticker.token` 与 `sticker.label` 后看是否仍有剩余正文或行内表情，两头都不误判。
- **点歌指令清洗与隐藏对齐**：
  - `engine/danmaku.rs` 新增 `strip_known_inline_emots`，仅剥离 `dm.emots` 中已核验的表情 token，不再用粗暴的 `\[[^\[\]]+\]` 删掉点歌名里的 `[4K60FPS]`；`engine/loops.rs` 支持中英文冒号分隔（`点歌：晴天`）及 `yinliang` / `shengdiao` 指令头。
  - 前端 `danmakuStreamPolicy.ts` 移除误伤 `#1 冲冲冲` / `#666` 的 `#\d+` 分支，并与后端指令集对齐。
- **TTS 语音净化与跨平台 VAP 特效隔离**：
  - `danmakuTts.ts` 过滤 `(?:upower_)?\[[^[\]]{1,80}\]` 与 `room_*` / `official_*` 裸码，纯贴纸弹幕静音跳过；
  - `CantoStageMediaFxHost.tsx` 给 `coalesceKey` 加上 `${item.platform}:` 前缀，抖音礼物仅匹配通用金额档位而不再串查 B 站专属 `gift_map`。
- **图片代理域名后缀严校验（`proxy.rs`）**：把 `host.contains("hdslb.com")` 收紧为严格的 `.hdslb.com` / `.bilibili.com` 域名后缀校验，并将 `/bfs/live/` 纳入表情磁盘缓存路径白名单。

### 3. 全端渲染兜底与多排版像素核验
- **桌面悬浮窗 / 导播舱 / 手机遥控端**：`DanmakuItemRow.tsx` 贴纸 `onError` 不再把节点 `display: none` 留出空壳气泡，而是切换显示 `[label]` 胶囊；`DanmakuFeedList.tsx` 按 `enter / follow / special_follow / share` 准确输出互动文案；三端全部接通 `animate_bilibili_emots` 开关。
- **多排版细节修复**：`CoutureDanmakuKit` 与 `DM-02..DM-08` 在 `message_align: "right"` 下让大贴纸同步靠右；`DM-05 竖排诗笺卷` 解除 VIP 印章与时间戳的二选一互斥，并给竖排盲盒补齐顶部对齐长昵称与 `花 · 标价 · 赚` 账单列；`DM-03` 消除气泡尖角竖缝、留出右侧挂件安全边距，并将各主题可换行的欢迎条/丝带/轻礼胶囊从 `border-radius: 999px` 收至 `14px` 防止多行半圆切字。
- **验证门禁**：Rust `firefly-liveroom` (35) + `firefly-core` (120) + `firefly-server` (20) 单测全绿且全工作区 `clippy -D warnings` 0 警告；前端单测增至 70/70 全绿，4 组 2× DPR 无头 Chromium 实机截图逐张核验通过。

---

## v2.0.1（2026-12-25）— 全源组件调节项全链路排查、暗截断清零与单调性守卫

`v2.0.0` 发出去不久就收到真实用户反馈：点歌板跑马灯字号拉到一半往后拉字不再变大。顺藤摸瓜把点歌板、视频源、逐字歌词、频谱、特效 PV、弹幕姬和桌面悬浮窗的所有 UI 控件按「控制台滑块区间 → 前端解析器 → 渲染组件 / CSS → Rust `sanitize()`」全链路过了一遍，把同类“滑块能拖但下游夹死/漏接/强覆写”的隐患一次清干净。

### 1. 排查出的四类共性根因与修复
- **组件内二次写死上下限**：
  - 点歌板多个主题组件把 `BoardMarqueeStrip` 的 `maxFontSizePx` 锁在 `11.5 / 13 / 18`，且 6 套主题把跑马灯塞在 `.cb-layer-ornaments` 里固定 `height: 24px; position: absolute`；现统一放宽至 `42px` 并迁回 `.cb-layer-content` 正常流（`min-height: 24px`），大字号自然撑高且关外框不丢失。
  - 弹幕姬 10 套 `DM-01` 主题与 `DM-02..DM-08` 空间引擎普遍对 `avatarSizePx / avatar_size` 写了 `Math.min(24/28/30, ...)` 或固定 `17 / 20 / 30 / 32`，导致 `18..36px` 滑块后半段完全失效；现全部改为线性直传，并将印章/铭牌回退头像一并绑定 `--canto-avatar-size`。
  - 特效 PV 中 7 套使用 CSS `clamp(2rem, ..., 5.6rem)` 的可视化器未对上下限乘以 `lyricsFontScale`，外加 `VisualizerMonet` 漏乘 `props.lyricsFontScale`；现全部按比例缩放并补齐 Monet 接线。
- **透明模式强行垫高描边/阴影与单卡底透失效**：
  - 清理 `cantoThemeSuites.ts`、`LyricStage.tsx`、`LyricWordTrack.tsx` 与 `FloatingStreamEngine.tsx` 中无视用户 `0` 值强行插入描边/阴影/发光下限的逻辑；修正 `StageRoot.tsx` 调用 `buildTextShadowCss` 时前两个参数（描边宽度与描边颜色）传反的 Bug。
  - 全部 10 套点歌板与 10 套弹幕主题（含 `CoutureDanmakuKit` 空间引擎）均改为严格按 `card_bg_opacity`（`0..1`）缩放背景与边框，`0%` 时通过 `[data-canto-card-transparent="true"]` 干净清零，并对夜曲/绒缎/宣纸/鎏金的总督反色卡补上透明底文字极性回退保护。
- **前后段区间错位与漏接**：
  - `crates/firefly-core/src/config.rs` 补齐 `VideoWidgetConfig::sanitize()` 与 `SpectrumWidgetConfig::sanitize()`，并把 `cover_scale`（`0.6..=1.5`）、歌词副轨缩放（`0.55..=1.5`）、`desktop_opacity`（`0.15..=1.0`）与控制台 UI 滑块区间 1:1 对齐。
  - 补齐 `BoardOrbital` 缺失的 5 个显示开关、`K-04` 竖排歌词解除 `460px` 宽度死锁并补上罗马音竖排、`K-08` 接上 `show_prev_next`、`DM-05` 取消对用户自定义宽高的强覆写、`DanmakuGradingBank` 删掉重复的 `animate_bilibili_emots` 开关，以及桌面悬浮窗与主控 `desktop_opacity` 双向同步持久化（`desktop-danmaku.html` 仍维持 `296.4 KB <= 350 KB` 预算内）。

### 2. 防回退门禁与自动化验收
- 新增 `apps/desktop/src/__tests__/controlsEffectivenessGuard.test.ts`，在每次 `pnpm test` 中静态守护跑马灯上限、弹幕头像线性透传、`DM-01` 主题 CSS 变量接线、Folia `clamp()` 缩放、重复开关与 Rust `config.rs` 钳位一致性（全量前端单测增至 68/68 全绿）。
- 新增无头 Chromium 真实 DOM 单调性验收（50 组 `min → mid → max` `getComputedStyle` 校验）全部 50/50 通过；Rust 全工作区 `clippy -D warnings` 0 警告、全量单测与打包预算/隔离门禁全通过。

---

## v2.0.0（2026-12-25）— 三源视觉大重做、原生弹幕姬完全体、抖音双平台直连、官方 VAP 动效与零截断收口

从 `v1.6.0-beta.1` 把弹幕姬底座跑通之后，一路经历了几轮真刀真枪的视觉返工、内测实播反馈和全量实机核验，最终决定把这一整轮大跨度改动直接收口发布为正式版 **`v2.0.0`**。下面按模块记清楚这一版到底重做了什么、踩了哪些真坑。

### 1. 三源视觉平台化重做：10 套统一内置主题 × 23 套空间排版
- **为什么彻底推倒重做**：早期点歌板和弹幕姬只是换 CSS 颜色和圆角，放到直播画面里就像普通网页聊天框，毫无舞台感。这版松开了前端“绝不引入动效库”的死约束，但死守性能红线——只按需挂载轻量 GPU 粒子宿主（`CantoStageFxHost`，闲置 0 WebGL 上下文，且严守 `index.html` / `overlay.html` / `desktop-*.html` / `remote.html` 打包物理隔离）。
- **10 套内置主题统一落地到三源**：
  - 9 套完整设计主题（`nocturne`、`morpho`、`velvet_lace`、`astral`、`sakura`、`cyber`、`prism`、`playbill`、`pastel`）拥有独立的外框结构、角饰、常驻呼吸/飘动循环动效、五档身份视觉层级（普通 / 粉丝团 / 舰长 / 提督 / 总督）与独立付费事件卡；其中原本作为示例包的「棱镜圣咏」镂空花窗正式内置为原生主题 `prism`（旧配置中的 `ext:canto-prism-cathedral` 在 Rust 与前端无损自动迁移，并隐藏重复示例包卡片）。
  - 新增第 10 套原生内置主题「极简自定义」（`simple`），零挂件、纯几何圆角，只在选中它时开放全部模块颜色（`bg_color`、`frame_border_color`、`card_bg_color`、`card_border_color`、`gift_card_bg_color`、主/副强调色、昵称/正文/次级/描边色）与圆角调节；其余 9 套精绘主题锁死 `theme_native` 原厂调色，彻底删掉调色台里冗余的“主题二处切换”和“强制换色覆盖”。
  - **踩坑记录**：实机测试直接用带历史数据的真 `config.json` 切到「极简自定义」时，立刻抓到旧浅色主题残留在配置里的 `#231914` 深字直接落到了深色卡片上几乎看不见；随后在 `SimpleDanmakuRenderer`、`SimpleBoardRenderer` 和 `CoutureDanmakuKit` 里补上了按卡片实际底色亮度实时校验的对比度自动保护（对比度低于阈值自动回退可读文字色，保留用户合法自定义色）。
- **弹幕姬 7 套真正结构不同的空间排版**：拆成 `DM-01` 标准剧场、`DM-02` 荣光双区台、`DM-03` 交错对谈台、`DM-04` 景深追光流、`DM-05` 90° 竖排诗笺卷、`DM-07` 极简时间轨、`DM-08` 透明悬浮流（反复调整后仍不适合直播观看的横带排版直接砍掉，旧配置自动迁回 `DM-01`）；舞台倾角改为默认 `0°` 水平归正并开放 `-6° ~ +6°` 自由微调。

### 2. 开放声明式主题包 SDK v2（`declarative:v2`）与主题工坊
- 为让第三方画师和皮肤作者能做出超越原厂形态的作品（比如异形圆窗、蕾丝镂空、自定义字体和礼物动效），在 `crates/firefly-core/src/theme_packs.rs` 实现了安全沙箱主题包引擎：
  - 严禁任意 JS 脚本与远程外链，ZIP 解压防路径穿越与超限尺寸，CSS 自动加 `[data-canto-ext-theme="<id>"]` 作用域前缀；
  - 支持纯净画布底盘（`baseSuite: "canvas"`）、4 平面多图层场景图（`backdrop / frame / ambient / breakout`）、9-Slice 边框、异形舞台 `stageMask`、自定义粒子贴图与 WebM/VAP 仪式动画；
  - 放映室「主题工坊」支持开发目录一键挂载与实时热重载，配套编写了 5 篇面向开发者的中文文档（`docs/theme-pack-sdk/`）和 9 套完整可运行的参考主题包（`theme-packs/examples/`）。

### 3. B 站官方 VAP 透明礼物/上舰动画与动态表情包复活
- **官方 VAP 动效接入（`official_fx_catalog.rs` / `official_fx_store.rs` + WebGL2 合成器）**：与其硬写一堆简陋粒子，不如直接用 B 站现网的 Alpha-MP4（左右/上下双半幅 Alpha 通道）透明动画；后端按需拉取全量官方特效目录与磁盘 LRU 缓存（大航海三档常驻不被淘汰），前端通过 WebGL2 实时解双半幅 Alpha 通道并渲染叠加送礼人头像、名称与盲盒爆出结果，同时保留「官方优先 / 主题包自制优先 / 原厂特效 / 关闭」和独立全屏特效源 `?widget=gift_fx`。
- **动态表情包为什么在直播间不动 & 怎么救活的**：实包排查发现 B 站直播间推送给客户端的很多装扮/收藏集/充电表情只给了静态 PNG，或者把动态 WebP 藏在别处；我们在 `emoticon_catalog.rs` 里做异步动态源检索并缓存双 URL（`animated_url` + `static_url` 失败瞬切兜底），并在 `custom_emotes.rs` 增加本房 `custom-emotes/` 目录扫描——主播或粉丝把画师原版 `.gif`/`.webp` 按表情名丢进去即可无痛替换被 B 站压成静态的本房表情，同时修正了 Spout2 默认不再定格动图表情。

### 4. 抖音直播原生双平台直连（独立 Rust 解码 + 静音 WebView2 会话）
- **为什么不用现成抓包库**：为确保全仓 AGPL-3.0 许可干净且不引入 Python/Node 外部进程，我们在 `crates/firefly-liveroom/src/douyin/` 从零手写了纯 Rust 抖音 Webcast Protobuf 线协议解码器（仅参考公开字段号并在 `THIRD_PARTY_NOTICES.md` 明示致谢），在 Windows 端通过独立的隐藏静音 WebView2 实例（`apps/desktop/src-tauri/src/douyin_webview.rs`）承接浏览器签名、Cookie 与 WebSocket 帧转发，与 B 站共享 `LiveChatFeed` 但按 `slot_id` 与 `platform` 完全隔离。
- **不糊弄的身份与金额边界**：强制把抖音 `guard_level` 钳位为 0，用原生 `V 会员 / V年 会员` 展示；抖音钻石礼物按 `10 钻 ≈ ¥1.00` 归入 `Estimated` 估算口径，绝不伪造进实付账单；双平台同时在线时分别显示 `B站 X · 抖音 Y` 不做虚假跨平台去重。

### 5. 全源零截断防线、歌单拖拽安全同步与三端实机 QA
- **根治文字省略与裁切**：前端升级 `OverflowAutoScroller`（`ResizeObserver` 实测溢出才启动 22px/s 往返平移 + 方向性边缘羽化；关闭动画时自动切回 `whitespace-normal break-words` 多行显示），重做 `BRD-04 演播底栏带` 为无 `max-w` 截断的多轨横向传送带，修复 `K-04 竖排诗笺` 在超长歌词下多列挤出画框的问题，并在 `zeroTruncationGuard.test.ts` 加上全直播源静态禁止 `truncate / ellipsis / line-clamp` 回归测试与零“高定”文案守卫。
- **歌单管理补强（`library_playlists.rs`）**：响应内测反馈，给曲目册盒匣补齐持久化拖拽排序、新建空盒匣时跨盒匣批量导歌，以及外链歌单刷新同步时增量合并（只更新远端来源曲目，完整保留用户手动添加的歌曲）。
- **发布前验收门禁**：无头 Chromium 跑满 **10 套内置主题 × 23 种排版（含动画关闭回退）+ 6 套视频源** 的超长文案压测（截断数为 `0`），逐张高分辨率人工目检修正了 6 处排版边距与对比度细节；实机拉起新版歌匣 + OBS Studio + Shoost 三端联动验证 Spout2 实时切换无误；Rust 全工作区 `clippy -D warnings` 与 290 项单元/集成测试 + 前端 61 项单测 + 打包隔离/体积预算门禁全部全绿通过。

---

## v1.6.0-beta.1（2026-12-22）— 弹幕姬子系统全阶段落地（Phase 0 – Phase 3）

按 V3.1 工程方案分 4 个阶段、8 笔原子提交完成原生 B 站弹幕姬子系统，坚持**免开放平台直连兼容、零硬编码礼物表、单一金额真源、总控总线完全隔离、Spout2 零新增 WebView2** 五条红线：

### 1. Phase 0 + 1A：2026 B 站现网 Protobuf 协议适配与四态金额引擎（`firefly-liveroom`）
- 线上实包采样验证 2026 高活跃房礼物已全面迁至 `SEND_GIFT_V2`（Base64 Protobuf）、进房/关注为 `INTERACT_WORD_V2`（`f5` 为行为枚举，修正社区误传的 `f3`），单抽盲盒恒等式 `f9.f6 == f10.f7` 与 `f10.f5` 爆出标价独立；实现手写零依赖 `pb_wire.rs` 解码器与动态 `RoomGiftCatalog`（零 `gift_id` 静态映射表）。
- 建立 `money.rs` 单一整数毫元（`milli_cny`，`1_000 == ¥1.00`）四态核算引擎（`Paid / Free / Unknown / Unsupported` × `Verified / Estimated / Unknown`），缺失 `coin_type` 绝不误判为免费，未实包核验的多抽盲盒/红包/目录价严格标 `Estimated` 绝不混入实付总额；配套有界 `UnknownCmdRadar`（≤32 字段 / 4 层 / 64 KiB 全值脱敏）。

### 2. Phase 1B + 1C：完全隔离的 `LiveChatFeed`、`/ws/chat` 安全网关与原生桌面悬浮窗
- `LiveChatFeed`（`crates/firefly-core/src/chat_feed.rs`）与主 `EventBus` / `StageSnapshot` 物理隔离，10,000 条突发弹幕 0 事件泄漏到主总线；300 条展示环形缓冲与 `active_super_chats`、`active_combos`、`active_red_pockets`、`guard_reconcile`、`session_stats` 分域管理，支持同 CMD 双单上舰防误吞（T03）、红包 `lot_id` 融合（T04）、连击 `batch_combo_id` 增量校准（T05）、SC 撤回秒删（T07）与切房递增 `room_generation` 彻底清零（T10）。
- `firefly-server` 挂载独立 `GET /ws/chat`（同源 `Origin` 校验 T13 + 32 并发限额 + 64 帧慢客户端熔断 T09 + `Lagged` 权威快照重推 T08）、Tier 1 鉴权 `/api/chat/{clear,reset_stats,mock}`（T12），`/proxy/image` 独立 256 槽小图缓存桶与 16 并发限流（T14）。
- 新增独立 Vite 入口 `desktop-danmaku.html`（`290.4 KB <= 350 KB`）实现无边框透明置顶鼠标穿透悬浮窗（`Alt+J` / `Alt+Shift+J` + 托盘解锁兜底，真机验收捕并修补 Tauri v2 `capabilities/default.json` 窗口权限遗漏）与导播舱 `CH-01 / CH-02`。

### 3. Phase 2：5 套原创透明皮肤、OBS 一键注入、零新增 WebView2 的 `SpoutHudAtlas` 合批与手机遥控
- `DanmakuOverlayWidget` 统一驱动 5 套原创透明皮肤（`theater` / `bubble` / `minimal` / `vtuber_pastel` / `compact_ticker`），内置 `contain: strict`、`useDeferredValue` 与 Spout2 动图 `<canvas>` 首帧冻结；放映室新增 `07 弹幕姬` 3 组调色台，OBS 新增 `萤幕 · 弹幕姬`，`06 全包舞台` 新增自由拖拽与皮套前/后景槽位。
- `Canto - Danmaku`（`480×720`、`idle_low_power: false`）合批进共享 `SpoutHudAtlas`，规划器单测实证 1080p 双层夹心 6 路输出（`3844×2408`）与 4K 全开（`3840×3488`）均合并在 **1 张 ≤4096 图集内，0 新增 WebView2 / WGC**。
- 手机遥控 PWA 以 `React.lazy` 拆分 `04 弹幕`（切入才连 `/ws/chat`），严守 `remote.html` `379.8 KB <= 380 KB` 包体预算。

### 4. Phase 3：纯离线本机 TTS 优先队列、精细过滤屏蔽与 4 档本场互动小计
- `danmakuTts.ts` 严格过滤 `voice.localService === true` 屏蔽云端音色（T15），无本地中文语音时清晰降级提示；实现 5 槽有界优先队列（`SC/上舰 P3 > 付费礼 P2 > 弹幕 P1`）、WebView2 卡死看门狗、`App.tsx` 按需懒加载单宿主运行器及 `Alt+N` / `Alt+Shift+N` 快捷键。
- `06 规则 → 06 弹幕姬 · TTS · 屏蔽` 与导播舱 `CH-01` 抽屉同步提供 4 档本场小计（仅内存聚合、不落盘观众明细、支持脱敏复制与独立重置）、抽奖/点歌指令过滤、礼物最低门槛、屏蔽词与黑名单 UID 芯片管理；T01–T15 全绿，28/28 前端单测与 9 个 Rust crate 全通过。

---

## v1.5.0（2026-12-22）— 长期稳定锚点版：Spout2 协调器与内存/COM 安全、前端首屏减重 66%、双主题打磨与 Windows 回归防火墙

`v1.4.1` 先止住了高确定性的死锁和兼容坑，但这版是专门留给未来迭代的**长期锚点版本**——在不堆新花哨功能的前提下，把 Wave 2 剩下的深水区改造和一轮逐行源码体检挖出的底层安全/自愈缺陷彻底焊死，再补齐真正跑 Windows 原生测试与前端单测的 CI 防火墙，保证以后往上加功能不会悄悄把底子弄烂。

### 1. Spout2 协调器化、Device-Lost 整代自愈与 6 项原生内存/COM 安全收口
- **彻底告别多线程互抢锁**：把 `SpoutManager` 改造成单线程 `SpoutCoordinator` 邮箱协调模型 + 轻量快照缓存；外部读状态不阻塞协调器，配置变更按版本号合并去重，高频改动不再和旧任务打架。
- **显卡掉驱动 / 休眠唤醒整代自愈**：给 GPU 管线引入单调递增 `generation` 代际号，驱动重置、休眠恢复或 WebView2 进程崩溃时整代清理并按 `1s → 2s → 5s` 指数退避重建，旧代迟到的 WGC 回调直接丢弃。顺手把纯 GPU 舞台光从粗粒度 `sleep` 升级为 Windows 高精度 Waitable Timer，突破 32 FPS 抖动上限，跨模式切换精确移交 DX11 `shareHandle` 不闪断。
- **堵住 5 个原生内存/COM/恢复硬伤 + 消除切屏误黑屏**：
  - `sta_host_main` 引入声明在最顶部的 `StaComGuard`，强制所有 COM/WinRT 对象（`surfaces`、`env3`、`compositor`）及 `DispatcherQueueController::ShutdownQueueAsync()` 严格在 `CoUninitialize()` 之前逆序释放；
  - WebView2 异步初始化事件句柄从栈上裸指针改为 `Arc<OwnedEventHandle>`，超时或提前退出时绝不再对已关闭内核句柄 `SetEvent`；
  - `SpoutSharedMemory::create()` / `open_read_only()` 改用多段 `VirtualQuery` 循环逐页校验完整 `[base, end)` 范围、`AllocationBase`、`MEM_COMMIT`、`MEM_MAPPED` 与页保护，杜绝外部小尺寸同名映射引发越界崩溃；
  - 局部通道创建失败时不再误把失败面写进 `rt.active_surfaces`，也不再让 `DeviceRecoveryRetry` 误判恢复成功；原地热更新改为先组装全部新槽位再原子提交，任意一路失败完整归还原有活源；
  - `WM_DISPLAYCHANGE` 不再无条件拆毁全部 Spout2 会话（以前全屏游戏 Alt+Tab 或切 HDR 会白黑屏 1~3 秒），改由 STA 循环做轻量健康探针，只有显卡或 WGC 真失效时才触发重建。

### 2. SQLite 单写队列、崩溃 MiniDump 与桌面原生收口
- **持久化防抖合并 & 10,000 轮零泄漏门禁**：SQLite 统一收口到单写线程（WAL + `SYNCHRONOUS=NORMAL`）合并写入；新增 `stress_10k_hygiene_gate` 在 Windows 上实测 10,000 轮高频事件/队列/配置写入的真实 OS 句柄、线程与工作集内存（0.55s 跑完，Handles `74 → 68`，Threads `7 → 5`，内存增量 `+0.31 MiB`）。
- **独立备用栈 SEH MiniDump**：启动时预加载 `dbghelp.dll`，把崩溃转储放进独立备用栈线程，连栈溢出和堆损坏都能保底写出 `.dmp` 与崩溃摘要。
- **热键与退出链最后一公里**：热键回调改用 `FireflyEngine::mutate_config` 原子读改写，彻底消灭按热键切特效把刚调的音量冲回旧值的 RMW 竞态；默认一键包提词窗热键从会撞 QQ 的 `Ctrl+Alt+T` 改到 `Ctrl+Alt+K` / `Ctrl+Alt+Shift+K`（不动老用户已改键位），区分「应用内重复绑定」和「外部软件占用」，补充 UIPI 权限提示；`RecvError::Lagged` 同步把权威状态重推给 Spout2 与热键；`SmtcController::shutdown()` 纳入有序关闭链，更新安装与管理员重启均先 `await spawn_blocking` 释放全量原生子系统再退出；更新器修掉 `beta.10 < beta.2` 字典序错判，并在下载客户端每一跳重定向强制复检域名白名单。
- **一键导出本地脱敏诊断包**：在「06 规则 → 系统引擎」新增脱敏诊断包（ZIP）导出，配置走显式白名单结构体、日志/崩溃文本用正则剥离 Cookie/Token/Bearer/URL 参数与用户名路径、绝不打包原始 `.dmp`、仅保存在本地并自动在资源管理器中选中。

### 3. 前端首屏减重 66.6%、零回流播控、防白屏隔离与双主题打磨
- **打包体积硬瘦身**：`index.html` 初始静态 JS 从 `1,490.3 KB` 压到 `518.0 KB`（`-65%`+），移除 `react-dom/server` 泄漏，`desktop-lyrics.html` 拆出极简 `desktopLyricsBridge.ts` + 独立 `tauri-api` chunk 从 `347.8 KB` 降到 `332.6 KB`，媒体文件泄漏严格为 `0`。
- **高频路径零无效渲染**：拆分 `stageStore` 稳定切片，纯 4Hz 进度与弹幕爆发不再拖累无关页重渲染；底部进度条改用直写 DOM `playbackClockFeed`、提词台改用 `transform` 零回流布局、闲置时彻底停掉后台 rAF 并统一复用频谱连接池。
- **全入口 Error Boundary & 显式报错**：主控台根级与分 Tab 各自隔离错误（单页崩不拖垮播控队列）；OBS / Spout2 透明源采用有界退避 Error Boundary（最多自动重试 3 次 `2s→5s→15s`、存活 10s 清零、耗尽后保持纯透明绝不把报错框推上直播间，切歌/换皮肤自动再试）；用户主动点击/配置保存失败统一进 Toast 不再静默吞错。
- **双主题（Nocturne / Playbill）与小屏体验收口**：梳理语义 Token 对比度（同时隔离 OBS 深色监视器表面防止被开灯纸面色污染），修完 `1024×680` 布局拥挤、高危按钮改为内联两步确认、弹窗防拖选误关、手机 PWA 软键盘视口与 40px+ 触控热区，以及大文件模块化拆分（`commands/` 8 模块、`RulesPanel` 与 `OverlayStudio` 瘦身）。

### 4. 补齐真正的锚点回归防火墙（CI + 前端单测）
- **新增 `.github/workflows/ci.yml`（Windows + Ubuntu 双轨）**：以前 CI 只在 Ubuntu 上跑非 Windows crate，Windows 专属代码和 OS 句柄泄漏测试在远端完全盲测；现在 `push: main` 与 PR 自动在 `windows-latest` 实跑全工作区 `clippy -D warnings`、`firefly-spout` 30 项原生/WARP D3D11 测试、`firefly-stage-desktop` 10 项热键/SEH/诊断脱敏测试、Windows 10,000 轮句柄/内存门禁、前端 6 组 17 项核心状态机单元测试（零新增 npm 依赖）、打包隔离与体积门禁以及四处版本号一致性校验。
- **发版流水线去硬编码**：`release.yml` 接入 `--frozen-lockfile`、`scripts/verify-version-parity.mjs`、`scripts/verify-bundle-budgets.mjs` 与 `scripts/extract-release-notes.mjs`（直接从本开发日志提取发版正文）。

---

## v1.4.1（2026-12-21）— 第一波基底止血：消死锁、防假死、反作弊热键兼容与 Spout2/UI 硬伤修复

`v1.4.0` 发完之后停下来做了四路全仓代码深潜体检，挖出一批平时偶发但一旦撞上就卡死直播的底层隐患。这次按“低风险确定性止血 + 中风险原生兼容修复”两段独立提交验证后先发 `v1.4.1`，高风险的 Spout2 协调器与前端切片重构留给下一波 `v1.5.0`。

### 1. 五处 P0 级死锁、实时线程死循环与静默配置覆盖全部清零
- **消除两处真实 AB-BA 死锁**：`firefly-miaosic` 里 `providers` 与 `order` 两把锁加锁顺序相反，合并为单把 `RwLock<RegistryInner>` 并顺手把 `list_auth_statuses` 改成并发查询；退出主线程 `hotkeys.shutdown().join()` 与热键线程调 `MenuItem::set_text()` 互等主线程，改成 `shutting_down` 标记 + `run_on_main_thread` 异步 fire-and-forget，再也不卡退出。
- **实时音频回调防死循环**：`firefly-pitch` 的 `wrap_pi` 以前靠 `while` 减 `TAU`，一旦解码脏包混进 `NaN` / `±Inf` 直接把音频线程锁死；改成 `x - TAU * (x / TAU).round()` O(1) 非有限数安全实现，并在 `extract_f32_samples` 与 `push_input_frame` 入口把非有限样本归零钳位。
- **堵住两处静默配置回滚**：后端 `set_volume` / `set_video_volume` 220ms 防抖保存以前拿着旧快照落盘，会把这 220ms 内改过的静音/房间/排版冲掉——现在引入单调递增 `config_save_seq` 并在防抖结束后重读最新配置原子落盘；前端 `PlaylistsPanel` 切 `use_idle_playlist` 改成走根部 `snapshotRef` 回调，不再被 `React.memo` 旧闭包回滚。

### 2. 播控、弹幕断流与渲染硬伤止血
- **`mpv` 崩后不再永久卡 `Loading`**：给 `MpvIpcPlayer` 补了 `alive` 状态与 IPC 发送检测，进程崩掉或握手失败时带冷却尝试拉起，失败自动退回内置 `NativeRodio` 继续播歌。
- **网络与本地代理超时补齐**：B 站直连弹幕与 OpenBLive 补全 connect/WS/write/AuthReply 超时和 ±25% 重连抖动，OpenBLive 容忍单次偶发 HTTP 心跳抖动（连续 2 次失败才重建会话）；媒体代理补 `read_timeout(20s)`、`file://` 改流式 206 Range 输出、`InFlightImageGuard::drop` 用 `Arc::ptr_eq` 防误删新请求；`PlayerCap` 重绑超时显式 `abort()` 防 `EADDRINUSE`。
- **HLSL 舞台光与 Bloom 校准**：修掉 `STAGE_LIGHT_PS_HLSL` 拉低不透明度反过曝发白的预乘算术错，以及 `POST_FX_PS_HLSL` 预乘 Bloom 亮度被 `0.65 * glow_peak` 裁掉 35% 偏色的问题。
- **Tailwind v4 级联层 & Lightbox 陷阱**：把 `index.css` 里的 `.canto-capsule` / `.canto-glass-sheet` / `.glass-panel` 等基础面类收进 `@layer components`，修回被覆盖掉的 Toast 状态条、顶栏热键锁底色与胶囊图标；删掉无边框标题栏重复 `onDoubleClick` 修复双击最大化自相抵消；教程全屏 Lightbox 与手机拉黑抽屉改 `createPortal(..., document.body)` 脱离 `transform`/`backdrop-filter` 剪裁，教程播放器加 `data-canto-keep-dark` 修复开灯模式黑框破损。

### 3. Windows 原生热键、Spout2 WGC 生命周期与提词窗/单实例加固
- **反作弊/管理员进程识别 & 消灭副屏误锁**：`hotkeys.rs` 在 `OpenProcess` 被 Vanguard/EAC/ACE 或提权 OBS 拒绝时，无句柄降级 `NtQuerySystemInformation(SystemProcessIdInformation = 88)` 再降级短缓存 `CreateToolhelp32Snapshot`；全屏判定结合 `SHQueryUserNotificationState(QUNS_RUNNING_D3D_FULL_SCREEN)` 并排除带 `WS_CAPTION` 的普通 `IsZoomed` 最大化窗，自动隐藏任务栏和副屏最大化浏览器不再误锁；顺手修掉游戏内手动解锁 1.5s 后回锁、UWP `ApplicationFrameWindow` 子进程解包、提词窗穿透竞态和 `effect_next_mode` 模组三段 ID。
- **Spout2 WGC 防 `_1` 重名与冷启动卡 2 FPS 根治**：给 `SurfaceRuntimeState` 加 `closed` 墓碑与 `shutdown_locked` 在锁内同步释放 `SpoutSender` 与 `latest_captures`，迟到 WGC 帧直接丢弃；`LiveSurface::resize` 加锁保护 `frame_pool.Recreate` 并丢弃错尺寸旧帧；关掉 Bloom/色散/舞台光立刻释放临时显存 RT；看门狗严格限定在 `WM_TIMER` 执行并给 WGC 重建加指数退避；注册 `ICoreWebView2::add_NavigationCompleted` 配合 `window.__cantoPendingFps` 门栓彻底治好冷启动卡 2 FPS；用本地服务 `TcpListener::bind` 完成信号取代写死的 `sleep(1200ms)`；`SpoutSender::create` 改为先原子占位建共享内存与同步锁再注册名称，并补齐建面失败时的 HWND/Controller RAII 清理。
- **SMTC 黑匣子保活、提词窗零后台空转与有序退出**：`souvlaki` WinRT 调用迁到独立合并线程 `canto-smtc-worker`，且只在 `PlayerStatus` 真正切换时写 breadcrumb（不再每 1.5s 把 64 条崩溃黑匣子冲满）；桌面提词窗隐藏时立即释放 `WebLock`、断 `/ws/spectrum`、卸粒子 Canvas 并停插值 `rAF`，重显前校验 `available_monitors()` 防拔副屏后飞出屏幕；单实例唤醒前调 `AllowSetForegroundWindow(ASFW_ANY)` + 1.5s 冷启动重试 + 退出删 `runtime_focus_token`，更新/提权重启统一按 `hotkeys → spout → desktop-lyrics → engine` 有序收尾。

---

## v1.4.0（2026-12-21）— 进度条拖拽手感重构、皮套前后景自由分工、46 项自定义快捷键与防误触锁、1920×1140 实机新手教程

`v1.3.0` 发出去之后，主播实际开播又撞上四个高频硬痛点：底部进度条只能点不能拖且偶尔回弹、一图全包没法单独决定每个挂件（尤其是特效 PV 歌词）放在皮套前还是皮套后、快捷键太少不能改而且打游戏容易误触、以及新主播第一次打开面对 OBS/Spout2/Shoost 还是不知道从哪点起。这一版把这四件事一口气做到位。

### 1. 播放进度条拖拽与定位重构（指哪打哪、零回弹）
- **以前为什么拖不了还会弹回去**：前端原本只是个点击条，没接 Pointer Capture 连续拖拽；更隐蔽的坑在后端 `rodio 0.19`——`Sink::try_seek()` 返回 `Ok(())` 时并不会立刻改写内部 `controls.position`，要等下一拍 `5ms` 的 `periodic_access` 回调才更新，之前 `audio_thread_loop` 紧跟着读 `s.get_pos()` 把旧秒数又广播回前端，进度条看起来就往回弹了一截。
- **修法**：前端底部胶囊与审片条改成 `PointerCapture` 拖拽预览 + 松手提交（拖拽期间冻结服务端 tick 覆写）；后端 `crates/firefly-core/src/player.rs` 增加 `pending_seek_guard` 拦住 seek 后首拍过期时间戳，同时在 `try_seek` 对部分编码格式失败时自动平滑重开解码流到目标秒数（保留当前音量、升降调与暂停态），真机连拖连点零回弹。

### 2. 一图全包自由前后景分工（`CompositePlane`）与 `Alt+P` 皮套前后瞬移
- **真实直播场景**：虚拟主播平时挂歌单放背景歌时，希望特效 PV 歌词铺在皮套后面当氛围背景；轮到自己开麦唱副歌时，又希望歌词切到皮套前面让观众一眼看清。只靠单一前后固定层级根本不够用。
- **架构落地**：在 `firefly-core` / `firefly-spout` 给 `StageCompositeSlot` 与特效 PV 歌词加上独立的 `CompositePlane`（`Background` / `Foreground`）分工开关，`06 全包舞台` 拖拽编辑器里每个挂件都能随手指定放前景还是后景；Spout2 的「VTuber 两源夹心」动态按每个槽位的 `plane` 把画面分流送进 `Canto - Stage BG`（皮套后）和 `Canto - Stage`（皮套前），并加上默认快捷键 **`Alt+P`**，播歌与唱歌之间一键把歌词在皮套前后瞬移，零重连、零闪黑。

### 3. 统一 46 项快捷键注册表 + 原生 Win32 全局热键 & 三层防误触锁
- **单一真源与增量覆盖**：把散落在 `App.tsx` 与各组件里的零碎键盘监听收编进 `apps/desktop/src/utils/shortcuts.ts`（46 项指令覆盖播控、升降调、歌词对齐、皮套前后切层、点歌开关与页面导航），配置采用增量 `overrides` 语义——没改过跟着默认走、手动清空绝不偷偷回滚、以后新版本加指令也不会冲掉老用户的键位；`Ctrl+/` 速查表和 `Ctrl+K` 指令台全从这份表自动生成。
- **真注销、零钩子、零反作弊风险**（`apps/desktop/src-tauri/src/hotkeys.rs`）：
  - 不绑第三方热键 crate、坚决不用 `WH_KEYBOARD_LL` 键盘钩子，纯用标准 Win32 `RegisterHotKey` / `UnregisterHotKey` + 进程外 `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` 监听前台窗口切换 + `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)` 精确识别物理显示器全屏（绕开 `GetWindowRect` 的隐形边框和 DPI 虚化误差）。
  - 每次改键、上锁、解锁或前台窗口切换，严格执行原子 `unregister_all -> compute -> register` 周期，彻底杜绝 Windows 为同 `(hwnd, id)` 保留幽灵旧热键；被别的软件占用的组合键在设置页实时标红冲突。
  - **三层防误触锁**：手动锁（`Ctrl+Alt+F10`，刻意避开 Windows 调试器保留键 `F12`，且强制保留解锁热键防把自己锁死）+ 全屏游戏毫秒级自动避让（支持给 OBS 投影/Shoost 等配排除白名单）+ 窗口化游戏进程自定义避让名单（可直接从运行中的窗口勾选，比如 `YuanShen.exe`）。锁定后是**真正向系统注销普通热键**把组合键完整还给游戏，而不是截获后再丢弃；默认不抢用户任何系统热键，需要后台盲操时再一键开启 14 项主播全局热键包，30 项核心动作由 Rust 直接执行，最小化到托盘照样稳。

### 4. 软件内 10 课交互式新手教程 + 1920×1140 抗色块实机录制管线
- **面向真人的“说人话”指南**：新增软件内交互式新手引导（`BeginnerGuideModal.tsx` + `TutorialMediaPlayer.tsx` + `docs/GUIDE.md`），按“新手 3 分钟开播 / 日常点歌与唱见 / 舞台美化与进阶”拆成 10 课，每课都带实机缩放演示、要点卡片和一键直达对应配置页的跳转按钮（首次启动轻弹一次，随时可从顶栏「教程」重看）。
- **自动化导演引擎 + 真机 OBS/Shoost 实机录制**：
  - 写了 `scripts/tutorial-director/`（Playwright + Canvas 2D 矢量光标/点击波纹/镜头跟随放大 + FFmpeg 合成 + 12 格全时间轴自动审核表），所有演示步骤均跑强断言，彻底杜绝“点空气”或“漏搜歌/漏粘贴”；
  - 针对外部软件门槛最高的两步，直接实机录制了真实 **OBS Studio 32.0.1**（`工具 → WebSocket 服务器设置`，密码全程密文点号）和 **Shoost v0.17.2**（先教新手去 `设置 → Spout设置 → 勾选 Spout捕获`，再配 `Canto - Stage BG` + 皮套 + `Canto - Stage` 三层夹心，顺手写了开发专用例程 `crates/firefly-spout/examples/tutorial_spout_feeder.rs` 给真机 Shoost 喂实时 1080p60 透明舞台画面）。
- **画质翻车与彻底根治**：初版为了死压 `1.85 MB` WebP 体积，6 条动图被降级到 `880×522 @ q=62`，在 2.5K 屏幕上拉大后既发糊又在暗室灰底上爆出一大片 8×8 色块。复盘后直接改成双轨高清方案：
  - 软件内主源升为 **`1920×1140` 抗色块 H.264 MP4**（`crf 18` + `aq-mode=3:aq-strength=1.15:deblock=-1,-1` + 纯深曜石底色 `#0e1017`），在 WebView2 里走硬件解码，同时解锁暂停、0.75× 慢放、进度条拖动和全屏放大联动；
  - GitHub `GUIDE.md` 同步产出锁定 **`1280×760 @ q=82–88`（`-preset text`）** 的高清 WebP，永不降分辨率；
  - 全部 24 个媒体文件通过香港高速镜像（`firefly.uliuli.cn/updates/tutorial/`）→ jsDelivr → GitHub Raw 多路在线懒加载，并配自动同步 CI（`.github/workflows/sync-tutorial-media.yml`），**`apps/desktop/dist/` 保持 `0` 字节媒体膨胀**，安装包依然轻量。

---

## v1.3.0（2026-12-18）— 纯 Rust 实时升降调、歌词链路大修、一图全包自由排版与 Shoost 透明校准

`v1.2.1` 把 Spout2 性能压下来之后，真机试播和用户反馈集中打在四个真痛点上：Shoost 里画面发糊且半透明发淡、一图全包没法挪位置也夹不住皮套、外源和内播经常“明明别处有词但歌匣不出词”、以及除全民K歌外其他平台都没法升降调。这次一次性把这四块硬骨头全部啃完。

### 1. Spout2 清晰度修复 & Shoost（Unity 6 Linear）透明混合校正
- **清晰度与裁切修复**：排查出离屏 WebView2 在系统 DPI 缩放下按逻辑像素缩放导致 Spout 纹理实际分辨率偏低，以及 K-09「斜切律动」背景大字超出容器被裁切的问题；统一锁定物理像素绘制并放宽斜切容器边距，Shoost 里文字边缘恢复锐利。
- **半透明发淡的真凶（已读客户端实证）**：解开本地 `globalgamemanagers` 看 `PlayerSettings.m_ActiveColorSpace`：Shoost v0.17.2（Unity `6000.0.68f1` + `KlakSpout`）跑在 **Linear (`1`)** 色彩空间，而 VTube Studio（Unity `6000.0.58f2`）和 OBS 跑在 **Gamma / sRGB (`0`)**。同样一张 `rgba(10,16,28,0.85)` 深色底板，在 Linear 空间混入 `0.15` 白背景再转回 sRGB 时 `0.15^(1/2.2) ≈ 0.42`，视觉透光率直接翻近三倍。
- **单一真源 HLSL 反解补偿（`UnityBlendCompat`）**：在 `firefly-spout/src/gpu_fx.rs` 用精确 IEC 61966-2-1 分段曲线 + 三锚点感知最小二乘反解 + 端点割线钳制（保住 Glass 皮肤 11% 高光不发灰）实现 `UnityBlendCompat`（`shader_mode = 2`），接入全部 4 个最终输出着色器，并在 `composite_only = 1` 时跳过防止 Bloom 双 Pass 二次补偿。RTX 4080 Laptop 实测 1080p 额外耗时仅 `+0.0218 ms/帧`，在 Shoost 亮/暗双背景下全源全皮肤 1:1 实拍通过。

### 2. 全链路歌词修复 + 手动挑词与本首临时偏移
- **为什么明明有词却搜不到**：挨个拆完 4 家上游和匹配器，找到一堆叠在一起的暗病——网易云拿 `yrc` 失败时直接空返没回退普通 `lrc` 且丢了译文；酷我双语偏移行拆分错位；繁体/日文异体字和 `(Live)`/`伴奏`/`MV` 等副标题把标题相似度打穿；外部播放器短标题与翻唱版本被过严的时长差直接拦死；外源刚切歌时歌手名晚半秒到达会错过首轮搜词。
- **修法与人工兜底**：补齐 `cjk_fold.rs` 繁简折合与多平台回退解析、重写 `lyric_matcher.rs` 标题清洗与共享超时 deadline、修复 `stage_router.rs` 迟到歌手竞态补搜；同时不再把宝全押在自动匹配上——新增手动挑词弹层（`LyricPickerPopover.tsx`，桌面底部胶囊与手机遥控共享）和仅本首生效的 `±0.5s` 偏移微调，手动选词后锁定当前轨不被自动富化覆盖，切歌自动归零不污染全局配置。

### 3. 一图全包自由拖拽排版（`06 全包舞台`）+ VTuber 双层夹心
- **之前的问题**：一图全包所有组件位置写死，而且 BG 和 FG 糊在一起，VTuber 皮套要么全被盖住、要么全浮在特效上面。
- **GPU 5 槽位自由合成 + `FgOnly` 夹心**：升级 `MULTI_COMPOSITE_POST_FX_PS_HLSL` 支持 5 路独立图层按任意归一化 `dst_rect`、缩放、不透明度、开关与 Z 序在单 Pass 内合成；新增 `StageCompositeBgMode::FgOnly` 与「VTuber 双层夹心（`vtuber_2layer`）」预设——`Canto - Effect BG` 垫皮套后方，`Canto - Stage` 只合成前景特效 + 舞台光 + 点歌板 + 歌词 + 频谱叠在皮套前方，2 路 Spout 搞定皮套穿插，显存开销远低于七路全开。
- **可视化编辑器**：暗房底部新增 `06 全包舞台`（`StageCompositeEditor.tsx`），16:9 实时监视器里可直接拖拽组件、磁吸参考线对齐、四角等比缩放、方向键像素微调，还可开关虚拟 VTuber 剪影预览构图，拖拽时通过 `notifySpoutLayoutEditing` 保活出图。

### 4. 纯 Rust 实时升降调引擎（`crates/firefly-pitch`）与全端接入
- **选型**：继续坚持零 C/C++ 原生依赖原则（不绑 RubberBand/SoundTouch 动态库），基于 `realfft` 写了独立 crate `crates/firefly-pitch`（`Cargo.toml` 单独锁定 `opt-level = 3`）：4× Hann WOLA Phase-Locked STFT（Laroche–Dolson 峰相位锁 + 立体声联合峰相位锁保声场 + 全频带归一化 Spectral Flux 鼓点瞬态复位 + 可选平滑人声共振峰包络保持 `G[k] = (E(k*ratio)/E(k))^0.72` + 升调防混叠低通）+ 12-tap Blackman-Harris 256 相位多相 Sinc 重采样 + 恒定 `L = 2560` 帧前瞻环形缓冲 + 25ms 余弦干湿淡变，`0 Key` 零 FFT 直通。
- **实测踩坑与指标**：
  - *踩坑*：初版 Spectral Flux 只用 `>300Hz` 高频能量做分母，结果 `80Hz`/`110Hz` 纯低音男声正弦波因为 Hann 旁瓣微弱抖动频繁误触瞬态相位复位，跑出 `120 cents` 音准漂移。分母改成全频带总幅值后，54 组 `80Hz..3000Hz × -12..+12` 测试最大误差直接压到 **`1.010 cents`**。
  - *性能与听感*：Release 48kHz 立体声 512 帧 Hop（预算 `10.67ms`，共振峰保护开）实测平均 **`0.195 ms`、p99 `0.432 ms`、峰值 `0.528 ms`**；用真实歌曲渲染离线试听 WAV 对比确认开启共振峰保护后人声最自然。
- **全端与严格瞬态语义**：`pitch_semitones` 只驻留内存、绝不写 `config.json`，切歌/停止自动归零，仅单曲循环和声卡热切时保留；`native_rodio` 串在 `SymphoniaSource` 与 `StageAudioTapSource` 之间实时热切，`mpv` 后端自动探测 `rubberband` 滤镜并用 `af-command pitch set-pitch` 热更新；桌面胶囊、`Alt+[`/`]`/`0` 快捷键、悬浮提词器、手机 PWA 与弹幕插件 `shengdiao.rs`（默认 `allow_admin = false, allow_guard = false`，防唱到副歌被观众/房管误切调）全部打通。
- **顺手抓到的编译期隐患**：Tauri `generate_handler![]` 命令破百后，Windows Release（`opt-level = "s"`, `codegen-units = 1`）触发了 `rustc` 栈溢出（`0xc0000409`），在 CI `release.yml` 里补上 `RUST_MIN_STACK=67108864` 一劳永逸解决。

---

## v1.2.1（2026-12-16）— Spout2 七路全开极限减负与 WGC / 跨进程同步加固

`v1.2.0` 发布后立刻有用户反馈：七路 Spout2 全开时显卡吃得太重。查了一圈账，根因不是单次 Shader 慢，而是架构上跑了太多重复引擎（七路全开最多起了 6～8 个离屏 Chromium WebView2 + 各自一套 WGC 捕获 + 各自的中间纹理拷贝，高刷屏上还按 144Hz/240Hz 空跑）。这次在不砍一像素分辨率、不降一帧目标 FPS、不缩水任何特效的前提下，把七路管线从头榨到硬件下限，并顺手把 WGC 帧生命周期和跨进程同步的几个底层隐患彻底焊死。

### 1. 七路全开减负（WebView2 进程数 6～8 → 2～3）
- **`SpoutHudAtlas` 图集合批**（`crates/firefly-spout/src/manager.rs` + `overlay-main.tsx` + `ScaledStageBox.tsx`）：用确定性 Shelf Bin-Packer（上限 `4096×4096`，每块四周留 `4px` 透明隔离带）把 `stage_composite` HUD、`board`、`lyrics`、`spectrum` 4 路轻量挂件塞进 **1 个** WebView2 + **1 个** WGC 会话；HLSL 采样端做半像素内缩裁剪（`UvCropRect`），最大 Bloom + 最大色散实测跨格 0 像素渗色；对外仍保持 4 个独立尺寸、独立帧率、独立调色的 Spout2 发送源。
- **`Canto - Video` 零 WebView2 持久句柄待机 + 单解码复用**：绝大多数直播时间都在放纯音乐，之前一直挂着一个空视频 WebView2 很浪费。现在无视频播放/排队时自动切入 `StandbySenderSlot`（0 WebView2、0 WGC、0% GPU，只挂一个纯透明的 DX11 共享纹理）；有视频时直接复用同一个 DX11 `shareHandle` 热唤醒，Shoost/OBS 不会断流，放完 15 秒冷却自动回收；同时 `Canto - Stage` 直接在 D3D11 里复用 `video` 纹理并带 `&no_video=1`，消除双 `<video>` 硬解。
- **`SplitBgFg` 双层复用与特殊模式守卫**：14 套正交 Folia 模式下 `Canto - Stage` 直接合成 `effect_bg + effect_fg`，省掉第 3 套 WebGL/PixiJS 引擎；但 `machi`、`metaphor`、`nebbia`、`still` 这 4 个模式在分层时的画面和单层不严格等价，遇到它们自动拉起 `_stage_effect_underlay` 兜底，宁可多花一点算力也绝不漏词少特效。
- **管线融合与高刷屏精准限帧**：`SpoutSender` 缓存 `shared_rtv` 直写，砍掉中间 `output_tex` 拷贝；新增 `MULTI_COMPOSITE_POST_FX_PS_HLSL` 单 Pass 融合 1～4 层 SrcOver + Post-FX；`Premultiplied` 恒等路径走硬件 DMA `CopySubresourceRegion`；前端入口第一行注入 `?spout=1` 专属 Bresenham 分数相位 `rAF` 限帧器（`spoutFrameLimiter.ts`），把 144Hz/165Hz/240Hz 显示器上 2.4×～4× 的冗余 WebGL 渲染彻底掐掉；顺手做了 `/ws/spectrum` 引用计数共享和频谱 Canvas2D 单路径合批。

### 2. WGC 生命周期与跨进程同步加固（实打实踩过和挖出来的坑）
- **教训一：不要妄想同显卡跨 `ID3D11Device` 只靠 `Flush()` 保序**：优化中途我一度尝试删掉 `D3D11_QUERY_EVENT` 栅栏，结果在自己写的 10 轮同卡双设备压测里第 1 轮和第 3 轮就当场复现了跨设备读到旧帧/黑屏——因为 Spout2.007 用的是传统 `D3D11_RESOURCE_MISC_SHARED`（没有 `IDXGIKeyedMutex`），两个 `ID3D11Device` 在 WDDM 里走独立队列。老老实实恢复了 `EVENT Query`，并改用 `D3D11_ASYNC_GETDATA_DONOTFLUSH` + 图集四路合批共用 1 个栅栏 + 释放 `shared.lock` 后再等（三段退避 `spin_loop -> yield_now -> sleep(1ms)`，软超时 200ms 且区分 `DXGI_ERROR_DEVICE_REMOVED / RESET` 硬错误，超时绝不误递增 FrameCount）。
- **教训二：WGC `frame.Close()` 必须在 GPU Fence 之后（连旧版 `v1.2.0` 都中招）**：复查代码时发现，不仅直读分支，连原本的 `CopyResource` 分支都是在 `Flush()` 和 `wait_gpu_event_query()` 之前就调用了 `frame_to_close.Close()`！而且七路全开时所有活跃 WebView2 都有合成依赖，直读分支一次都没省到带宽还每帧 `CreateSRV`。最终干脆撤掉直读分支，统一持久化 `owned_capture_rt`，并定死铁律：**只要拷贝了 WGC 帧（哪怕本帧无到期输出），就必须 `End(fence) -> Flush() -> 释放 shared.lock -> wait_gpu_event_query()` 完成后才能 `Close()`**。
- **跨进程互斥锁全面移出 `shared.lock`**：之前图集和 `PureGpuLightWorker` 在全局 `shared.lock` 里面去抢 67ms 的 `SpoutAccessMutex`，外部软件卡一路就会连坐全通道。现在全 crate 12 处 `shared.lock` 统一遵守 `SpoutAccessMutex(字典序, 8ms 短超时) -> shared.lock(微秒级录制) -> 释放 shared.lock -> 等 GPU Fence -> 条件发帧并解锁`；单路接收端卡死时按 8ms 熔断跳过该路本帧、记录 `mutex_stall_skips`，绝不拖垮兄弟通道。
- **真双进程硬件验收**：新增 `crates/firefly-spout/tests/cross_process_spout_sync_gate.rs`（真正拉起独立 Windows 子进程作为接收端）和 `phase5_7ch_extreme_perf_gate.rs`——5 轮双进程累计 1,604 帧 720p 全屏着色压测 **0 撕裂、0 黑屏、0 锁错误**，覆盖 `WAIT_ABANDONED` 接收端崩溃自愈、40 帧连续 WGC 采帧防闪黑与暂停态 Post-FX 滑块 200ms 瞬时生效。

---

## v1.2.0（2026-12-16）— Spout2 显存直连、逐字歌词重写与 6 项实测体验修补

这是目前改动最大的一个版本，包含了 `v1.2.0-beta.1` 的 Spout2 底层能力，以及随后根据实际试播反馈做的输出台 UX 重写、轻量逐字歌词重构和 6 项高频体验修补。

### 1. 纯 Rust Spout2 显存共享输出（`crates/firefly-spout`）
很多虚拟主播用 Shoost 或 VTube Studio 工作流，OBS 浏览器源对他们来说既占一层合成又多一拍延迟。我们没有绑 C++ Spout SDK，直接按 Spout2.007.018 规范用纯 Rust + `windows` crate 写了一套 DX11 共享纹理协议：
- **数据链路**：离屏 WebView2 → WGC（`Windows.Graphics.Capture`）抓帧 → D3D11 拷贝到自有纹理 → HLSL 后处理（Straight/Premultiplied Alpha、Flip-Y、Dual-Kawase Bloom、低音 RGB 色散、调色）→ Spout 共享纹理。整条链路留在显存里，没有 CPU 像素回读（严谨点说是 GPU-resident / Zero CPU Readback，不是零拷贝，因为中间还有一次 `CopyResource` 和后处理）。
- **单路 + 多路 + Shoost 三层景深**：既可以单路总合成（`Canto - Stage`，GPU 上用 Porter-Duff SrcOver 合成），也可以拆成最多 7 路独立源。给 Shoost 做了专门的 `?layer=bg|fg` 拆分，主播皮套可以直接夹在特效背景和特效前景之间，再配一路纯 GPU 渲染的 `Canto - Stage Light` 动态舞台光。
- **踩过的坑**：
  - D3D11 共享纹理不能跨 DXGI Adapter 打开——双显卡笔记本如果歌匣跑在 NVIDIA、Shoost 跑在 Intel 核显上，共享内存注册成功但接收端死活打不开纹理。我们在 `main.rs` 导出了 `NvOptimusEnablement` / `AmdPowerXpressRequestHighPerformance` 默认偏独显，并在面板里直接亮出本机显卡 LUID 和外部 Spout 源探测，遇到跨卡直接告诉用户去 Windows 图形设置统一显卡，不硬吹“全环境零拷贝”。
  - Spout2 的 `partnerId = 0x40000000` 是 GL/DX 互操作标志，不是随便填的常量；Framecount 信号量受注册表开关控制，所以三态都进了兼容性测试。
  - WGC 的 `numberOfBuffers = 1` 并不等于 Drop-Oldest，微软文档只保证帧池大小，不保证语义；所以我们在释放捕获帧前先安全复制到自有纹理，避免 GPU 还在读就被帧池复用。
  - `beta.1` 初版的 Spout2 和 OBS 设置面板堆满工程术语（LUID、Premultiplied、OSR、WebSocket），普通主播根本看不懂。后来把两个弹窗合并重做成 `StageOutputModal` + `SpoutOutputPanel` + `ObsOutputPanel`，改成场景卡片 + 接线示意图 + 说人话的引导，技术诊断收进折叠抽屉。

### 2. CH-03 轻量逐字歌词重写（10 套排版 × 8 种动效 × 独立透明度）
旧版轻量歌词几个预设长得很像，而且底板透明度和文字透明度绑死——想把底板调成全透明，字也跟着隐身了。这次直接拆成三个互不干扰的维度：
- **10 套独立构图**（`LyricStage.tsx`）：蓝闪舞台、蝶影逐字、双行接唱、竖排诗笺（K-04 自动切换竖屏尺寸与自上而下扫光）、杂志分栏、剧场宽幕、声波地平、景深阶梯、斜切律动、黑胶唱针。
- **60fps Canvas 2D 光效引擎**（`LyricStageFxCanvas.tsx` + `useSpectrumStream.ts`）：参考 Folia 蓝闪蝶的唱字前沿坐标追踪和低鼓冲击波，但全部用纯 Canvas 2D 写，不碰 PixiJS/Three.js，既不抢 OBS WebGL 上下文，打包完整个 `LyricStage` 才 ~22 kB gzip。
- **8 种逐字动效独立拆出**（`LyricWordTrack.tsx`）：扫光、弹跳、漂浮、聚焦、落墨、霓虹、频闪、直出，不再和排版绑死；底板 `bg_opacity` 和文字 `text_opacity` 彻底分开。
- **K-10 黑胶唱机返工**：初版 K-10 用了个圆 div + 一根直棍当唱臂 + 28 根 Canvas 放射棍，用户直接吐槽“敷衍得像随便做的”。我们对照点歌板里的 `BoardTurntable` 重造了 `MiniHiFiTurntable.tsx`（36 频闪点铝制盘边、14 道 SVG 微纹沟槽、静止双锥反光、三层黄铜主轴、带配重与抬臂钩的双描边 S 型金属唱臂，播放/暂停物理摆臂），Canvas 外环改成一条克制的 `1.25px` 呼吸声纹细环。

### 3. 六项实测体验与性能修补
- **B 站视频独立音量（`video_volume`）**：之前看视频声音小拉大音量，切回放歌直接炸耳朵。现在后端配置新增 `video_volume`（默认 `0.75`，旧配置平滑兼容），音乐 `volume` 和视频 `video_volume` 彻底独立。桌面底部胶囊悬停展开双通道滑块、审片窗自带视频音量条、OBS/Spout2 `<video>` 改绑 `video_volume`、手机遥控双推子同步；弹幕调音量和 `Alt+↑/↓` 按当前是不是 `VideoStage` 自动分流。
- **系统默认声卡插拔自动热切换**：`rodio/cpal` 创建完 `OutputStream` 就绑死当时的设备，插拔耳机不会自动切。我们在 `firefly-audiocap/src/endpoint_watch.rs` 复用现成的 `windows` crate 实现了 `IMMNotificationClient`（只盯 `eRender + eConsole`），`audio_thread_loop` 收到通知后 350ms 防抖、最多重试 3 次（等 USB/蓝牙驱动初始化），从原进度 60ms 余弦淡入续播。所有设备都拔掉时进入 `SuspendedTrack` 挂起状态，不报错切歌，插回设备自动接着放；如果用户手动锁定了 VB-Cable 等设备则绝不插手。  
  *小坑记录*：`StageAudioTapSource::new` 会抓当前 `fade.req_seq` 当 `seen_seq`，如果在 `new` 之前调 `request_fade_in(60)`，第一帧会以为命令已处理完导致永久静音——必须在 `new` 之后再触发 fade-in。
- **曲目册 120fps 滚动与拖拽重写**：用户反馈歌多的时候曲目册滚着卡、拖着更卡。查下来是 5 个叠加瓶颈：
  1. `useTrackPointerDrag` 每次 `pointermove` 都调 `setState` 还同步跑 `document.elementsFromPoint()`，120Hz 鼠标移动直接把整个面板重渲染 120 遍；
  2. 滚轮划过侧脊行不断触发 `setHoveredSpineKey`，行高在 `46px ↔ 82px` 之间疯狂回流；
  3. 后端 4Hz `progress_tick` 导致根组件每秒 4 次把新 `snapshot` 往下传，未 memo 的 `PlaylistsPanel` 跟着空转；
  4. 几百首歌全量挂载无虚拟化，封面图没设 `loading="lazy" decoding="async"`；
  5. 上方每个黑胶盒匣卡片都套了 `backdrop-blur-2xl`。  
  全部根治：`useTrackPointerDrag` 改成 `rAF` 直改 ghost DOM `transform` + 缓存投放区矩形做纯数学碰撞（拖拽过程 0 次 React 重渲染）；`PlaylistsPanel` 三个视图（侧脊/封套/清单）全加零依赖虚拟滚动，滚动时锁住侧脊展开并加 90ms 悬停防抖，加上自定义 `React.memo`（并把父组件传下来的回调也 `useCallback` 稳定住，否则 memo 白写）彻底隔绝 4Hz 进度广播。
- **曲目册一键定位当前播放歌曲（`Alt+L`）**：后端在选中歌单/空闲曲目时给 `QueueItem` 盖上 `source_playlist_id` 和 `source_playlist_item_id`，前端按 `Alt+L`、点台前标签或点曲目册「定位当前」，直接切盒匣、清搜索词、滚到居中并闪 2.4s 琥珀光环。
- **播放中 B 站视频「浏览器续播（`?t=秒数`）」**：升级 `extractBilibiliVideoUrl` 自动保留 `?p=N` 分 P 并拼 `?t=N` / `&t=N`。审片窗、纯音频 BV 模式和 `Ctrl+K` 指令台都能一键跳浏览器从当前秒数续播，同时自动暂停歌匣播放，避免浏览器和 OBS 双重出声回音。

---

## v1.1.1（2026-12-15）— 崩溃黑匣子与播放闪退根治（`6125a36`）

有用户反馈桌面端一点歌就闪退，本地怎么都复现不了。这种盲猜最浪费时间，所以我们先给软件装了黑匣子：
- `apps/desktop/src-tauri/src/crash.rs` + `logging.rs`：挂了全局 `std::panic::set_hook` 和 Windows SEH `SetUnhandledExceptionFilter`，崩的时候用 `dbghelp.dll` 写 MiniDump，附带最近 64 条音频/SMTC/播控面包屑和声卡指纹；Release 开 `debug = "line-tables-only"` 产出外部 `.pdb`，不增大安装包。
- 把黑匣子版本发给用户复现一次就抓到了真凶：Tauri 的同步 `#[tauri::command]` 跑在主线程上，里面调用 `play_next_nowait` 触发了 `tokio::spawn`，但主线程上压根没有 Tokio runtime，panic 直接穿透 WebView2 回调变成 `0xc0000409 (BEX64)` 闪退。
- 修复很干脆：`FireflyEngine`、`AudioController`、`LiveRoomManager` 全部把构造时的 `tokio::runtime::Handle` 存成成员，所有同步命令改用 `self.rt_handle.spawn(...)`，不再碰线程局部 runtime，并补了一个裸 OS 线程单测 `sync_engine_commands_from_non_tokio_os_thread_never_panic` 兜底。

---

## v1.1.0（2026-12-14）— 手机无线遥控台 & 无线提词台（`ede91d9`）

主播唱歌或打游戏时切窗口点歌很别扭，于是做了局域网零安装 PWA（`remote.html`，iOS / 鸿蒙 / Android 浏览器扫码就能用）：
- **配对与发现**（`firefly-server/src/remote.rs`）：枚举物理网卡时特意过滤掉 Clash、Tailscale、WSL 和常见 VPN 虚拟网卡（否则二维码指到 `198.18.x.x` 手机根本连不上）；加上纯 Rust mDNS（`canto.local`）、UDP `:29581` 发现、5 分钟一次性配对码和设备 SHA-256 持久化，主机一键踢出直接 `Close(4001)` 断开；Windows 防火墙提供 UAC 一键放行并顺手写进 NSIS 安装钩子。
- **功能对齐与提词台**：手机端覆盖了 01 台前、02 点播、03 曲目册、04 放映室，加上全屏无线提词器（直接操作 DOM Ref 跑 60–120fps 逐字扫光、支持振假名/译文、OLED 纯黑、提词器分光镜水平镜像和双指缩放）。
- **真机调优踩坑**：拿荣耀 Win（Android 16）连 ADB + CDP 跑了三轮真机测试：
  - 手机点歌一开始要等 `1338ms`：原来是 `/api/snapshot` 全量下发了整张歌单和历史，外加手机点歌同步等后端拉完音频流才返回。改成 `/api/snapshot?slim=1` + `enqueue_manual_nowait` 后台拉流 + QQ 封面缩略图切 `y.gtimg.cn` 后，点歌响应降到 **`27ms`**。
  - Wi-Fi 偶发 RTT 尖峰会把提词器时间轴拉偏，给 NTP `sync_pong` 加了抖动过滤和 2.5s 快速重校，并把高频时钟拆成不触发 React 整树重渲染的 `RemoteClockFeed`。

---

## v1.0.0 ~ v1.0.1（2026-12-14）— 更名「歌匣 · Canto」、视觉重做与安全收口（`fdaa93a`, `59d46bb`）

### v1.0.0：换血与更名
- 正式从 `FireflyStage` 更名为 **歌匣 · Canto**，设计了暗夜（Nocturne）/ 开灯（Playbill）双主题与纯矢量品牌资产（`brand/*.svg` + Python 生成 7 层 `icon.ico`）。老用户的迁移靠双清单桥接（新版读 `canto-latest.json`，旧 v0.5.x 仍可读 `latest.json`）+ NSIS 钩子静默清掉旧安装目录但原样保留 `%LOCALAPPDATA%` 数据。
- 补上几个高频需求：**背景点专辑**（独立 `album_queue` + `paused_album_track`，观众点单曲时保存秒级断点让位，唱完接着放；没 VIP 直链的曲目自动按音源顺位跨源找音频流但保留原封面与歌词）；**高负载卡顿音画自愈**（`videoSyncGuard.ts` + `lyricSyncClock.ts` 统一抗卡顿 PLL，修掉后台审片窗与 OBS 互相上报进度打架的 ping-pong 问题）；修掉「仅歌自动」模式下 `点B歌` 被当视频拦住的 bug。

### v1.0.1：拆大文件和补安全边界
- `firefly-server/src/lib.rs` 膨胀到了 2,699 行，`firefly-core/src/lib.rs` 膨胀到了 7,406 行，看着实在难受。把两处都按业务拆成子模块（零逻辑改动）。
- 给 `firefly-server` 划清三层权限：Tier 0 给 OBS 浏览器源（纯只读，物理删掉 `/ws` 上的所有播控反序列化入口）、Tier 1 给远程播控（需要会话令牌，哪怕 loopback 也过滤宿主机敏感配置项）、Tier 2 给本机单实例唤醒（独立 focus token）；18 条高危宿主机路由直接从 HTTP 下线，只留 Tauri IPC。
- 第三方 Folium 特效模组补上 SHA-256 指纹校验：导入默认停用、文件被外部改过自动撤权、未授权目录返回 404。顺手把 `cargo clippy --all-targets -- -D warnings` 接进 CI，清零了所有历史警告。

---

## v0.5.0 ~ v0.5.1（2026-12-07 ~ 12-08）— 接入 Folia 18 套文字 PV、PlayerCap 兼容与所见即所得修复（`a6455f0`, `5c82a18`）

### v0.5.0：引入 Folia 特效与开源协议变更
- 移植了开源项目 [Folia](https://github.com/chthollyphile/folia-major) 的 18 套文字 PV 特效（DOM / Canvas 2D / PixiJS 8 / Raw WebGL / Three.js）与 5 套动态背景，仓库协议随之自 `v0.5.0` 起切为 **GNU AGPL-3.0** 并保留上游声明。
- `firefly-audiocap` 扩出 5 路感知频段、半波整流频谱通量（Spectral Flux）节拍检测和 512 点线性频谱，同时用纯 Rust 写了一套轻量 **PlayerCap v4 兼容服务**（默认关，开在 `127.0.0.1:8765`，含 `WATV` v1 二进制音频流）和浏览器端第三方 Folium 视觉模组加载器（ZIP 解压时拦截 Zip Slip、符号链接和带 `main` 的 Node 脚本）。
- **踩过的坑**：
  - `framer-motion` 升级到 `15.0.1` 后，`motion-dom@15` 会覆写 `GlowWord` 的 `custom` 属性导致 `classic` / `partita` 直接白屏崩溃，锁回 `13.x` 解决。
  - B 站视频（包括 B 站客户端被 GSMTC 抓到时）不应该去网上乱搜歌词，干脆对 `bilibili-video` 和 `bilibili.exe` 彻底跳过歌词匹配；切离视频轨时把 `playback_rate` 复位成 `1.0`，防止 1.5x 倍速串到下一首歌。
  - GSMTC 暂停再恢复时，Windows 返回的 `last_updated_time` 是陈旧时间戳，会导致歌词进度猛地往前跳一截——暂停时冻结锚点后解决。

### v0.5.1：治好“预览好看，放进 OBS 全歪了”
`v0.5.0` 发完马上撞墙：工坊里小窗口预览和 OBS 1080p/2K 浏览器源对不上——字号差 2～4 倍、透明模式下混合模式失效变黑块、长句切字、双机推流字体还不一样。
- 预览 iframe 改成按目标真实像素排版再用 `transform: scale()` 等比微缩，所有引擎统一用 `min(w, h) / 1080` 做基准缩放；OBS 侧单边像素限在 `3840px` 内，防止 PixiJS 8 跨过 `4096` 暴涨到 `8192×8192` 显存池。
- 逐个修完 PixiJS 8 / WebGL 在透明背景下的坑：`CanvasSource` 小数分辨率 `resize()` 清空画布、透明叠加时 `add/screen` 混合异常改 `normal`、`Nebbia` 繁体字骨架断笔、`Diorama` 透明雾效黑块等。
- 在 `crates/firefly-core/src/fonts.rs` 用纯 Rust 解析 OpenType/TTF/TTC `name` 表，暴露 `/api/fonts/face` 静态只读端点，双机推流时推流机 OBS 直接通过 `@font-face` 拉主播机选中的字体。

---

## v0.4.0（2026-12-07）— 唱见外源采集、WASAPI 进程独占频谱与中国区签名更新（`bf8fbe5`）

这版把歌匣从“纯点歌机”变成了“点歌机 + 唱见外源伴奏融合舞台”：
- **新建 `crates/firefly-capture`**：纯 Rust 只读解析全民K歌 PC 版的 PE32 导出表和 MSVC RTTI，直接拿伴奏毫秒时钟和双轨 QRC 逐字歌词；其他 7 个主流播放器（Spotify、网易云、QQ、酷狗、酷我、Apple Music、汽水音乐）走 WinRT GSMTC 统一接管（网易云 PC 版的 SMTC 进度条永远卡在 `00:00`，所以顺手也用 PE64/RTTI 读了它的内存时钟）。
- **`StageRouter` 自动避让**：外源播放器一响就柔和淡出并暂停点歌 BGM，唱完宽限几秒自动续播。顺手干掉了 10Hz 全量快照广播，改成增量事件推送。
- **进程树独占 WASAPI Loopback**：Win10 2004+ 支持 `PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`，我们用 `--audio-helper` 子进程 + Win32 Job Object（主进程挂了自动清子进程，不留孤儿）只抓目标播放器进程树的音频，直播间麦声和游戏声再也不会混进频谱。因为只读采集和 WASAPI 权限需要，安装包从这版起切到 `perMachine` 安装并嵌入提权清单。
- **中国区签名自动更新**：国内直接下 GitHub Releases 太慢。CI 发版后把安装包同步到香港镜像（`firefly.uliuli.cn`）并签一份 Ed25519 清单，客户端下载前先验签再核对 SHA-256，镜像挂了自动回退 GitHub。

---

## v0.3.0（2026-12-06）— 五维逐字歌词、2048 点 FFT 频谱与桌面提词窗（`991d296`）

- **逐字歌词与跨源补词**：解封了 QQ QRC（含日语 `<ruby>` 振假名）、网易云 YRC（含粤语逐字音译）、酷狗 KRC 和本地侧车歌词；针对翻唱和本地缺词曲目加了后台异步跨源补词（`lyric_matcher.rs`），不卡起播。
- **新建 `crates/firefly-audiocap`**：纯 Rust 2048 点基-2 FFT + Hann 窗 + 32 段对数频谱 + EMA-AGC 视觉归一化（避免轻音乐条太矮、EDM 顶满格），没人订阅时 0% CPU 休眠，走独立的 Drop-Oldest `/ws/spectrum` 通道推给 OBS `?widget=spectrum`。
- **桌面悬浮提词窗**：独立 Tauri 无边框透明窗（`desktop-lyrics.html`），支持鼠标穿透防误触和独立调歌词提前量。
- **柔和暂停淡出**：给原生 `rodio`、外部 `mpv` 和 `<video>` 都加了余弦淡出/淡入（默认 450ms），暂停不再“啪”一声切断，切歌保持立刻响应。

---

## v0.2.0（2026-12-05 ~ 12-06）— 真实直播间扛压加固、八级优先权与全平台歌词/歌单修补（`73b368d`）

跑了几场真实直播后，把高并发和各平台奇葩数据带来的坑集中清了一遍：
- **双语歌词卡死根治**：之前原文和译文两条轨各自 `find_index(pos)`，导致前奏或无译文段落时上一句译文永久挂在屏幕上（抽查网易云 55 首双语歌有 44 首中招）。重写成以主歌词 `now.time` 为锚点的动态防串行窗口匹配，同时修了酷我交替混排、QQ 版权声明垃圾行和酷狗 KRC 解密。
- **全平台歌单与短链修复**：QQ 音乐新版 `ryqq_v2`、各家手机 App 分享短链（`c6.y.qq.com`、`t1.kugou.com`、`163cn.tv`、`b23.tv`）和带中文文案的剪贴板统一支持；拿不到歌时明确报错，绝不把旧歌单覆盖成 0 首。
- **八级优先权 + SC 醒目留言插队**：严格按 `开发者 > 主播 > SC > 房管 > 总督 > 提督 > 舰长 > 本房点亮灯牌 > 普通观众` 排序，戴别家粉丝牌或灰牌不认作本房灯牌。
- **并发与稳定性兜底**：
  - 切歌加 `play_generation` 代数校验，防止快切时慢请求回来把新歌顶掉；
  - 弹幕加 `in_flight` 占位和 RAII 冷却回滚，堵死 1 秒连刷穿透冷却；
  - 连续播放出错 3 次触发熔断暂停连跳，避免断网时无限刷屏；
  - 加 Windows 单实例互斥锁（重复双击直接唤起托盘里的窗口，不抢 `29580` 端口）、按天滚动 7 天日志、配置备份导出/恢复和观众 `撤回点歌`。

---

## v0.1.0 ~ v0.1.3（2026-12-03 ~ 12-05）— 从零搭起 MVP 到真机跑通（`1acb086` → `4de8ca7`）

### 立项与 9 平台打通（`v0.1.0`）
参考 `AynaLivePlayer` 和 `miaosic` 用原生 Rust 搭起 5 个初始 crate + Tauri 壳，配齐 9 个音源（网易云、QQ、酷狗、酷狗伴奏、酷我、咪咕、B 站视频/音频区、本地曲库）、B 站直连 WSS + OpenBLive v2 多房挂载、SMTC 媒体键、EBU R128 响度和可选 `mpv` IPC。

**真机一跑就踩出的几个大坑**：
1. **`rodio 0.19` 播 M4A/MP4 直接 panic**：`rodio` 内部包装的 `ReadSeekSource::byte_len()` 返回 `None`，`symphonia` 的 ISOMP4 解封装器直接崩在 `unreachable!()`。干脆自己写了个 `SymphoniaSource` 直接包 `std::fs::File` 暴露真实长度，顺手支持文件后缀不对时按魔数探测、跳过视频轨，并包了 `catch_unwind`。
2. **B 站弹幕不带 `buvid3` 会在 10 秒后静默丢 76% 弹幕**：登录和心跳全返回成功，但稳态召回率只有 24%。查实后自动调 `/x/frontend/finger/spi` 补 `buvid3/buvid4`，实测召回率回到 100%。未登录 30 秒后 B 站下发 `LOG_IN_NOTICE` 把所有观众 UID 归零，我们改按 `anon:{name}` 隔离冷却并弹窗提示扫码登录。
3. **B 站 DASH CDN 拒绝无 Range 的 GET、代理 60s 总超时砍断长视频**：音频下载补了 `Range: bytes=0-` 和 2MB 分段回退；本地代理去掉了整请求 60s 总超时，改成只设 15s 连接超时 + Keepalive。
4. **酷我海外出口返回 16KB 占位假音频**：改走官网动态 Cookie + LCG 派生 `Secret` 调 Web `playUrl`，对 `< 48KB` 拦截。

### 早期主播反馈快速迭代（`v0.1.1` ~ `v0.1.3`）
- 把 OBS 拆成「点歌板 / 独立视频 / 独立歌词」三个互不干扰的浏览器源，解决透明背景泛黑影（OBS CEF 下 `backdrop-blur` 会发黑晕）、字体缩放失效、本机字体枚举（Win32 GDI `EnumFontFamiliesExW`）和 OBS WebSocket v5 一键建源（自动开「监听并输出」，不然主播自己耳机听不到视频声）。
- 补齐三档自动播放策略（全自动 / 仅歌自动·视频暂存待看 / 全手动）、酷我 QQ/微信扫码登录、网易云每日推荐自动跨日同步、关闭最小化到托盘、重启保留未播队列、以及 B 站视频拖动进度/倍速/热切画质。
- 为开发者调试账号 `UID: 8628183` 加上安装器协议页与软件内双端透明告知，并锁定代码只允许开关/移除该 UID，禁止添加其他任意特权号。
