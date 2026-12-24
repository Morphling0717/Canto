import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const nocturneManifest: ThemeManifest = {
  id: "nocturne",
  name: "Nocturne · 夜曲乐章",
  subtitle: "暗黑歌剧丝绒剧院 · 雕框翼冠与蜡封手札舞台",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Studio",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:nocturne",
  designSummary:
    "完整歌剧雕花舞台外框、破框暗金翼冠、四角暗铁卷草雕花、左穿胶囊名牌八角铭牌、总督冰白乐谱反色卡，以及蜡封信件 SC / 皇家包厢上舰 / 红绒帷幕盲盒 / 绯红火漆票券红包。",
  architectureHighlights: [
    "独立 React 组件树 NocturneRenderer（零共享 Card/Bubble 模板）",
    "混合美术资产：4 件去溢色无损透明 PNG 核心插画 + 2 件矢量 SVG 乐谱/徽章",
    "SC 表达为火漆蜡封歌剧信件（wax-seal.png 破框压印）",
    "总督弹幕极性反转为冰白羊皮乐谱卡 + 深墨鎏金徽章",
    "支持气泡铺满/自适应/自定义占宽与左中右对齐，完整保留正交复合身份",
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
