import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Plug, Radio, RefreshCw, Waves } from "lucide-react";
import { fireflyApi } from "../api/bridge";
import type { AppConfig, PlayerCapCompatConfig, PlayerCapRuntimeStatus } from "../types";

interface PlayerCapCompatCardProps {
  config: AppConfig;
  onUpdateConfig: (next: AppConfig) => void;
  compact?: boolean;
}

const DEFAULT_PLAYERCAP: PlayerCapCompatConfig = {
  enabled: false,
  port: 8765,
  allow_lan: false,
  expose_audio_ws: true,
};

export const PlayerCapCompatCard: React.FC<PlayerCapCompatCardProps> = ({
  config,
  onUpdateConfig,
  compact = false,
}) => {
  const pcCfg: PlayerCapCompatConfig = {
    ...DEFAULT_PLAYERCAP,
    ...(config.playercap_compat ?? {}),
  };

  const [portDraft, setPortDraft] = useState<string>(String(pcCfg.port || 8765));
  const [status, setStatus] = useState<PlayerCapRuntimeStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const statusRefreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPortDraft(String(pcCfg.port || 8765));
  }, [pcCfg.port]);

  const fetchStatus = async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const st = await fireflyApi.getPlayerCapStatus();
      setStatus(st);
    } catch {
      // ignore transient errors
    } finally {
      if (showSpinner) setRefreshing(false);
    }
  };

  useEffect(() => {
    void fetchStatus(false);
    if (!pcCfg.enabled) return;
    const id = window.setInterval(() => {
      void fetchStatus(false);
    }, 2500);
    return () => window.clearInterval(id);
  }, [pcCfg.enabled, pcCfg.port, pcCfg.allow_lan, pcCfg.expose_audio_ws]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (statusRefreshTimerRef.current !== null) window.clearTimeout(statusRefreshTimerRef.current);
    };
  }, []);

  const patchPlayerCap = (patch: Partial<PlayerCapCompatConfig>) => {
    const next: PlayerCapCompatConfig = { ...pcCfg, ...patch };
    onUpdateConfig({
      ...config,
      playercap_compat: next,
    });
    if (statusRefreshTimerRef.current !== null) window.clearTimeout(statusRefreshTimerRef.current);
    statusRefreshTimerRef.current = window.setTimeout(() => {
      statusRefreshTimerRef.current = null;
      void fetchStatus(false);
    }, 350);
  };

  const commitPort = () => {
    const parsed = Math.round(Number(portDraft));
    const safePort = Number.isFinite(parsed) && parsed >= 1024 && parsed <= 65535 ? parsed : 8765;
    setPortDraft(String(safePort));
    if (safePort !== pcCfg.port) {
      patchPlayerCap({ port: safePort });
    }
  };

  const copyText = async (key: string, text: string) => {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // Fallback for non-HTTPS LAN browsers
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedKey(null);
      }, 1600);
    }
  };

  const activePort = status?.port || pcCfg.port || 8765;
  const httpUrl = `http://127.0.0.1:${activePort}/service-status`;
  const wsUrl = `ws://127.0.0.1:${activePort}/ws`;
  const audioWsUrl = `ws://127.0.0.1:${activePort}/audio-ws`;

  return (
    <div
      className={
        compact
          ? "space-y-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-3.5 text-xs text-[var(--canto-ink)]"
          : "glass-panel space-y-4 rounded-3xl border border-[var(--canto-hairline-strong)] p-5 text-xs text-[var(--canto-ink)]"
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-accent)]">
            <Plug className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-[var(--canto-ink)]">
              给第三方网页挂件供词（PlayerCap 兼容）
            </div>
            <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
              如果你还在用其他支持 PlayerCap 的第三方歌词或频谱网页，开启后即可直接读取歌匣当前播放内容。
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {status?.running ? (
            <span className="canto-mono inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-[var(--canto-ink)]">
              <Radio className="h-3 w-3 animate-pulse text-emerald-500" />
              运行中 :{activePort}
            </span>
          ) : pcCfg.enabled && status?.error ? (
            <span className="rounded-full border border-[var(--canto-on-air)]/45 bg-[var(--canto-on-air)]/12 px-2 py-0.5 text-[10.5px] text-[var(--canto-on-air)]">
              端口冲突
            </span>
          ) : (
            <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10.5px] text-[var(--canto-ink-muted)]">
              未开启
            </span>
          )}

          <button
            type="button"
            onClick={() => void fetchStatus(true)}
            title="刷新状态"
            className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-1.5 text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={pcCfg.enabled}
            onClick={() => patchPlayerCap({ enabled: !pcCfg.enabled })}
            className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
              pcCfg.enabled
                ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]"
                : "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)]"
            }`}
          >
            <span
              className={`block h-3.5 w-3.5 rounded-full transition-transform ${
                pcCfg.enabled
                  ? "translate-x-4 bg-[var(--canto-text-on-accent)]"
                  : "translate-x-0.5 bg-[var(--canto-ink-secondary)]"
              }`}
            />
          </button>
        </div>
      </div>

      {status?.error && pcCfg.enabled && (
        <div className="rounded-xl border border-[var(--canto-on-air)]/45 bg-[var(--canto-on-air)]/10 px-3 py-2 text-[11px] text-[var(--canto-on-air)]">
          端口 {activePort} 启动失败：{status.error}（如同时开了原版 PlayerCap，改用 8766 等其他端口或关闭其中一个即可）
        </div>
      )}

      {pcCfg.enabled && (
        <>
          <div className={compact ? "grid grid-cols-1 gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-3"}>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2">
              <span className="whitespace-nowrap text-[var(--canto-ink-secondary)]">服务端口</span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                onBlur={commitPort}
                onKeyDown={(e) => e.key === "Enter" && commitPort()}
                className="canto-mono w-20 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-right text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <Waves className="h-3.5 w-3.5 shrink-0 text-[var(--canto-accent)]" />
                同时开放音频频谱
              </span>
              <input
                type="checkbox"
                checked={pcCfg.expose_audio_ws !== false}
                onChange={(e) => patchPlayerCap({ expose_audio_ws: e.target.checked })}
                className="shrink-0 accent-[var(--canto-accent)]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2 text-[var(--canto-ink)]">
              <span className="whitespace-nowrap">允许局域网设备接入</span>
              <input
                type="checkbox"
                checked={Boolean(pcCfg.allow_lan)}
                onChange={(e) => patchPlayerCap({ allow_lan: e.target.checked })}
                className="shrink-0 accent-[var(--canto-accent)]"
              />
            </label>
          </div>

          <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--canto-ink-muted)]">
              <span>
                当前歌曲来源：
                <span className="canto-mono ml-1 text-[var(--canto-ink)]">
                  {status?.active_player || "空闲待机"}
                </span>
              </span>
              <span>
                已连挂件：
                <strong className="canto-mono ml-0.5 text-[var(--canto-ink)]">
                  {(status?.ws_clients ?? 0) + (status?.audio_ws_clients ?? 0)}
                </strong>
              </span>
            </div>

            <div
              className={
                compact
                  ? "grid grid-cols-1 gap-1.5 pt-1"
                  : "grid grid-cols-1 gap-1.5 pt-1 sm:grid-cols-3"
              }
            >
              {[
                { key: "http", label: "状态接口", url: httpUrl, disabled: false },
                { key: "ws", label: "歌词连接", url: wsUrl, disabled: false },
                {
                  key: "audio",
                  label: pcCfg.expose_audio_ws === false ? "频谱连接（已关闭）" : "频谱连接",
                  url: audioWsUrl,
                  disabled: pcCfg.expose_audio_ws === false,
                },
              ].map((ep) => (
                <button
                  key={ep.key}
                  type="button"
                  disabled={ep.disabled}
                  onClick={() => void copyText(ep.key, ep.url)}
                  className={`flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                    ep.disabled
                      ? "cursor-not-allowed border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/40 opacity-45"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] hover:border-[var(--canto-accent)]"
                  }`}
                  title={ep.disabled ? "已关闭频谱开放" : `点击复制 ${ep.url}`}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] text-[var(--canto-ink-muted)]">{ep.label}</div>
                    <div className="canto-mono truncate text-[10px] text-[var(--canto-ink)]">
                      {ep.url}
                    </div>
                  </div>
                  {copiedKey === ep.key ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-[var(--canto-ink-muted)]" />
                  )}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
