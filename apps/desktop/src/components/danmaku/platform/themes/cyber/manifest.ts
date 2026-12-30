import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const cyberManifest: ThemeManifest = {
  id: "cyber",
  name: "赛博战术仪",
  subtitle: "切角机甲外框、目镜顶饰与高对比弹幕卡片",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:cyber",
  designSummary:
    "支持有外框与无外框两种样式，采用切角边框、目镜顶部装饰与青红高对比弹幕卡片。",
  architectureHighlights: [
    "支持有外框（tactical_deck）与无外框（holo_stream）切换",
    "醒目留言与总督弹幕采用醒目的黄色高亮样式",
    "盲盒显示花费、标价与盈亏明细",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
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
      label: "有外框",
      description: "显示切角外框与顶部目镜装饰",
    },
    {
      id: "holo_stream",
      label: "无外框",
      description: "隐藏外框与背景，仅显示弹幕卡片",
    },
  ],
};
