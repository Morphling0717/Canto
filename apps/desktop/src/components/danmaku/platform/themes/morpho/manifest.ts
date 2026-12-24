import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const morphoManifest: ThemeManifest = {
  id: "morpho",
  name: "Morpho · 星蝶浮光",
  subtitle: "空灵星蝶圣殿 · 可选尖拱/纯无框与非矩形星盘庆典",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Studio",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:morpho",
  designSummary:
    "与 Nocturne 组件树、构图和事件表达完全独立：支持尖拱圣殿与纯无框漂浮星空双变体；刻意省略 Avatar；支持铺满/自适应/自定义占宽细线浮标配破框珠光蓝闪蝶；SC 表达为竖向棱镜光柱魔卡；上舰为非矩形同心旋转星盘徽章；红包为月夜星灯挂坠。",
  architectureHighlights: [
    "独立 React 组件树 MorphoRenderer（与 Nocturne 零共享布局/事件组件）",
    "主题自有双变体：ogee_arch（欧式尖拱星框）与 open_sky（100% 纯无框漂浮）",
    "刻意省略 Avatar（supportedSettings.avatarToggle = false，控制台自动防死开关）",
    "上舰表达为非矩形居中同心旋转星盘徽章（总督含 conic-gradient 光芒射线）",
    "SC 表达为竖向星光棱柱魔卡 + 红包配独立精绘透明 moon-lantern.png 挂坠",
  ],
  assets: {
    frames: [
      "./danmaku-assets/morpho/ogee-arch-frame.svg",
      "./danmaku-assets/morpho/moon-pearl-garland.svg",
    ],
    ornaments: [
      "./danmaku-assets/morpho/morpho-butterfly-hero.png",
      "./danmaku-assets/morpho/morpho-butterfly-mini.png",
      "./danmaku-assets/morpho/moon-lantern.png",
      "./danmaku-assets/morpho/starlight-crescent.svg",
    ],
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
    avatarToggle: false,
    medalToggle: true,
    timestampToggle: true,
    bubbleWidth: true,
    messageAlign: true,
    stageHeader: true,
  },
  variants: [
    {
      id: "ogee_arch",
      label: "尖拱彩窗圣殿",
      description: "欧式尖拱星轨轮廓 + 栖息珠光蓝闪蝶 + 底部垂坠弦月星珠链",
      hasVisibleFrame: true,
    },
    {
      id: "open_sky",
      label: "纯无框漂浮星空",
      description: "完全移除整体外框与底板，纯空灵星蝶细线浮标与星盘直接漂浮于直播画面",
      hasVisibleFrame: false,
    },
  ],
};
