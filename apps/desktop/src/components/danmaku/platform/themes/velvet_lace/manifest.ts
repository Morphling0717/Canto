import type { ThemeManifest } from "../../themeContract";

export const velvetLaceManifest: ThemeManifest = {
  id: "velvet_lace",
  name: "Velvet Lace · 绒缎蕾丝",
  subtitle: "酒红绒缎缝线外框、浮雕玫瑰胸针、奶油扇贝蕾丝 SC 与刺绣香囊红包",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Canto Original)",
  trustLevel: "builtin",
  renderer: "builtin:velvet_lace",
  designSummary:
    "酒红绒缎缝线奶油画框与纯无框丝语双变体、悬浮暗缝胶囊名牌、总督瓷白真丝扇贝花边卡、奶油扇贝蕾丝蝴蝶结 SC、旋转花边纸盘+浮雕玫瑰胸针上舰、丝带盲盒以及刺绣绯红香囊红包。",
  architectureHighlights: [
    "独立 React 组件树 VelvetLaceRenderer（支持奶油蕾丝画框 lace_atelier 与纯无框 ribbon_whisper）",
    "混合美术资产：3 件 2× 去溢色透明 PNG 插画（珍珠丝带结/酒红玫瑰胸针/刺绣香囊）+ 3 件精密矢量 SVG（暗缝画框/扇贝花边/旋转蕾丝纸盘）",
    "SC 采用扇贝蕾丝裙摆横幅 + 破框珍珠奶油蝴蝶结，总督弹幕采用瓷白真丝反色扇贝下摆卡",
    "盲盒配备 2× 清晰「花·标价·赚」丝带三联明细条，底部配备缝线缎带实时活跃栏",
    "支持气泡铺满/自适应/自定义占宽、左中右对齐，以及 0%~100% 外框/底板独立透明调节",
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
      label: "奶油蕾丝缝线画框",
      description: "奶油丝带圆角外框 + 虚线暗缝 + 底部缎带活动条与珍珠蝴蝶结",
    },
    {
      id: "ribbon_whisper",
      label: "纯无框绒缎丝语",
      description: "完全移除外框与底板，仅保留缝线胶囊名牌与蕾丝事件卡自由悬浮",
    },
  ],
};
