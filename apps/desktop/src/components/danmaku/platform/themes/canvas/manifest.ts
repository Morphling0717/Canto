import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const canvasManifest: ThemeManifest = {
  id: "canvas",
  name: "纯净画布底盘",
  subtitle: "零内置纹理残留的 declarative:v2 语义化开放舞台底盘",
  version: "2.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT",
  trustLevel: "builtin",
  renderer: "builtin:canvas",
  designSummary:
    "专为 declarative:v2 外部主题包设计的零预设纯净底盘：100% 由 `--canto-pack-*` CSS 变量、24 层响应式场景图与公共语义化 `data-canto-*` DOM 契约驱动。",
  architectureHighlights: [
    "零内置皮肤纹理残留，支持任意异形几何轮廓、九宫格 border-image 与 @property 流光边",
    "完整暴露 5 档观众身份阶梯（normal..governor）与 6 类独立特殊事件巨作 DOM 钩子",
    "原生对接包内 components 微雕插画槽（气泡角饰 / 总督冠冕 / SC 与盲盒火漆印）",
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
