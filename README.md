<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./brand/canto-wordmark-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./brand/canto-wordmark-light.svg" />
  <img src="./brand/canto-wordmark-light.svg" alt="歌匣 · Canto" width="460" />
</picture>

# 歌匣 · Canto

为直播间而生的自动点歌、点专辑、点视频、文字 PV 与 Spout2 舞台工作台

[![GitHub release](https://img.shields.io/github/v/release/Morphling0717/Canto?label=release)](https://github.com/Morphling0717/Canto/releases/latest)
[![License](https://img.shields.io/license/Morphling0717/Canto)](./LICENSE)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-000000?logo=windows&logoColor=white)](https://github.com/Morphling0717/Canto/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/Morphling0717/Canto?style=social)](https://github.com/Morphling0717/Canto/stargazers)

[快速下载](#快速下载)
·
[保姆级图文动图教程](./docs/GUIDE.md)
·
[核心功能](#核心功能)
·
[3 分钟上手](#3-分钟快速上手)
·
[弹幕指令](#常用弹幕指令)
·
[快捷键](#常用快捷键)
·
[常见问题](#常见问题)
·
[开发者文档](#开发者与源码构建)

</div>

---

## 这是什么？

**歌匣 · Canto** 是一款给 B 站主播、唱见和虚拟主播用的**桌面端直播点歌与字幕舞台软件**。

观众发条弹幕就能自动点歌、点整张背景专辑、点 B 站视频，或者发 SC 优先插队；主播在一个软件里就能管好曲库、后台审片、桌面透明提词、防刷歌规则，并把点歌板、逐字歌词、音频频谱，以及移植自 [Folia](https://github.com/chthollyphile/folia-major) 的 18 套文字 PV 特效，直接通过 **OBS 浏览器源** 或 **Spout2 显存直连（支持 Shoost / VTube Studio / OBS / Warudo 等）** 送进直播画面。

纯原生桌面程序，安装包小巧（约 15–18 MB），**不需要额外装 Python、Node.js、mpv 或 ffmpeg**，双击安装就能开播。

> [!TIP]
> **📖 新手第一次用？直接看完整 10 课保姆级「说人话」动图教程 → [歌匣新手图文动图指南 (`docs/GUIDE.md`)](./docs/GUIDE.md)**
>
> 装好软件后点右上角 **`教程`** 按钮也能随时在软件内看动图并一键跳到对应配置页！

### 一眼看懂歌匣能做什么（高清实机演示）

| 连上直播间 & 3 分钟开播 | 虚拟主播 Spout2 皮套双层夹心 |
| :---: | :---: |
| ![连上直播间与曲库](./docs/tutorial/media/01-connect-room.webp) | ![虚拟主播 Spout2 皮套双层夹心](./docs/tutorial/media/03-spout2-vtuber.webp) |
| **唱见实时升降调、换词与提词窗** | **自定义 46 项快捷键 & 打游戏防误触锁** |
| ![唱见实时升降调与换词](./docs/tutorial/media/06-singer-pitch-lyrics.webp) | ![自定义快捷键与打游戏防误触锁](./docs/tutorial/media/10-shortcuts-game-lock.webp) |

---

## 快速下载

> [!TIP]
> - **GitHub 下载**：去 [Latest Release](https://github.com/Morphling0717/Canto/releases/latest) 下载 Windows 64 位安装包（`Canto_*_x64-setup.exe` 或简体中文 `.msi`，任选一个就行）。
> - **国内自动更新**：装好后，以后有新版本直接在软件右上角点「检查更新」，走内置的国内高速镜像自动下载覆盖升级。
> - **升级不丢数据**：覆盖升级或重装时，你的歌单、点歌规则、黑名单、OBS/Spout2 配置和各平台登录状态都会完整保留。

---

## 核心功能

| 模块 | 能帮你做什么 |
| --- | --- |
| **全平台弹幕点歌与多源补词** | 支持网易云、QQ 音乐、酷狗（含伴奏）、酷我、咪咕、B 站音乐和本地曲库；自动补全逐字歌词、双语翻译、日语振假名和粤语/外语音译，支持**一键手动挑词切换与仅本首生效的 `±0.5s` 歌词微调**。 |
| **唱见内置实时升降调（`±6 Key`）** | 自研纯 Rust 实时变调引擎（零外部依赖、原调 `0 Key` 零损耗直通），支持**人声共振峰保护**与播中无缝切换；严格**仅本首生效、切歌自动归零**（单曲循环与热切声卡保留）。底部控制条、`Alt+[`/`]`/`0`、桌面提词器、手机遥控和弹幕插件全端可控。 |
| **Spout2 通用显存输出<br>（虚拟主播推荐）** | 直接在显存里把画面送给 **Shoost、VTube Studio、OBS、Warudo、VNyan、Resolume** 等软件，比浏览器源延迟更低、原生带透明通道。<br>内置 **「06 全包舞台」自由拖拽缩放排版编辑器**（带虚拟皮套剪影预览），支持 **「VTuber 双层夹心」（仅 2 路即可把皮套夹在背景与前景/挂件之间）**、**Shoost（Unity Linear）透明混合 1:1 校正**、纯 GPU 舞台光、辉光、低音色散与双显卡一键诊断。 |
| **B 站视频出画面 & 独立音量** | 观众发 `点视频 BV号` 即可切出视频画面，支持拖进度、0.5x–2.0x 倍速和 360P–1080P 画质切换。<br>**视频音量和音乐音量完全分开调节**，看视频拉大声后切回放歌不会炸耳朵；播放中可以一键 **「浏览器续播」**，直接从当前秒数在浏览器打开并自动暂停歌匣防回音。 |
| **10 套逐字舞台歌词（可深度自定义）** | 轻量歌词不再单调：提供 10 套风格迥异的舞台排版（蓝闪舞台、双行接唱、竖排诗笺、杂志分栏、声波地平、景深阶梯、Hi-Fi 黑胶唱机等）+ 8 种独立逐字动效。<br>颜色、描边、字距、行高都能自己调，**底板透明度和文字透明度分开控制**，配什么直播间背景都好看。 |
| **18 套文字 PV 特效字幕<br>（移植自 [Folia](https://github.com/chthollyphile/folia-major)）** | 移植并适配自 [Folia](https://github.com/chthollyphile/folia-major) 的 18 套电影感文字 PV（浮名、心象、时计、商籁、凝彩、绘光、花火、雾笺、町景、镜台等）和 5 套动态背景；针对直播补充了 OBS/Spout2 透明保真、多屏幕比例适配、1:1 实时预览和双机字体同步。 |
| **唱见融合 & 自动避让** | 打开全民K歌、Spotify、QQ 音乐、网易云、酷狗唱歌时，歌匣自动接管歌名、歌词和进程独占频谱（不会把麦声和游戏声混进去）；点歌机放着 BGM 时，伴奏一响自动柔和淡出，唱完自动续播。 |
| **默认声卡热切换 & 流畅大曲目册** | 选择「系统默认输出设备」时，插拔耳机、切音箱或连蓝牙都会**自动无缝切过去**，不用手动重选；曲目册支持虚拟滚动与流畅拖拽整理，随时按 `Alt+G` 一键定位正在播放的闲时歌单曲目。 |
| **46 项自定义快捷键 & 打游戏防误触锁** | 播放、升降调、皮套前后层瞬移、点歌开关等 46 项指令全可自由改键；支持一键启用 14 项后台全局热键包，并提供**全屏游戏毫秒级自动避让 + 手动锁 + 窗口化游戏名单**三层防误触锁（真正向 Windows 注销按键，绝不吞游戏键、零反作弊钩子）。 |
| **独立透明穿透桌面提词窗** | 置顶悬浮在屏幕任意位置，可锁定鼠标穿透防误触，提前预览下 1–2 句歌词、译文与音译，字号和提前量独立调节，不影响 OBS 直播画面。 |
| **手机无线遥控台 & 无线提词台** | 同一 Wi-Fi 下手机扫码即用（iOS / 鸿蒙 / Android 通用，不用装 App），躺着就能切歌、调音乐/视频双音量、搜歌、管歌单、切特效，还能一键变成全屏低延迟无线提词器。 |
| **完善的点歌规则与防搞事** | 支持大航海与 SC 按金额插队、粉丝牌与等级门槛、超长自动跳歌、排队上限、冷却、观众撤回点歌、投票切歌、黑名单，以及「仅歌自动 · 视频暂存待看」等三档播控模式。 |
| **第三方特效模组 & 挂件兼容** | 支持导入社区基于 [Folia (Folium)](https://github.com/chthollyphile/folia-major) 制作的纯前端视觉特效 `.zip` 包（导入默认停用，核对 SHA-256 指纹后启用）；按需开启 PlayerCap v4 兼容服务对接第三方挂件。 |

---

## 3 分钟快速上手

### 第 1 步：连直播间、按需登录曲库

1. 打开 **歌匣 · Canto**，进左侧 **「05 连接」**，填上你的 B 站房间号（或者 B 站官方开放平台身份码）即可连上弹幕。
2. 按需扫码登录网易云、QQ 音乐、酷狗、酷我或 B 站账号，拿更完整的曲库、高画质视频和逐字歌词；也可以直接导入电脑里的本地音乐文件夹。

### 第 2 步：把画面送进 OBS 或 Shoost / VTube Studio

根据你平时用的直播软件，下面三种方式选一种就行：

#### 方式 A：OBS WebSocket 一键加源（OBS 用户最省事）

1. 在 OBS 顶部菜单打开 **`工具 → WebSocket 服务器设置`**，勾选开启并记下端口和密码。
2. 回到歌匣的 **「04 放映室」**，点顶栏的 **「OBS 接线台」**，填好连接信息后勾上你想要的源，点一键同步——歌匣会自动在当前场景里建好透明浏览器源，并配好分辨率和 60fps。

#### 方式 B：Spout2 显存直连（Shoost / VTube Studio / OBS 虚拟主播推荐）

1. 在歌匣的 **「04 放映室」** 顶栏点开 **「Spout2 输出」**，打开总开关。
2. 挑一套现成的场景预设（新手直接选 **「极简单路舞台」**，想让皮套穿插在歌词和特效中间就选 **「Shoost 三层景深」**）。
3. 在 Shoost、OBS（安装 Spout2 插件）或 VTS 工作流里添加对应名称的 Spout 源（例如 `Canto - Stage`、`Canto - Effect BG` / `Canto - Effect FG`），画面立即可见，全程走显存，延迟极低。

#### 方式 C：手动添加 OBS / 直播姬浏览器源

用 B 站直播姬或习惯自己摆布局的话，新建 **浏览器源** 填入对应地址即可（默认端口 `29580`）：

| 挂件类型 | 浏览器源 URL | 建议尺寸 | 说明 |
| --- | --- | --- | --- |
| **点歌板** | `http://127.0.0.1:29580/overlay.html?widget=board` | `580 × 720` | 6 套皮肤，含超薄游戏极简条 |
| **独立视频层** | `http://127.0.0.1:29580/overlay.html?widget=video` | `1280 × 720` | 播普通歌时自动透明隐藏；建议勾「通过 OBS 控制音频」 |
| **逐字歌词** | `http://127.0.0.1:29580/overlay.html?widget=lyrics` | `860 × 280` | 10 套舞台排版 × 8 种逐字动效，支持翻译/振假名/音译 |
| **实时频谱** | `http://127.0.0.1:29580/overlay.html?widget=spectrum` | `760 × 180` | 镜面、柱状、声波、脉冲星环 4 种形态 |
| **文字 PV 特效（Folia）** | `http://127.0.0.1:29580/effect.html` | 和画布一致（如 `1920 × 1080`） | 移植自 Folia；建议勾「使用自定义帧率」并设为 `60` |

> [!TIP]
> 在 **「04 放映室」** 里点一下「匹配本机屏幕」或「匹配 OBS 画布」，就能自动对齐 `16:9`、`16:10`（如 `2560×1600`）、带鱼屏或 `9:16` 竖屏；还能切换 **透明棋盘 / 深色 / 亮色** 预览底布，提前看清字在不同游戏画面上的对比度。

### 第 3 步：开播！

- **观众点歌**：弹幕发 `点歌 晴天` 自动排歌，发 `点视频 BV号` 无缝切出 B 站视频。
- **唱见开唱**：不用点任何切换，直接开全民K歌、Spotify、网易云或 QQ 音乐放歌，歌匣会自动接管歌词和频谱；要看词点底部控制条的 **「词」** 就能呼出透明穿透提词窗。

---

## 常用弹幕指令

所有指令关键词和权限都能在 **「06 规则」** 里自由改，默认如下：

| 用途 | 默认弹幕示例 | 说明 |
| --- | --- | --- |
| **点歌（纯音频）** | `点歌 晴天` / `点播 夜曲` | 按音源顺位自动搜索并排队 |
| **指定平台点歌** | `点w歌 ...` / `点q歌 ...` / `点kg歌 ...` / `点k歌 ...` / `点m歌 ...` / `点b歌 BV...` / `点au歌 ...` / `点l歌 ...` | 依次对应网易云、QQ 音乐、酷狗、酷我、咪咕、B 站视频纯音频、B 站音频区、本地曲库 |
| **点伴奏（唱见）** | `点伴奏 晴天` | 搜酷狗伴奏源（需在规则里勾选「酷狗伴奏」） |
| **背景点专辑** | `点专辑 叶惠美` / `点播专辑 U87` | 默认舰长及以上、房管或 SC ≥ ¥100 可用；有人点歌自动断点让位，唱完自动续播 |
| **点播 B 站视频** | `点视频 BV1xxxxxxxxx` / `点播视频 BV...` | 切出视频画面，支持选分 P 和超长过滤 |
| **撤回自己点的歌** | `取消点歌` / `撤回点歌` | 撤回自己刚点的待播曲目 |
| **切歌** | `切歌` / `下一首` | 点歌人本人、房管、大航海可直接切；普通观众默认 3 人投票切 |
| **调音量** | `音量调大` / `音量调小` / `音量 50%` | 默认房管可用（可开放给大航海）；播视频时调视频音量，播歌时调音乐音量 |
| **实时升降调** | `升调` / `降调` / `原调` / `升2调` / `降3Key` | 默认**仅主播本人**可用（防唱到副歌被误切调，可按需放开），仅对当前歌曲生效 |
| **SC 优先插队** | 带 `点歌 ...` / `点视频 ...` 的醒目留言 | 默认满 ¥30 按金额优先插队，可选是否立即切掉当前曲目 |

---

## 常用快捷键

> 按 **`Ctrl + /`** 可在软件内随时呼出完整快捷键速查表；在 **「06 规则 → 05 快捷键与全局热键」** 里 46 项指令全可自定义，还可一键开启 14 项后台全局热键包与打游戏防误触锁。

| 快捷键 | 作用 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `Alt + →` | 切下一首 |
| `Ctrl + Shift + R` | 从头重播当前曲目（同步 B 站视频进度） |
| `Alt + ↑` / `Alt + ↓` | 微调音量（播音乐调音乐音量，播 B 站视频调视频音量） |
| `Alt + [` / `Alt + ]` / `Alt + 0` | 当前歌曲实时降 1 调 / 升 1 调 / 恢复原调（切歌自动归零） |
| `M` | 静音 / 取消静音 |
| `Alt + P` | 虚拟主播一键瞬移舞台歌词在「皮套前 / 皮套后」切换 |
| `Alt + T` / `Alt + Shift + T` | 开关桌面提词窗 / 锁定鼠标穿透防误触（全局热键包默认 `Ctrl+Alt+K` / `Ctrl+Alt+Shift+K`，避让 QQ 占用） |
| `Alt + G` | 一键跳到「03 曲目册」并定位高亮正在播放的闲时歌曲 |
| `Alt + V` | 浏览器续播当前 B 站视频（自动暂停歌匣防回音） |
| `Ctrl + /` | 呼出快捷键速查表 |
| `Ctrl + K` | 呼出全局指令台 |
| `Ctrl + B` | 切换「剧场主景」与 3D「声匣弧轨」 |
| `Ctrl + D` | 打开 / 收起右侧「导播机柜」（实时弹幕、模拟指令、已唱记录、声卡切换） |
| `Ctrl + 1` ～ `6` | 快速切换 6 个主功能页 |
| `Ctrl + Alt + F10` | （全局热键包启用后）一键锁定 / 解锁快捷键，打游戏防误触 |

---

## 文字 PV 特效字幕一览（移植自 Folia）

> [!NOTE]
> 以下 **18 套文字 PV 歌词特效与 5 套动态背景均移植并适配自开源项目 [Folia (`chthollyphile/folia-major`)](https://github.com/chthollyphile/folia-major)**（GNU AGPL-3.0），其创意排版与动效设计均归功于 Folia 原作者与社区，推荐前往原仓库了解与支持。  
> 歌匣在其基础上做了面向直播的工程适配：OBS/Spout2 透明合成保真、三层景深分层输出、多画幅自适应、1:1 画布预览、双机字体同步与原生 Rust 节拍直驱。

| 风格分组 | 包含模式 | 适用场景 |
| --- | --- | --- |
| **DOM 极速（6 套）** | 流光、云阶、倾诉、回环、群唱、静止 | 极低 GPU 占用，核显电脑或高负载游戏直播毫无压力 |
| **Canvas 杂志与节拍（4 套）** | 浮名（默认）、心象、时计、莫奈 | 透明叠字清晰利落，兼顾精致排版和实时鼓点律动 |
| **PixiJS 8 华丽 PV（4 套）** | 商籁、凝彩、绘光、花火 | 日系电影感运镜、油画块面、流光线稿与夏日烟花粒子 |
| **3D 沉浸舞台（4 套）** | 雾笺、隐喻、町景、镜台 | 实时人声雨窗水雾、3D 空间光影与赛博霓虹街景（推荐独显） |

---

## 支持的曲库与外部播放器

- **内置点歌源（9 个）**：网易云音乐、QQ 音乐、酷狗音乐、酷狗伴奏、酷我音乐、咪咕音乐、B 站视频（支持 `BV`/`av`/`b23.tv`/分 P/合集/收藏夹，音视频双模式）、B 站音频区（`au`）、本地音乐文件夹。
- **外部播放器接管**：全民K歌 PC 版（原生读取伴奏双轨逐字歌词与进度），以及 Spotify、QQ 音乐、网易云音乐、酷狗、酷我、Apple Music、汽水音乐等主流桌面播放器。

---

## 常见问题

> [!WARNING]
> **安装或启动时，Windows 提示「已保护你的电脑」或杀软误报？**
>
> 个人开源软件没有买商业代码签名证书，Windows SmartScreen 首次运行可能会拦一下。点「更多信息 → 仍要运行」，或把安装目录加进杀软白名单就能正常用。

<details>
<summary><strong>双显卡笔记本用 Spout2 时，Shoost / OBS 里收不到画面或黑屏？</strong></summary>

Windows 的 D3D11 共享纹理不能跨显卡直接读取——歌匣和接收端（Shoost / OBS / VTS）必须在同一张显卡上运行。歌匣已经默认请求高性能独显，并在 **「Spout2 输出」** 面板里内置了显卡诊断；如果发现两头显卡不一致，按面板提示去 Windows「设置 → 系统 → 屏幕 → 图形」里把两边都设为同一张显卡，重启软件即可。

</details>

<details>
<summary><strong>为什么安装包默认装在 Program Files 并申请管理员权限？</strong></summary>

为了让你装完就能直接用 **「全民K歌伴奏接管」** 和 **「进程独占音频频谱采集」**（把麦声、游戏声彻底隔在频谱外面）。你的歌单、规则和登录态都独立存在本地用户数据目录里，卸载或覆盖升级都不会丢。

</details>

<details>
<summary><strong>双机推流（游戏机跑歌匣、推流机跑 OBS）字体会不一样吗？</strong></summary>

不会。在设置里打开局域网访问后，歌匣会自动把游戏机里选中的系统字体通过局域网传给推流机上的 OBS 浏览器源，两边字形和大小完全一致。

</details>

<details>
<summary><strong>关于内置开发者调试账号的透明告知</strong></summary>

为了方便作者在真实直播间里排障联调，默认规则里保留了作者的 B 站 UID `8628183`（安装协议和软件内都有明确提示）。你在 **「06 规则 → 调试/特权 UID」** 里随时可以一键关掉或清空，完全由主播自己决定。

</details>

---

## 开发者与源码构建

想看源码架构、踩坑记录，或者自己编译打包，可以直接翻这两份文档：

- [开发日志（DEVLOG）](./docs/DEVLOG.md)：从立项到 `v1.5.0` 稳定锚点版的真实开发脉络、架构取舍和踩过的坑
- [交接与维护手册（HANDOFF）](./docs/HANDOFF.md)：代码目录导航、构建门禁和调试说明

> [!TIP]
> 遇到疑难杂症（尤其是 Spout2 显卡/热键冲突/声卡问题）可在软件内 **「06 规则 → 系统引擎 → 一键导出脱敏诊断包 (ZIP)」** 生成本地脱敏诊断包（采用白名单字段导出，不含 Cookie、Token、密码、原始内存转储或用户名路径），核查无误后随 Issue 附上即可大幅提速排障。

<details>
<summary><strong>展开查看项目结构与本地构建命令（Rust + Tauri v2 + React）</strong></summary>

```text
Canto/
├── Cargo.toml                  # Rust Workspace 根配置
├── brand/                      # 歌匣 · Canto 纯矢量 SVG 品牌资产
├── crates/
│   ├── firefly-audiocap/       # 2048 点 FFT 频谱 + 进程树 WASAPI Loopback + 默认声卡热切换监听
│   ├── firefly-capture/        # Windows 只读外源采集（全民K歌逐字/时钟 + WinRT GSMTC）
│   ├── firefly-spout/          # 纯 Rust Spout2 共享纹理协议、离屏 WebView2+WGC 采集、5 槽位合成与 HLSL 后处理
│   ├── firefly-pitch/          # 纯 Rust 实时升降调 DSP（Phase-Locked STFT + 共振峰保护 + 多相 Sinc 重采样）
│   ├── firefly-miaosic/        # 9 平台多音源库 + 逐字歌词/振假名/音译 + 跨源补词与繁简折合
│   ├── firefly-liveroom/       # B 站直播间弹幕直连 / OpenBLive v2 客户端
│   ├── firefly-core/           # 播放内核、队列/规则引擎、SQLite 持久化、字体服务、OBS WS v5 与更新器
│   └── firefly-server/         # Axum HTTP/WS 服务、媒体代理、手机遥控配对与 PlayerCap v4 兼容服务
└── apps/
    └── desktop/                # Tauri v2 桌面壳 + React 19 / Tailwind v4（主控台 / OBS / 提词窗 / 特效 / 手机遥控）
```

**跑全量本地门禁（Rust + Windows 原生/Spout2 + 前端核心单测 + 体积门禁）：**

```bash
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --dir apps/desktop test
pnpm --dir apps/desktop build
node scripts/verify-effect-bundle-isolation.mjs
node scripts/verify-bundle-budgets.mjs
node scripts/verify-version-parity.mjs
```

**本地开发与打包（需已安装 Rust、Node.js 和 pnpm）：**

```bash
cd apps/desktop
pnpm install
pnpm build
# 开发模式
pnpm tauri dev
# 打 Windows 安装包（.exe / .msi）
pnpm tauri build
```

</details>

---

## 免责声明

本项目在开发与迭代中大量借助了 AI 辅助，仍可能存在没测到的边缘情况，如果给你的直播添了麻烦还请包涵，欢迎提 [Issue](https://github.com/Morphling0717/Canto/issues) 反馈。

本项目仅用于直播互动辅助、歌词动效展示和技术交流。运行过程中加载的音乐、视频、歌词和封面版权均归原平台及权利人所有，请用于个人学习与合规直播，并在条件允许时支持正版音乐。

---

## 致谢

感谢以下开源项目与创作者：

- [AynaLivePlayer](https://github.com/AynaLivePlayer/AynaLivePlayer) & [miaosic](https://github.com/AynaLivePlayer/miaosic)（MIT License）—— 点歌架构与多音源抽象的最初灵感来源。
- [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)（GNU AGPL-3.0）—— 独立文字 PV 特效字幕源（`/effect.html`）的 18 套特效、5 套动态背景及 Folium 模组规范均移植并适配自此项目。
- [Spout2](https://github.com/leadedge/Spout2)（BSD-2-Clause）—— 共享显存协议与 DX11 互操作机制参考。
- [VTB-LINK/Metabox-Nexus-PlayerCap](https://github.com/VTB-LINK/Metabox-Nexus-PlayerCap)（MIT License）—— 外源采集、频谱归一化和兼容协议参考。
- SardineFish（MIT License）—— 雨滴法线贴图素材。

---

## 许可证

自 `v0.5.0` 起采用 [GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE) 开源（历史 `v0.4.0` 及更早版本沿用发布当时的 MIT License）。
