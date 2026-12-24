import type { ThemeManifest } from "../../themeContract";

export const simpleManifest: ThemeManifest = {
  id: "simple",
  name: "极简自定义",
  subtitle: "零花哨装饰的极简舞台，支持全模块自由配色与圆角调节",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto",
  license: "AGPL-3.0-only",
  trustLevel: "builtin",
  renderer: "SimpleDanmakuRenderer",
  designSummary:
    "简洁圆角舞台与消息卡片，无冗余装饰贴图；支持独立自定义底板、外框、气泡、付费卡、昵称、正文、次级文字与描边颜色，自动适配明暗高对比度。",
  architectureHighlights: [
    "零多余装饰，极低视觉干扰，百搭任意直播背景",
    "底板、外框、气泡、付费卡与文字全模块独立取色",
    "根据底色亮度自动保持标签、粉丝牌与盲盒盈亏栏清晰可读",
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
