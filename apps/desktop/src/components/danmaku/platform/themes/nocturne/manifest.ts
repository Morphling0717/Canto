import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const nocturneManifest: ThemeManifest = {
  id: "nocturne",
  name: "夜曲乐章",
  subtitle: "暗紫雕花外框、顶冠与火漆信件样式",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Studio",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:nocturne",
  designSummary:
    "暗紫雕花外框配顶部冠饰与四角花纹，包含胶囊名牌、总督浅色高亮卡片与火漆印章醒目留言。",
  architectureHighlights: [
    "顶部冠饰、四角雕花与底部五线谱装饰",
    "醒目留言采用火漆印章信件样式，总督弹幕采用浅色反色卡片",
    "支持气泡宽度、左右居中对齐与外框/背景独立透明度调节",
  ],
  assets: {
    frames: [
      "./danmaku-assets/nocturne/opera-crown.png",
      "./danmaku-assets/nocturne/corner-filigree.png",
      "./danmaku-assets/nocturne/treble-clef-staff.svg",
    ],
    ornaments: [
      "./danmaku-assets/nocturne/satin-bow.png",
      "./danmaku-assets/nocturne/wax-seal.png",
    ],
    badges: ["./danmaku-assets/nocturne/guard-crest.svg"],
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
};
