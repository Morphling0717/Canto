import type { ThemeManifest } from "../../themeContract";

export const astralManifest: ThemeManifest = {
  id: "astral",
  name: "Astral · 月蚀星图",
  subtitle: "曜石银紫精密星轨、机械日蚀纹章、罗盘星仪上舰与冰蓝星彗宝石",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Canto Original)",
  trustLevel: "builtin",
  renderer: "builtin:astral",
  designSummary:
    "曜石银紫切角天文星仪框与极简无框星轨双变体、对称机械日蚀顶徽、平齐顶端编辑风名牌轨、总督日蚀鎏金卡、星图网格 SC 与盲盒、旋转星象罗盘印章上舰、冰蓝多面星彗宝石礼物以及底部五相月轨。",
  architectureHighlights: [
    "独立 React 组件树 AstralRenderer（支持天文星仪框 observatory 与极简无框 minimal_orbit）",
    "混合美术资产：3 件 2× 去溢色透明 PNG 插画（机械日蚀顶徽/星象罗盘印章/星彗宝石）+ 3 件精密矢量 SVG（切角双银星轨框/五相月轨/星座星图网格）",
    "无头像精密杂志排版：平齐顶端银紫名牌条紧贴 1px 曜石银边轨道，极高阅读密度与高对比清晰度",
    "总督弹幕与高额 SC 启用日蚀冠冕暖金对比色，盲盒内置 2× 清晰「花·标价·赚」星历明细芯片",
    "支持气泡铺满/自适应/自定义占宽、左中右对齐，以及 0%~100% 外框/底板独立透明调节",
  ],
  assets: {
    frames: ["./danmaku-assets/astral/astral-orbit-frame.svg"],
    ornaments: [
      "./danmaku-assets/astral/astral-eclipse-emblem.png",
      "./danmaku-assets/astral/astral-moon-phases.svg",
      "./danmaku-assets/astral/astral-constellation-grid.svg",
    ],
    badges: ["./danmaku-assets/astral/astral-compass-seal.png"],
    icons: ["./danmaku-assets/astral/astral-comet-gem.png"],
  },
  capabilities: {
    supportedEvents: [
      "chat",
      "gift",
      "blind_box",
      "super_chat",
      "guard",
      "red_pocket",
      "entry_effect",
      "enter",
      "follow",
      "share",
      "like",
      "system_notice",
    ],
    runtimeFeatures: ["pinned_super_chat", "activity_ticker", "room_meta", "pixi_fx", "canvas_fx"],
  },
  supportedSettings: {
    frameOpacity: true,
    surfaceOpacity: true,
    avatarToggle: false,
    medalToggle: true,
    timestampToggle: true,
    bubbleWidth: true,
    messageAlign: true,
    stageHeader: true,
  },
  variants: [
    {
      id: "observatory",
      label: "月蚀天文星仪框",
      description: "曜石切角双银细轨 + 机械日蚀顶徽 + 底部五相月轨与刻度准星",
    },
    {
      id: "minimal_orbit",
      label: "极简无框星轨流",
      description: "移除整体天文外框，仅保留高对比曜石银紫编辑条与星象铭牌",
    },
  ],
};
