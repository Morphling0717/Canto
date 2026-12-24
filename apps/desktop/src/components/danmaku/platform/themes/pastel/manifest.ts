import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const pastelManifest: ThemeManifest = {
  id: "pastel",
  name: "Pastel · 云朵茶会",
  subtitle: "珍珠樱奶糖珠画框、羽翼糖霜铃铛、釉瓷茶壶盲盒与波浪蕾丝邀请卡",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:pastel",
  designSummary:
    "甜系浅色云朵下午茶舞台（支持云朵茶会全框 cloud_teaparty 与无框糖霜泡浮流 sugar_float 双变体），搭配草莓奶霜与浅空蓝双层蕾丝蝴蝶结、羽翼珍珠糖霜铃铛、釉瓷茶壶马卡龙插画与高对比深梅紫文字。",
  architectureHighlights: [
    "独立 React 组件树 PastelRenderer（cloud_teaparty 珍珠樱奶外框 + sugar_float 无框气泡流双变体）",
    "3 件 2× 去溢色透明 PNG 原创插画（羽翼糖霜铃铛 / 草莓蓝双层蕾丝蝴蝶结 / 釉瓷茶壶马卡龙）+ 2 件原创矢量 SVG（糖珠云框 / 波浪蕾丝底缘）",
    "SC 采用茶会波浪蕾丝请柬，大航海展示轻浮羽翼铃铛徽章，盲盒配备釉瓷茶壶插画与高对比「花·标价·赚」马卡龙账单条",
    "常驻羽翼铃铛轻浮、缎带微摆与马卡龙气泡上升动效（全 GPU 合成），零省略号零截断",
    "完整支持 0%~100% 空心外框、3 态头像显示、气泡宽与对齐及 13px+ 独立进房/在线胶囊",
  ],
  assets: {
    frames: ["./danmaku-assets/pastel/pastel-cloud-frame.svg"],
    ornaments: [
      "./danmaku-assets/pastel/pastel-ribbon-bow.png",
      "./danmaku-assets/pastel/pastel-sugar-bell.png",
      "./danmaku-assets/pastel/pastel-lace-scallop.svg",
    ],
    badges: ["./danmaku-assets/pastel/pastel-teapot-seal.png"],
    icons: ["./danmaku-assets/pastel/pastel-sugar-bell.png"],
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
      id: "cloud_teaparty",
      label: "云朵茶会全画框",
      description: "珍珠樱奶糖珠画框 + 破框羽翼糖铃铛、双层蕾丝蝴蝶结与底部波浪花边",
    },
    {
      id: "sugar_float",
      label: "无框糖霜气泡流",
      description: "隐藏外框与底板，保留奶霜云朵气泡与蕾丝请柬卡轻盈漂浮",
    },
  ],
};
