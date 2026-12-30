import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Hand,
  Headphones,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import { patchDesktopConfig } from "../../api/configWriter";
import { getActionShortcutLabel } from "../../utils/shortcuts";
import { SPRING_SILK } from "../../motion/springLinear";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "../../motion/useUiMotionStore";
import { derivePosterGradient } from "../../theme/stageTheme";
import {
  DEFAULT_DANMAKU_CONFIG,
  getAutoPlayMode,
  type AudioDeviceInfo,
  type AutoPlayMode,
  type DesktopDanmakuStatus,
  type StageSnapshot,
} from "../../types";
import { CoverImage } from "../CoverImage";
import { useChatFeedStream } from "../danmaku/chatFeedStore";
import { SuperChatTickerBar } from "../danmaku/SuperChatTickerBar";
import { DanmakuFeedList, type DanmakuFilterTab } from "../danmaku/DanmakuFeedList";
import { formatMilliCny } from "../danmaku/formatMoney";
import {
  danmakuTtsController,
  formatSessionRecapText,
  useDanmakuTtsSnapshot,
} from "../danmaku/danmakuTts";

type RackChannelId = "teletype" | "injector" | "reel" | "patchbay";

interface BroadcastRackDrawerProps {
  open: boolean;
  snapshot: StageSnapshot;
  onClose: () => void;
  desktopDanmaku?: DesktopDanmakuStatus;
  inTauri?: boolean;
  onToggleDesktopDanmaku?: () => void;
  onToggleDanmakuClickThrough?: () => void;
  onOpenDanmakuRules?: () => void;
}

const MATRIX_KEYS = [
  { code: "K1", label: "点歌 夜曲", cmd: "点歌 夜曲" },
  { code: "K2", label: "点专辑 叶惠美", cmd: "点专辑 叶惠美" },
  { code: "K3", label: "点B歌 晴天", cmd: "点B歌 晴天" },
  { code: "K4", label: "点伴奏 晴天", cmd: "点伴奏 晴天" },
  { code: "K5", label: "点视频 BV", cmd: "点视频 BV1GJ411x7h7" },
  { code: "K6", label: "撤回点歌", cmd: "撤回点歌" },
  { code: "K7", label: "切歌", cmd: "切歌" },
  { code: "K8", label: "优先度 舰长", cmd: "优先度 舰长" },
];

const CHAT_DRILL_KEYS: Array<{ kind: string; code: string; label: string }> = [
  { kind: "danmaku", code: "D1", label: "普通弹幕" },
  { kind: "emots", code: "D2", label: "带表情" },
  { kind: "sticker", code: "D3", label: "大贴纸" },
  { kind: "reply", code: "D4", label: "@回复" },
  { kind: "gift_gold", code: "G1", label: "付费礼物" },
  { kind: "gift_silver", code: "G2", label: "免费礼物" },
  { kind: "blind_box", code: "G3", label: "盲盒" },
  { kind: "combo", code: "G4", label: "连击礼物" },
  { kind: "super_chat", code: "S1", label: "SC 醒目留言" },
  { kind: "guard", code: "S2", label: "开通舰长" },
  { kind: "red_pocket", code: "S3", label: "红包" },
  { kind: "burst", code: "S4", label: "连续 12 条" },
];

/**
 * Right-edge Sidebar Drawer (`Ctrl+D`):
 * - 4 tabs: 弹幕 / 测试 / 历史 / 音频
 */
export const BroadcastRackDrawer: React.FC<BroadcastRackDrawerProps> = ({
  open,
  snapshot,
  onClose,
  desktopDanmaku,
  inTauri = false,
  onToggleDesktopDanmaku,
  onToggleDanmakuClickThrough,
  onOpenDanmakuRules,
}) => {
  const [channel, setChannel] = useState<RackChannelId>("teletype");
  const [chatFilter, setChatFilter] = useState<DanmakuFilterTab>("all");
  const [recapOpen, setRecapOpen] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const ttsSnap = useDanmakuTtsSnapshot();
  const [mockUser, setMockUser] = useState("歌匣测试观众");
  const [mockRole, setMockRole] = useState<
    "normal" | "medal" | "captain" | "admiral" | "governor" | "admin" | "anchor" | "developer" | "sc"
  >("normal");
  const [mockScPrice, setMockScPrice] = useState("50");
  const [mockText, setMockText] = useState("点歌 夜曲");
  const [audioDevices, setAudioDevices] = useState<AudioDeviceInfo[]>([]);
  const [newPlName, setNewPlName] = useState("");

  const { state: chatFeed, wsStatus: chatWsStatus } = useChatFeedStream(
    open && channel === "teletype",
    snapshot.config.server_port,
  );

  const panelRef = useRef<HTMLDivElement | null>(null);
  const motionLevel = useUiMotionStore(resolveEffectiveMotionLevel);

  const loadDevices = async () => {
    try {
      const list = await fireflyApi.listAudioDevices();
      setAudioDevices(list);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (open) loadDevices();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useLayoutEffect(() => {
    if (!open) return;
    const el = panelRef.current;
    if (!el || motionLevel === "off") return;
    el.animate(
      [
        { opacity: 0.3, transform: "translate3d(104%, 0, 0)" },
        { opacity: 1, transform: "translate3d(0, 0, 0)" },
      ],
      {
        duration: motionLevel === "reduced" ? 160 : Math.min(440, SPRING_SILK.durationMs),
        easing: motionLevel === "reduced" ? "ease-out" : SPRING_SILK.easing,
      },
    );
  }, [open, motionLevel]);

  if (!open) return null;

  const channels: Array<{
    id: RackChannelId;
    short: string;
    title: string;
    readout: string;
  }> = [
    {
      id: "teletype",
      short: "弹幕",
      title: "实时弹幕",
      readout: `${chatFeed.items.length || snapshot.recent_danmaku.length} 条`,
    },
    {
      id: "injector",
      short: "测试",
      title: "点歌与弹幕测试",
      readout: "",
    },
    {
      id: "reel",
      short: "历史",
      title: "播放历史",
      readout: `${snapshot.history.length} 首`,
    },
    {
      id: "patchbay",
      short: "音频",
      title: "音频与播放设置",
      readout: "",
    },
  ];

  const activeCh = channels.find((c) => c.id === channel) ?? channels[0];

  const sendMock = async (textOverride?: string, forceScPrice?: number | null) => {
    const text = (textOverride ?? mockText).trim();
    if (!text) return;
    const scPrice =
      forceScPrice !== undefined
        ? forceScPrice
        : mockRole === "sc"
        ? Math.max(1, Number(mockScPrice) || 30)
        : null;
    const isAnchor = mockRole === "anchor";
    const isAdmin = mockRole === "admin" || isAnchor;
    const guardLevel =
      mockRole === "governor"
        ? 1
        : mockRole === "admiral"
        ? 2
        : mockRole === "captain"
        ? 3
        : 0;
    const uid = mockRole === "developer" ? "8628183" : undefined;
    const medalName =
      mockRole === "medal"
        ? snapshot.config.diange.medal_name.trim() || "粉丝团"
        : undefined;
    const medalLevel =
      mockRole === "medal"
        ? Math.max(1, snapshot.config.diange.medal_min_level || 12)
        : undefined;
    await fireflyApi.injectMockDanmaku(
      mockUser || "测试观众",
      isAdmin,
      guardLevel,
      text,
      scPrice,
      {
        uid,
        isAnchor,
        medalName,
        medalLevel,
        medalLighted: mockRole === "medal" ? true : undefined,
      },
    );
  };

  const scMin = Math.max(0, snapshot.config.diange.sc_min_price_cny ?? 30);
  const scAmt = Math.max(scMin, Number(mockScPrice) || scMin || 50);
  const autoPlayMode: AutoPlayMode = getAutoPlayMode(snapshot.config.diange);
  const cap = snapshot.capture;

  const scRack = getActionShortcutLabel(snapshot.config, "toggle_rack_drawer");

  return (
    <>
      {/* Click-Outside Dismissal Layer (z-[38]: below left spine z-40 & transport z-[57] so controls stay clickable!) */}
      <div
        aria-hidden="true"
        onMouseDown={(e) => {
          if (e.button === 0) onClose();
        }}
        className="fixed inset-0 z-[38] bg-black/[0.08] transition-opacity duration-200"
      />
      <aside
        ref={panelRef}
        aria-label="侧边栏"
        className="fixed bottom-4 right-4 top-12 z-[58] flex max-w-[94vw] items-stretch select-none"
      >
      {/* LEFT-EDGE VERTICAL TAB BANK (4 Tabs) */}
      <div className="flex w-[46px] shrink-0 flex-col justify-between py-2 pr-1">
        <div className="flex flex-col gap-1.5">
          {channels.map((ch) => {
            const active = ch.id === channel;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setChannel(ch.id)}
                title={ch.short}
                style={{
                  backgroundColor: active ? "var(--canto-rack-key-active)" : "var(--canto-rack-key)",
                  borderColor: active ? "var(--canto-accent)" : "var(--canto-rack-key-border)",
                }}
                className={`group relative flex h-[56px] w-full flex-col items-center justify-center gap-2 rounded-l-lg border border-r-0 py-2 transition-all duration-200 ${
                  active
                    ? "-translate-x-0.5 text-[var(--canto-ink)] shadow-[-6px_6px_18px_rgba(0,0,0,0.32)]"
                    : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                }`}
              >
                <span
                  className={`h-[5px] w-[5px] rounded-full transition-all ${
                    active ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                <span className="text-[11px] font-semibold">{ch.short}</span>
              </button>
            );
          })}
        </div>

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          title={`收起侧边栏${scRack ? ` (${scRack})` : ""}`}
          style={{
            backgroundColor: "var(--canto-rack-key)",
            borderColor: "var(--canto-rack-key-border)",
          }}
          className="flex h-10 w-full items-center justify-center rounded-l-lg border border-r-0 text-[var(--canto-ink-secondary)] transition-colors hover:text-[var(--canto-ink)]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* MAIN SIDEBAR PANEL */}
      <div className="canto-rack-chassis flex w-[368px] max-w-[calc(94vw-46px)] flex-col overflow-hidden rounded-xl text-[var(--canto-ink)]">
        {/* Top Header Strip */}
        <div className="shrink-0 p-3 pb-2.5">
          <div className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
            <div className="flex min-w-0 items-center gap-2">
              <span className="canto-led-active h-1.5 w-1.5 shrink-0 rounded-full" />
              <span className="truncate text-xs font-semibold text-[var(--canto-ink)]">
                {activeCh.title}
              </span>
            </div>
            {activeCh.readout && (
              <span className="canto-mono shrink-0 rounded bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--canto-ink-secondary)]">
                {activeCh.readout}
              </span>
            )}
          </div>
        </div>

        {/* ACTIVE RACK CHANNEL BODY */}
        <div
          className={`min-h-0 flex-1 px-3 pb-3 ${
            channel === "teletype" ? "flex flex-col overflow-hidden" : "overflow-y-auto"
          }`}
        >
          {/* CH-01: LIVE `/ws/chat` DANMAKU ASSISTANT FEED */}
          {channel === "teletype" && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)]">
              {/* Top Floating Window & Filter Control Bar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-[var(--canto-hairline)] px-2 py-1.5">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: "all", label: "全部" },
                      { id: "chat", label: "弹幕" },
                      { id: "paid", label: "礼物与SC" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setChatFilter(f.id)}
                      className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        chatFilter === f.id
                          ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                          : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  {inTauri && onToggleDesktopDanmaku && (
                    <button
                      type="button"
                      onClick={onToggleDesktopDanmaku}
                      title="拉出或隐藏独立透明悬浮弹幕窗（Alt+J）"
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        desktopDanmaku?.visible
                          ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                          : "border border-[var(--canto-accent)]/70 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
                      }`}
                    >
                      <ExternalLink className="h-3 w-3" />
                      {desktopDanmaku?.visible ? "悬浮窗已开" : "拉出悬浮窗"}
                    </button>
                  )}
                  {inTauri && desktopDanmaku?.visible && onToggleDanmakuClickThrough && (
                    <button
                      type="button"
                      onClick={onToggleDanmakuClickThrough}
                      title={
                        desktopDanmaku.click_through
                          ? "解锁弹幕窗鼠标穿透（Alt+Shift+J）"
                          : "锁定弹幕窗鼠标穿透（打游戏不误点）"
                      }
                      className={`rounded p-1 transition-colors ${
                        desktopDanmaku.click_through
                          ? "bg-amber-500/25 text-amber-300"
                          : "text-[var(--canto-ink-muted)] hover:bg-[var(--canto-bg-elevated)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {desktopDanmaku.click_through ? (
                        <Lock className="h-3 w-3" />
                      ) : (
                        <Unlock className="h-3 w-3" />
                      )}
                    </button>
                  )}
                  {snapshot.config.danmaku?.tts_enabled && (
                    <>
                      <button
                        type="button"
                        onClick={() => danmakuTtsController.toggleSessionMuted()}
                        title={
                          ttsSnap.sessionMuted
                            ? "恢复本地离线语音播报（Alt+N）"
                            : "一键静音离线语音播报（Alt+N）"
                        }
                        className={`rounded p-1 transition-colors ${
                          ttsSnap.sessionMuted
                            ? "bg-amber-500/20 text-amber-300"
                            : ttsSnap.speaking
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "text-[var(--canto-ink-muted)] hover:bg-[var(--canto-bg-elevated)] hover:text-[var(--canto-ink)]"
                        }`}
                      >
                        {ttsSnap.sessionMuted ? (
                          <VolumeX className="h-3 w-3" />
                        ) : (
                          <Volume2 className="h-3 w-3" />
                        )}
                      </button>
                      {(ttsSnap.speaking || ttsSnap.queue.length > 0) && (
                        <button
                          type="button"
                          onClick={() => danmakuTtsController.skipCurrent()}
                          title="跳过当前朗读（Alt+Shift+N）"
                          className="rounded p-1 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-bg-elevated)] hover:text-[var(--canto-ink)]"
                        >
                          <SkipForward className="h-3 w-3" />
                        </button>
                      )}
                    </>
                  )}
                  {onOpenDanmakuRules && (
                    <button
                      type="button"
                      onClick={onOpenDanmakuRules}
                      title="弹幕与语音设置"
                      className="rounded p-1 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-bg-elevated)] hover:text-[var(--canto-ink)]"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fireflyApi.clearChatFeed().catch(() => {})}
                    title="清空当前弹幕显示"
                    className="rounded p-1 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-bg-elevated)] hover:text-[var(--canto-ink)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Compact Session Stats Strip */}
              <button
                type="button"
                onClick={() => setRecapOpen((v) => !v)}
                title="展开 / 收起本场统计"
                className="flex w-full shrink-0 items-center justify-between border-b border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/60 px-2.5 py-1 text-left font-mono text-[10px] text-[var(--canto-ink-muted)] transition-colors hover:bg-[var(--canto-bg-elevated)]"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      chatWsStatus === "connected" ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  弹幕 {chatFeed.sessionStats.danmaku_count}
                  {chatFeed.roomState.bilibili_online != null &&
                  chatFeed.roomState.douyin_online != null ? (
                    <span>
                      · B站 {chatFeed.roomState.bilibili_online} · 抖音{" "}
                      {chatFeed.roomState.douyin_online}
                    </span>
                  ) : chatFeed.roomState.online_rank_count != null ? (
                    <span>· 在线 {chatFeed.roomState.online_rank_count}</span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  {chatFeed.sessionStats.confirmed_spend_milli_cny > 0 && (
                    <span className="font-semibold text-[var(--canto-accent)]">
                      {formatMilliCny(chatFeed.sessionStats.confirmed_spend_milli_cny)}
                    </span>
                  )}
                  {(chatFeed.sessionStats.douyin_diamonds_total ?? 0) > 0 ? (
                    <span className="text-sky-400">
                      {(chatFeed.sessionStats.douyin_diamonds_total ?? 0).toLocaleString()} 钻
                      {chatFeed.sessionStats.estimated_spend_milli_cny > 0
                        ? ` · 约 ${formatMilliCny(chatFeed.sessionStats.estimated_spend_milli_cny)}`
                        : ""}
                    </span>
                  ) : chatFeed.sessionStats.estimated_spend_milli_cny > 0 ? (
                    <span className="text-sky-400">
                      约 {formatMilliCny(chatFeed.sessionStats.estimated_spend_milli_cny)}
                    </span>
                  ) : null}
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${recapOpen ? "rotate-180" : ""}`}
                  />
                </span>
              </button>

              {/* Expandable Session Stats */}
              {recapOpen && (
                <div className="shrink-0 space-y-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/85 px-2.5 py-2 text-[10.5px]">
                  <div className="text-[10px] font-medium text-[var(--canto-ink-secondary)]">
                    本场统计
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono">
                    <div className="rounded-md border border-[var(--canto-accent)]/25 bg-[var(--canto-accent-soft)]/40 px-2 py-1">
                      <div className="text-[9px] text-[var(--canto-ink-muted)]">付费礼物与 SC</div>
                      <div className="font-bold text-[var(--canto-accent)]">
                        {formatMilliCny(chatFeed.sessionStats.confirmed_spend_milli_cny)}
                      </div>
                    </div>
                    <div className="rounded-md border border-sky-400/20 bg-sky-500/10 px-2 py-1">
                      <div className="text-[9px] text-[var(--canto-ink-muted)]">礼物估算</div>
                      <div className="font-bold text-sky-400">
                        {(chatFeed.sessionStats.douyin_diamonds_total ?? 0) > 0
                          ? `${(chatFeed.sessionStats.douyin_diamonds_total ?? 0).toLocaleString()} 钻 · 约 ${formatMilliCny(chatFeed.sessionStats.estimated_spend_milli_cny)}`
                          : chatFeed.sessionStats.estimated_spend_milli_cny > 0
                            ? `约 ${formatMilliCny(chatFeed.sessionStats.estimated_spend_milli_cny)}`
                            : "¥0"}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[9.5px] text-[var(--canto-ink-muted)]">
                    <span>
                      SC {chatFeed.sessionStats.super_chat_count} · 舰长{" "}
                      {chatFeed.sessionStats.guard_count} · 付费礼物{" "}
                      {chatFeed.sessionStats.paid_gift_count} · 免费礼物{" "}
                      {chatFeed.sessionStats.free_coin_total}
                    </span>
                    {chatFeed.sessionStats.unknown_currency_gift_count > 0 && (
                      <span className="text-amber-400">
                        其他礼物 {chatFeed.sessionStats.unknown_currency_gift_count}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        const txt = formatSessionRecapText(
                          chatFeed.sessionStats,
                          chatFeed.roomState.room_id ?? snapshot.room_id,
                        );
                        navigator.clipboard?.writeText(txt).catch(() => {});
                        setCopyNotice("已复制本场统计");
                        window.setTimeout(() => setCopyNotice(null), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    >
                      <Copy className="h-2.5 w-2.5" />
                      复制统计
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        fireflyApi
                          .resetChatStats()
                          .then(() => {
                            setCopyNotice("已重置本场统计");
                            window.setTimeout(() => setCopyNotice(null), 1800);
                          })
                          .catch(() => {});
                      }}
                      className="inline-flex items-center gap-1 rounded border border-rose-400/25 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-400 hover:bg-rose-500/20"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      重置
                    </button>
                  </div>
                </div>
              )}

              {copyNotice && (
                <div className="shrink-0 bg-emerald-500/15 px-2.5 py-1 text-[10px] text-emerald-300">
                  {copyNotice}
                </div>
              )}

              {/* Pinned Active SuperChat Countdown Bar */}
              <SuperChatTickerBar
                activeSuperChats={chatFeed.activeSuperChats}
                serverPort={snapshot.config.server_port}
                compact
              />

              {/* Live Scrollable Danmaku Feed */}
              <DanmakuFeedList
                items={chatFeed.items}
                latestTicker={chatFeed.latestTicker}
                serverPort={snapshot.config.server_port}
                filter={chatFilter}
                showAvatar={chatFeed.config.show_avatar}
                showMedal={chatFeed.config.show_medal}
                showTimestamp={chatFeed.config.show_timestamp}
                animateEmots={chatFeed.config.animate_bilibili_emots}
                fontScale={0.92}
                variant="rack"
                emptyHint="暂无弹幕"
                onCopyText={(txt) => {
                  navigator.clipboard?.writeText(txt).catch(() => {});
                  setCopyNotice("已复制弹幕内容");
                  window.setTimeout(() => setCopyNotice(null), 1800);
                }}
                onBlockUid={(uid, name) => {
                  void patchDesktopConfig((cfg) => {
                    const prev = cfg.danmaku ?? DEFAULT_DANMAKU_CONFIG;
                    if (prev.blocked_uids.includes(uid)) return cfg;
                    return {
                      ...cfg,
                      danmaku: {
                        ...prev,
                        blocked_uids: [...prev.blocked_uids, uid],
                      },
                    };
                  });
                  setCopyNotice(`已屏蔽 ${name} (UID ${uid})`);
                  window.setTimeout(() => setCopyNotice(null), 2200);
                }}
              />
            </div>
          )}

          {/* TAB 2: TEST COMMANDS & DANMAKU SIMULATOR */}
          {channel === "injector" && (
            <div className="space-y-3">
              {/* Command Test Keypad */}
              <div>
                <div className="mb-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  点歌指令测试
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {MATRIX_KEYS.map((k) => (
                    <button
                      key={k.code}
                      type="button"
                      onClick={() => {
                        setMockText(k.cmd);
                        void sendMock(k.cmd);
                      }}
                      style={{
                        backgroundColor: "var(--canto-rack-key)",
                        borderColor: "var(--canto-rack-key-border)",
                      }}
                      className="flex items-center justify-center rounded-md border px-2 py-2 text-center transition-all hover:border-[var(--canto-accent)] active:translate-y-0.5"
                    >
                      <span className="truncate text-[10.5px] font-medium text-[var(--canto-ink)]">
                        {k.label}
                      </span>
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => void sendMock("点歌 晴天", scAmt)}
                    className="flex items-center justify-center rounded-md border border-[var(--canto-accent)] bg-[var(--canto-accent)] px-2 py-2 text-center text-[var(--canto-text-on-accent)] shadow-[0_4px_14px_rgba(223,176,91,0.35)] transition-transform hover:brightness-105 active:translate-y-0.5"
                  >
                    <span className="text-[10.5px] font-bold">SC ¥{scAmt} 插队</span>
                  </button>
                </div>
              </div>

              {/* Custom Danmaku Sender */}
              <div className="space-y-2 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-3">
                <div className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  自定义发送
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    value={mockUser}
                    onChange={(e) => setMockUser(e.target.value)}
                    className="w-24 rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-1.5 text-[11px] text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                    placeholder="昵称"
                  />
                  <select
                    value={mockRole}
                    onChange={(e) => setMockRole(e.target.value as typeof mockRole)}
                    className="min-w-0 flex-1 rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-1.5 text-[11px] text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  >
                    <option value="normal">普通观众</option>
                    <option value="medal">点亮粉丝牌</option>
                    <option value="captain">舰长</option>
                    <option value="admiral">提督</option>
                    <option value="governor">总督</option>
                    <option value="admin">房管</option>
                    <option value="anchor">主播</option>
                    <option value="developer">开发者调试</option>
                    <option value="sc">SC 醒目留言</option>
                  </select>
                  {mockRole === "sc" && (
                    <input
                      type="number"
                      min={1}
                      value={mockScPrice}
                      onChange={(e) => setMockScPrice(e.target.value)}
                      className="canto-mono w-14 rounded border border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)] px-1.5 py-1.5 text-center text-[11px] text-[var(--canto-accent)] outline-none"
                      title="SC 金额"
                    />
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    value={mockText}
                    onChange={(e) => setMockText(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void sendMock()}
                    placeholder="输入点歌指令或弹幕内容..."
                    className="min-w-0 flex-1 rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => void sendMock()}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--canto-cta-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--canto-cta-ink)] hover:opacity-90"
                  >
                    <Send className="h-3 w-3" /> 发送
                  </button>
                </div>
              </div>

              {/* Danmaku Event Test Buttons */}
              <div className="space-y-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                    弹幕事件测试
                  </span>
                  <button
                    type="button"
                    onClick={() => setChannel("teletype")}
                    className="text-[10px] font-medium text-[var(--canto-accent)] hover:underline"
                  >
                    查看弹幕 →
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {CHAT_DRILL_KEYS.map((k) => (
                    <button
                      key={k.kind}
                      type="button"
                      onClick={() => void fireflyApi.injectMockChatEvent(k.kind)}
                      style={{
                        backgroundColor: "var(--canto-rack-key)",
                        borderColor: "var(--canto-rack-key-border)",
                      }}
                      className="flex items-center justify-center rounded-md border px-2 py-2 text-center transition-all hover:border-[var(--canto-accent)] active:translate-y-0.5"
                    >
                      <span className="truncate text-[10.5px] font-medium text-[var(--canto-ink)]">
                        {k.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: PLAYBACK HISTORY */}
          {channel === "reel" && (
            <div className="space-y-1.5">
              {snapshot.history.length === 0 ? (
                <div className="flex h-56 flex-col items-center justify-center text-center text-xs text-[var(--canto-ink-muted)]">
                  暂无播放历史
                </div>
              ) : (
                snapshot.history.map((item, idx) => (
                  <div
                    key={`${item.id}-${idx}`}
                    className="group flex items-center gap-2.5 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-2 transition-colors hover:border-[var(--canto-hairline-strong)]"
                  >
                    <span className="canto-mono w-5 text-center text-[10px] text-[var(--canto-ink-muted)]">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded">
                      <CoverImage
                        src={item.media.cover.url}
                        alt={item.media.title}
                        serverPort={snapshot.config.server_port}
                        className="h-full w-full object-cover"
                        fallback={
                          <div
                            className="h-full w-full"
                            style={{ background: derivePosterGradient(item.media.title) }}
                          />
                        }
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-[var(--canto-ink)]">
                        {item.media.title}
                      </div>
                      <div className="truncate text-[10px] text-[var(--canto-ink-muted)]">
                        {item.media.artist || "未知歌手"} · {item.requester.name}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        fireflyApi.enqueueMedia(
                          item.media,
                          item.media.media_kind === "video" && snapshot.config.global_video_enabled
                            ? "video_stage"
                            : "audio_only",
                          false,
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--canto-hairline-strong)] px-2 py-1 text-[10px] text-[var(--canto-ink)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-accent)]"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> 再播一次
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: AUDIO & PLAYBACK SETTINGS */}
          {channel === "patchbay" && (
            <div className="space-y-3.5 text-xs">
              {/* Auto-Play Selector */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  自动播放
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "auto_all" as AutoPlayMode, label: "全部自动", sub: "音频与视频" },
                      { id: "audio_only_auto" as AutoPlayMode, label: "仅音频自动", sub: "视频手动播" },
                      { id: "manual_all" as AutoPlayMode, label: "手动播放", sub: "仅记录点歌" },
                    ] as const
                  ).map((opt) => {
                    const active = autoPlayMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => fireflyApi.setAutoPlayMode(opt.id)}
                        style={{
                          backgroundColor: active
                            ? "var(--canto-rack-key-active)"
                            : "var(--canto-rack-key)",
                          borderColor: active
                            ? "var(--canto-accent)"
                            : "var(--canto-rack-key-border)",
                        }}
                        className="flex flex-col items-start rounded-md border p-2 text-left transition-all"
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold">
                            {opt.id === "manual_all" && <Hand className="h-3 w-3" />}
                            {opt.label}
                          </span>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              active ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
                            }`}
                          />
                        </div>
                        <span className="mt-1 text-[9px] text-[var(--canto-ink-muted)]">
                          {opt.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Video Output Toggle */}
              <div className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-2.5">
                <div className="text-[11px] font-semibold">显示视频画面</div>
                <button
                  type="button"
                  onClick={() =>
                    fireflyApi.setGlobalVideoEnabled(!snapshot.config.global_video_enabled)
                  }
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                    snapshot.config.global_video_enabled
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                      : "border-[var(--canto-hairline-strong)] text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {snapshot.config.global_video_enabled ? (
                    <>
                      <Eye className="h-3 w-3" /> 开启
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3 w-3" /> 仅音频
                    </>
                  )}
                </button>
              </div>

              {/* Audio Output Device */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  音频输出设备
                </div>
                <div className="flex items-center gap-2 rounded-md border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-2">
                  <Headphones className="h-3.5 w-3.5 shrink-0 text-[var(--canto-accent)]" />
                  <select
                    value={snapshot.config.audio_output_device ?? ""}
                    onChange={(e) =>
                      fireflyApi.setAudioOutputDevice(e.target.value || null).catch(() => {})
                    }
                    className="min-w-0 flex-1 truncate bg-transparent text-[11px] text-[var(--canto-ink)] outline-none"
                  >
                    <option value="" className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]">
                      系统默认输出设备
                    </option>
                    {audioDevices.map((d) => (
                      <option
                        key={d.name}
                        value={d.name}
                        className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
                      >
                        {d.name}
                        {d.is_default ? "（默认）" : ""}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={loadDevices}
                    className="text-[var(--canto-ink-muted)] hover:text-[var(--canto-accent)]"
                    title="刷新输出设备"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* External Players */}
              {(cap?.sources ?? []).length > 0 && (
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-2.5">
                  <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                    <span>外部播放器</span>
                    {snapshot.now_playing?.measured_lufs != null && (
                      <span className="canto-mono inline-flex items-center gap-1 text-[10px] text-[var(--canto-accent)]">
                        <Activity className="h-2.5 w-2.5" />
                        {snapshot.now_playing.measured_lufs.toFixed(1)} LUFS
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 text-[10px]">
                    {(cap?.sources ?? []).map((src) => {
                      const live = src.phase === "playing";
                      return (
                        <span
                          key={src.id}
                          className="inline-flex items-center gap-1.5 rounded border border-[var(--canto-hairline)] px-2 py-0.5"
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              live
                                ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                                : "bg-[var(--canto-hairline-strong)]"
                            }`}
                          />
                          {src.label}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Idle Playlist Switcher */}
              <div className="space-y-1.5 border-t border-[var(--canto-hairline)] pt-3">
                <div className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  空闲播放歌单
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {snapshot.saved_playlists.map((pl) => {
                    const active = pl.id === snapshot.active_playlist_id;
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => fireflyApi.setActivePlaylist(pl.id)}
                        className={`rounded-md border px-2 py-1 text-[10px] transition-colors ${
                          active
                            ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                        }`}
                      >
                        {pl.name} ({pl.items.length})
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    value={newPlName}
                    onChange={(e) => setNewPlName(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === "Enter" && newPlName.trim()) {
                        await fireflyApi.createPlaylist(newPlName.trim());
                        setNewPlName("");
                      }
                    }}
                    placeholder="新建歌单..."
                    className="min-w-0 flex-1 rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] outline-none focus:border-[var(--canto-accent)]"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newPlName.trim()) return;
                      await fireflyApi.createPlaylist(newPlName.trim());
                      setNewPlName("");
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[var(--canto-hairline-strong)] px-2.5 py-1 text-[11px] hover:border-[var(--canto-accent)]"
                  >
                    <Plus className="h-3 w-3" /> 新建
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
    </>
  );
};
