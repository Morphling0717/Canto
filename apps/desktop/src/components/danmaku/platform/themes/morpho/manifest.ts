import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const morphoManifest: ThemeManifest = {
  id: "morpho",
  name: "星蝶浮光",
  subtitle: "尖拱细线外框、蓝闪蝶与星月珠链装饰",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Studio",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:morpho",
  designSummary:
    "支持有外框与无外框两种样式，默认隐藏头像，包含细线弹幕框、蓝闪蝶装饰、大航海圆环徽章与星灯红包卡片。",
  architectureHighlights: [
    "支持有外框（ogee_arch）与无外框（open_sky）切换",
    "默认隐藏头像，保持弹幕排版轻盈通透",
    "大航海显示圆形旋转徽章，醒目留言与红包配有主题插画装饰",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
  ],
  assets: {
    frames: [
      "./danmaku-assets/morpho/ogee-arch-frame.svg",
      "./danmaku-assets/morpho/moon-pearl-garland.svg",
    ],
    ornaments: [
      "./danmaku-assets/morpho/morpho-butterfly-hero.png",
      "./danmaku-assets/morpho/morpho-butterfly-mini.png",
      "./danmaku-assets/morpho/moon-lantern.png",
      "./danmaku-assets/morpho/starlight-crescent.svg",
    ],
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
    avatarToggle: false,
    medalToggle: true,
    timestampToggle: true,
    bubbleWidth: true,
    messageAlign: true,
    stageHeader: true,
  },
  variants: [
    {
      id: "ogee_arch",
      label: "有外框",
      description: "显示尖拱外框、蓝闪蝶与底部星月珠链",
      hasVisibleFrame: true,
    },
    {
      id: "open_sky",
      label: "无外框",
      description: "隐藏外框与背景，仅显示弹幕卡片",
      hasVisibleFrame: false,
    },
  ],
};
