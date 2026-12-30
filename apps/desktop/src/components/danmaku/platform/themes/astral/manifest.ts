import type { ThemeManifest } from "../../themeContract";

export const astralManifest: ThemeManifest = {
  id: "astral",
  name: "月蚀星图",
  subtitle: "深色银紫切角外框、日蚀徽章与月相装饰",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Canto Original)",
  trustLevel: "builtin",
  renderer: "builtin:astral",
  designSummary:
    "支持有外框与无外框两种样式，采用深色银紫切角边框、日蚀顶部徽章、平齐顶部名牌条与月相底部装饰。",
  architectureHighlights: [
    "支持有外框（observatory）与无外框（minimal_orbit）切换",
    "默认无头像紧凑排版，适合文字密度较高的直播间",
    "总督弹幕与醒目留言采用暖金对比色，盲盒显示盈亏明细",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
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
      label: "有外框",
      description: "显示切角银紫边框与顶部、底部主题装饰",
    },
    {
      id: "minimal_orbit",
      label: "无外框",
      description: "隐藏外框与背景，仅显示弹幕卡片",
    },
  ],
};
