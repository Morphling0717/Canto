import { AUTHORITATIVE_EVENT_KINDS } from "../../eventContract";
import type { ThemeManifest } from "../../themeContract";

export const playbillManifest: ThemeManifest = {
  id: "playbill",
  name: "Playbill · 鎏金暖笺",
  subtitle: "象牙棉浆歌剧节目单、古金羽毛笔火漆顶徽、撕口票根 SC 与绯红流苏红包",
  version: "1.0.0",
  themeApiVersion: 1,
  author: "Canto Visual Architecture Team",
  license: "MIT (Code & SVG) + AI-Assisted Original Art (Nano Banana + Custom Alpha Matting)",
  trustLevel: "builtin",
  renderer: "builtin:playbill",
  designSummary:
    "浅色暖调歌剧节目单舞台（支持鎏金剧场全框 grand_playbill 与无框暖笺浮条 ivory_margin 双变体），以古铜金巴洛克角花、破框羽毛笔竖琴火漆顶徽、垂坠绯红真丝流苏与深焙浓缩墨色精排文字打造高可读浅色弹幕体验。",
  architectureHighlights: [
    "独立 React 组件树 PlaybillRenderer（grand_playbill 鎏金节目单外框 + ivory_margin 纯净无框暖笺双变体）",
    "3 件 2× 去溢色透明 PNG 原创插画（羽毛笔火漆顶徽 / 绯红剧场流苏 / 巴洛克金角花）+ 2 件原创结构 SVG（鎏金双线框 / 月桂花环）",
    "SC 采用经典剧场撕口票根（Box-Office Perforated Ticket）结构，总督弹幕极性反转为皇家包厢绯红丝绒烫金铭牌",
    "盲盒配备高对比古铜印记「花·标价·赚」三联票条，全组件零省略号、零截断并支持常驻流苏微摆与金箔星芒动效",
    "原生支持 0%~100% 空心外框独立透明、气泡宽度与左中右对齐，以及 13px+ 高对比进房/在线状态胶囊",
  ],
  assets: {
    frames: ["./danmaku-assets/playbill/playbill-gold-frame.svg"],
    ornaments: [
      "./danmaku-assets/playbill/playbill-quill-crest.png",
      "./danmaku-assets/playbill/playbill-gold-corner.png",
      "./danmaku-assets/playbill/playbill-laurel-ring.svg",
    ],
    badges: ["./danmaku-assets/playbill/playbill-quill-crest.png"],
    icons: ["./danmaku-assets/playbill/playbill-tassel-bookmark.png"],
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
      id: "grand_playbill",
      label: "鎏金剧场节目单",
      description: "完整象牙棉浆外框 + 羽毛笔竖琴火漆顶徽 + 四角巴洛克金花与垂坠绯红流苏",
    },
    {
      id: "ivory_margin",
      label: "无框暖笺浮条",
      description: "隐藏节目单外框与底板，保留象牙烫金暖笺条与剧场票根事件卡清爽悬浮",
    },
  ],
};
