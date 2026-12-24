import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Globe,
  Loader2,
  Network,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../api/bridge";
import { patchDesktopConfig } from "../api/configWriter";
import { ConfirmActionButton } from "./ui/ConfirmActionButton";
import type { RemoteDeviceView, RemotePairingInfo, StageSnapshot, ToastNotice } from "../types";

interface MobileRemoteModalProps {
  open: boolean;
  snapshot: StageSnapshot;
  onClose: () => void;
  onOnlineCountChange?: (count: number) => void;
  onToast?: (level: ToastNotice["level"], title: string, detail?: string) => void;
}

function formatCountdown(expiresAtMs: number, nowMs: number): string {
  const remainSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  const m = Math.floor(remainSec / 60);
  const s = remainSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatRelativeTime(tsMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 45) return "刚刚活跃";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function platformLabel(platform: string): string {
  switch (platform) {
    case "ios":
      return "iOS / iPadOS";
    case "android":
      return "Android";
    case "harmony":
    case "harmonyos":
      return "鸿蒙 HarmonyOS";
    case "desktop":
      return "桌面浏览器";
    default:
      return "移动设备";
  }
}

/**
 * 歌匣 · Canto 手机无线遥控配对中心
 * - 物理网卡智能优选（过滤 Clash / Tailscale / WSL / VMware 虚拟网卡）
 * - 5 分钟一次性扫码配对 + 持久化设备令牌（重启免重扫）
 * - 实时设备在线状态监控、重命名与一键踢出立即断连
 * - Windows 专用网络防火墙状态检测与 UAC 一键放行
 */
export const MobileRemoteModal: React.FC<MobileRemoteModalProps> = ({
  open,
  snapshot,
  onClose,
  onOnlineCountChange,
  onToast,
}) => {
  const inTauri = isTauriRuntime();
  const [info, setInfo] = useState<RemotePairingInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preferMdns, setPreferMdns] = useState(false);
  const [refreshingQr, setRefreshingQr] = useState(false);
  const [repairingFw, setRepairingFw] = useState(false);
  const [fwFeedback, setFwFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [switchingIp, setSwitchingIp] = useState(false);
  const [enablingLan, setEnablingLan] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const fetchingRef = useRef(false);
  const autoRotatedCodeRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchPairingInfo = useCallback(
    async (silent = false) => {
      if (!inTauri || fetchingRef.current) return;
      fetchingRef.current = true;
      if (!silent) setLoading(true);
      try {
        const res = await fireflyApi.getRemotePairingInfo();
        setInfo(res);
        setError(null);
        const online = res.devices.filter((d) => d.online).length;
        onOnlineCountChange?.(online);
      } catch (e) {
        if (!silent) setError(String(e));
      } finally {
        fetchingRef.current = false;
        if (!silent) setLoading(false);
      }
    },
    [inTauri, onOnlineCountChange],
  );

  useEffect(() => {
    if (!open) return;
    void fetchPairingInfo(false);
    const pollId = window.setInterval(() => {
      void fetchPairingInfo(true);
    }, 2500);
    const tickId = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearInterval(pollId);
      window.clearInterval(tickId);
    };
  }, [open, fetchPairingInfo]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingId) {
          setEditingId(null);
          return;
        }
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, editingId, onClose]);

  // Auto-refresh expired QR ticket smoothly once per expired code
  useEffect(() => {
    if (!open || !info || !inTauri) return;
    if (info.pair_expires_at_ms <= nowMs && autoRotatedCodeRef.current !== info.pair_code) {
      autoRotatedCodeRef.current = info.pair_code;
      void fetchPairingInfo(true);
    }
  }, [open, info, nowMs, inTauri, fetchPairingInfo]);

  const activeHost = useMemo(() => {
    if (!info) return "127.0.0.1";
    if (preferMdns && info.mdns_active && info.mdns_host) {
      return info.mdns_host;
    }
    return info.preferred_ip || "127.0.0.1";
  }, [info, preferMdns]);

  const pairUrl = useMemo(() => {
    if (!info) return "";
    return `http://${activeHost}:${info.server_port}/connect?pair=${encodeURIComponent(info.pair_code)}`;
  }, [info, activeHost]);

  const selectedIface = useMemo(() => {
    if (!info) return null;
    return info.interfaces.find((i) => i.ip === info.preferred_ip) ?? null;
  }, [info]);

  const onlineCount = useMemo(
    () => (info ? info.devices.filter((d) => d.online).length : 0),
    [info],
  );

  const handleRefreshQr = async () => {
    if (refreshingQr || !inTauri) return;
    setRefreshingQr(true);
    try {
      const res = await fireflyApi.refreshRemotePairingCode();
      setInfo(res);
      setNowMs(Date.now());
      onToast?.("info", "配对二维码已刷新", "旧二维码已立即失效");
    } catch (e) {
      onToast?.("error", "刷新二维码失败", String(e));
    } finally {
      setRefreshingQr(false);
    }
  };

  const handleSelectIp = async (ip: string) => {
    if (!ip || switchingIp || !inTauri) return;
    setSwitchingIp(true);
    try {
      const res = await fireflyApi.setRemotePreferredIp(ip);
      setInfo(res);
    } catch (e) {
      onToast?.("error", "切换局域网网卡失败", String(e));
    } finally {
      setSwitchingIp(false);
    }
  };

  const handleRepairFirewall = async () => {
    if (repairingFw || !inTauri) return;
    setRepairingFw(true);
    setFwFeedback(null);
    try {
      const msg = await fireflyApi.repairWindowsFirewall();
      setFwFeedback({ ok: true, text: msg });
      onToast?.("success", "防火墙规则已更新", msg);
      await fetchPairingInfo(true);
    } catch (e) {
      const errText = String(e);
      setFwFeedback({ ok: false, text: errText });
      onToast?.("warning", "未能完成防火墙放行", errText);
    } finally {
      setRepairingFw(false);
    }
  };

  const handleEnableLanRemote = async () => {
    if (enablingLan) return;
    setEnablingLan(true);
    try {
      await patchDesktopConfig({ allow_lan_remote: true }, { debounceMs: 0 }, snapshot.config);
      onToast?.("success", "已启用局域网遥控配置", "重启歌匣后开始监听局域网端口");
      await fetchPairingInfo(true);
    } catch (e) {
      onToast?.("error", "启用局域网遥控失败", String(e));
    } finally {
      setEnablingLan(false);
    }
  };

  const handleCopyUrl = async () => {
    if (!pairUrl) return;
    try {
      await navigator.clipboard.writeText(pairUrl);
      setCopiedUrl(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedUrl(false);
      }, 1800);
    } catch {
      onToast?.("warning", "复制失败", "请手动选中链接复制");
    }
  };

  const handleStartRename = (dev: RemoteDeviceView) => {
    setEditingId(dev.id);
    setEditingName(dev.name);
  };

  const handleCommitRename = async (deviceId: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    try {
      await fireflyApi.renameRemoteDevice(deviceId, trimmed);
      setEditingId(null);
      await fetchPairingInfo(true);
    } catch (e) {
      onToast?.("error", "重命名设备失败", String(e));
    }
  };

  const handleRevoke = async (dev: RemoteDeviceView) => {
    if (revokingId) return;
    setRevokingId(dev.id);
    try {
      const ok = await fireflyApi.revokeRemoteDevice(dev.id);
      if (ok) {
        onToast?.("info", `已踢出并吊销「${dev.name}」`, "该设备需重新扫码才能再次控制");
      }
      await fetchPairingInfo(true);
    } catch (e) {
      onToast?.("error", "吊销设备失败", String(e));
    } finally {
      setRevokingId(null);
    }
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="手机无线遥控配对中心"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[92] flex items-center justify-center bg-black/62 p-4 backdrop-blur-xl select-none"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-glass-sheet canto-deck animate-toast-in flex max-h-[88vh] w-full max-w-[880px] flex-col overflow-hidden rounded-2xl text-[var(--canto-ink)]"
      >
        {/* Top Editorial Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--canto-hairline)] px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="canto-serif text-base font-semibold tracking-tight text-[var(--canto-ink)]">
                  手机无线遥控与提词台
                </h2>
                <span className="canto-mono rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] tracking-[0.12em] text-[var(--canto-ink-secondary)]">
                  LAN REMOTE · PWA
                </span>
                {onlineCount > 0 && (
                  <span className="canto-mono inline-flex items-center gap-1.5 rounded-full border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    {onlineCount} 台在线
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-[var(--canto-ink-secondary)]">
                iOS / 鸿蒙 / Android 同 Wi-Fi 扫码即控，自动记住设备免重扫，横屏即变低延迟无线提词器
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="关闭 (Esc)"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {!inTauri ? (
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-6 text-center text-sm text-[var(--canto-ink-secondary)]">
              手机配对二维码与设备管理仅在 歌匣 · Canto 桌面客户端中可用。
            </div>
          ) : loading && !info ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-xs text-[var(--canto-ink-secondary)]">
              <Loader2 className="h-6 w-6 animate-spin text-[var(--canto-accent)]" />
              <span>正在检测本机局域网物理网卡与防火墙状态...</span>
            </div>
          ) : error && !info ? (
            <div className="rounded-xl border border-[var(--canto-on-air)]/50 bg-[var(--canto-surface)] p-5 text-xs text-[var(--canto-on-air)]">
              获取无线遥控状态失败：{error}
            </div>
          ) : info ? (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-[340px_minmax(0,1fr)]">
              {/* LEFT COLUMN: QR Pairing Console & Network Diagnostics */}
              <div className="flex flex-col gap-3.5">
                {/* LAN Remote Disabled / Pending Restart Warning */}
                {!snapshot.config.allow_lan_remote ? (
                  <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-3 text-xs text-[var(--canto-ink)]">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold">当前已关闭局域网访问</div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                          手机无法连接仅绑定本机的端口。开启后重启歌匣即可生效。
                        </p>
                        <button
                          type="button"
                          onClick={handleEnableLanRemote}
                          disabled={enablingLan}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-3 py-1 text-[11px] font-semibold text-[var(--canto-cta-ink)] hover:opacity-90 disabled:opacity-60"
                        >
                          {enablingLan && <Loader2 className="h-3 w-3 animate-spin" />}
                          立即开启局域网遥控
                        </button>
                      </div>
                    </div>
                  </div>
                ) : !info.lan_listener_active ? (
                  <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-3 text-xs text-[var(--canto-ink)]">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold">等待重启以监听局域网</div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                          局域网配置已保存，请重新启动 歌匣 · Canto 使手机端可从局域网连入。
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 px-3 py-2 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                    局域网监听已启用：同 Wi-Fi / 网线下的双机 OBS 等设备可只读访问透明舞台源与实时弹幕流；敏感操控仍需扫码配对设备令牌。
                  </div>
                )}

                {/* QR Stage Card */}
                <div className="flex flex-col items-center rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-4">
                  <div className="rounded-2xl bg-white p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.22)] ring-1 ring-black/10">
                    <QRCodeSVG
                      value={pairUrl || `http://${activeHost}:${info.server_port}/remote`}
                      size={172}
                      level="M"
                      fgColor="#090b0e"
                      bgColor="#ffffff"
                    />
                  </div>

                  {/* Countdown & Refresh */}
                  <div className="mt-3 flex w-full items-center justify-between gap-2 text-[11px]">
                    <span className="canto-mono text-[var(--canto-ink-secondary)]">
                      一次性码有效{" "}
                      <strong className="text-[var(--canto-accent)]">
                        {formatCountdown(info.pair_expires_at_ms, nowMs)}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleRefreshQr}
                      disabled={refreshingQr}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--canto-hairline-strong)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${refreshingQr ? "animate-spin" : ""}`} />
                      刷新二维码
                    </button>
                  </div>

                  {/* Copyable URL Pill */}
                  <div className="mt-2.5 flex w-full items-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                    <span
                      title={pairUrl}
                      className="canto-mono min-w-0 flex-1 truncate text-[10px] text-[var(--canto-ink-secondary)] select-text"
                    >
                      {pairUrl}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      title="复制配对链接"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-hairline)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" /> 已复制
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> 复制
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Physical NIC Selector + mDNS Switch */}
                <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--canto-ink)]">
                      <Network className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                      局域网出口网卡
                    </span>
                    {selectedIface?.is_virtual && (
                      <span className="rounded-full border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                        虚拟网卡
                      </span>
                    )}
                  </div>

                  <select
                    value={info.preferred_ip}
                    disabled={switchingIp || info.interfaces.length === 0}
                    onChange={(e) => void handleSelectIp(e.target.value)}
                    aria-label="选择局域网网卡"
                    className="canto-mono mt-2 w-full rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  >
                    {info.interfaces.length === 0 ? (
                      <option value={info.preferred_ip}>{info.preferred_ip} (仅本机)</option>
                    ) : (
                      info.interfaces.map((iface) => (
                        <option key={`${iface.ip}-${iface.name}`} value={iface.ip}>
                          {iface.recommended ? "[推荐] " : iface.is_virtual ? "[虚拟/代理] " : ""}
                          {iface.ip} · {iface.name}
                          {iface.is_wifi ? " (Wi-Fi)" : ""}
                        </option>
                      ))
                    )}
                  </select>

                  {/* mDNS Toggle */}
                  <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--canto-hairline)] pt-2.5">
                    <div className="min-w-0">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--canto-ink)]">
                        <Globe className="h-3 w-3 text-[var(--canto-accent)]" />
                        优先使用 {info.mdns_host}
                      </div>
                      <div className="text-[10px] text-[var(--canto-ink-muted)]">
                        {info.mdns_active
                          ? "mDNS 广播运行中（iOS Safari 免记 IP 推荐）"
                          : "局域网未启动时自动回退 IP 地址"}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={preferMdns && info.mdns_active}
                      disabled={!info.mdns_active}
                      onClick={() => setPreferMdns((v) => !v)}
                      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-40 ${
                        preferMdns && info.mdns_active
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]"
                      }`}
                    >
                      <span
                        className={`block h-3.5 w-3.5 rounded-full transition-transform ${
                          preferMdns && info.mdns_active
                            ? "translate-x-4 bg-[var(--canto-text-on-accent)]"
                            : "translate-x-0.5 bg-[var(--canto-ink-secondary)]"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Windows Firewall Status & 1-Click Elevation Repair */}
                <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {info.firewall_allowed === true ? (
                        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
                      )}
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--canto-ink)]">
                          {info.firewall_allowed === true
                            ? "Windows 专用网络防火墙已放行"
                            : info.firewall_allowed === false
                            ? "尚未检测到防火墙放行规则"
                            : "防火墙状态待确认"}
                        </div>
                        <div className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                          TCP :{info.server_port} / UDP :29581 · 仅限 Private 局域网
                        </div>
                      </div>
                    </div>

                    {info.firewall_allowed !== true && (
                      <button
                        type="button"
                        onClick={handleRepairFirewall}
                        disabled={repairingFw}
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--canto-cta-bg)] px-3 py-1 text-[11px] font-semibold text-[var(--canto-cta-ink)] transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {repairingFw && <Loader2 className="h-3 w-3 animate-spin" />}
                        {repairingFw ? "授权中..." : "一键放行"}
                      </button>
                    )}
                  </div>
                  {fwFeedback && (
                    <div
                      className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug ${
                        fwFeedback.ok
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {fwFeedback.text}
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT COLUMN: Paired Devices Management & PWA Guide */}
              <div className="flex min-w-0 flex-col gap-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold tracking-wide text-[var(--canto-ink)]">
                      已配对的遥控设备
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                      令牌仅以 SHA-256 摘要保存在本机；踢出后手机 WebSocket 将在毫秒内强制断开
                    </p>
                  </div>
                  <span className="canto-mono shrink-0 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                    在线 {onlineCount} / 共 {info.devices.length}
                  </span>
                </div>

                {/* Device Cards */}
                <div className="flex-1 space-y-2.5 overflow-y-auto rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
                  {info.devices.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]">
                        <Wifi className="h-5 w-5" />
                      </div>
                      <div className="mt-3 text-xs font-medium text-[var(--canto-ink)]">
                        还没有已配对的手机或平板
                      </div>
                      <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
                        使用手机系统相机或微信/浏览器扫描左侧二维码，配对成功后设备会立即出现在这里，下次开播无需再扫。
                      </p>
                    </div>
                  ) : (
                    info.devices.map((dev) => {
                      const isEditing = editingId === dev.id;
                      return (
                        <div
                          key={dev.id}
                          className={`rounded-xl border p-3 transition-colors ${
                            dev.online
                              ? "border-emerald-500/40 bg-emerald-500/[0.06]"
                              : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/75"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                              <div
                                className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                                  dev.online
                                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-muted)]"
                                }`}
                              >
                                <Smartphone className="h-4 w-4" />
                              </div>

                              <div className="min-w-0 flex-1">
                                {isEditing ? (
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      value={editingName}
                                      onChange={(e) => setEditingName(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") void handleCommitRename(dev.id);
                                        if (e.key === "Escape") setEditingId(null);
                                      }}
                                      autoFocus
                                      maxLength={48}
                                      className="w-full rounded-lg border border-[var(--canto-accent)] bg-[var(--canto-bg)] px-2 py-0.5 text-xs text-[var(--canto-ink)] outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleCommitRename(dev.id)}
                                      className="rounded-lg bg-[var(--canto-cta-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]"
                                    >
                                      保存
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-xs font-semibold text-[var(--canto-ink)]">
                                      {dev.name}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleStartRename(dev)}
                                      title="重命名设备"
                                      className="rounded p-0.5 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                                    >
                                      <Edit3 className="h-3 w-3" />
                                    </button>
                                    {dev.online ? (
                                      <span className="canto-mono inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                                        在线
                                      </span>
                                    ) : (
                                      <span className="canto-mono rounded-full bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-muted)]">
                                        离线
                                      </span>
                                    )}
                                  </div>
                                )}

                                <div className="canto-mono mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                                  <span>{platformLabel(dev.platform)}</span>
                                  {dev.last_ip && <span>IP {dev.last_ip}</span>}
                                  <span>{formatRelativeTime(dev.last_seen_at_ms, nowMs)}</span>
                                </div>
                              </div>
                            </div>

                            <ConfirmActionButton
                              onConfirm={() => handleRevoke(dev)}
                              disabled={revokingId === dev.id}
                              confirmLabel="确认踢出"
                              title="踢出并永久吊销此设备"
                              ariaLabel={`踢出并吊销 ${dev.name}`}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--canto-on-air)]/45 px-2.5 py-1 text-[10px] font-medium text-[var(--canto-on-air)] transition-colors hover:bg-[var(--canto-on-air)] hover:text-white disabled:opacity-50 whitespace-nowrap"
                              armedClassName="border-[var(--canto-on-air)] bg-[var(--canto-on-air)] text-white font-semibold"
                            >
                              {revokingId === dev.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Trash2 className="h-3 w-3" />
                              )}
                              踢出
                            </ConfirmActionButton>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* PWA Pro-Tip Card */}
                <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-3 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                  <div className="flex items-center gap-1.5 font-medium text-[var(--canto-ink)]">
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                    主播上手小贴士
                  </div>
                  <ul className="mt-1.5 space-y-1 text-[11px] text-[var(--canto-ink-secondary)]">
                    <li>
                      • <strong>iOS / iPadOS</strong>：Safari 扫码打开后，点底部分享按钮选择「添加到主屏幕」，即可全屏无地址栏常驻，体验等同原生 App。
                    </li>
                    <li>
                      • <strong>无线提词器</strong>：点击手机端歌词条或横屏旋转手机，即刻进入低延迟逐字卡拉 OK 提词视图（内置 NTP 时钟对齐与毫秒微调）。
                    </li>
                    <li>
                      • <strong>连不上排查</strong>：确认手机与电脑在同一路由 Wi-Fi 下，且未开启「AP 隔离」；如有 Clash/代理请优先选择物理 Wi-Fi/以太网 IP。
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
