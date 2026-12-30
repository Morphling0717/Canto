import type { ThemeManifest } from "../../themeContract";

export const velvetLaceManifest: ThemeManifest = {
  id: "velvet_lace",
  name: "绒缎蕾丝",
  subtitle: "酒红绒缎缝线外框、玫瑰胸针与蕾丝花边",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Canto Original)",
  trustLevel: "builtin",
  renderer: "builtin:velvet_lace",
  designSummary:
    "支持有外框与无外框两种样式，包含奶油丝带缝线外框、胶囊名牌、蕾丝花边醒目留言与玫瑰徽章。",
  architectureHighlights: [
    "支持有外框（lace_atelier）与无外框（ribbon_whisper）切换",
    "醒目留言采用扇贝蕾丝横幅配蝴蝶结，总督弹幕采用浅色真丝反色卡片",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
  ],
  assets: {
    frames: ["./danmaku-assets/velvet_lace/atelier-frame-stitch.svg"],
    ornaments: [
      "./danmaku-assets/velvet_lace/velvet-bow-hero.png",
      "./danmaku-assets/velvet_lace/lace-scallop-trim.svg",
      "./danmaku-assets/velvet_lace/lace-doily-crest.svg",
    ],
    badges: ["./danmaku-assets/velvet_lace/velvet-rose-brooch.png"],
    icons: ["./danmaku-assets/velvet_lace/velvet-sachet.png"],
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
    avatarToggle: true,
    medalToggle: true,
    timestampToggle: true,
    bubbleWidth: true,
    messageAlign: true,
    stageHeader: true,
  },
  variants: [
    {
      id: "lace_atelier",
      label: "有外框",
      description: "显示奶油丝带缝线外框与珍珠蝴蝶结装饰",
    },
    {
      id: "ribbon_whisper",
      label: "无外框",
      description: "隐藏外框与背景，仅显示名牌弹幕与事件卡片",
    },
  ],
};
