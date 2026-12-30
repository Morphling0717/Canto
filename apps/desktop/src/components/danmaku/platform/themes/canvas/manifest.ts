import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const canvasManifest: ThemeManifest = {
  id: "canvas",
  name: "外部主题底盘",
  subtitle: "供外部主题包使用的无预设弹幕底盘",
  version: "2.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT",
  trustLevel: "builtin",
  renderer: "builtin:canvas",
  designSummary:
    "专为外部主题包设计的纯净弹幕底盘，完全由主题包的样式变量、装饰图层与结构钩子驱动。",
  architectureHighlights: [
    "无内置皮肤纹理，支持自定义外框、九宫格边框与多层装饰图",
    "支持各档观众身份标签与礼物、醒目留言、大航海、盲盒、红包独立样式",
    "支持主题包自定义气泡角饰、总督徽章与事件图标",
  ],
  assets: {},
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
