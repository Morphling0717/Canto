import { useSyncExternalStore } from "react";
import {
  resolveDanmakuConfig,
  type ChatFeedEvent,
  type ChatFeedItem,
  type ChatSessionStats,
  type DanmakuAssistantConfig,
} from "../../types";
import { formatMilliCny, formatMonetaryTag } from "./formatMoney";

/** Hard V3.1 Phase 3 queue bound: max 5 pending utterances so chat bursts never pile up. */
export const MAX_TTS_QUEUE = 5;

export type TtsPriority = 1 | 2 | 3;

export interface TtsVoiceDescriptor {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  default?: boolean;
}

export type TtsVoiceAvailability =
  | "ready"
  | "no_chinese_voice"
  | "no_local_voices"
  | "unsupported";

export interface TtsQueueEntry {
  id: string;
  text: string;
  priority: TtsPriority;
  kind: "danmaku" | "gift" | "super_chat" | "guard" | "red_pocket" | "test";
  enqueuedAt: number;
}

export interface DanmakuTtsSnapshot {
  supported: boolean;
  availability: TtsVoiceAvailability;
  availabilityDetail: string;
  localVoices: TtsVoiceDescriptor[];
  activeVoice: TtsVoiceDescriptor | null;
  enabled: boolean;
  sessionMuted: boolean;
  speaking: TtsQueueEntry | null;
  queue: TtsQueueEntry[];
  spokenCount: number;
  droppedCount: number;
  lastError: string | null;
}

/**
 * T15 STRICT OFFLINE FILTER:
 * Return ONLY OS-local offline voices (`localService === true`).
 * Online/cloud Natural voices (`localService === false`) are explicitly excluded so TTS never
 * stalls, fails silently, or leaks viewer chat to external servers when offline!
 */
export function filterLocalVoices<T extends TtsVoiceDescriptor>(voices: readonly T[]): T[] {
  return voices.filter((v) => v && v.localService === true);
}

export function isChineseLang(lang: string | undefined | null): boolean {
  const norm = (lang || "").trim().toLowerCase().replace(/_/g, "-");
  return norm === "zh" || norm.startsWith("zh-") || norm.includes("chinese");
}

function scoreLocalChineseVoice(v: TtsVoiceDescriptor): number {
  const normLang = (v.lang || "").trim().toLowerCase().replace(/_/g, "-");
  const normName = (v.name || "").toLowerCase();
  let score = 0;
  if (normLang === "zh-cn" || normLang === "zh-hans-cn") score += 100;
  else if (normLang.startsWith("zh-tw") || normLang.startsWith("zh-hk") || normLang.startsWith("zh-hant"))
    score += 75;
  else if (isChineseLang(normLang)) score += 60;
  if (normName.includes("huihui") || normName.includes("yaoyao") || normName.includes("kangkang")) {
    score += 20;
  }
  if (v.default) score += 5;
  return score;
}

/**
 * Pick the best strictly-local offline voice (T15):
 * 1. If `preferredUri` matches an installed `localService === true` voice, use it.
 * 2. Otherwise pick the highest-ranked local Chinese (`zh-CN` > `zh-*`) voice.
 * 3. NEVER fall back to an online (`localService === false`) voice.
 *    If no local Chinese voice exists, return `null` with `availability: "no_chinese_voice"`
 *    so the UI shows a clear offline degradation guide.
 */
export function resolveOfflineVoice<T extends TtsVoiceDescriptor>(
  allVoices: readonly T[],
  preferredUri: string,
  speechSupported = true,
): {
  availability: TtsVoiceAvailability;
  availabilityDetail: string;
  localVoices: T[];
  selected: T | null;
} {
  if (!speechSupported) {
    return {
      availability: "unsupported",
      availabilityDetail: "当前运行环境不支持系统原生语音合成（Web Speech API 不可用）。",
      localVoices: [],
      selected: null,
    };
  }

  const localVoices = filterLocalVoices(allVoices).sort((a, b) => {
    const sa = scoreLocalChineseVoice(a);
    const sb = scoreLocalChineseVoice(b);
    if (sb !== sa) return sb - sa;
    return a.name.localeCompare(b.name);
  });

  if (localVoices.length === 0) {
    return {
      availability: "no_local_voices",
      availabilityDetail:
        "未检测到任何本机离线系统语音包（已自动屏蔽云端在线音色以确保断网可用）。请在 Windows 设置 → 时间和语言 → 语音 中安装离线语音。",
      localVoices: [],
      selected: null,
    };
  }

  const trimmedPref = (preferredUri || "").trim();
  if (trimmedPref) {
    const exact = localVoices.find(
      (v) => v.voiceURI === trimmedPref || v.name === trimmedPref,
    );
    if (exact) {
      return {
        availability: "ready",
        availabilityDetail: `已就绪 · 本机离线音色「${exact.name}」(${exact.lang})`,
        localVoices,
        selected: exact,
      };
    }
  }

  const chineseLocal = localVoices.find((v) => isChineseLang(v.lang));
  if (!chineseLocal) {
    return {
      availability: "no_chinese_voice",
      availabilityDetail:
        "检测到本机离线英文语音，但未安装离线中文语音包（已禁用云端音色）。请在 Windows 设置 → 时间和语言 → 语音 中添加「中文(简体)」离线语音，或手动从下方选择一个本机音色。",
      localVoices,
      selected: null,
    };
  }

  return {
    availability: "ready",
    availabilityDetail: `已就绪 · 本机离线音色「${chineseLocal.name}」(${chineseLocal.lang})`,
    localVoices,
    selected: chineseLocal,
  };
}

/**
 * Pure deterministic bounded priority queue (`cap = 5`).
 * - Priority 3: SuperChat / Guard (always dequeued first, never evicted by normal chat!)
 * - Priority 2: Paid Gift / Blind Box / Red Pocket
 * - Priority 1: Normal Danmaku
 */
export class DanmakuTtsQueue {
  private items: TtsQueueEntry[] = [];
  readonly maxSize: number;

  constructor(maxSize = MAX_TTS_QUEUE) {
    this.maxSize = Math.max(1, maxSize);
  }

  enqueue(entry: TtsQueueEntry): { accepted: boolean; evicted?: TtsQueueEntry } {
    let evicted: TtsQueueEntry | undefined;
    if (this.items.length >= this.maxSize) {
      // Find oldest lowest-priority item that has priority <= incoming priority
      let victimIdx = -1;
      let victimPriority = Infinity;
      for (let i = 0; i < this.items.length; i += 1) {
        const cur = this.items[i];
        if (cur.priority <= entry.priority && cur.priority < victimPriority) {
          victimPriority = cur.priority;
          victimIdx = i;
        }
      }
      if (victimIdx < 0) {
        // Queue is full of strictly higher-priority items (e.g. 5 SCs/Guards) -> drop incoming normal chat
        return { accepted: false };
      }
      evicted = this.items.splice(victimIdx, 1)[0];
    }

    // Insert behind existing items of >= priority so FIFO holds within each priority tier
    let insertAt = this.items.length;
    for (let i = 0; i < this.items.length; i += 1) {
      if (this.items[i].priority < entry.priority) {
        insertAt = i;
        break;
      }
    }
    this.items.splice(insertAt, 0, entry);
    return { accepted: true, evicted };
  }

  dequeue(): TtsQueueEntry | undefined {
    return this.items.shift();
  }

  clear(): void {
    this.items = [];
  }

  snapshot(): TtsQueueEntry[] {
    return this.items.slice();
  }

  get length(): number {
    return this.items.length;
  }
}

function sanitizeSpokenText(raw: string, maxChars: number): string {
  const cleaned = (raw || "")
    .replace(/https?:\/\/\S+/gi, "链接")
    .replace(/\[[^\]]{1,16}\]/g, " ")
    .replace(/(.)\1{5,}/gu, "$1$1$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return `${chars.slice(0, maxChars).join("")}…`;
}

/**
 * Convert a live `ChatFeedItem` into a prioritized speech utterance, or `null` if filtered out
 * by TTS config. Strictly uses Rust-precomputed `MonetarySummary` (never recomputes Bilibili units!).
 */
export function formatChatItemForSpeech(
  item: ChatFeedItem,
  rawCfg?: Partial<DanmakuAssistantConfig> | null,
): Omit<TtsQueueEntry, "enqueuedAt"> | null {
  const cfg = resolveDanmakuConfig(rawCfg);
  const maxChars = Math.max(15, Math.min(140, cfg.tts_max_chars));
  const rawName = (item.user?.name || "").trim();
  const safeName = rawName ? sanitizeSpokenText(rawName, 14) : "观众";

  switch (item.kind) {
    case "danmaku": {
      if (!cfg.tts_read_danmaku) return null;
      const body = sanitizeSpokenText(item.text, maxChars);
      if (!body) return null;
      const text = cfg.tts_read_username ? `${safeName}说：${body}` : body;
      return { id: item.id, text, priority: 1, kind: "danmaku" };
    }

    case "super_chat": {
      if (!cfg.tts_read_super_chat) return null;
      const tag = formatMonetaryTag(item.money);
      const body = sanitizeSpokenText(item.message, Math.max(maxChars, 80));
      const pricePart = tag.tone === "paid" || tag.tone === "estimated" ? `${tag.label}` : "";
      const text = body
        ? `醒目留言，${safeName}${pricePart ? `，${pricePart}` : ""}：${body}`
        : `醒目留言，${safeName}${pricePart ? `，${pricePart}` : ""}`;
      return { id: item.id, text, priority: 3, kind: "super_chat" };
    }

    case "guard": {
      if (!cfg.tts_read_guard) return null;
      const countPart = item.num > 1 ? `${item.num}${item.unit || "个月"}` : "";
      const text = `感谢 ${safeName} 开通${countPart}${item.gift_name}`;
      return { id: item.id, text, priority: 3, kind: "guard" };
    }

    case "gift": {
      if (!cfg.tts_read_gifts) return null;
      // Only read paid gifts; ignore free silver gifts & unsettled mid-combo spam packets
      if (item.money.currency_status !== "paid") return null;
      if (item.batch_combo_id && !item.is_combo_settled) return null;
      const spend =
        item.money.confirmed_spend_milli_cny ??
        item.money.estimated_spend_milli_cny ??
        0;
      if (cfg.tts_min_gift_milli_cny > 0 && spend < cfg.tts_min_gift_milli_cny) {
        return null;
      }
      if (item.blind_gift) {
        const boxName = item.blind_gift.original_gift_name || "盲盒";
        const text = `感谢 ${safeName} 开启 ${boxName}，爆出 ${item.gift_name}`;
        return { id: item.id, text, priority: 2, kind: "gift" };
      }
      const numPart = item.num > 1 ? `${item.num}个` : "";
      const text = `感谢 ${safeName} 送出 ${numPart}${item.gift_name}`;
      return { id: item.id, text, priority: 2, kind: "gift" };
    }

    case "red_pocket": {
      if (!cfg.tts_read_gifts) return null;
      if (item.phase !== "new") return null;
      const text = `${safeName} 发起了 ${item.gift_name}`;
      return { id: item.id, text, priority: 2, kind: "red_pocket" };
    }

    default:
      return null;
  }
}

/**
 * Privacy-safe aggregate-only session recap text (V3.1 Phase 3):
 * Contains ONLY aggregate counts and 4-tier spend figures — ZERO viewer names, UIDs, or chat text!
 */
export function formatSessionRecapText(
  stats: ChatSessionStats,
  roomId?: number | null,
): string {
  const lines: string[] = [];
  lines.push(
    roomId ? `【歌匣 · 本场互动小计（房间 ${roomId}）】` : "【歌匣 · 本场互动小计】",
  );
  lines.push(
    `弹幕 ${stats.danmaku_count} 条 · SC ${stats.super_chat_count} 条 · 上舰 ${stats.guard_count} 次 · 红包 ${stats.red_pocket_count} 个`,
  );
  lines.push(
    `付费礼物 ${stats.paid_gift_count} 笔 · 免费礼物 ${stats.free_gift_count} 笔 · 进房 ${stats.enter_count} 人次 · 点赞 ${stats.like_click_count} 次`,
  );
  lines.push(
    `已核验观众实付：${formatMilliCny(stats.confirmed_spend_milli_cny)}（非主播分成收益）`,
  );
  if (stats.estimated_spend_milli_cny > 0) {
    lines.push(
      `未实包核验估算：约 ${formatMilliCny(stats.estimated_spend_milli_cny)}（与实付严格分离）`,
    );
  }
  if (stats.blind_box_net_profit_milli_cny !== 0) {
    const p = stats.blind_box_net_profit_milli_cny;
    lines.push(
      `盲盒总盈亏：${p > 0 ? `观众净赚 ${formatMilliCny(p)}` : `观众净亏 ${formatMilliCny(Math.abs(p))}`}`,
    );
  }
  if (stats.free_coin_total > 0) {
    lines.push(`免费银瓜子合计：${stats.free_coin_total}（不折算人民币）`);
  }
  if (stats.unknown_currency_gift_count > 0) {
    lines.push(`未知/新币种礼物：${stats.unknown_currency_gift_count} 笔（已安全隔离）`);
  }
  return lines.join("\n");
}

function buildChatWsUrl(serverPort: number): string {
  if (
    typeof window !== "undefined" &&
    window.location.protocol.startsWith("http") &&
    window.location.host &&
    !window.location.host.endsWith("tauri.localhost") &&
    !window.location.host.endsWith("localhost:1420")
  ) {
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${wsProto}//${window.location.host}/ws/chat`;
  }
  return `ws://127.0.0.1:${serverPort || 29580}/ws/chat`;
}

/**
 * Single-owner headless offline TTS runtime controller.
 * - Mounted once by desktop `App.tsx` so no duplicate speech ever occurs across panels/windows.
 * - Connects to `/ws/chat` ONLY while `config.tts_enabled && !sessionMuted`.
 * - Ignores initial `Snapshot` backlog on connect; speaks only fresh live events.
 */
class DanmakuTtsController {
  private queue = new DanmakuTtsQueue(MAX_TTS_QUEUE);
  private listeners = new Set<() => void>();
  private config = resolveDanmakuConfig(null);
  private serverPort = 29580;
  private sessionMuted = false;
  private speaking: TtsQueueEntry | null = null;
  private spokenCount = 0;
  private droppedCount = 0;
  private lastError: string | null = null;

  private rawVoices: SpeechSynthesisVoice[] = [];
  private ws: WebSocket | null = null;
  private retryTimer: number | null = null;
  private watchdogTimer: number | null = null;
  private armedGen = -1;
  private armedSeq = -1;
  private voiceListenerBound = false;
  private snapshotCache: DanmakuTtsSnapshot | null = null;

  constructor() {
    this.bindVoiceListener();
    this.refreshVoices(false);
  }

  private get synth(): SpeechSynthesis | null {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return null;
    }
    return window.speechSynthesis;
  }

  private bindVoiceListener() {
    if (this.voiceListenerBound) return;
    const synth = this.synth;
    if (!synth) return;
    this.voiceListenerBound = true;
    const onChanged = () => this.refreshVoices(true);
    try {
      synth.addEventListener?.("voiceschanged", onChanged);
    } catch {
      synth.onvoiceschanged = onChanged;
    }
    // Chromium / WebView2 often populates voices asynchronously shortly after first access
    if (typeof window !== "undefined") {
      window.setTimeout(() => this.refreshVoices(true), 250);
    }
  }

  refreshVoices(emit = true): void {
    const synth = this.synth;
    if (!synth) {
      this.rawVoices = [];
    } else {
      try {
        this.rawVoices = synth.getVoices() ?? [];
      } catch {
        this.rawVoices = [];
      }
    }
    this.invalidateAndNotify(emit);
  }

  private invalidateAndNotify(emit = true) {
    this.snapshotCache = null;
    if (!emit) return;
    for (const cb of this.listeners) {
      cb();
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): DanmakuTtsSnapshot => {
    if (this.snapshotCache) return this.snapshotCache;
    const supported = this.synth !== null;
    const resolved = resolveOfflineVoice(
      this.rawVoices,
      this.config.tts_voice_uri,
      supported,
    );
    const toDesc = (v: SpeechSynthesisVoice): TtsVoiceDescriptor => ({
      voiceURI: v.voiceURI,
      name: v.name,
      lang: v.lang,
      localService: v.localService,
      default: v.default,
    });
    this.snapshotCache = {
      supported,
      availability: resolved.availability,
      availabilityDetail: resolved.availabilityDetail,
      localVoices: resolved.localVoices.map(toDesc),
      activeVoice: resolved.selected ? toDesc(resolved.selected) : null,
      enabled: this.config.tts_enabled,
      sessionMuted: this.sessionMuted,
      speaking: this.speaking,
      queue: this.queue.snapshot(),
      spokenCount: this.spokenCount,
      droppedCount: this.droppedCount,
      lastError: this.lastError,
    };
    return this.snapshotCache;
  };

  syncConfig(rawCfg: Partial<DanmakuAssistantConfig> | null | undefined, serverPort: number): void {
    const nextCfg = resolveDanmakuConfig(rawCfg);
    const prevEnabled = this.config.tts_enabled;
    const prevPort = this.serverPort;
    this.config = nextCfg;
    this.serverPort = serverPort || 29580;

    if (!nextCfg.tts_enabled) {
      if (prevEnabled || this.ws) {
        this.disconnectWs();
        this.stopAllInternal(false);
      }
    } else if (!this.sessionMuted) {
      if (!this.ws || prevPort !== this.serverPort) {
        this.disconnectWs();
        this.connectWs();
      }
    }

    this.invalidateAndNotify(true);
  }

  setSessionMuted(muted: boolean): void {
    if (this.sessionMuted === muted) return;
    this.sessionMuted = muted;
    if (muted) {
      this.disconnectWs();
      this.stopAllInternal(false);
    } else if (this.config.tts_enabled) {
      this.connectWs();
    }
    this.invalidateAndNotify(true);
  }

  toggleSessionMuted(): boolean {
    this.setSessionMuted(!this.sessionMuted);
    return this.sessionMuted;
  }

  skipCurrent(): boolean {
    const hadActivity = this.speaking !== null || this.queue.length > 0;
    this.clearWatchdog();
    this.speaking = null;
    try {
      this.synth?.cancel();
    } catch {
      // ignore
    }
    this.invalidateAndNotify(true);
    if (this.queue.length > 0 && !this.sessionMuted) {
      window.setTimeout(() => this.pumpNext(), 40);
    }
    return hadActivity;
  }

  stopAll(): void {
    this.stopAllInternal(true);
  }

  private stopAllInternal(emit: boolean): void {
    this.clearWatchdog();
    this.queue.clear();
    this.speaking = null;
    try {
      this.synth?.cancel();
    } catch {
      // ignore
    }
    this.invalidateAndNotify(emit);
  }

  speakTest(sampleText = "歌匣本地离线语音播报测试正常，欢迎来到直播间。"): boolean {
    this.refreshVoices(false);
    const resolved = resolveOfflineVoice(
      this.rawVoices,
      this.config.tts_voice_uri,
      this.synth !== null,
    );
    if (!resolved.selected) {
      this.lastError = resolved.availabilityDetail;
      this.invalidateAndNotify(true);
      return false;
    }
    this.lastError = null;
    this.clearWatchdog();
    this.speaking = null;
    try {
      this.synth?.cancel();
    } catch {
      // ignore
    }
    this.queue.enqueue({
      id: `tts-test-${Date.now()}`,
      text: sampleText,
      priority: 3,
      kind: "test",
      enqueuedAt: Date.now(),
    });
    this.pumpNext(true);
    return true;
  }

  private connectWs(): void {
    if (typeof window === "undefined" || this.ws) return;
    this.armedGen = -1;
    this.armedSeq = -1;
    try {
      const socket = new WebSocket(buildChatWsUrl(this.serverPort));
      this.ws = socket;

      socket.onmessage = (ev) => {
        if (this.ws !== socket || typeof ev.data !== "string") return;
        try {
          const parsed = JSON.parse(ev.data) as ChatFeedEvent;
          this.handleChatEvent(parsed);
        } catch {
          // ignore malformed frame
        }
      };

      socket.onclose = () => {
        if (this.ws !== socket) return;
        this.ws = null;
        if (this.config.tts_enabled && !this.sessionMuted) {
          this.retryTimer = window.setTimeout(() => {
            this.retryTimer = null;
            this.connectWs();
          }, 1800);
        }
      };

      socket.onerror = () => {
        // handled by onclose
      };
    } catch {
      this.ws = null;
    }
  }

  private disconnectWs(): void {
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.ws) {
      const s = this.ws;
      this.ws = null;
      try {
        s.close();
      } catch {
        // ignore
      }
    }
  }

  private handleChatEvent(ev: ChatFeedEvent): void {
    if (!this.config.tts_enabled || this.sessionMuted) return;

    if (ev.type === "snapshot") {
      // Arm cursor at current snapshot head so historical backlog is NEVER spoken aloud!
      this.armedGen = ev.room_generation;
      this.armedSeq = ev.seq;
      return;
    }

    if (ev.type === "cleared") {
      this.stopAllInternal(true);
      this.armedGen = ev.room_generation;
      this.armedSeq = ev.seq;
      return;
    }

    if (ev.type === "config_updated") {
      this.config = resolveDanmakuConfig(ev.config);
      if (!this.config.tts_enabled) {
        this.disconnectWs();
        this.stopAllInternal(true);
      } else {
        this.invalidateAndNotify(true);
      }
      return;
    }

    if (ev.type !== "append" && ev.type !== "upsert") return;

    // Ignore events from older generations or already-seen sequence numbers
    if (this.armedGen >= 0) {
      if (ev.room_generation < this.armedGen) return;
      if (ev.room_generation === this.armedGen && ev.seq <= this.armedSeq) return;
    }
    this.armedGen = ev.room_generation;
    this.armedSeq = ev.seq;

    const speech = formatChatItemForSpeech(ev.item, this.config);
    if (!speech) return;

    const res = this.queue.enqueue({
      ...speech,
      enqueuedAt: Date.now(),
    });
    if (!res.accepted || res.evicted) {
      this.droppedCount += 1;
    }
    this.invalidateAndNotify(true);
    if (!this.speaking) {
      this.pumpNext();
    }
  }

  private clearWatchdog() {
    if (this.watchdogTimer !== null) {
      window.clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private pumpNext(bypassMuteCheck = false): void {
    if (this.speaking) return;
    if (!bypassMuteCheck && (!this.config.tts_enabled || this.sessionMuted)) return;

    const synth = this.synth;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
      this.queue.clear();
      this.lastError = "当前运行环境不支持本地语音播报";
      this.invalidateAndNotify(true);
      return;
    }

    const next = this.queue.dequeue();
    if (!next) {
      this.invalidateAndNotify(true);
      return;
    }

    const resolved = resolveOfflineVoice(
      this.rawVoices,
      this.config.tts_voice_uri,
      true,
    );
    if (!resolved.selected) {
      this.queue.clear();
      this.lastError = resolved.availabilityDetail;
      this.invalidateAndNotify(true);
      return;
    }

    this.speaking = next;
    this.lastError = null;
    this.invalidateAndNotify(true);

    const utter = new SpeechSynthesisUtterance(next.text);
    utter.voice = resolved.selected;
    utter.lang = resolved.selected.lang || "zh-CN";
    utter.rate = Math.max(0.6, Math.min(1.8, this.config.tts_rate));
    utter.volume = Math.max(0.0, Math.min(1.0, this.config.tts_volume));

    let finished = false;
    const finish = (counted: boolean, errMsg?: string) => {
      if (finished) return;
      finished = true;
      this.clearWatchdog();
      if (this.speaking?.id === next.id) {
        this.speaking = null;
      }
      if (counted) {
        this.spokenCount += 1;
      }
      if (errMsg) {
        this.lastError = errMsg;
      }
      this.invalidateAndNotify(true);
      if (this.queue.length > 0 && (bypassMuteCheck || (this.config.tts_enabled && !this.sessionMuted))) {
        window.setTimeout(() => this.pumpNext(false), 60);
      }
    };

    utter.onend = () => finish(true);
    utter.onerror = (ev) => {
      const code = (ev as SpeechSynthesisErrorEvent).error || "unknown";
      if (code === "interrupted" || code === "canceled") {
        finish(false);
      } else {
        finish(false, `本机语音播报异常（${code}），已跳过该条`);
      }
    };

    const maxWaitMs = Math.max(9000, Math.min(28000, next.text.length * 420 + 4500));
    this.watchdogTimer = window.setTimeout(() => {
      try {
        synth.cancel();
      } catch {
        // ignore
      }
      finish(false);
    }, maxWaitMs);

    try {
      synth.speak(utter);
    } catch {
      finish(false, "无法启动系统离线语音合成");
    }
  }
}

export const danmakuTtsController = new DanmakuTtsController();

export function useDanmakuTtsSnapshot(): DanmakuTtsSnapshot {
  return useSyncExternalStore(
    danmakuTtsController.subscribe,
    danmakuTtsController.getSnapshot,
    danmakuTtsController.getSnapshot,
  );
}
