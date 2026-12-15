# 歌匣 · Canto（原 萤幕 FireflyStage）项目交接与维护手册（HANDOFF）

> 本文档面向 **项目维护者** 与 **后续接手开发的开发者 / AI 助手**，全面对齐截至 **`v1.2.0`** 的真实代码架构、纯矢量品牌资产、双通道更新迁移、运行路径、验证门禁与工程红线。  
> 建议新开协作会话时，先阅读本文件与 [DEVLOG.md](./DEVLOG.md)。

---

## 1. 当前项目状态速览

- **项目名称**：歌匣 · Canto（原名 萤幕 FireflyStage）
- **Git 仓库**：https://github.com/Morphling0717/Canto（旧地址 `Morphling0717/FireflyStage` 由 GitHub 永久 301 重定向）
- **主分支与最新正式版**：`main` · **`v1.2.0`**（Tag `v1.2.0`）
- **开源协议**：`v0.5.0` 起采用 **GNU AGPL-3.0**（历史 `v0.4.0` 及更早版本保持发布当时的 MIT License）
- **核心架构规模**：
  - **7 个纯 Rust Workspace Crates + 1 个 Tauri v2 桌面壳**（新增 `firefly-spout`，100% 纯 Rust，零 Node / 零 Electron / 零 Sidecar 二进制）
  - **86 个 Tauri IPC 命令**（`apps/desktop/src-tauri/src/commands.rs`，含手机无线遥控扫码配对/网卡切换/防火墙放行/设备吊销与 `clear_album_queue` / `reset_developer_priority` / `resync_video_now`），前后端经 `bridge.ts` 自动适配 Tauri IPC 与局域网 HTTP+WS 双模通信
  - **5 个物理隔离的前端构建入口**：`index.html`（歌匣剧场主控台）、`overlay.html`（OBS 4 路轻量源 + 6 套独立点歌板）、`desktop-lyrics.html`（独立动效穿透提词窗）、`effect.html`（18 套文字 PV 特效字幕源 + 第三方 Folium/PixiJS 8 模组宿主）、`remote.html`（零 Pixi/Three/Motion 隔离手机无线遥控台与低延迟无线提词台 PWA）
  - **品牌与升级体系**：`brand/*.svg`（B2 声匣出碟纯黑 `#000` / 纯白 `#FFF` / 信号红 `#E62E26`）+ `scripts/generate-brand-icons.py` 一键派生 7 层 `icon.ico`；`tauri.conf.json` `productName = "Canto"` 配合 `nsis/hooks.nsh` 静默清理旧 `FireflyStage` 程序并 100% 保留 `%LOCALAPPDATA%\io.github.Morphling0717.FireflyStage` 数据；中国镜像同步发布新版 `canto-latest.json` 与 v0.5.x 桥接 `latest.json`
  - **Release 更新日志红线**：所有 GitHub Release 说明面向普通主播用户撰写，沿用 `README.md` 的简洁直观口吻，不堆砌底层代码/技术类名，也**不写**仅面向开发者本人的调试功能更新（软件内规则页与安装协议已履行透明告知义务）。
  - **自动化基线**：`cargo clippy --all-targets -- -D warnings` 0 警告 CI 门禁 + `140` 项离线 Rust 单元测试（含三层服务端权限/模组哈希授权与跨语言 Node→Rust 双清单 Ed25519 验签）+ `tsc && vite build` + `/effect.html` 物理隔离守卫全部通过；GitHub Actions 自动构建 `Canto_*_x64-setup.exe`/`.msi` 并同步双通道至 `firefly.uliuli.cn`

---

## 2. 代码架构与文件导航

核心业务 100% 沉淀在纯 Rust Workspace 中，与 Tauri/React UI 壳彻底解耦：

```text
FireflyStage/
├── Cargo.toml                                # Workspace 根配置（v1.2.0, Rust 2021, AGPL-3.0-only）
├── .github/workflows/release.yml             # CI：Ubuntu rust-tests -> Windows NSIS/MSI 打包 -> GitHub Release -> 中国镜像同步
├── scripts/
│   ├── verify-effect-bundle-isolation.mjs    # 硬守卫：确保 index/overlay/desktop-lyrics 绝不引入 Pixi/Three/Motion
│   └── generate-update-manifest.mjs          # 生成中国高速镜像 latest.json（Ed25519 签名）与 SHA256SUMS.txt
├── docs/
│   ├── DEVLOG.md                             # 完整开发日志（v0.1.0 ~ v1.2.0）
│   ├── HANDOFF.md                            # 本交接与维护手册
│   ├── NEXT_GEN_ROADMAP.md                   # v0.3.0 ~ v0.5.0 架构演进蓝图（已全量落地）
│   └── PLAYERCAP_ANALYSIS.md                 # PlayerCap v4 协议与外源采集调研文档
├── crates/
│   ├── firefly-audiocap/                     # 原生 2048 点 FFT 频谱 + 5 感知频段/节拍通量 + WASAPI 进程树隔离助手
│   │   └── src/
│   │       ├── lib.rs                        # SpectrumHub（零订阅 0% CPU 休眠）与 512 点线性频段发布
│   │       ├── dsp.rs                        # 2048-pt FFT、Hann 窗、32 对数频段、EMA-AGC、Spectral Flux 节拍检测
│   │       ├── tap.rs                        # 音频分路 Tap 抽象
│   │       ├── wasapi.rs                     # Win10 2004+ 进程树独占 WASAPI Loopback 采集
│   │       ├── helper.rs                     # `--audio-helper` 子进程托管 + Win32 Job Object 零孤儿隔离
│   │       └── protocol.rs                   # 进程间二进制 PCM 帧协议
│   ├── firefly-capture/                      # Windows 只读外部播放器采集内核（7+ 播放器）
│   │   └── src/
│   │       ├── lib.rs / model.rs             # 外部播放器统一事件模型
│   │       ├── pe.rs / winmem.rs             # 只读 PE32/PE64 导出表与 MSVC RTTI 运行时解析
│   │       ├── wesing_parser.rs              # 全民K歌双轨 QRC 逐字歌词/音译与 PCM 时钟自检
│   │       ├── gsmtc_mapper.rs               # WinRT GSMTC 进程映射、防自回环与 B 站桌面端过滤
│   │       └── players/                      # wesing.rs / gsmtc.rs / netease_clock.rs / kuwo_fallback.rs
│   ├── firefly-miaosic/                      # 9/9 多音源原生实现 + 5 维逐字歌词/跨源补词
│   │   └── src/
│   │       ├── lib.rs / error.rs / wbi.rs    # MediaProvider trait、MediaRegistry、B 站 WBI 签名
│   │       ├── lyric.rs                      # YRC / QRC / KRC / LRC 五维逐字、双语、振假名与音译解析
│   │       ├── lyric_matcher.rs              # 后台异步跨源补词 + LCS 字级音译借用
│   │       └── providers/                    # netease / qq / qq_qrc / kuwo / kugou / migu / bilivideo / bilibili / local
│   ├── firefly-liveroom/                     # B 站直播间多房弹幕长连 + OpenBLive v2
│   │   └── src/
│   │       ├── protocol.rs                   # 二进制封包编解码（Zlib / Brotli 递归解压 + 4 MiB 防炸弹）
│   │       ├── bilibili.rs                   # 房号初始化 / buvid3 / WBI getDanmuInfo / WSS / 心跳 / 重连
│   │       ├── openblive.rs                  # 官方 OpenBLive v2 HMAC-SHA256 鉴权、心跳与场次管理
│   │       └── lib.rs                        # LiveRoomManager & 9 身份离线模拟弹幕注入
│   ├── firefly-core/                         # 核心业务引擎
│   │   └── src/
│   │       ├── lib.rs                        # FireflyEngine 结构体定义、EngineState、媒体/封面缓存与启动引导（~515 行）
│   │       ├── engine/                       # 按稳定业务边界拆分的 FireflyEngine 实现模块
│   │       │   ├── mod.rs                    # 共享状态辅助（槽位预留、实时进度推演、歌词对齐、房间聚合）
│   │       │   ├── loops.rs                  # 音频/直播间/外部抓歌后台事件循环、StageRouter 协调与快照持久化
│   │       │   ├── danmaku.rs                # 弹幕规则路由（点歌/点专辑/点视频/SC/切歌/音量/优先度）与模拟弹幕
│   │       │   ├── playback.rs               # 播放状态机、跨源回退、专辑断点暂停续播、倍速/画质/视频同步
│   │       │   ├── library_playlists.rs      # 搜歌、队列操作、自建歌单、网易云日推、本地扫描与黑名单
│   │       │   ├── rooms_auth.rs             # 多房槽位连接与各平台扫码/Cookie 鉴权
│   │       │   ├── config_system.rs          # 配置热更新、备份恢复、OBS/mpv/音频设备/更新器/特效模组代理
│   │       │   └── tests.rs                  # 核心引擎全量异步集成单元测试
│   │       ├── stage_router.rs               # 对称式多源路由器（点歌机 / 全民K歌 / 外部播放器）与自动避让续播
│   │       ├── player.rs / decoder.rs        # rodio + symphonia 独立音频线程、余弦暂停淡出、声卡热切换
│   │       ├── loudness.rs / mpv.rs          # EBU R128 响度均衡 + 可选外部 mpv IPC 后端
│   │       ├── config.rs / model.rs          # 全量配置（含 OBS 五源 / 提词窗 / PlayerCap / 规则）与状态快照
│   │       ├── storage.rs / logging.rs       # SQLite (WAL + busy_timeout) 持久化、备份脱敏恢复与 7 天滚动日志
│   │       ├── obs.rs                        # 本机 OBS 探测 + OBS WS v5 五源一键注入（含 60fps 与透明 CSS）
│   │       ├── fonts.rs                      # 纯 Rust OpenType `name` 表解析、注册表字体索引与白名单系统字体直供
│   │       ├── effect_mods.rs                # ZIP 特效模组校验（防 Zip Slip、禁 Node main、SHA-256 信任绑定与变更撤权）
│   │       ├── updater.rs                    # 中国高速镜像优先 + Ed25519/SHA-256 双验签 + GitHub 回退自动更新
│   │       ├── event.rs                      # tokio::sync::broadcast 强类型事件总线
│   │       └── plugins/                      # diange.rs / qiege.rs / yinliang.rs / textinfo.rs
│   └── firefly-server/                       # Axum HTTP + WS + 代理 + PlayerCap v4 兼容服务（三层权限架构）
│       └── src/
│           ├── lib.rs                        # 服务启动入口（29580）、运行时端口与本地唤醒令牌落盘
│           ├── auth.rs                       # 会话控制令牌、常量时间校验、CORS/回环守卫、HTTP 快照脱敏与配置净化
│           ├── ws.rs                         # 物理拆路：/ws（OBS 只读事件+视频回执）、/ws/control（鉴权播控）、/ws/spectrum
│           ├── routes/                       # 三层路由：obs_readonly.rs (Tier 0) / control.rs (Tier 1) / local_ipc.rs (Tier 2)
│           ├── proxy.rs                      # /proxy/media/{token} (Range 206) 与 /proxy/image (SSRF + 栅格魔数校验)
│           ├── playercap.rs                  # 独立纯 Rust PlayerCap v4 兼容服务（按需启用，默认 127.0.0.1:8765，含 WATV v1 /audio-ws）
│           └── tests.rs                      # 服务端安全边界、WS 分路、压力并发、字体与模组授权测试
└── apps/desktop/                             # Tauri v2 + React 19 + Tailwind v4 + Vite 6.4
    ├── index.html / overlay.html / desktop-lyrics.html / effect.html
    ├── vite.config.ts                        # 四入口独立分包配置，开发代理 1420 -> 29580
    ├── src/
    │   ├── api/bridge.ts                     # Tauri IPC / 局域网 HTTP+WS 双模通信桥
    │   ├── utils/                            # coverColor.ts / engineEvents.ts / videoFade.ts
    │   ├── components/                       # StageDashboard / SearchRequestPanel / OverlayStudio / PlaylistsPanel /
    │   │                                     # RoomAccountPanel / RulesPanel / ObsOverlayView / LyricStage / SpectrumStage /
    │   │                                     # ScaledStageBox / CoverImage / EffectModsManagerCard / PlayerCapCompatCard / Sidebar
    │   └── folia-effect/                     # 隔离打包的 18 套文字 PV 引擎、5 套动态背景、stageResScale.ts 与 Folium 模组宿主
    └── src-tauri/
        ├── build.rs                          # 嵌入 Windows 管理员提权清单（perMachine）
        ├── tauri.conf.json                   # 窗口、NSIS/MSI 配置、INSTALL_NOTICE.txt、../dist 资源打包
        └── src/                              # main.rs (--audio-helper 入口) / lib.rs / commands.rs (77 命令) / single_instance.rs / smtc.rs
```

---

## 3. 内置 9 音源与外部播放器能力速查

### 3.1 内置点歌源（9 / 9）

| Provider ID | 平台名称 | 默认点歌指令 | 优先级 | 默认泛搜 | 鉴权方式 | 歌词能力 | 歌单/合集导入 |
| --- | --- | --- | :---: | :---: | --- | --- | :---: |
| `netease` | 网易云音乐 | `点w歌` | 1 | 是 | 扫码登录 / Cookie | YRC 逐字 + 译文 + 粤语音译 | 支持（含每日推荐） |
| `kuwo` | 酷我音乐 | `点k歌` | 2 | 是 | 双渠道扫码 / Cookie | LRC 双语对齐 | 支持 |
| `bilibili-video` | B 站视频 | `点b歌` / `点视频` | 3 | 是 | 扫码登录 / Cookie | **双模式均免歌词**（防错词） | 分 P / 合集 / 收藏夹 |
| `qq` | QQ 音乐 | `点q歌` | 4 | 是 | QQ & 微信双渠道扫码 / Cookie | QRC 逐字 + 译文 + 日语振假名 | 支持（含短链） |
| `kugou` | 酷狗音乐 | `点kg歌` | 5 | 是 | 扫码登录 / Cookie | KRC 逐字 + 译文 + 逐字音译 | 支持 |
| `migu` | 咪咕音乐 | `点m歌` | 6 | 是 | Cookie | LRC 双语 | 支持 |
| `bilibili` | B 站音频区 | `点au歌` | 7 | 是 | 复用 / Cookie | 正常歌词 + 跨源补词 | 支持 |
| `local` | 本地曲库 | `点l歌` | 8 | 是 | 无需（严格防 UNC/越界） | 内嵌 + `.krc/.qrc/.yrc/.lrc` + 跨源补词 | 目录扫描 |
| `kugou-instr` | 酷狗伴奏 | `点伴奏` | 9 | **否** | 共享酷狗态 | 共享酷狗逐字歌词 | — |

> 通用弹幕指令默认值（全部可在规则页自定义）：
> - 点歌：`点歌|点播` · 点视频：`点视频|点播视频` · 撤回点歌：`取消点歌|撤回点歌`
> - 切歌：`切歌|下一首`（点歌人/大航海/房管直切，普通观众默认 3 人投票）
> - 调音量：`音量调大|大声点`、`音量调小|小声点`、`音量 <数值>`（默认仅房管，限幅 `[0.05, 1.0]`）
> - 8 级优先权：`开发者 > 主播 > SC(默认≥¥30) > 房管 > 总督 > 提督 > 舰长 > 灯牌粉丝 > 普通观众`

### 3.2 外部播放器采集（`firefly-capture`）

- **全民K歌 PC (`wesing`)**：只读 PE32/RTTI 实时捕获伴奏双轨逐字歌词、音译与毫秒级 PCM 时钟。
- **WinRT SMTC 通用采集 (`gsmtc`)**：支持网易云（叠加 PE64 毫秒实时时钟解决 `00:00` 停滞）、QQ 音乐、酷狗、酷我（含窗口标题兜底）、Spotify、Apple Music、汽水音乐；暂停状态精确冻结时间轴防恢复跳变，自动屏蔽 `bilibili.exe` 与自身回环。

---

## 4. 运行端口、本地数据路径与关键端点

### 4.1 本地数据目录
由 `directories::ProjectDirs::from("io.github", "Morphling0717", "FireflyStage").data_local_dir()` 决定：
- **Windows**：`%LOCALAPPDATA%\Morphling0717\FireflyStage\data\`
  - `firefly.db`：SQLite 数据库（WAL 模式，存放配置、队列、歌单、黑名单、历史、登录 Cookie）
  - `cache/`：远程音频解码缓存
  - `logs/`：按天滚动日志 `firefly-YYYY-MM-DD.log`（自动保留最近 7 天）
  - `effects/`：已导入的第三方 Folium 视觉特效模组目录及 `registry.json`（含内容 SHA-256 与用户显式授权哈希）
  - `runtime_port` & `runtime_focus_token`：运行期绑定端口与本机单实例唤醒令牌（不对外暴露）

### 4.2 主服务端口（默认 `29580`，三层权限隔离）
`allow_lan_remote` 默认值为 `true`（监听 `0.0.0.0:29580`），以便**双机推流（游戏机跑歌匣、推流机跑 OBS）**开箱即用；服务端按严格三层权限边界划分：
- **Tier 0 · OBS 只读渲染面（`routes/obs_readonly.rs`，无令牌要求，支持单/双机 OBS）**：
  - 4 路轻量挂件：`http://<主机IP>:29580/overlay.html?widget={board|video|lyrics|spectrum}`（`Cache-Control: no-store`，可选 `&source=auto|internal|wesing`）
  - 第 5 独立特效字幕源：`http://<主机IP>:29580/effect.html`（18 套文字 PV + 5 套动态背景 + 已授权第三方模组宿主）
  - 桌面独立提词窗：Tauri 无边框置顶窗口加载 `desktop-lyrics.html`（完全解耦 OBS 歌词上下句设置）
  - 只读实时通道：`/ws`（脱敏状态快照与事件推送 + 仅限当前视频曲目的进度/结束回执，代码层完全不接受通用播控命令）、`/ws/spectrum`（32 频段 + 5 感知频段 + 节拍通量）
  - 脱敏快照与媒体/字体代理：`/api/snapshot`（自动脱敏密文并清空本机绝对路径与房间配置）、`/proxy/media/{token}`（防盗链 Range 206）、`/proxy/image`（SSRF + 栅格魔数校验）、`/api/fonts/{aliases,face}`（Windows 系统字体目录白名单）、`/effects/{mod_id}/{*path}`（仅放行已授权启用且通过防穿越校验的模组资源）
- **Tier 1 · 会话令牌播控面（`routes/control.rs` + `/ws/control`）**：
  - 整组挂接 `require_control_token` 中间件（`X-Canto-Token` / `Authorization: Bearer` / `?token=`），供未来配对遥控端使用；且 HTTP 路径上的 `/api/config` 与 `/api/system/restore` 永远禁止修改 `mpv_path`、本地目录、OBS/房间凭据、端口与开发者调试等系统级敏感字段。
- **Tier 2 · 本机专属管理与单实例唤醒**：
  - 模拟弹幕注入、Cookie/扫码登录、房间增删连断、OBS WebSocket 注入、mpv 探测、更新下载、打开本地目录、特效模组导入/启停/删除全部**仅限桌面端 Tauri IPC**，不注册 HTTP 路由。
  - `POST /api/system/focus_window`（`routes/local_ipc.rs`）同时校验 Loopback 与 `{data_dir}/runtime_focus_token` 令牌。

### 4.3 PlayerCap v4 兼容服务（按需启用，默认 `127.0.0.1:8765`）
- 实现 `/health-check`、`/service-status`、`/status`、`/song_info`、`/all_lyrics`、`/lyric`、`/ws`、`/sse`、`/{player}/*` 及 `WATV` v1 二进制 `/audio-ws`（48B 头 + 512 × `f32` 线性频段），支持热启停与 `allow_lan` 无冲突热重绑。

---

## 5. Windows 本地开发、验证门禁与发版流程

### 5.1 前置环境
- **Rust**：`stable-x86_64-pc-windows-msvc` + Visual Studio Build Tools（C++ 桌面开发）
- **Node.js 22 + pnpm 10+**：前端依赖已内含 `@tauri-apps/cli`，直接通过 `pnpm exec tauri` 调用即可

### 5.2 日常开发与全套必跑门禁

```powershell
# 1. 运行全量 Rust 单元测试（当前基线：125 passed, 0 failed）
cargo test --workspace --exclude firefly-stage-desktop

# 2. 运行与 CI 一致的 Rust Clippy 零警告门禁
cargo clippy -p firefly-audiocap -p firefly-capture -p firefly-miaosic -p firefly-liveroom -p firefly-core -p firefly-server --all-targets -- -D warnings

# 3. 前端类型检查、生产构建与物理隔离守卫
cd apps\desktop
pnpm install
pnpm build
cd ..\..
node scripts/verify-effect-bundle-isolation.mjs

# 4. 启动 Tauri v2 热更新调试窗口
cd apps\desktop
pnpm exec tauri dev
```

### 5.3 本地与云端打包发版
- **本地仅打 NSIS 安装包**（快速验证）：
  ```powershell
  cd apps\desktop
  pnpm exec tauri build --bundles nsis
  ```
  产物位于 `target\release\bundle\nsis\FireflyStage_<ver>_x64-setup.exe`。
- **正式云端发版（GitHub Release + 中国高速镜像同步）**：
  1. 同步升级版本号：`Cargo.toml`、`apps/desktop/package.json`、`apps/desktop/src-tauri/tauri.conf.json`，更新 `apps/desktop/src-tauri/INSTALL_NOTICE.txt`、`.github/workflows/release.yml` 发行说明及 `docs/DEVLOG.md`。
  2. 提交并打附注标签推送：
     ```powershell
     git tag -a v0.5.x -m "萤幕 FireflyStage v0.5.x 正式版"
     git push origin main
     git push origin v0.5.x
     ```
  3. GitHub Actions 将依次执行：**Ubuntu `rust-tests`** → **Windows 前端构建与隔离守卫** → **NSIS `.exe` + 简体中文 `.msi` 打包与发布** → **上传 `SHA256SUMS.txt`** → **使用 `FIREFLY_UPDATE_PRIVATE_KEY` / `MIA_SSH_KEY` / `MIA_SSH_HOST` 自动签名并发布至中国高速镜像 `firefly.uliuli.cn`**。

---

## 6. 发版前回归验收清单（`v0.5.x` 核心矩阵）

发大版本或改核心播放/渲染链路时，建议按以下清单抽检：

- [ ] **自动化门禁全绿**：`cargo test`（125+）、`cargo clippy`（0 错 0 警）、`pnpm build`、`verify-effect-bundle-isolation.mjs` 全绿。
- [ ] **音画同步与内外播放器**：内置歌曲暂停/Seek/恢复无跳变；外部 Spotify/QQ/网易云/酷狗暂停 5s+ 恢复零前跳；全民K歌双轨逐字与自动避让续播正常。
- [ ] **B 站 BV 行为**：`VideoStage` 与 `AudioOnly` 双模式均跳过歌词搜索（显示暂无歌词）；视频 `1.5x` 倍速切至普通歌后倍速自动复位 `1.0x`。
- [ ] **OBS 特效字幕真·所见即所得**：在 `2560×1600`（16:10）、`1920×1080`（16:9）、`1080×1920`（9:16）下核对 `Pendolo` 与四大 PixiJS 8 模式（`Sonnet`/`Tempera`/`Lumiere`/`Hanabi`）及 3D 模式（`Machi`/`Diorama`/`Nebbia`）在工坊 1:1 预览与 OBS 透明源中的字号、字体、透明度与无裁字表现。
- [ ] **独立提词窗与规则持久化**：关闭 OBS 歌词上下句后，独立提词窗仍显示下 1–2 句；规则页改输入框后立即点复选框无回滚。
- [ ] **第三方模组与 PlayerCap v4**：导入 `.zip` 模组后工坊动态出参、高危含 `main` 模组被拦；`8765` 端口 `allow_lan` 热重绑无端口冲突。
- [ ] **备份脱敏与更新弹窗**：`/api/system/backup` 敏感凭证脱敏且恢复时自动保留原密码；侧栏检查更新走中国镜像 Ed25519 验签弹窗正常。

---

## 7. 版本演进速览与后续方向（Backlog）

### 已完成里程碑
- **`v0.1.0 ~ v0.1.3`**：9/9 音源原生实现、B 站直播间直连/OpenBLive v2、BV 音视频双流、OBS 三源独立外观与 WS v5 一键注入、酷我/QQ 扫码。
- **`v0.2.0`**：8 级优先权体系、SC 醒目留言插队、全平台双语歌词重构、单实例/熔断/防竞态/滚动日志/撤回点歌与配置备份恢复。
- **`v0.3.0`**：5 维逐字卡拉 OK 与跨源补词、原生 2048 点 FFT 频谱（`firefly-audiocap`）与第 4 OBS 源、独立透明穿透桌面提词窗、全链路暂停余弦淡出。
- **`v0.4.0`**：唱见融合舞台（`StageRouter` + 自动避让）、7+ 外部播放器只读采集（`firefly-capture` + 全民K歌 PE/RTTI + 网易云 PE64 时钟）、WASAPI 进程树频谱隔离、中国高速镜像 Ed25519 签名自动更新。
- **`v0.5.0`**：AGPL-3.0 升级、18 套文字 PV 特效字幕（第 5 OBS 独立源 `/effect.html` + 多比例全画幅适配）、纯 Rust PlayerCap v4 兼容服务（`8765`）、浏览器沙盒第三方视觉模组、BV 免歌词与内外音画同步根治。
- **`v0.5.1`**：OBS 特效字幕真「所见即所得」全栈修复（工坊 1:1 真实画布预览 + 三态底布、1080p 动态根字号与逐模式 `resScale`、纯 Rust OpenType 系统字体直供 `/api/fonts/face`、PixiJS 8 `CanvasSource`/VRAM 封顶与全量透明 OSR 保真）。

### 后续可演进方向
1. **视觉与展示**：在 `README.md` 补充精选深色背景特效实拍对比图或演示动图；持续扩充社区 Folium 模组兼容性。
2. **跨平台与协议拓展**：按需评估 macOS 桌面打包（已有 `#[cfg(not(windows))]` 隔离基础）及其他直播平台弹幕源接入。
3. **OBS 高级联动**：支持更多自定义场景切换联动与双机推流一键诊断向导。

---

## 8. 给下一任开发者 / AI 协作会话的接棒红线

1. **架构红线**：保持 **100% 纯 Rust 后端（零 Node / 零 Electron / 零 Sidecar 二进制）**；严禁以 `eval` / Node 进程方式运行任何第三方模组。
2. **隔离红线**：每次改动前端构建或特效模块后，**必须运行 `node scripts/verify-effect-bundle-isolation.mjs`**，确保 `index.html`、`overlay.html`、`desktop-lyrics.html` 对 PixiJS / Three.js / Framer Motion 保持零静态污染。
3. **跨平台 CI 红线**：GitHub Actions 首道门禁 `rust-tests` 跑在 `ubuntu-latest`，任何新增 Win32 API 代码必须严格用 `#[cfg(windows)]` 隔离并提供 `#[cfg(not(windows))]` 降级实现。
4. **合规与安全红线**：遵循 AGPL-3.0 协议并保留 `folia-effect/NOTICE.md` 上游归属声明；严禁在 HTTP API、备份 JSON 或日志中泄露 OBS 密码、平台 Cookie 或 OpenBLive 密钥；所有文件/字体/本地曲库路径必须经过严格白名单与防目录穿越校验。
5. **文档同步习惯**：每次发版（或重大架构变更）同步更新 `docs/DEVLOG.md`、`docs/HANDOFF.md` 与 `README.md`，避免文档再次脱节。
