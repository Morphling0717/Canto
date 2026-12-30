import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const sakuraManifest: ThemeManifest = {
  id: "sakura",
  name: "宣纸花笺",
  subtitle: "朱漆卷轴外框、垂樱花枝与宣纸弹幕条",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:sakura",
  designSummary:
    "支持有外框与无外框两种样式，包含朱漆卷轴外框、垂樱装饰、印章名牌与卷轴醒目留言。",
  architectureHighlights: [
    "支持有外框（ink_scroll）与无外框（floating_petal）切换",
    "醒目留言采用卷轴横幅样式，总督弹幕采用浅色宣纸反色卡片",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
  ],
  assets: {
    frames: ["./danmaku-assets/sakura/sakura-scroll-frame.svg"],
    ornaments: [
      "./danmaku-assets/sakura/sakura-branch-hero.png",
      "./danmaku-assets/sakura/sakura-moon-lattice.svg",
      "./danmaku-assets/sakura/sakura-gold-dust.svg",
    ],
    badges: ["./danmaku-assets/sakura/sakura-fan-crest.png"],
    icons: ["./danmaku-assets/sakura/sakura-lantern-charm.png"],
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
      id: "ink_scroll",
      label: "有外框",
      description: "显示朱漆卷轴外框、角饰与顶部垂樱花枝",
    },
    {
      id: "floating_petal",
      label: "无外框",
      description: "隐藏卷轴外框与背景，仅显示弹幕条与事件卡片",
    },
  ],
};
