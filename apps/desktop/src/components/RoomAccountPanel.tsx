import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  CheckCircle2,
  KeyRound,
  LogOut,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  Shield,
  Smartphone,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import { fireflyApi } from "../api/bridge";
import type {
  ProviderAuthStatus,
  QrLoginSession,
  SavedRoomProfile,
  StageSnapshot,
} from "../types";

interface RoomAccountPanelProps {
  snapshot: StageSnapshot;
  remoteOnlineCount?: number;
  onOpenMobileRemote?: () => void;
}

/**
 * 『05 连接 · SIGNAL PATCHBAY & AUTH』
 * Broadcast-grade live room receiver rack & multi-source credential deck:
 * - Anodized studio rack chassis for Multi-Room WSS & OpenBLive v2 connections
 * - Tactile provider credential modules (QR dual-channel scan + local SQLite Cookie vault)
 * - 100% dual-lighting native (Dark Titanium Nocturne / Silver Aluminum Daylight)
 */
export const RoomAccountPanel: React.FC<RoomAccountPanelProps> = ({
  snapshot,
  remoteOnlineCount = 0,
  onOpenMobileRemote,
}) => {
  const [roomMode, setRoomMode] = useState<"direct" | "openblive">("direct");
  const [roomLabel, setRoomLabel] = useState("");
  const [roomInput, setRoomInput] = useState(snapshot.room_id ? String(snapshot.room_id) : "");
  const [roomAutoConn, setRoomAutoConn] = useState(true);
  const [roomFormError, setRoomFormError] = useState<string | null>(null);

  // OpenBLive fields
  const [openCode, setOpenCode] = useState("");
  const [openAppId, setOpenAppId] = useState("");
  const [openAk, setOpenAk] = useState("");
  const [openSk, setOpenSk] = useState("");
  const [openEndpoint, setOpenEndpoint] = useState("");

  const [statuses, setStatuses] = useState<ProviderAuthStatus[]>([]);
  const [cookieInputs, setCookieInputs] = useState<Record<string, string>>({});
  const [authActionError, setAuthActionError] = useState<string | null>(null);
  const [qrSession, setQrSession] = useState<QrLoginSession | null>(null);
  const [qrStatusMsg, setQrStatusMsg] = useState<string>("");
  const [startingQr, setStartingQr] = useState(false);

  const refreshAuth = async () => {
    try {
      const list = await fireflyApi.getAuthStatuses();
      setStatuses(list);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refreshAuth();
  }, []);

  useEffect(() => {
    if (!qrSession) return;
    let active = true;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const res = await fireflyApi.qrLoginPoll(qrSession);
        if (!active) return;
        setQrStatusMsg(res.message);
        if (res.status === "success") {
          active = false;
          window.clearInterval(timer);
          setQrSession(null);
          refreshAuth();
        } else if (res.status === "expired") {
          active = false;
          window.clearInterval(timer);
          setQrStatusMsg("二维码已过期，请关闭后重新获取");
        }
      } catch (e) {
        if (active) setQrStatusMsg(String(e));
      } finally {
        inFlight = false;
      }
    }, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [qrSession]);

  const startQr = async (provider: string, channel?: string) => {
    if (startingQr) return;
    setStartingQr(true);
    setAuthActionError(null);
    setQrStatusMsg("正在生成二维码...");
    try {
      const sess = await fireflyApi.qrLoginStart(provider, channel);
      setQrSession(sess);
      setQrStatusMsg("请使用手机 App 扫码确认登录");
    } catch (e) {
      const msg = `获取二维码失败：${String(e)}`;
      setQrStatusMsg(msg);
      setAuthActionError(msg);
    } finally {
      setStartingQr(false);
    }
  };

  const parseRoomIdInput = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    }
    const urlMatch = trimmed.match(/live\.bilibili\.com\/(?:blanc\/|h5\/)?(\d+)/i);
    if (urlMatch) {
      const n = Number(urlMatch[1]);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    }
    return null;
  };

  const addAndConnectRoom = async () => {
    setRoomFormError(null);
    const id = `room_${Date.now().toString(36)}`;
    try {
      if (roomMode === "direct") {
        const rid = parseRoomIdInput(roomInput);
        if (!rid) {
          setRoomFormError("请输入有效的 B站纯数字房间号，或直接粘贴 live.bilibili.com/房间号 链接");
          return;
        }
        const profile: SavedRoomProfile = {
          id,
          label: roomLabel.trim() || `直播间 ${rid}`,
          auto_connect: roomAutoConn,
          target: {
            kind: "bilibili_direct",
            room_id: rid,
            cookie_override: null,
          },
        };
        await fireflyApi.connectRoomProfile(profile);
        setRoomLabel("");
        setRoomInput("");
      } else {
        const code = openCode.trim();
        const rawAppId = openAppId.trim();
        const appId = /^\d+$/.test(rawAppId) ? Number(rawAppId) : NaN;
        if (!code || !Number.isSafeInteger(appId) || appId <= 0) {
          setRoomFormError("请填写有效的主播身份码（code）和纯数字项目 App ID（安全整数范围内）");
          return;
        }
        const profile: SavedRoomProfile = {
          id,
          label: roomLabel.trim() || `OpenBLive (${code.slice(0, 6)}…)`,
          auto_connect: roomAutoConn,
          target: {
            kind: "bilibili_open_live",
            auth_code: code,
            app_id: appId,
            access_key_id: openAk.trim(),
            access_key_secret: openSk.trim(),
            endpoint: openEndpoint.trim() || null,
          },
        };
        await fireflyApi.connectRoomProfile(profile);
        setRoomLabel("");
        setOpenCode("");
      }
    } catch (e) {
      setRoomFormError(`连接直播间失败：${String(e)}`);
    }
  };

  const reconnectProfile = async (slotId: string) => {
    const saved = snapshot.config.saved_rooms?.find((r) => r.id === slotId);
    if (saved) {
      try {
        setRoomFormError(null);
        await fireflyApi.connectRoomProfile(saved);
      } catch (e) {
        setRoomFormError(`重连失败：${String(e)}`);
      }
    }
  };

  const qrHintText = (sess: QrLoginSession) => {
    if (sess.provider === "qq") {
      return sess.channel === "wechat"
        ? "请打开手机微信「扫一扫」授权 QQ 音乐"
        : "请打开手机 QQ「扫一扫」授权 QQ 音乐";
    }
    if (sess.provider === "kuwo") {
      return sess.channel === "wechat"
        ? "请打开手机微信「扫一扫」授权酷我音乐"
        : "请打开手机 QQ「扫一扫」授权酷我音乐";
    }
    if (sess.provider === "netease") return "请打开网易云音乐 App 扫一扫";
    if (sess.provider === "kugou") return "请打开酷狗音乐 App 扫一扫";
    return "请打开哔哩哔哩 App 扫一扫";
  };

  const rooms = snapshot.rooms ?? [];
  const connectedCount = rooms.filter((r) => r.state === "connected").length;
  const loggedInProviders = statuses.filter((s) => s.logged_in).length;

  return (
    <div className="h-full w-full overflow-y-auto pl-[64px] pr-5 pt-12 pb-[92px] sm:pl-[74px] sm:pr-8">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
        {/* Editorial Masthead */}
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--canto-hairline)] pb-5">
          <div>
            <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.22em] text-[var(--canto-ink-muted)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connectedCount > 0 ? "bg-[var(--canto-on-air)] canto-on-air-dot" : "bg-[var(--canto-accent)]"
                }`}
              />
              <span>05 // SIGNAL PATCHBAY & AUTH</span>
              <span className="opacity-40">·</span>
              <span>多直播间弹幕接收机与音源密钥库</span>
            </div>
            <h1 className="canto-serif mt-2 text-3xl font-semibold tracking-tight text-[var(--canto-ink)] sm:text-[34px]">
              连接与信号总闸
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`canto-capsule inline-flex h-8 items-center gap-2 rounded-full px-3.5 text-[11px] font-medium ${
                connectedCount > 0 ? "text-[var(--canto-ink)]" : "text-[var(--canto-ink-secondary)]"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  connectedCount > 0
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                    : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              <span>
                {connectedCount > 0
                  ? `ON AIR · 已接入 ${connectedCount} / ${rooms.length} 间`
                  : snapshot.room_message || "STANDBY · 待接入直播间"}
              </span>
            </span>
            <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1 text-[10px] text-[var(--canto-ink-secondary)]">
              AUTH {String(loggedInProviders).padStart(2, "0")} 平台已授权
            </span>
            {onOpenMobileRemote && (
              <button
                type="button"
                onClick={onOpenMobileRemote}
                className="canto-capsule inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[11px] font-medium text-[var(--canto-ink)] transition-transform hover:scale-[1.03]"
              >
                {remoteOnlineCount > 0 ? (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                )}
                <span>
                  {remoteOnlineCount > 0
                    ? `手机无线遥控 · ${remoteOnlineCount} 台在线`
                    : "手机无线遥控扫码"}
                </span>
              </button>
            )}
          </div>
        </header>

        {/* SECTION 1: Anodized Broadcast Receiver Rack (Multi-Room WSS & OpenBLive) */}
        <section className="canto-rack-chassis overflow-hidden rounded-2xl p-5 sm:p-6">
          {/* Top Dual-Lighting Signal Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3 text-[var(--canto-ink)]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
                <span className="canto-mono text-[10px] font-semibold tracking-[0.2em] text-[var(--canto-accent)]">
                  LIVE RECEIVER BUS // 多直播间并发挂载 & OPENBLIVE V2
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--canto-ink-secondary)]">
                支持同时挂载多个房间号（联动/多机位）或使用官方主播身份码抗风控长连，所有弹幕统一汇入点歌引擎
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRoomMode("direct")}
                  className={`rounded-md px-3 py-1 font-medium transition-all ${
                    roomMode === "direct"
                      ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  房间号直连 (WSS)
                </button>
                <button
                  type="button"
                  onClick={() => setRoomMode("openblive")}
                  className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-medium transition-all ${
                    roomMode === "openblive"
                      ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <Shield className="h-3 w-3" /> OpenBLive 身份码
                </button>
              </div>
            </div>
          </div>

          {/* Connection Form */}
          <div className="mt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="canto-mono text-[10px] tracking-[0.16em] text-[var(--canto-ink-muted)]">
                {roomMode === "direct" ? "DIRECT WSS CHANNEL" : "OPENBLIVE V2 OFFICIAL GATEWAY"}
              </span>
              <button
                type="button"
                onClick={() => setRoomAutoConn((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] transition-all ${
                  roomAutoConn
                    ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] font-medium text-[var(--canto-ink)]"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-muted)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    roomAutoConn ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                <span>启动自动重连</span>
              </button>
            </div>

            {roomMode === "direct" ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    value={roomInput}
                    onChange={(e) => {
                      setRoomInput(e.target.value);
                      if (roomFormError) setRoomFormError(null);
                    }}
                    onKeyDown={(e) => e.key === "Enter" && addAndConnectRoom()}
                    placeholder="输入 B站直播间号或粘贴 live.bilibili.com 链接"
                    className="h-10 min-w-[220px] flex-1 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3.5 text-sm text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                  />
                  <input
                    value={roomLabel}
                    onChange={(e) => setRoomLabel(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addAndConnectRoom()}
                    placeholder="备注名（可选，如 主直播间）"
                    className="h-10 w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3.5 text-sm text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)] sm:w-52"
                  />
                  <button
                    type="button"
                    onClick={addAndConnectRoom}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-5 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-md transition-transform hover:scale-[1.02]"
                  >
                    <Plus className="h-4 w-4" /> 添加并接入
                  </button>
                </div>

                {statuses.length > 0 &&
                  !statuses.find((s) => s.provider === "bilibili-video")?.logged_in && (
                    <p className="text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                      提示：尚未登录 B站账号时，直连模式 30 秒后观众昵称/UID 会被 B站脱敏；在下方扫码登录「B站视频 / BV号」即可自动升级为完整实名弹幕。
                    </p>
                  )}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                      主播身份码 (Identity Code) *
                    </label>
                    <input
                      value={openCode}
                      onChange={(e) => setOpenCode(e.target.value)}
                      placeholder="在 B站直播中心「身份码」获取"
                      className="h-9 w-full rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                      开放平台项目 App ID *
                    </label>
                    <input
                      value={openAppId}
                      onChange={(e) => setOpenAppId(e.target.value)}
                      placeholder="例如：1689123456789"
                      className="canto-mono h-9 w-full rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                      AccessKey ID（直连开放平台必填）
                    </label>
                    <input
                      value={openAk}
                      onChange={(e) => setOpenAk(e.target.value)}
                      placeholder="留空可用于无签名中转网关"
                      className="canto-mono h-9 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                      AccessKey Secret
                    </label>
                    <input
                      type="password"
                      value={openSk}
                      onChange={(e) => setOpenSk(e.target.value)}
                      placeholder="HMAC-SHA256 签名密钥（仅存本机）"
                      className="canto-mono h-9 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    value={openEndpoint}
                    onChange={(e) => setOpenEndpoint(e.target.value)}
                    placeholder="自定义 API 网关（可选，默认 https://live-open.biliapi.com）"
                    className="h-9 min-w-[200px] flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                  />
                  <input
                    value={roomLabel}
                    onChange={(e) => setRoomLabel(e.target.value)}
                    placeholder="备注名（可选）"
                    className="h-9 w-40 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none"
                  />
                  <button
                    type="button"
                    onClick={addAndConnectRoom}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--canto-cta-bg)] px-4 text-xs font-semibold text-[var(--canto-cta-ink)] hover:opacity-90"
                  >
                    <Shield className="h-3.5 w-3.5" /> 启动官方长连
                  </button>
                </div>
              </div>
            )}

            {roomFormError && (
              <div className="mt-3 rounded-xl border-l-2 border-[var(--canto-on-air)] bg-[var(--canto-surface)] px-3.5 py-2 text-xs text-[var(--canto-on-air)]">
                {roomFormError}
              </div>
            )}
          </div>

          {/* Mounted Room Receiver Modules */}
          {rooms.length > 0 && (
            <div className="mt-5 grid grid-cols-1 gap-2.5 border-t border-[var(--canto-hairline)] pt-4 lg:grid-cols-2">
              {rooms.map((rm) => {
                const isOpen = rm.kind === "bilibili_open_live";
                const isConn = rm.state === "connected";
                const isBusy = rm.state === "connecting" || rm.state === "reconnecting";
                return (
                  <div
                    key={rm.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${
                            isConn
                              ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                              : isBusy
                              ? "animate-pulse bg-[var(--canto-accent)]"
                              : "bg-[var(--canto-hairline-strong)]"
                          }`}
                        />
                        <span className="truncate text-sm font-semibold text-[var(--canto-ink)]">
                          {rm.label}
                        </span>
                        <span className="canto-mono shrink-0 rounded border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-secondary)]">
                          {isOpen ? "OPENBLIVE" : "DIRECT WSS"}
                        </span>
                        {rm.room_id ? (
                          <span className="canto-mono text-[11px] text-[var(--canto-ink-muted)]">
                            #{rm.room_id}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 truncate text-[11px] text-[var(--canto-ink-secondary)]">
                        {rm.message || rm.state}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {isConn || isBusy ? (
                        <button
                          type="button"
                          onClick={() => fireflyApi.disconnectRoomSlot(rm.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-[var(--canto-on-air)]/50 px-3 py-1 text-[11px] font-medium text-[var(--canto-on-air)] transition-colors hover:bg-[var(--canto-on-air)] hover:text-white"
                        >
                          <Unplug className="h-3 w-3" /> 断开
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => reconnectProfile(rm.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-500/50 bg-emerald-500/15 px-3 py-1 text-[11px] font-medium text-emerald-400 transition-colors hover:bg-emerald-500/25"
                        >
                          <Radio className="h-3 w-3" /> 重连
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => fireflyApi.removeRoomProfile(rm.id)}
                        title="移除此直播间配置"
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-on-air)]/50 hover:text-[var(--canto-on-air)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* SECTION 2: Multi-Source Provider Credential Deck */}
        <section className="canto-glass-sheet rounded-2xl p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--canto-hairline)] pb-4">
            <div>
              <div className="canto-mono text-[10px] tracking-[0.2em] text-[var(--canto-ink-muted)]">
                PROVIDER VAULT // 本地 SQLITE 加密凭证
              </div>
              <h2 className="canto-serif mt-1 text-xl font-semibold text-[var(--canto-ink)]">
                音源账号授权
              </h2>
              <p className="mt-0.5 text-xs text-[var(--canto-ink-secondary)]">
                解锁无损音质、B站 1080P 视频流、实名弹幕、网易云每日推荐与 QQ 音乐 QRC 逐字歌词
              </p>
            </div>
            <button
              type="button"
              onClick={refreshAuth}
              className="canto-capsule inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs text-[var(--canto-ink-secondary)] transition-colors hover:text-[var(--canto-ink)]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> 刷新状态
            </button>
          </div>

          {authActionError && (
            <div className="mb-4 rounded-xl border-l-2 border-[var(--canto-on-air)] bg-[var(--canto-surface)] px-3.5 py-2.5 text-xs text-[var(--canto-on-air)]">
              {authActionError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {statuses
              .filter((s) => s.supports_qr_login || s.supports_cookie)
              .map((st) => {
                const channels =
                  st.qr_channels && st.qr_channels.length > 0 ? st.qr_channels : ["default"];
                return (
                  <div
                    key={st.provider}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-4 transition-colors hover:border-[var(--canto-hairline-strong)]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              st.logged_in
                                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                                : "bg-[var(--canto-hairline-strong)]"
                            }`}
                          />
                          <h3 className="text-sm font-semibold text-[var(--canto-ink)]">
                            {st.display_name}
                          </h3>
                        </div>
                        <div className="mt-1 pl-4 text-xs">
                          {st.logged_in ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" /> 已认证：
                              {st.nickname || "账号有效"}
                            </span>
                          ) : (
                            <span className="text-[var(--canto-ink-muted)]">
                              未登录（游客解析模式）
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {st.supports_qr_login &&
                          channels.map((ch) => (
                            <button
                              key={ch}
                              type="button"
                              disabled={startingQr}
                              onClick={() =>
                                startQr(st.provider, ch === "default" ? undefined : ch)
                              }
                              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-3 text-[11px] font-medium text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)] disabled:opacity-45"
                            >
                              <QrCode className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                              <span>
                                {ch === "qq"
                                  ? "QQ 扫码"
                                  : ch === "wechat"
                                  ? "微信扫码"
                                  : "扫码登录"}
                              </span>
                            </button>
                          ))}
                        {st.logged_in && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                setAuthActionError(null);
                                await fireflyApi.logoutProvider(st.provider);
                                refreshAuth();
                              } catch (e) {
                                setAuthActionError(`退出登录失败：${String(e)}`);
                              }
                            }}
                            title="退出登录"
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] transition-colors hover:border-[var(--canto-on-air)]/50 hover:text-[var(--canto-on-air)]"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {st.supports_cookie && (
                      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                        <input
                          type="password"
                          value={cookieInputs[st.provider] ?? ""}
                          onChange={(e) =>
                            setCookieInputs((prev) => ({
                              ...prev,
                              [st.provider]: e.target.value,
                            }))
                          }
                          placeholder={
                            st.provider === "qq"
                              ? "或粘贴 QQ 音乐 Cookie（含 uin=...; qm_keyst=...）"
                              : st.provider === "kuwo"
                              ? "或粘贴酷我音乐 Cookie（含 userid=...; websid=...）"
                              : st.provider === "netease"
                              ? "或直接粘贴网易云 Cookie（含 MUSIC_U=...）"
                              : st.provider === "kugou"
                              ? "或直接粘贴酷狗凭证（token=...; userid=...）"
                              : st.provider === "migu"
                              ? "粘贴咪咕音乐 Cookie（可选，提升音质）"
                              : "或直接粘贴 B站 Cookie（含 SESSDATA=...）"
                          }
                          className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const c = (cookieInputs[st.provider] ?? "").trim();
                            if (!c) return;
                            try {
                              setAuthActionError(null);
                              await fireflyApi.setProviderCookie(st.provider, c);
                              setCookieInputs((prev) => ({ ...prev, [st.provider]: "" }));
                              refreshAuth();
                            } catch (e) {
                              setAuthActionError(`保存 Cookie 失败：${String(e)}`);
                            }
                          }}
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-[11px] font-medium text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
                        >
                          <KeyRound className="h-3 w-3 text-[var(--canto-accent)]" /> 保存凭证
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </section>

        {/* QR Login Frosted Dialog */}
        {qrSession && (
          <div
            role="dialog"
            aria-modal="true"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setQrSession(null);
            }}
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xl"
          >
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="canto-glass-sheet animate-toast-in relative w-80 rounded-2xl p-6 text-center text-[var(--canto-ink)]"
            >
              <button
                type="button"
                onClick={() => setQrSession(null)}
                className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
              >
                <X className="h-4 w-4" />
              </button>
              <div className="canto-mono text-[9px] tracking-[0.22em] text-[var(--canto-accent)]">
                SCAN TO AUTHORIZE
              </div>
              <h3 className="canto-serif mt-1 text-lg font-semibold">手机扫码登录</h3>
              <p className="mt-1 text-xs text-[var(--canto-ink-secondary)]">
                {qrHintText(qrSession)}
              </p>
              <div className="mx-auto my-5 inline-flex rounded-2xl bg-white p-3.5 shadow-xl">
                {qrSession.image_data_url ? (
                  <img
                    src={qrSession.image_data_url}
                    alt="登录二维码"
                    className="h-44 w-44 object-contain"
                  />
                ) : (
                  <QRCodeSVG value={qrSession.url} size={176} />
                )}
              </div>
              <div className="text-xs font-medium text-[var(--canto-accent)]">{qrStatusMsg}</div>
              <button
                type="button"
                onClick={() => setQrSession(null)}
                className="mt-5 w-full rounded-full border border-[var(--canto-hairline-strong)] py-2 text-xs text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              >
                关闭
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
