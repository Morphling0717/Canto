import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const playbillManifest: ThemeManifest = {
  id: "playbill",
  name: "鎏金暖笺",
  subtitle: "象牙暖色外框、羽毛笔火漆徽章与金角花装饰",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:playbill",
  designSummary:
    "浅色暖调风格，支持有外框与无外框两种样式，包含羽毛笔顶部徽章、金色角花、流苏装饰与深色清晰文字。",
  architectureHighlights: [
    "支持有外框（grand_playbill）与无外框（ivory_margin）切换",
    "醒目留言采用票根样式，总督弹幕采用深红烫金反色卡片",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
  ],
  assets: {
    frames: ["./danmaku-assets/playbill/playbill-gold-frame.svg"],
    ornaments: [
      "./danmaku-assets/playbill/playbill-quill-crest.png",
      "./danmaku-assets/playbill/playbill-gold-corner.png",
      "./danmaku-assets/playbill/playbill-laurel-ring.svg",
    ],
    badges: ["./danmaku-assets/playbill/playbill-quill-crest.png"],
    icons: ["./danmaku-assets/playbill/playbill-tassel-bookmark.png"],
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
      id: "grand_playbill",
      label: "有外框",
      description: "显示象牙暖色外框、顶部徽章、四角金花与流苏",
    },
    {
      id: "ivory_margin",
      label: "无外框",
      description: "隐藏外框与背景，仅显示暖色弹幕条与事件卡片",
    },
  ],
};
