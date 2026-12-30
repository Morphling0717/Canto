import type { ThemeManifest } from "../../themeContract";

export const simpleManifest: ThemeManifest = {
  id: "simple",
  name: "极简自定义",
  subtitle: "无额外装饰，支持各模块自由配色与圆角调节",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto",
  license: "AGPL-3.0-only",
  trustLevel: "builtin",
  renderer: "SimpleDanmakuRenderer",
  designSummary:
    "简洁圆角外框与消息卡片，无装饰贴图；支持独立设置背景、外框、气泡、礼物卡片与文字颜色。",
  architectureHighlights: [
    "无多余装饰，适合搭配各类直播背景",
    "背景、外框、气泡、礼物卡片与文字可独立调色",
    "根据背景亮度自动保持标签、粉丝牌与盲盒盈亏栏清晰可读",
  ],
  assets: {},
  capabilities: {
    supportedEvents: [
      "chat",
      "gift",
      "blind_box",
      "super_chat",
      "guard",
      "red_pocket",
      "enter",
      "follow",
      "share",
      "like",
      "entry_effect",
      "system_notice",
    ],
    runtimeFeatures: ["pinned_super_chat", "activity_ticker", "room_meta"],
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
