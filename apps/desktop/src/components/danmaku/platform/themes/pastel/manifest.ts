import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const pastelManifest: ThemeManifest = {
  id: "pastel",
  name: "云朵茶会",
  subtitle: "浅粉糖珠外框、铃铛蝴蝶结与蕾丝花边",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:pastel",
  designSummary:
    "浅色柔和风格，支持有外框与无外框两种样式，搭配蝴蝶结、铃铛装饰与深色清晰文字。",
  architectureHighlights: [
    "支持有外框（cloud_teaparty）与无外框（sugar_float）切换",
    "醒目留言配有波浪蕾丝底边，盲盒配有茶壶插画与盈亏明细",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
  ],
  assets: {
    frames: ["./danmaku-assets/pastel/pastel-cloud-frame.svg"],
    ornaments: [
      "./danmaku-assets/pastel/pastel-ribbon-bow.png",
      "./danmaku-assets/pastel/pastel-sugar-bell.png",
      "./danmaku-assets/pastel/pastel-lace-scallop.svg",
    ],
    badges: ["./danmaku-assets/pastel/pastel-teapot-seal.png"],
    icons: ["./danmaku-assets/pastel/pastel-sugar-bell.png"],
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
      id: "cloud_teaparty",
      label: "有外框",
      description: "显示浅粉外框、铃铛蝴蝶结与底部波浪花边",
    },
    {
      id: "sugar_float",
      label: "无外框",
      description: "隐藏外框与背景，仅显示弹幕气泡与事件卡片",
    },
  ],
};
