import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  ChevronRight,
  Eye,
  EyeOff,
  Hand,
  Headphones,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import { getActionShortcutLabel } from "../../utils/shortcuts";
import { SPRING_SILK } from "../../motion/springLinear";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "../../motion/useUiMotionStore";
import { derivePosterGradient } from "../../theme/stageTheme";
import {
  getAutoPlayMode,
  getGuardBadge,
  type AudioDeviceInfo,
  type AutoPlayMode,
  type StageSnapshot,
} from "../../types";
import { CoverImage } from "../CoverImage";

type RackChannelId = "teletype" | "injector" | "reel" | "patchbay";

interface BroadcastRackDrawerProps {
  open: boolean;
  snapshot: StageSnapshot;
  onClose: () => void;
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

function formatClock(ms: number): string {
  try {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  } catch {
    return "--:--:--";
  }
}

/**
 * Original Invention ③ —『导播电传与硬件跳线舱 · Broadcast Teletype & Hardware Patchbay』(Ctrl+D):
 * - Inspired by Swiss Nagra field recorders & Braun/Teenage-Engineering precision studio hardware
 * - Left-edge vertical 4-key mechanical switch bank with glowing micro LED indicators
 * - Top recessed OLED telemetry slit + Cinema sprocket-hole live danmaku teletype feed
 * - Adapts seamlessly: dark anodized titanium in Nocturne, brushed silver aluminum in Daylight
 */
export const BroadcastRackDrawer: React.FC<BroadcastRackDrawerProps> = ({
  open,
  snapshot,
  onClose,
}) => {
  const [channel, setChannel] = useState<RackChannelId>("teletype");
  const [mockUser, setMockUser] = useState("歌匣测试观众");
  const [mockRole, setMockRole] = useState<
    "normal" | "medal" | "captain" | "admiral" | "governor" | "admin" | "anchor" | "developer" | "sc"
  >("normal");
  const [mockScPrice, setMockScPrice] = useState("50");
  const [mockText, setMockText] = useState("点歌 夜曲");
  const [audioDevices, setAudioDevices] = useState<AudioDeviceInfo[]>([]);
  const [newPlName, setNewPlName] = useState("");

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
    num: string;
    short: string;
    oledName: string;
    readout: string;
  }> = [
    {
      id: "teletype",
      num: "01",
      short: "弹幕",
      oledName: "LIVE TELETYPE // 实时弹幕电传",
      readout: `${String(snapshot.recent_danmaku.length).padStart(2, "0")} MSG`,
    },
    {
      id: "injector",
      num: "02",
      short: "注入",
      oledName: "SIGNAL MATRIX // 9身份指令演练",
      readout: "9 ROLES",
    },
    {
      id: "reel",
      num: "03",
      short: "留声",
      oledName: "PLAYED REEL // 已唱磁带档案",
      readout: `${String(snapshot.history.length).padStart(2, "0")} TRK`,
    },
    {
      id: "patchbay",
      num: "04",
      short: "跳线",
      oledName: "AUDIO PATCHBAY // 声卡与路由",
      readout: snapshot.config.global_video_enabled ? "BV ON" : "AUDIO",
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
        aria-label="歌匣导播电传与硬件跳线舱"
        className="fixed bottom-4 right-4 top-12 z-[58] flex max-w-[94vw] items-stretch select-none"
      >
      {/* LEFT-EDGE VERTICAL MECHANICAL SWITCH BANK (4 Anodized Hardware Keys + Glowing Micro LEDs) */}
      <div className="flex w-[46px] shrink-0 flex-col justify-between py-2 pr-1">
        <div className="flex flex-col gap-1.5">
          {channels.map((ch) => {
            const active = ch.id === channel;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setChannel(ch.id)}
                title={`${ch.num} ${ch.short}`}
                style={{
                  backgroundColor: active ? "var(--canto-rack-key-active)" : "var(--canto-rack-key)",
                  borderColor: active ? "var(--canto-accent)" : "var(--canto-rack-key-border)",
                }}
                className={`group relative flex h-[64px] w-full flex-col items-center justify-between rounded-l-lg border border-r-0 py-2 transition-all duration-200 ${
                  active
                    ? "-translate-x-0.5 text-[var(--canto-ink)] shadow-[-6px_6px_18px_rgba(0,0,0,0.32)]"
                    : "text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {/* Micro Phosphor LED Pip */}
                <span
                  className={`h-[5px] w-[5px] rounded-full transition-all ${
                    active ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                <span className="canto-mono text-[9px] font-bold tracking-[0.06em] opacity-65">
                  {ch.num}
                </span>
                <span className="text-[10px] font-semibold tracking-[0.06em]">{ch.short}</span>
              </button>
            );
          })}
        </div>

        {/* Recessed Mechanical Retract Key */}
        <button
          type="button"
          onClick={onClose}
          title={`收起导播机柜${scRack ? ` (${scRack})` : ""}`}
          style={{
            backgroundColor: "var(--canto-rack-key)",
            borderColor: "var(--canto-rack-key-border)",
          }}
          className="flex h-10 w-full items-center justify-center rounded-l-lg border border-r-0 text-[var(--canto-ink-secondary)] transition-colors hover:text-[var(--canto-ink)]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {/* MAIN ANODIZED STUDIO RACK CHASSIS */}
      <div className="canto-rack-chassis flex w-[368px] max-w-[calc(94vw-46px)] flex-col overflow-hidden rounded-xl text-[var(--canto-ink)]">
        {/* Top Dual-Lighting Telemetry Strip */}
        <div className="shrink-0 p-3 pb-2.5">
          <div className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-[var(--canto-ink)]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
                <span className="canto-mono text-[9px] font-semibold tracking-[0.2em] text-[var(--canto-accent)]">
                  CANTO RACK // CH-{activeCh.num}
                </span>
              </div>
              <div className="canto-mono mt-1 truncate text-[11px] tracking-[0.04em] text-[var(--canto-ink)]">
                {activeCh.oledName}
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className="canto-mono rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--canto-ink-secondary)]">
                {activeCh.readout}
              </span>
              {/* Live Mini EQ / Pulse Bars */}
              <div className="flex h-2.5 items-end gap-0.5" aria-hidden="true">
                <span className="animate-eq-1 h-full w-[2px] bg-[var(--canto-accent)]" />
                <span className="animate-eq-2 h-full w-[2px] bg-[var(--canto-accent)]/80" />
                <span className="animate-eq-3 h-full w-[2px] bg-[var(--canto-accent)]/60" />
              </div>
            </div>
          </div>
        </div>

        {/* ACTIVE RACK CHANNEL BODY */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {/* CH-01: LIVE SPROCKET-HOLE TELETYPE DANMAKU FEED */}
          {channel === "teletype" && (
            <div className="flex min-h-full gap-2">
              {/* Film / Teletype Sprocket-Hole Margin Strip */}
              <div className="canto-sprocket-rail w-3 shrink-0 opacity-65" aria-hidden="true" />

              <div className="min-w-0 flex-1 space-y-1.5">
                {snapshot.recent_danmaku.length === 0 ? (
                  <div className="flex h-64 flex-col items-center justify-center rounded-lg border border-dashed border-[var(--canto-hairline-strong)] px-5 text-center">
                    <div className="canto-mono text-[10px] tracking-[0.22em] text-[var(--canto-accent)]">
                      STANDBY // NO SIGNAL
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[var(--canto-ink-secondary)]">
                      连接直播间后，观众的「点歌」「点视频」「切歌」与 SC 将以实时电传信号打印于此。
                    </p>
                    <button
                      type="button"
                      onClick={() => setChannel("injector")}
                      className="mt-4 rounded-md border border-[var(--canto-accent)]/70 bg-[var(--canto-accent-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-[var(--canto-text-on-accent)]"
                    >
                      切至 CH-02 注入模拟弹幕 →
                    </button>
                  </div>
                ) : (
                  [...snapshot.recent_danmaku].reverse().map((dm, idx) => {
                    const isDev = (snapshot.config.privileged_uids ?? []).includes(dm.user.uid);
                    const gb = getGuardBadge(dm.user.guard_level);
                    const isSc = dm.sc_price_cny != null && dm.sc_price_cny > 0;
                    return (
                      <div
                        key={`${dm.timestamp_ms}-${idx}`}
                        className={`relative rounded-md border px-2.5 py-2 text-[11px] transition-colors ${
                          isSc
                            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] shadow-[inset_3px_0_0_var(--canto-accent)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)]"
                        }`}
                      >
                        <div className="mb-0.5 flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {isSc && (
                              <span className="canto-mono rounded bg-[var(--canto-accent)] px-1.5 py-0.2 text-[9px] font-bold text-[var(--canto-text-on-accent)]">
                                SC ¥{dm.sc_price_cny}
                              </span>
                            )}
                            {isDev && (
                              <span className="canto-mono rounded border border-[var(--canto-accent)] px-1 text-[9px] font-semibold text-[var(--canto-accent)]">
                                DEV
                              </span>
                            )}
                            {dm.user.is_anchor && (
                              <span className="canto-mono rounded bg-[var(--canto-cta-bg)] px-1 text-[9px] font-semibold text-[var(--canto-cta-ink)]">
                                主播
                              </span>
                            )}
                            {gb && (
                              <span className="canto-mono rounded border border-[var(--canto-hairline-strong)] px-1 text-[9px] text-[var(--canto-ink-secondary)]">
                                {gb.label}
                              </span>
                            )}
                            {!dm.user.is_anchor && dm.user.is_admin && (
                              <span className="canto-mono rounded border border-[var(--canto-hairline-strong)] px-1 text-[9px] text-[var(--canto-ink-secondary)]">
                                房管
                              </span>
                            )}
                            {dm.user.medal && (
                              <span className="canto-mono rounded border border-[var(--canto-hairline)] px-1 text-[9px] text-[var(--canto-ink-muted)]">
                                {dm.user.medal.name} {dm.user.medal.level}
                              </span>
                            )}
                            <span className="font-semibold text-[var(--canto-ink-secondary)]">
                              {dm.user.name}
                            </span>
                          </div>
                          <span className="canto-mono shrink-0 text-[9px] text-[var(--canto-ink-muted)]">
                            {formatClock(dm.timestamp_ms)}
                          </span>
                        </div>
                        <div className="leading-relaxed text-[var(--canto-ink)]">{dm.text}</div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* CH-02: HARDWARE MATRIX SIGNAL INJECTOR (Teenage Engineering Tactile Keypad) */}
          {channel === "injector" && (
            <div className="space-y-3">
              {/* 3x3 Tactile Hardware Command Keypad */}
              <div>
                <div className="canto-mono mb-1.5 text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
                  QUICK SIGNAL MATRIX · 一键演练指令矩阵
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
                      className="group flex flex-col items-start justify-between rounded-md border p-2 text-left transition-all hover:border-[var(--canto-accent)] active:translate-y-0.5"
                    >
                      <span className="canto-mono text-[8px] font-bold text-[var(--canto-ink-muted)] group-hover:text-[var(--canto-accent)]">
                        {k.code}
                      </span>
                      <span className="mt-1 truncate text-[10px] font-medium text-[var(--canto-ink)]">
                        {k.label}
                      </span>
                    </button>
                  ))}

                  {/* Illuminated Brass SC VIP Trigger Key */}
                  <button
                    type="button"
                    onClick={() => void sendMock("点歌 晴天", scAmt)}
                    className="flex flex-col items-start justify-between rounded-md border border-[var(--canto-accent)] bg-[var(--canto-accent)] p-2 text-left text-[var(--canto-text-on-accent)] shadow-[0_4px_14px_rgba(223,176,91,0.35)] transition-transform hover:brightness-105 active:translate-y-0.5"
                  >
                    <span className="canto-mono text-[8px] font-bold opacity-80">VIP</span>
                    <span className="mt-1 text-[10px] font-bold">SC ¥{scAmt} 插队</span>
                  </button>
                </div>
              </div>

              {/* Identity & Custom Signal Transmitter */}
              <div className="space-y-2 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-3">
                <div className="canto-mono text-[9px] tracking-[0.16em] text-[var(--canto-ink-muted)]">
                  TRANSMITTER · 自定义身份与弹幕发送器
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
                    <option value="normal">无粉丝牌</option>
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
                    placeholder="输入点歌指令或 BV 号..."
                    className="min-w-0 flex-1 rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => void sendMock()}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-[var(--canto-cta-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--canto-cta-ink)] hover:opacity-90"
                  >
                    <Send className="h-3 w-3" /> 发射
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* CH-03: PLAYED TAPE REEL ARCHIVE */}
          {channel === "reel" && (
            <div className="space-y-1.5">
              {snapshot.history.length === 0 ? (
                <div className="flex h-56 flex-col items-center justify-center text-center text-xs text-[var(--canto-ink-muted)]">
                  本场磁带卷尚无已唱记录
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
                      <RotateCcw className="h-2.5 w-2.5" /> 返场
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {/* CH-04: STUDIO AUDIO PATCHBAY & SIGNAL ROUTING */}
          {channel === "patchbay" && (
            <div className="space-y-3.5 text-xs">
              {/* 3-Position Hardware Mode Selector */}
              <div className="space-y-1.5">
                <div className="canto-mono text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
                  AUTO-PLAY SWITCH · 播控策略闸
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "auto_all" as AutoPlayMode, label: "全自动", sub: "全连播" },
                      { id: "audio_only_auto" as AutoPlayMode, label: "仅歌自动", sub: "视频暂存" },
                      { id: "manual_all" as AutoPlayMode, label: "手动模式", sub: "复制/网页" },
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

              {/* BV Video Output Gate */}
              <div className="flex items-center justify-between rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-2.5">
                <div>
                  <div className="text-[11px] font-semibold">OBS 16:9 视频银幕闸</div>
                  <div className="text-[10px] text-[var(--canto-ink-muted)]">
                    关闭后点播 BV 强制走纯音频分轨
                  </div>
                </div>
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
                      <Eye className="h-3 w-3" /> 银幕开
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3 w-3" /> 纯音频
                    </>
                  )}
                </button>
              </div>

              {/* Audio Output Device Patch */}
              <div className="space-y-1.5">
                <div className="canto-mono text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
                  OUTPUT BUS · 独立音频输出总线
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
                      系统默认输出设备（插拔自动切换）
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
                    title="刷新声卡总线"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* External Signal LED Bus */}
              <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-rack-surface)] p-2.5">
                <div className="canto-mono mb-2 flex items-center justify-between text-[9px] tracking-[0.16em] text-[var(--canto-ink-muted)]">
                  <span>SIGNAL BUS · 外部采集与响度</span>
                  {snapshot.now_playing?.measured_lufs != null && (
                    <span className="inline-flex items-center gap-1 text-[var(--canto-accent)]">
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
                        className="canto-mono inline-flex items-center gap-1.5 rounded border border-[var(--canto-hairline)] px-2 py-0.5"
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
                  {cap?.wasapi_helper_active && (
                    <span className="canto-mono inline-flex items-center gap-1 rounded border border-[var(--canto-accent)]/60 px-2 py-0.5 text-[var(--canto-accent)]">
                      WASAPI · {cap.wasapi_helper_pid}
                    </span>
                  )}
                </div>
              </div>

              {/* Idle Cassette Switcher */}
              <div className="space-y-1.5 border-t border-[var(--canto-hairline)] pt-3">
                <div className="canto-mono text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
                  IDLE CASSETTES · 空闲垫场歌单槽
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
                    placeholder="新建垫场歌单..."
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

        {/* Bottom Precision Chassis Serial Footer */}
        <div className="canto-mono flex shrink-0 items-center justify-between border-t border-[var(--canto-hairline)] px-3.5 py-2 text-[9px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
          <span>CANTO // BROADCAST RACK</span>
          <span>点击仓外 / ESC 收起</span>
        </div>
      </div>
    </aside>
    </>
  );
};
