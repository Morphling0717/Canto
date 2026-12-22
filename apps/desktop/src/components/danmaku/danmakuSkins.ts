import type { ActiveSuperChat, ChatFeedItem, DanmakuSkinId } from "../../types";

export interface DanmakuSkinMeta {
  id: DanmakuSkinId;
  code: string;
  name: string;
  badge: string;
  desc: string;
  accent: string;
}

export const DANMAKU_SKINS: readonly DanmakuSkinMeta[] = [
  {
    id: "theater",
    code: "DM-01",
    name: "剧场黑金",
    badge: "歌匣默认",
    desc: "歌匣 Nocturne 曜石玻璃卡 + 暖金描边与高对比礼金条，百搭歌回与暗色舞台",
    accent: "#f5b95f",
  },
  {
    id: "bubble",
    code: "DM-02",
    name: "气泡对话",
    badge: "游戏百搭",
    desc: "圆润悬浮聊天气泡 + 轻柔投影，不遮挡游戏与 MV 画面，层次清晰轻盈",
    accent: "#38bdf8",
  },
  {
    id: "minimal",
    code: "DM-03",
    name: "极简透明",
    badge: "零底框",
    desc: "无卡片底板纯透明排版 + 锐利暗色描边字，在极亮与极暗背景上都清晰可读",
    accent: "#e2e8f0",
  },
  {
    id: "vtuber_pastel",
    code: "DM-04",
    name: "二次元奶油",
    badge: "VTuber",
    desc: "柔粉象牙玻璃丝带 + 淡紫/樱花舰长徽章，贴合二次元皮套与可爱歌回风格",
    accent: "#f472b6",
  },
  {
    id: "compact_ticker",
    code: "DM-05",
    name: "紧凑滚屏",
    badge: "高频大房",
    desc: "单行高密度流式弹幕带 + 左侧礼金语义色条，同屏容纳双倍消息不拥挤",
    accent: "#34d399",
  },
] as const;

export function normalizeDanmakuSkin(raw?: string | null): DanmakuSkinId {
  switch (raw) {
    case "bubble":
    case "minimal":
    case "vtuber_pastel":
    case "compact_ticker":
      return raw;
    default:
      return "theater";
  }
}

const DEMO_BASE_TS = 1766400000000;

/**
 * Curated, privacy-safe synthetic demo chat stream for Darkroom `07 弹幕姬` skin auditioning
 * and `06 全包舞台` layout previews when no live room messages have arrived yet.
 */
export const DEMO_DANMAKU_ITEMS: ChatFeedItem[] = [
  {
    kind: "danmaku",
    id: "demo-dm-1",
    seq: 1,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 1000,
    user: {
      uid: "10001",
      name: "星夜听歌人",
      is_admin: false,
      is_anchor: false,
      guard_level: 3,
      medal: { name: "萤火牌", level: 16, is_lighted: true },
    },
    text: "主播这首升了两个 Key 之后高音好清亮！！太好听了",
    emots: [],
    is_lottery_danmaku: false,
  },
  {
    kind: "danmaku",
    id: "demo-dm-2",
    seq: 2,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 3500,
    user: {
      uid: "10002",
      name: "晚风微凉",
      is_admin: true,
      is_anchor: false,
      guard_level: 0,
      medal: { name: "萤火牌", level: 11, is_lighted: true },
    },
    text: "已经帮大家记在歌单里啦，下一首马上接上~",
    emots: [],
    reply_uname: "星夜听歌人",
    is_lottery_danmaku: false,
  },
  {
    kind: "gift",
    id: "demo-gift-free",
    seq: 3,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 5000,
    user: { uid: "10003", name: "路过打call", is_admin: false, is_anchor: false, guard_level: 0 },
    gift_id: 1,
    gift_name: "辣条",
    num: 10,
    action: "投喂",
    is_combo_settled: false,
    money: {
      confirmed_spend_milli_cny: null,
      estimated_spend_milli_cny: null,
      listed_value_milli_cny: null,
      free_coin: 1000,
      currency_status: "free",
      confidence: "verified",
    },
  },
  {
    kind: "gift",
    id: "demo-gift-blindbox",
    seq: 4,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 7000,
    user: {
      uid: "10004",
      name: "手气测试员",
      is_admin: false,
      is_anchor: false,
      guard_level: 2,
      medal: { name: "萤火牌", level: 21, is_lighted: true },
    },
    gift_id: 32251,
    gift_name: "璀璨星钻",
    num: 1,
    action: "投喂",
    is_combo_settled: true,
    money: {
      confirmed_spend_milli_cny: 15000,
      estimated_spend_milli_cny: null,
      listed_value_milli_cny: 28000,
      free_coin: 0,
      currency_status: "paid",
      confidence: "verified",
    },
    blind_gift: {
      config_id: 1001,
      original_gift_id: 32250,
      original_gift_name: "心动盲盒",
      gift_action: "爆出",
      cost_milli_cny: 15000,
      unboxed_value_milli_cny: 28000,
      net_profit_milli_cny: 13000,
    },
  },
  {
    kind: "super_chat",
    id: "demo-sc-1",
    seq: 5,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 9500,
    sc_id: 990001,
    user: {
      uid: "10005",
      name: "深夜点歌老板",
      is_admin: false,
      is_anchor: false,
      guard_level: 1,
      medal: { name: "萤火牌", level: 26, is_lighted: true },
    },
    message: "辛苦啦主播！喝口温水润润嗓子，想听一首《夜曲》送给直播间的大家~",
    price_cny: 50,
    duration_secs: 120,
    start_time_ms: Date.now(),
    end_time_ms: Date.now() + 120_000,
    bg_color: "#EDF5FF",
    bg_bottom_color: "#2A60B2",
    money: {
      confirmed_spend_milli_cny: 50000,
      estimated_spend_milli_cny: null,
      listed_value_milli_cny: null,
      free_coin: 0,
      currency_status: "paid",
      confidence: "verified",
    },
  },
  {
    kind: "guard",
    id: "demo-guard-1",
    seq: 6,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 11500,
    user: { uid: "10006", name: "新晋提督", is_admin: false, is_anchor: false, guard_level: 3 },
    guard_level: 3,
    gift_name: "舰长",
    num: 1,
    unit: "月",
    toast_msg: "新晋提督 在直播间开通了 1 个月舰长",
    is_toast_authoritative: true,
    money: {
      confirmed_spend_milli_cny: 138000,
      estimated_spend_milli_cny: null,
      listed_value_milli_cny: null,
      free_coin: 0,
      currency_status: "paid",
      confidence: "verified",
    },
  },
  {
    kind: "red_pocket",
    id: "demo-rp-1",
    seq: 7,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 13000,
    lot_id: 778899,
    user: { uid: "10007", name: "气氛组组长", is_admin: false, is_anchor: false, guard_level: 0 },
    gift_name: "电池红包",
    num: 10,
    duration_secs: 180,
    phase: "start",
    money: {
      confirmed_spend_milli_cny: null,
      estimated_spend_milli_cny: 50000,
      listed_value_milli_cny: null,
      free_coin: 0,
      currency_status: "paid",
      confidence: "estimated",
    },
  },
  {
    kind: "danmaku",
    id: "demo-dm-3",
    seq: 8,
    room_id: 0,
    timestamp_ms: DEMO_BASE_TS + 15000,
    user: {
      uid: "10008",
      name: "茶白团子",
      is_admin: false,
      is_anchor: false,
      guard_level: 0,
      medal: { name: "萤火牌", level: 9, is_lighted: true },
    },
    text: "88888888 这段副歌的转音绝了！鸡皮疙瘩起来了",
    emots: [],
    is_lottery_danmaku: false,
  },
];

export function buildDemoActiveSuperChats(): ActiveSuperChat[] {
  const now = Date.now();
  return [
    {
      sc_id: 990001,
      item_id: "demo-sc-1",
      room_id: 0,
      user: {
        uid: "10005",
        name: "深夜点歌老板",
        is_admin: false,
        is_anchor: false,
        guard_level: 1,
      },
      message: "辛苦啦主播！喝口温水润润嗓子，想听一首《夜曲》送给直播间的大家~",
      price_cny: 50,
      duration_secs: 120,
      money: {
        confirmed_spend_milli_cny: 50000,
        estimated_spend_milli_cny: null,
        listed_value_milli_cny: null,
        free_coin: 0,
        currency_status: "paid",
        confidence: "verified",
      },
      bg_color: "#EDF5FF",
      bg_bottom_color: "#2A60B2",
      start_time_ms: now,
      end_time_ms: now + 120_000,
    },
  ];
}
