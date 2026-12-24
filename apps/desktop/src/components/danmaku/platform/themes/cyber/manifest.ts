import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const cyberManifest: ThemeManifest = {
  id: "cyber",
  name: "Cyber · 赛博战术仪",
  subtitle: "45° 工业切角机甲 HUD、光学目镜顶徽、过载警告金总督与星核罗盘上舰",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:cyber",
  designSummary:
    "45° 工业切角合金战术视窗与无框全息弹幕双变体、光学目镜机甲顶徽、切角信道弹幕包、总督过载斜纹警告金卡、优先级电文 SC、六角瞄准星核上舰、补给盲盒与等离子能量罐礼物。",
  architectureHighlights: [
    "独立 React 组件树 CyberRenderer（支持全装战术视窗 tactical_deck 与极简无框全息弹幕 holo_stream）",
    "混合美术资产：3 件 2× 去溢色透明 PNG 硬表面插画（机甲目镜顶徽/星核反应堆徽章/等离子能量罐）+ 3 件精密矢量 SVG（45°切角机身框/六角瞄准准星/全息网格）",
    "SC 与总督弹幕采用高危警戒斜纹 + 战术琥珀金过载对比语言，普通弹幕采用电青/洋红 45° 切角数据包与方框准星头像",
    "盲盒配备终端级 2× 清晰「花·标价·赚」解包明细芯片，原生联动赛博电火花粒子（cyber_sparks）",
    "支持气泡铺满/自适应/自定义占宽、左中右对齐，以及 0%~100% 外框/底板独立透明调节",
  ],
  assets: {
    frames: ["./danmaku-assets/cyber/cyber-hud-chassis.svg"],
    ornaments: [
      "./danmaku-assets/cyber/cyber-visor-crest.png",
      "./danmaku-assets/cyber/cyber-hex-reticle.svg",
      "./danmaku-assets/cyber/cyber-grid-overlay.svg",
    ],
    badges: ["./danmaku-assets/cyber/cyber-core-emblem.png"],
    icons: ["./danmaku-assets/cyber/cyber-energy-cell.png"],
  },
  capabilities: {
    supportedEvents: [...AUTHORITATIVE_EVENT_KINDS],
    runtimeFeatures: [
      "pinned_super_chat",
      "activity_ticker",
      "room_meta",
      "pixi_fx",
      "canvas_fx",
    ],
  },
  supportedSettings: {
    frameOpacity: true,
    surfaceOpacity: true,
    avatarToggle: true,
    medalToggle: true,
    timestampToggle: true,
    bubbleWidth: true,
    messageAlign: true,
    stageHeader: true,
  },
  variants: [
    {
      id: "tactical_deck",
      label: "赛博全装战术视窗",
      description: "45° 工业切角机甲外框 + 光学目镜顶徽 + 底部实时遥测状态轨",
    },
    {
      id: "holo_stream",
      label: "极简无框全息弹幕",
      description: "移除机甲外壳与扫描底板，仅保留高对比 45° 切角全息数据包直融游戏",
    },
  ],
};
