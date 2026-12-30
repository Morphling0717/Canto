<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./brand/canto-wordmark-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./brand/canto-wordmark-light.svg" />
  <img src="./brand/canto-wordmark-light.svg" alt="歌匣 · Canto" width="460" />
</picture>

# 歌匣 · Canto

面向 B 站与抖音直播的点歌、透明弹幕、逐字歌词与 Spout2 输出工具

[![GitHub release](https://img.shields.io/github/v/release/Morphling0717/Canto?label=release)](https://github.com/Morphling0717/Canto/releases/latest)
[![License](https://img.shields.io/license/Morphling0717/Canto)](./LICENSE)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-000000?logo=windows&logoColor=white)](https://github.com/Morphling0717/Canto/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/Morphling0717/Canto?style=social)](https://github.com/Morphling0717/Canto/stargazers)

[快速下载](#快速下载)
·
[图文使用教程](./docs/GUIDE.md)
·
[核心功能](#核心功能)
·
[3 分钟上手](#3-分钟快速上手)
·
[弹幕指令](#常用弹幕指令)
·
[快捷键](#常用快捷键)
·
[主题包开发](./docs/theme-pack-sdk/README.md)
·
[常见问题](#常见问题)

</div>

---

## 这是什么？

**歌匣 · Canto** 是一款给 **B 站和抖音主播、唱见、虚拟主播** 用的 Windows 桌面端直播点歌、弹幕与歌词工具。

观众发弹幕就能自动点歌、点整张专辑、点 B 站视频，或发 SC 优先插队；主播在一个软件里就能管理 **B 站 / 抖音双平台弹幕、官方礼物与上舰动画、离线语音播报、歌单、桌面透明歌词窗和弹幕窗**，并把点歌板、逐字歌词、弹幕、音频频谱，以及移植自 [Folia](https://github.com/chthollyphile/folia-major) 的 18 套歌词特效，通过 **OBS 浏览器源** 或 **Spout2（支持 Shoost / VTube Studio / OBS / Warudo 等）** 直接送进直播画面。

纯原生桌面程序，**不需要额外安装 Python、Node.js、mpv 或 ffmpeg**，安装后直接可用。

> [!TIP]
> 第一次使用可直接看 10 节图文动图指南：[歌匣使用教程 (`docs/GUIDE.md`)](./docs/GUIDE.md)
>
> 安装后点击软件右上角的 **`教程`** 按钮，也可以在软件内边看演示边一键跳转到对应页面。

### 界面与核心用法预览

| 连接直播间与快速开播 | 虚拟主播 Spout2 前后双层输出 |
| :---: | :---: |
| ![连接直播间与曲库](./docs/tutorial/media/01-connect-room.webp) | ![虚拟主播 Spout2 前后双层输出](./docs/tutorial/media/03-spout2-vtuber.webp) |
| **实时升降调、换歌词与桌面歌词窗** | **自定义 50 项快捷键与游戏防误触** |
| ![实时升降调与换歌词](./docs/tutorial/media/06-singer-pitch-lyrics.webp) | ![自定义快捷键与游戏防误触](./docs/tutorial/media/10-shortcuts-game-lock.webp) |

---

## 快速下载

> [!TIP]
> - **GitHub 下载**：前往 [Latest Release](https://github.com/Morphling0717/Canto/releases/latest) 下载 Windows 64 位安装包（`Canto_*_x64-setup.exe` 或 `.msi` 任选其一）。
> - **内置自动更新**：装好后可在软件右上角点「检查更新」，通过国内镜像直接下载覆盖更新。
> - **升级保留数据**：覆盖升级或重装时，歌单、点歌规则、黑名单、OBS / Spout2 设置和各平台登录状态都会自动保留。

---

## 核心功能

| 模块 | 主要能力 |
| --- | --- |
| **B 站 + 抖音双平台直连<br>与原生弹幕** | 免开放平台直接连接 B 站和抖音直播间，**两个平台可同时挂载**；完整支持聊天、@回复、付费/免费礼物、盲盒盈亏统计、SC 倒计时与撤回、大航海、红包和进房提示。<br>支持 **B 站官方上舰/贵重礼物透明动画**、**把被压成静态的装扮/收藏集/充电动态表情还原为动图**（也支持放本地 `.gif/.webp` 替换本房静态表情），内置 **桌面透明弹幕窗（`Alt+J`）** 与 **离线语音播报（`Alt+N`）**。 |
| **10 套统一主题<br>× 23 种排版** | 点歌板（6 种版式）、逐字歌词（10 种版式 × 8 种逐字动效）、弹幕（7 种排版）共用同一套主题，支持一键统一切换。<br>内置 **夜曲乐章、星蝶浮光、绒缎蕾丝、月蚀星图、宣纸花笺、赛博战术仪、棱镜圣咏、鎏金暖笺、云朵茶会** 9 套视觉主题，以及无装饰、可**自由调整背景、边框、卡片、气泡、礼物卡、文字颜色与圆角的「极简自定义」**；直播源内不截断文字，长文本自动换行或平滑滚动。 |
| **外部主题包支持<br>& 开发者 SDK** | 支持导入社区或画师制作的 `.canto-theme.zip` 外部主题包（可自定义外框、异形遮罩、装饰贴图、字体、CSS 样式与自定义礼物动画），开发模式支持改完即看；文档与 9 套参考示例包见 [主题包开发文档](./docs/theme-pack-sdk/README.md)。 |
| **9 音源点歌、补词<br>与歌单管理** | 支持网易云、QQ 音乐、酷狗（含伴奏）、酷我、咪咕、B 站音乐和本地曲库；自动补全逐字歌词、翻译、日语注音与音译，支持**手动切换其他版本歌词和仅当前歌曲生效的 `±0.5s` 时间微调**。<br>歌单支持**拖拽排序**、新建歌单时从已有歌单复制歌曲，以及**外部链接歌单同步时自动保留手动添加的歌曲**。 |
| **实时升降调（`±6 Key`）** | 内置纯 Rust 实时变调引擎（原调 `0 Key` 直通无损耗），支持**人声共振峰保护**与播放中无缝切换；**仅对当前歌曲生效，切歌自动归零**（单曲循环和切换声卡时保留）。底部控制栏、`Alt+[`/`]`/`0`、桌面歌词窗、手机遥控和弹幕指令均可控制。 |
| **Spout2 显存输出<br>（虚拟主播推荐）** | 直接在显存中将画面输出给 **Shoost、VTube Studio、OBS、Warudo、VNyan、Resolume** 等软件，带透明通道且延迟更低。<br>内置 **「组合画面」拖拽排版编辑器**（支持给每个组件单独设置前景/背景层 + `Alt+P` 一键切层）、**Shoost 透明混合校正**、舞台光/辉光/色散后处理与双显卡诊断。 |
| **B 站视频画面与独立音量** | 观众发 `点视频 BV号` 即可切出视频画面，支持拖进度、0.5x–2.0x 倍速和 360P–1080P 画质切换。<br>**视频音量与音乐音量分开调节**，看视频调大音量后切回放歌不会突然变吵；播放中可点 **「浏览器续播」**，从当前秒数在浏览器打开并自动暂停软件防回音。 |
| **18 套歌词特效<br>（移植自 [Folia](https://github.com/chthollyphile/folia-major)）** | 移植并适配自 [Folia](https://github.com/chthollyphile/folia-major) 的 18 套文字 PV 歌词特效与 5 套动态背景；针对直播补充了 OBS / Spout2 透明合成、多比例自适应、实时预览和局域网字体同步。 |
| **外部播放器同步<br>& 声卡自动切换** | 打开全民K歌、Spotify、QQ 音乐、网易云、酷狗唱歌时，歌匣自动同步歌名、歌词和进程独占频谱（不混入麦声和游戏声）；点歌机放着空闲歌单时，伴奏响起自动暂停，唱完自动继续。<br>选择「跟随系统默认设备」时，插拔耳机、切音箱或连蓝牙都会自动切换过去。 |
| **50 项自定义快捷键<br>& 游戏防误触** | 播放、升降调、歌词前景/背景切层、点歌开关、桌面弹幕、语音静音等 50 项操作都可改键；支持一键启用 14 项常用全局快捷键，并提供**全屏游戏自动暂停 + 手动锁定 + 游戏自动暂停名单**三层保护（向 Windows 注销按键，不吞游戏按键、不装键盘钩子）。 |
| **桌面透明歌词窗<br>& 手机无线遥控** | 桌面歌词窗置顶悬浮并支持锁定鼠标穿透，提前显示下一句歌词、翻译与音译。<br>同一 Wi-Fi 下手机扫码即用（iOS / 鸿蒙 / Android 浏览器通用，免装 App），支持切歌、调双音量、看实时弹幕与礼物统计、搜歌、管歌单、切特效，还可一键切为全屏无线歌词屏。 |
| **点歌规则、黑名单<br>& 扩展兼容** | 支持 B 站大航海与抖音会员权限、SC 按金额插队、粉丝牌门槛、时长限制、排队上限、冷却、撤回、投票切歌、屏蔽词与黑名单；支持导入社区 [Folia (Folium)](https://github.com/chthollyphile/folia-major) 前端特效模组 `.zip`，按需开启 PlayerCap v4 兼容服务。 |

---

## 3 分钟快速上手

### 第 1 步：连接直播间、按需登录音乐平台

1. 打开 **歌匣 · Canto**，进入左侧 **「直播间」**，填入你的 **B 站房间号**（或开放平台身份码）和/或 **抖音直播间号/链接** 即可直接接入弹幕，两个平台可以同时挂载。
2. 按需扫码登录网易云、QQ 音乐、酷狗、酷我或 B 站账号，获取更完整的曲库、高画质视频和逐字歌词；也可以在 **「歌单」** 直接导入本地音乐文件夹。

### 第 2 步：把画面输出到 OBS 或 Shoost / VTube Studio

根据使用的直播软件，下面三种方式选一种即可：

#### 方式 A：自动添加到 OBS（OBS 用户推荐）

1. 在 OBS 顶部菜单打开 **`工具 → WebSocket 服务器设置`**，勾选开启并记下端口和密码。
2. 回到歌匣的 **「画面」** 页，点顶栏的 **「OBS 输出」**，填好连接信息后勾选需要的画面源，点一键添加到 OBS——软件会自动在当前场景里建好透明浏览器源，并配好分辨率和 60fps。

#### 方式 B：Spout2 输出（Shoost / VTube Studio / OBS 虚拟主播推荐）

1. 在歌匣的 **「画面」** 页顶栏点开 **「Spout2 输出」**，打开总开关。
2. 选择预设场景（单层输出选 **「单层合并」**，想把虚拟形象放在背景与前景歌词中间则选 **「前后双层」**）。
3. 在 Shoost、OBS（需装 Spout2 插件）或 VTS 工作流里添加对应名称的 Spout 源（例如 `Canto - Stage`、`Canto - Stage BG`、`Canto - Danmaku`），画面即刻出现且延迟极低。

#### 方式 C：手动添加 OBS / 直播姬浏览器源

使用 B 站直播姬、抖音直播伴侣或习惯手动排版时，新建 **浏览器源** 填入对应地址即可（默认端口 `29580`）：

| 画面组件 | 浏览器源 URL | 建议尺寸 | 说明 |
| --- | --- | --- | --- |
| **点歌板** | `http://127.0.0.1:29580/overlay.html?widget=board` | `580 × 720` | 10 套主题 × 6 种版式，含紧凑横条 |
| **点播视频** | `http://127.0.0.1:29580/overlay.html?widget=video` | `1280 × 720` | 播普通歌时自动透明隐藏；建议勾「通过 OBS 控制音频」 |
| **逐字歌词** | `http://127.0.0.1:29580/overlay.html?widget=lyrics` | `860 × 280` | 10 套主题 × 10 种版式 × 8 种逐字动效 |
| **音频频谱** | `http://127.0.0.1:29580/overlay.html?widget=spectrum` | `760 × 180` | 镜面、柱状、声波、脉冲星环 4 种形态 |
| **弹幕** | `http://127.0.0.1:29580/overlay.html?widget=danmaku` | `480 × 720` | 10 套主题 × 7 种排版，含礼物/盲盒/SC/上舰/红包 |
| **独立全屏礼物特效** | `http://127.0.0.1:29580/overlay.html?widget=gift_fx` | `1920 × 1080` | 单独输出 B 站官方或主题自制全屏上舰/贵重礼物透明动画 |
| **歌词特效（Folia）** | `http://127.0.0.1:29580/effect.html` | 与画布一致（如 `1920 × 1080`） | 移植自 Folia；建议勾「使用自定义帧率」并设为 `60` |

> [!TIP]
> 在 **「画面」** 页点 **「统一主题」** 可让点歌板、逐字歌词与弹幕一键同步换肤；预览窗右上角可切换 **透明 / 深色 / 浅色 / 暖色** 背景，方便提前核对文字在不同画面上的清晰度。

### 第 3 步：开播

- **观众点歌**：弹幕发 `点歌 晴天` 自动排歌，发 `点视频 BV号` 切出 B 站视频。
- **看弹幕与语音播报**：按 `Alt+J` 打开桌面透明弹幕窗（打游戏可锁定穿透不误点），需要语音读弹幕可在 **「设置 → 弹幕与语音」** 开启离线播报。
- **外部播放器唱歌**：直接打开全民K歌、Spotify、网易云或 QQ 音乐播放即可，歌匣会自动同步歌词与频谱；点底部控制栏的 **「词」** 即可呼出桌面透明歌词窗。

---

## 常用弹幕指令

所有指令关键词和权限都能在 **「设置 → 点歌规则 / 音源与指令」** 中修改，默认如下：

| 用途 | 默认弹幕示例 | 说明 |
| --- | --- | --- |
| **点歌（纯音频）** | `点歌 晴天` / `点播 夜曲` | 按音源顺位自动搜索并排队 |
| **指定平台点歌** | `点w歌 ...` / `点q歌 ...` / `点kg歌 ...` / `点k歌 ...` / `点m歌 ...` / `点b歌 BV...` / `点au歌 ...` / `点l歌 ...` | 依次对应网易云、QQ 音乐、酷狗、酷我、咪咕、B 站视频纯音频、B 站音频区、本地音乐 |
| **点伴奏** | `点伴奏 晴天` | 搜索酷狗伴奏源（需在设置中启用「酷狗伴奏」） |
| **点播整张专辑** | `点专辑 叶惠美` / `点播专辑 U87` | 默认舰长及以上、房管或 SC ≥ ¥100 可用；有人点歌自动暂停让位，播完自动继续 |
| **点播 B 站视频** | `点视频 BV1xxxxxxxxx` / `点播视频 BV...` | 切出视频画面，支持选分 P 和时长过滤 |
| **撤回点歌** | `取消点歌` / `撤回点歌` | 撤回自己刚点的待播歌曲 |
| **切歌** | `切歌` / `下一首` | 点歌人本人、房管、大航海可直接切；普通观众默认 3 人投票切 |
| **调音量** | `音量调大` / `音量调小` / `音量 50%` | 默认房管可用（可开放给大航海）；播视频时调视频音量，播歌时调音乐音量 |
| **实时升降调** | `升调` / `降调` / `原调` / `升2调` / `降3Key` | 默认**仅主播本人**可用（可按需开放），仅对当前歌曲生效 |
| **SC 优先插队** | 带 `点歌 ...` / `点视频 ...` 的醒目留言 | 默认满 ¥30 按金额优先插队，可选是否直接切掉当前播放 |

---

## 常用快捷键

> 按 **`Ctrl + /`** 可在软件内随时查看全部当前生效的快捷键；在 **「设置 → 快捷键」** 中 50 项操作全部可自定义，并支持一键开启 14 项常用全局快捷键和游戏防误触锁定。

| 快捷键 | 作用 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `Alt + →` | 下一首 |
| `Ctrl + Shift + R` | 从头播放本首（同步 B 站视频进度） |
| `Alt + ↑` / `Alt + ↓` | 调高 / 调低音量（播音乐调音乐音量，播视频调视频音量） |
| `Alt + [` / `Alt + ]` / `Alt + 0` | 当前歌曲降 1 调 / 升 1 调 / 恢复原调（切歌自动归零） |
| `M` | 静音 / 取消静音 |
| `Alt + P` | 切换组合画面中歌词在前景 / 背景层显示 |
| `Alt + T` / `Alt + Shift + T` | 显示或隐藏桌面歌词 / 锁定鼠标穿透（开启全局热键后默认 `Ctrl+Alt+K` / `Ctrl+Alt+Shift+K`） |
| `Alt + J` / `Alt + Shift + J` | 显示或隐藏桌面弹幕 / 锁定鼠标穿透 |
| `Alt + N` / `Alt + Shift + N` | 静音或恢复弹幕语音播报 / 跳过当前朗读 |
| `Alt + G` | 在「歌单」页中定位当前正在播放的歌曲 |
| `Alt + V` | 在浏览器中继续播放当前 B 站视频（自动暂停软件防回音） |
| `Ctrl + /` | 打开快捷键列表 |
| `Ctrl + K` | 打开命令面板 |
| `Ctrl + B` | 切换播放页视图（标准视图 / 封面轮播） |
| `Ctrl + D` | 打开 / 收起右侧边栏（实时弹幕、测试指令、历史记录、音频设置） |
| `Ctrl + 1` ～ `6` | 切换 6 个主页面（播放 / 搜歌 / 歌单 / 画面 / 直播间 / 设置） |
| `Ctrl + Alt + F10` | （全局快捷键启用后）锁定 / 解锁快捷键 |

---

## 歌词特效一览（移植自 Folia）

> [!NOTE]
> 以下 **18 套歌词特效与 5 套动态背景均移植并适配自开源项目 [Folia (`chthollyphile/folia-major`)](https://github.com/chthollyphile/folia-major)**（GNU AGPL-3.0），其创意排版与动效设计归功于 Folia 原作者与社区，推荐前往原仓库支持。  
> 歌匣在其基础上做了面向直播的工程适配：OBS / Spout2 透明合成、前景/背景分层输出、多画面比例适配、1:1 实时预览、局域网字体同步与原生 Rust 节拍驱动。

| 分组 | 包含样式 | 说明 |
| --- | --- | --- |
| **DOM 轻量（6 套）** | 流光、云阶、倾诉、回环、群唱、静止 | 极低显卡占用，核显或游戏直播无压力 |
| **Canvas 排版与节拍（4 套）** | 浮名（默认）、心象、时计、莫奈 | 透明叠字清晰，带鼓点律动 |
| **PixiJS 8 动效（4 套）** | 商籁、凝彩、绘光、花火 | 丰富运镜、块面、流光线稿与烟花粒子 |
| **3D 场景（4 套）** | 雾笺、隐喻、町景、镜台 | 雨窗水雾、3D 空间光影与霓虹街景（推荐独显） |

---

## 支持的曲库与外部播放器

- **内置音源（9 个）**：网易云音乐、QQ 音乐、酷狗音乐、酷狗伴奏、酷我音乐、咪咕音乐、B 站视频（支持 `BV` / `av` / `b23.tv` / 分 P / 合集 / 收藏夹，支持音视频双模式）、B 站音频区（`au`）、本地音乐文件夹。
- **外部播放器同步**：全民K歌 PC 版（读取伴奏逐字歌词与进度），以及 Spotify、QQ 音乐、网易云音乐、酷狗、酷我、Apple Music、汽水音乐等主流桌面播放器。

---

## 常见问题

> [!WARNING]
> **安装或启动时，Windows 提示「已保护你的电脑」或杀软误报？**
>
> 个人开源软件没有购买商业代码签名证书，Windows SmartScreen 首次运行可能会拦截提示。点「更多信息 → 仍要运行」，或将安装目录加入杀软白名单即可正常使用。

<details>
<summary><strong>双显卡笔记本用 Spout2 时，Shoost / OBS 里收不到画面或黑屏？</strong></summary>

Windows 的 D3D11 共享纹理不能跨显卡读取，歌匣和接收端（Shoost / OBS / VTS）必须在同一张显卡上运行。歌匣默认请求独显并在 **「Spout2 输出」** 里内置了显卡检查；若发现两头显卡不一致，按提示去 Windows「设置 → 系统 → 屏幕 → 图形」把两边都设为同一张显卡后重启即可。

</details>

<details>
<summary><strong>为什么安装包默认装在 Program Files 并申请管理员权限？</strong></summary>

为了装完即可使用 **全民K歌歌词同步** 和 **独立音频频谱采集**（把麦声、游戏声排除在频谱外）。你的歌单、设置和登录状态保存在本地用户数据目录里，卸载或覆盖升级都不会丢失。

</details>

<details>
<summary><strong>怎么让本房静态表情包也在弹幕里动起来？</strong></summary>

装扮、收藏集和充电的动态表情包，软件默认会自动还原为动图；如果是被 B 站服务端压成静态的本房舰长/粉丝团专属表情，在 **「画面 → 弹幕 → 颜色 → 动态表情」** 中点「打开目录」，把原版 `.gif` 或 `.webp` 按表情名放进 `custom-emotes/` 文件夹并点刷新即可自动替换。

</details>

<details>
<summary><strong>双机推流（游戏机跑歌匣、推流机跑 OBS）字体会不一样吗？</strong></summary>

不会。在设置中打开局域网访问后，歌匣会自动把选中的系统字体通过局域网同步给推流机上的 OBS 浏览器源，两边字形和大小保持一致。

</details>

<details>
<summary><strong>关于内置开发者调试账号的说明</strong></summary>

为了方便作者在直播间里排障联调，默认配置里保留了作者的 B 站 UID `8628183`（安装提示和软件内均有说明）。你在 **「设置 → 播放与系统」** 中的调试账号项里可以随时一键关闭或清空。

</details>

---

## 开发者、主题包制作与源码构建

- [主题包开发文档（Theme Pack SDK v2）](./docs/theme-pack-sdk/README.md)：用 JSON + CSS + 图片制作三源通用主题包、异形外框与自定义礼物动效，内置 9 套参考包（`theme-packs/examples/`）
- [用户更新日志（RELEASE_NOTES）](./docs/RELEASE_NOTES.md)：各版本变更说明
- [开发日志（DEVLOG）](./docs/DEVLOG.md)：开发记录、架构取舍和排障复盘
- [交接与维护手册（HANDOFF）](./docs/HANDOFF.md)：代码目录导航、构建门禁和调试说明

> [!TIP]
> 遇到疑难问题（如 Spout2 显卡、快捷键冲突、声卡或直播间弹幕异常）可在 **「设置 → 播放与系统」** 中导出脱敏诊断包（ZIP，仅含白名单诊断字段，不含 Cookie、Token、密码或本地用户名路径），核查无误后随 Issue 附上即可大幅加快排查。

<details>
<summary><strong>展开查看项目结构与本地构建命令（Rust + Tauri v2 + React）</strong></summary>

```text
Canto/
├── Cargo.toml                  # Rust Workspace 根配置
├── brand/                      # 歌匣 · Canto 纯矢量 SVG 品牌资产
├── docs/                       # 使用教程、更新日志、开发日志与主题包 SDK v2 文档
├── theme-packs/                # 主题包 Schema 与 9 套官方参考示例包
├── crates/
│   ├── firefly-audiocap/       # 2048 点 FFT 频谱 + 进程树 WASAPI Loopback + 默认声卡热切换监听
│   ├── firefly-capture/        # Windows 只读外部播放器采集（全民K歌逐字/时钟 + WinRT GSMTC）
│   ├── firefly-spout/          # 纯 Rust Spout2 共享纹理协议、离屏 WebView2+WGC 采集、合成与 HLSL 后处理
│   ├── firefly-pitch/          # 纯 Rust 实时升降调 DSP（Phase-Locked STFT + 共振峰保护 + 多相 Sinc 重采样）
│   ├── firefly-miaosic/        # 9 平台多音源库 + 逐字歌词/注音/音译 + 跨源补词与繁简折合
│   ├── firefly-liveroom/       # B 站直连 / OpenBLive v2 / 抖音原生 Protobuf 解码、金额引擎、表情与官方特效目录
│   ├── firefly-core/           # 播放内核、队列/规则引擎、隔离弹幕流、主题包沙箱、官方 VAP 缓存、SQLite、OBS WS v5 与更新器
│   └── firefly-server/         # Axum HTTP/WS 服务、`/ws/chat` 弹幕网关、媒体代理、手机遥控配对与 PlayerCap v4 兼容服务
└── apps/
    └── desktop/                # Tauri v2 桌面壳 + React 19 / Tailwind v4（主窗口 / OBS / 桌面歌词 / 桌面弹幕 / 歌词特效 / 手机遥控）
```

**全量本地检查门禁（Rust + 前端单测 + 生产构建 + 体积隔离）：**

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

本项目在开发与迭代中大量借助了 AI 辅助，仍可能存在未覆盖的边缘情况；如果给你的直播造成不便还请包涵，欢迎提 [Issue](https://github.com/Morphling0717/Canto/issues) 反馈。

本项目仅用于直播互动辅助、歌词展示和技术交流。运行过程中加载的音乐、视频、歌词、表情和动画版权均归原平台及权利人所有，请用于个人学习与合规直播，并在条件允许时支持正版音乐。

---

## 致谢

感谢以下开源项目与创作者（完整第三方致谢见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)）：

- [AynaLivePlayer](https://github.com/AynaLivePlayer/AynaLivePlayer) & [miaosic](https://github.com/AynaLivePlayer/miaosic)（MIT License）—— 点歌架构与多音源抽象的最初灵感来源。
- [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)（GNU AGPL-3.0）—— 歌词特效源（`/effect.html`）的 18 套特效、5 套动态背景及 Folium 模组规范均移植并适配自此项目。
- [Spout2](https://github.com/leadedge/Spout2)（BSD-2-Clause）—— 共享显存协议与 DX11 互操作机制参考。
- [VTB-LINK/Metabox-Nexus-PlayerCap](https://github.com/VTB-LINK/Metabox-Nexus-PlayerCap)（MIT License）—— 外部播放器采集、频谱归一化和兼容协议参考。
- SardineFish（MIT License）—— 雨滴法线贴图素材。

---

## 许可证

自 `v0.5.0` 起采用 [GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE) 开源（历史 `v0.4.0` 及更早版本沿用发布当时的 MIT License）。
