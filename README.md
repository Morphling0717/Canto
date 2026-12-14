<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./brand/canto-wordmark-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./brand/canto-wordmark-light.svg" />
  <img src="./brand/canto-wordmark-light.svg" alt="歌匣 · Canto" width="460" />
</picture>

# 歌匣 · Canto

为直播间而生的剧场式自动点歌、点专辑、点视频与文字 PV 舞台

[![GitHub release](https://img.shields.io/github/v/release/Morphling0717/Canto?label=release)](https://github.com/Morphling0717/Canto/releases/latest)
[![License](https://img.shields.io/github/license/Morphling0717/Canto)](./LICENSE)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-000000?logo=windows&logoColor=white)](https://github.com/Morphling0717/Canto/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/Morphling0717/Canto?style=social)](https://github.com/Morphling0717/Canto/stargazers)

[快速下载](#快速下载)
·
[核心能力](#核心能力)
·
[3 分钟上手](#3-分钟快速上手)
·
[弹幕指令](#常用弹幕指令)
·
[常见问题](#常见问题)
·
[开发者文档](#开发者与源码构建)

</div>

---

## 项目简介

**歌匣 · Canto** 是一款专为 B 站主播、唱见与虚拟主播打造的**桌面端剧场式直播自动点歌、背景点专辑、点视频与文字 PV 特效字幕工作台**。

观众在直播间发送弹幕，即可自动点歌、大航海/房管/SC 点整张背景专辑、点播 B 站视频或使用 SC 插队；主播可以在一套界面里轻松完成曲库管理、后台审片、防刷歌控制、桌面透明提词，并将高颜值的透明点歌板、音频频谱，以及移植自开源项目 [Folia](https://github.com/chthollyphile/folia-major) 的文字 PV 特效字幕直接放进 OBS 直播画面。

软件采用纯原生桌面架构，安装包仅约 **17 MB**，**无需额外安装 Python、Node.js、mpv 或 ffmpeg**，双击安装即可开播。

---

## 快速下载

> [!TIP]
> - **GitHub 官方下载**：前往 [Latest Release](https://github.com/Morphling0717/Canto/releases/latest) 下载 Windows 64 位安装包（提供 `Canto_*_x64-setup.exe` 与简体中文 `.msi` 两种格式，任选其一安装即可）。
> - **国内高速自动更新**：安装完成后，后续发布的新版本可以直接在软件顶部点击「检查更新」，通过内置的中国高速镜像自动下载并覆盖升级。
> - **数据无损保留**：覆盖升级或卸载重装时，你的歌单、点歌规则、黑名单、OBS 排版与各平台登录状态均会完整保留。

---

## 核心能力

| 模块 | 能为你做什么 |
| --- | --- |
| **全平台弹幕点歌** | 支持网易云、QQ 音乐、酷狗（含伴奏）、酷我、咪咕、B 站音乐与本地曲库；自动补全逐字卡拉 OK 歌词、双语翻译、日语振假名与粤语/外语音译。 |
| **点视频出画面 & 后台审片** | 观众发 `点视频 BV号` 即可在 OBS 切出 B 站视频画面，支持拖动进度、0.5x–2.0x 倍速与 360P–1080P 画质切换；主播可在后台静音审片窗随时一键关闭画面、切回纯音频或拉黑视频，防止直播事故。 |
| **18 套文字 PV 特效字幕<br>（移植自 [Folia](https://github.com/chthollyphile/folia-major)）** | 移植并适配自 [Folia](https://github.com/chthollyphile/folia-major) 的 18 套动态歌词特效（浮名、心象、时计、商籁、凝彩、绘光、花火、雾笺、町景、镜台等）与 5 套动态背景；歌匣在此基础上针对直播补充了 OBS 透明叠加保真、`16:9` / `16:10` / `21:9` / `9:16` 竖屏全画幅适配、工坊 1:1 预览与双机字体同步。 |
| **唱见融合 & 自动避让** | 打开全民K歌、Spotify、QQ 音乐、网易云、酷狗等外部播放器唱歌时，软件自动接管歌名、歌词与实时音频频谱；点歌机正在放背景音乐时，外部伴奏一响起便自动柔和淡出避让，唱完自动续播。 |
| **独立透明穿透桌面提词窗** | 可锁定鼠标穿透、置顶悬浮在屏幕任意位置，始终提前预览下 1–2 句歌词、译文与音译，支持独立调节字号与时间微调，与 OBS 直播画面设置互不干扰。 |
| **手机无线遥控台 & 无线提词台** | 同一局域网 Wi-Fi 下扫码零安装直连（iOS / 鸿蒙 / Android 通用），掌上全量掌控台前播控、短波点歌、3D 唱片盒匣曲目册与 5 路 OBS 放映室调色；一键切换全屏低延迟无线提词器（逐字扫光、振假名、防息屏与 OLED 纯黑模式）。 |
| **五路独立 OBS 透明挂件** | 点歌板（6 套皮肤）、独立视频层、轻量卡拉 OK 歌词（5 套动效）、真音频频谱（4 种波形）与基于 Folia 适配的特效字幕各自独立，支持通过 OBS WebSocket 一键自动建源。 |
| **完善的点歌规则与防搞事** | 支持大航海与 SC 醒目留言按金额优先插队、粉丝牌与等级门槛、最大时长自动跳歌、排队上限、用户冷却、观众撤回点歌、多人投票切歌与关键词/用户黑名单。 |
| **第三方特效模组 & 生态兼容** | 兼容导入社区基于 [Folia (Folium)](https://github.com/chthollyphile/folia-major) 生态制作的纯前端视觉特效模组（默认停用，需核对 SHA-256 指纹确认后启用）；按需开启本地 PlayerCap v4 兼容服务，接入更多第三方网页挂件。 |

---

## 3 分钟快速上手

### 第 1 步：连接直播间与曲库

1. 打开 **歌匣 · Canto**，在侧边栏「连接」页接入你的 B 站直播间（支持直接填房间号，也支持使用 B 站官方开放平台身份码）。
2. 按需在「平台账号」中扫码登录网易云、QQ 音乐、酷狗或 B 站账号，以获得更完整的曲库、高画质视频与逐字歌词体验；也可以直接导入电脑里的本地歌曲文件夹。

### 第 2 步：把画面放进 OBS

#### 方式 A：一键自动加源（推荐）

1. 在 OBS 顶部菜单打开 **`工具 → WebSocket 服务器设置`**，勾选开启并记下端口与密码。
2. 回到歌匣的 **「放映室」**，填入连接信息后点击 **「一键同步到 OBS」**，软件会自动在当前场景建好对应的透明浏览器源，并自动配好分辨率、60fps 与透明背景。

#### 方式 B：手动添加浏览器源

如果你使用 B 站直播姬或习惯手动排版，新建 **浏览器源（Browser Source）** 并填入需要的地址即可（默认端口 `29580`）：

| 挂件类型 | 浏览器源 URL | 建议尺寸 | 小贴士 |
| --- | --- | --- | --- |
| **点歌板** | `http://127.0.0.1:29580/overlay.html?widget=board` | `580 × 720` | 内置 6 套皮肤与超薄游戏极简条 |
| **独立视频层** | `http://127.0.0.1:29580/overlay.html?widget=video` | `1280 × 720` | 建议勾选「通过 OBS 控制音频」以便单独调音量 |
| **轻量歌词** | `http://127.0.0.1:29580/overlay.html?widget=lyrics` | `820 × 280` | 60fps 卡拉 OK 扫光，支持翻译、振假名与音译 |
| **实时频谱** | `http://127.0.0.1:29580/overlay.html?widget=spectrum` | `760 × 180` | 支持镜面、柱状、声波、脉冲星环 4 种形态 |
| **文字 PV 特效字幕（Folia）** | `http://127.0.0.1:29580/effect.html` | 与画布一致（如 `1920 × 1080`） | 移植自 Folia；勾选「使用自定义帧率」并设为 `60` 效果最丝滑 |

> [!TIP]
> 在 **「OBS 视觉工坊」** 里点一下「匹配本机屏幕」或「匹配 OBS 画布」，就能自动对齐 `16:9`、`16:10`（如 `2560×1600`）、带鱼屏或竖屏画幅；还能一键切换 **「透明棋盘 / 深色画面 / 亮色画面」** 垫底，提前预览在不同游戏或背景下的文字清晰度。

### 第 3 步：开始点歌或唱歌

- **观众点歌**：观众在直播间发送 `点歌 晴天` 即可自动排歌并播放；发送 `点视频 BV号` 则会无缝切出视频画面。
- **唱见开唱**：无需任何切换操作，直接打开全民K歌、Spotify、QQ 音乐、网易云或酷狗放歌，歌匣会自动接管歌词与频谱显示；需要看词时点开底部控制条的 **「词」** 即可呼出独立桌面悬浮提词台。

---

## 常用弹幕指令

所有指令关键词、权限与限制均可在软件 **「点歌规则」** 页面自由修改，开箱默认如下：

| 用途 | 默认弹幕示例 | 说明 |
| --- | --- | --- |
| **点歌（纯音频）** | `点歌 晴天` / `点播 夜曲` | 按音源优先级自动搜索并加入播放队列 |
| **指定平台点歌** | `点w歌 ...` / `点q歌 ...` / `点kg歌 ...` / `点k歌 ...` / `点m歌 ...` / `点b歌 BV...` / `点au歌 ...` / `点l歌 ...` | 依次对应网易云、QQ 音乐、酷狗、酷我、咪咕、B 站视频纯音频、B 站音频区、本地曲库 |
| **点伴奏（唱见）** | `点伴奏 晴天` | 搜索酷狗伴奏源（需在点歌规则中开启「酷狗伴奏」） |
| **背景点专辑** | `点专辑 叶惠美` / `点播专辑 U87` | 默认舰长及以上、房管或 SC ≥ ¥100（1000 电池）可用；存入独立背景专辑池，有人点歌自动断点暂停让位，播完无缝续播 |
| **点播 B 站视频** | `点视频 BV1xxxxxxxxx` / `点播视频 BV...` | 切出视频画面播放，支持选分 P 与自动过滤超长视频 |
| **撤回自己点的歌** | `取消点歌` / `撤回点歌` | 撤回自己刚刚排进队列的点歌 |
| **切歌** | `切歌` / `下一首` | 点歌者本人、房管、大航海可直接切歌；普通观众默认 3 人投票切歌 |
| **调节音量** | `音量调大` / `大声点` / `音量调小` / `小声点` / `音量 50%` | 默认仅房管可用，可按需向大航海开放 |
| **SC 优先插队** | 发送醒目留言并附带 `点歌 ...` / `点视频 ...` | 默认满 ¥30 即可按金额优先插队，支持可选立刻切歌 |

---

## 文字 PV 特效字幕一览（移植自 Folia）

> [!NOTE]
> 以下 **18 套文字 PV 歌词特效与 5 套动态背景均移植并适配自开源项目 [Folia (`chthollyphile/folia-major`)](https://github.com/chthollyphile/folia-major)**（GNU AGPL-3.0），其创意排版与动效设计均归功于 Folia 原作者与社区，强烈推荐前往原仓库了解与支持！  
> 歌匣在此基础上主要做了面向直播场景的工程适配：OBS 透明离屏合成保真、多画幅自适应、工坊 1:1 真实画布预览、双机字体同步以及原生 Rust 实时节拍直驱。

在 **「OBS 视觉工坊 → 特效字幕」** 中可随时一键切换，全部支持透明叠加或搭配 5 套 Folia 动态背景：

| 风格分组 | 包含模式 | 适用场景 |
| --- | --- | --- |
| **DOM 极速（6 套）** | 流光、云阶、倾诉、回环、群唱、静止 | 极低 GPU 占用，核显电脑或高负载游戏直播流畅无压力 |
| **Canvas 杂志与节拍（4 套）** | 浮名（默认）、心象、时计、莫奈 | 透明叠字清晰利落，兼顾精致排版与实时鼓点律动 |
| **PixiJS 8 华丽 PV（4 套）** | 商籁、凝彩、绘光、花火 | 日系电影感运镜、油画块面、流光线稿与夏日烟花粒子 |
| **3D 沉浸舞台（4 套）** | 雾笺、隐喻、町景、镜台 | 实时人声雨窗水雾、3D 空间光影与赛博霓虹街景（推荐独显） |

---

## 支持的曲库与外部播放器

### 内置点歌源（9 个）

- **在线音乐**：网易云音乐、QQ 音乐、酷狗音乐、酷狗伴奏、酷我音乐、咪咕音乐
- **B 站**：B 站视频（支持 `BV` / `av` / `b23.tv` / 分 P / 合集 / 收藏夹，支持仅音频与出画面双模式）、B 站音频区（`au`）
- **本地音乐**：自动读取本地音频文件夹中的标签、封面与同目录/内嵌歌词，并自动补全在线歌词

### 外部播放器实时接管

- **全民K歌 PC 版**：原生读取伴奏双轨逐字歌词、音译与实时播放进度，专为唱见优化
- **主流桌面播放器**：Spotify、QQ 音乐、网易云音乐、酷狗音乐、酷我音乐、Apple Music 等（自动识别曲目、匹配逐字歌词并采集独占进程频谱）

---

## 进阶能力：第三方模组与挂件兼容

- **第三方视觉特效模组（兼容 Folia / Folium 视觉特效子集）**：在「放映室 → 特效 PV → 模组工坊」中，可以直接导入社区面向 [Folia (Folium)](https://github.com/chthollyphile/folia-major) 生态分享的纯前端 visualizer 特效 `.zip` 包，软件会自动生成该模组的中文调节参数。导入时会自动拦截含 Node 系统脚本（`main` 字段）的包；**第三方模组以普通浏览器 JavaScript 运行，并非安全沙箱**，因此新导入或文件内容发生变化时默认停用，需要主播核对信息与 SHA-256 指纹确认信任后才会加载。注意：歌匣仅支持浏览器端 visualizer 视觉特效注册与参数面板，不包含 Folia 的 Electron / Node 主进程模组能力。
- **PlayerCap v4 兼容服务**：默认关闭，有需要时可在设置中一键开启（默认地址 `127.0.0.1:8765`），让兼容 PlayerCap 协议的第三方网页挂件读取当前歌曲、逐字歌词与实时频谱。

---

## 常见问题

> [!WARNING]
> **安装或启动时，Windows 提示「已保护你的电脑」或杀毒软件拦截？**
>
> 开源个人软件尚未购买商业代码签名证书，Windows SmartScreen 或部分杀软首次运行时可能误报。点击「更多信息 → 仍要运行」，或将安装目录加入杀软白名单即可正常使用。

<details>
<summary><strong>为什么安装包默认安装到 Program Files 并请求管理员权限？</strong></summary>

为了让你在开播时开箱即用地使用 **「全民K歌伴奏接管」** 与 **「进程独占音频频谱采集」**（避免把直播间麦声、游戏声混进歌词频谱）。你的个人歌单、规则和登录态都独立存放在本地用户数据目录，卸载或覆盖升级都不会丢失。

</details>

<details>
<summary><strong>双机推流（游戏机跑歌匣、推流机跑 OBS）字体会不一样吗？</strong></summary>

不会。开启局域网访问后，歌匣会自动把你在游戏机里选中的系统字体安全地同步给推流机上的 OBS 浏览器源，确保两端看到的文字排版与大小完全一致。

</details>

<details>
<summary><strong>关于内置开发者调试账号的透明告知</strong></summary>

为便于作者在真实直播间进行联调与排障，软件默认规则中包含作者的 B 站 UID `8628183`（此项在安装协议与软件内设置页均有明确提示）。你可以在软件的「点歌规则 → 调试/特权 UID」中随时修改或直接清空，完全由主播自主掌控。

</details>

---

## 开发者与源码构建

如果你是开发者，希望阅读架构细节、参与贡献或自行编译打包，可以展开下方说明，或直接查阅：

- [开发日志（DEVLOG）](./docs/DEVLOG.md)：版本演进、架构选型决策、排坑记录与验收状态
- [交接与实测手册（HANDOFF）](./docs/HANDOFF.md)：代码导航、音源速查表、Windows 调试指南与后续规划

<details>
<summary><strong>展开查看项目结构与本地构建命令（Rust + Tauri v2 + React）</strong></summary>

```text
Canto/
├── Cargo.toml                  # Rust Workspace 根配置
├── brand/                      # 歌匣 · Canto 纯矢量 SVG 品牌母版资产
├── crates/
│   ├── firefly-audiocap/       # 原生 2048 点 FFT 实时频谱 + 进程树 WASAPI Loopback
│   ├── firefly-capture/        # Windows 只读外源采集（全民K歌逐字/时钟 + WinRT GSMTC）
│   ├── firefly-miaosic/        # 9 平台多音源库 + 逐字歌词/振假名/音译 + 跨源补词
│   ├── firefly-liveroom/       # B 站直播间弹幕直连 / OpenBLive v2 客户端
│   ├── firefly-core/           # 播放内核、队列/规则引擎、SQLite 持久化、字体服务与 OBS WS v5
│   └── firefly-server/         # Axum HTTP/WS 服务、媒体代理与 PlayerCap v4 兼容服务
└── apps/
    └── desktop/                # Tauri v2 桌面壳 + React / Tailwind 主控台 & OBS Overlay
```

**运行 Rust 单元测试：**

```bash
cargo test --workspace --exclude firefly-stage-desktop
```

**本地开发与打包桌面端（需已安装 Rust、Node.js 与 pnpm）：**

```bash
cd apps/desktop
pnpm install
pnpm build
# 开发模式热更新
pnpm tauri dev
# 打包 Windows 安装包（.exe / .msi）
pnpm tauri build
```

</details>

---

## 法律与免责声明

本项目在开发与迭代过程中广泛借助了 AI 辅助，仍可能存在细微或未覆盖的边缘问题，如给你的直播带来不便，敬请理解并欢迎提交 [Issue](https://github.com/Morphling0717/Canto/issues) 反馈。

本项目仅用于直播互动辅助、歌词动效展示与相关技术交流。软件在运行过程中加载的在线音乐、视频、歌词、专辑封面等内容，其版权均归对应平台及权利人所有。请仅将本项目用于个人学习、非营利交流与合规直播场景，尊重数字版权，并在条件允许时通过官方渠道支持正版音乐。

---

## 致谢

特别感谢以下开源项目与创作者的启发和贡献：

- [AynaLivePlayer](https://github.com/AynaLivePlayer/AynaLivePlayer) & [miaosic](https://github.com/AynaLivePlayer/miaosic)（MIT License）—— 本项目架构设计与多音源抽象深受其启发，并由原生 Rust 重新实现与扩展。
- [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)（GNU AGPL-3.0）—— 独立「文字 PV 特效字幕源（`/effect.html`）」中的 18 套文字 PV 歌词动效、5 套动态背景及 Folium 视觉模组接口规范均移植并适配自此项目。
- [VTB-LINK/Metabox-Nexus-PlayerCap](https://github.com/VTB-LINK/Metabox-Nexus-PlayerCap)（MIT License）—— 外源采集、频谱视觉归一化与兼容协议设计致谢。
- SardineFish（MIT License）—— 雨滴法线贴图素材致谢。

---

## 许可证

自 `v0.5.0` 起，本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0)](./LICENSE) 开源（历史 `v0.4.0` 及更早版本保持其发布当时的 MIT License）。
