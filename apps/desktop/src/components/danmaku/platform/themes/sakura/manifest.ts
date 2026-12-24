import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const sakuraManifest: ThemeManifest = {
  id: "sakura",
  name: "Sakura · 宣纸花笺",
  subtitle: "工笔垂樱卷轴画框、朱砂方印笺条、洒金御笺总督卡与月窗折扇上舰",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:sakura",
  designSummary:
    "传统朱漆鎏金画卷外框与无框落英流双变体、破框工笔垂樱枝、朱砂印章宣纸笺条、总督洒金象牙宣纸御笺、织锦卷轴 SC、月洞花窗+描金折扇上舰、莳绘漆盒盲盒及垂坠宫灯香囊红包。",
  architectureHighlights: [
    "独立 React 组件树 SakuraRenderer（支持古卷宣纸花窗框 ink_scroll 与无框落英墨韵流 floating_petal）",
    "混合美术资产：3 件 2× 去溢色透明 PNG 核心插画（工笔垂樱枝/描金樱花折扇/朱红宫灯挂坠）+ 3 件国风矢量 SVG（回纹卷轴框/月洞花窗/祥云洒金纹）",
    "SC 采用左右卷轴木轴织锦横幅 + 祥云洒金纹，总督弹幕极性反转为洒金象牙宣纸御笺 + 墨韵重彩",
    "盲盒配备 2× 清晰「花·标价·赚」青瓷漆印三联条，原生联动 2.5D 旋落樱瓣粒子（sakura_petals）",
    "支持气泡铺满/自适应/自定义占宽、左中右对齐，以及 0%~100% 外框/底板独立透明调节",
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
      label: "古卷宣纸花窗框",
      description: "朱漆鎏金画卷外框 + 回纹角饰 + 破框工笔垂樱枝与底部朱砂卷轴条",
    },
    {
      id: "floating_petal",
      label: "无框落英墨韵流",
      description: "完全移除画卷外框与底板，仅保留朱印花笺与织锦事件卡轻盈悬浮",
    },
  ],
};
