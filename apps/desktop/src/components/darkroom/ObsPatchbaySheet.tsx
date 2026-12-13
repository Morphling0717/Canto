import React, { useEffect } from "react";
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  Loader2,
  Plug,
  Radio,
  RefreshCw,
  Wand2,
  X,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import type { AppConfig, ObsProbeStatus, ObsSourceParam } from "../../types";
import { PlayerCapCompatCard } from "../PlayerCapCompatCard";
import type { DarkroomChannel } from "./darkroomPresets";

export interface PatchbaySourceCard {
  key: DarkroomChannel;
  code: string;
  title: string;
  desc: string;
  url: string;
  accent: string;
}

interface ObsPatchbaySheetProps {
  open: boolean;
  onClose: () => void;
  activeChannel: DarkroomChannel;
  onSelectChannel: (ch: DarkroomChannel) => void;
  sourceCards: PatchbaySourceCard[];
  copiedKey: string | null;
  onCopyUrl: (key: string, url: string) => void;
  // Topology & routing
  separateVideo: boolean;
  lyricsSeparate: boolean;
  urlSourceMode: ObsSourceParam;
  onToggleSeparateVideo: (v: boolean) => void;
  onChangeLyricsMode: (mode: "embedded" | "separate") => void;
  onChangeUrlSourceMode: (mode: ObsSourceParam) => void;
  // OBS WebSocket v5
  obsHost: string;
  obsPort: string;
  obsPassword: string;
  obsHasSavedPw: boolean;
  obsPwCleared: boolean;
  showObsPw: boolean;
  obsStatus: ObsProbeStatus | null;
  probingObs: boolean;
  selectedScene: string;
  injectBoard: boolean;
  injectVideo: boolean;
  injectLyrics: boolean;
  injectSpectrum: boolean;
  injectEffect: boolean;
  injectingObs: boolean;
  refreshingObs: boolean;
  obsActionMsg: { tone: "ok" | "err" | "info"; text: string } | null;
  onChangeObsHost: (v: string) => void;
  onChangeObsPort: (v: string) => void;
  onChangeObsPassword: (v: string) => void;
  onClearObsPw: () => void;
  onToggleShowObsPw: () => void;
  onProbeObs: () => void;
  onChangeSelectedScene: (scene: string) => void;
  onToggleInject: (key: DarkroomChannel, v: boolean) => void;
  onInjectObs: () => void;
  onRefreshObs: () => void;
  // PlayerCap compat
  config: AppConfig;
  onUpdatePlayerCapConfig: (next: AppConfig) => void;
}

/**
 * Slide-Over Anodized『OBS 播控接线台抽屉 · OBS Patchbay & Auto-Inject Drawer』
 * - Frees 450px of vertical screen space for the Cinema Reference Monitor during visual grading
 * - Click-outside scrim or Esc closes cleanly
 * - Consolidates OBS WebSocket v5 one-click injection, 5-source URLs, signal routing, and PlayerCap compat
 */
export const ObsPatchbaySheet: React.FC<ObsPatchbaySheetProps> = ({
  open,
  onClose,
  activeChannel,
  onSelectChannel,
  sourceCards,
  copiedKey,
  onCopyUrl,
  separateVideo,
  lyricsSeparate,
  urlSourceMode,
  onToggleSeparateVideo,
  onChangeLyricsMode,
  onChangeUrlSourceMode,
  obsHost,
  obsPort,
  obsPassword,
  obsHasSavedPw,
  obsPwCleared,
  showObsPw,
  obsStatus,
  probingObs,
  selectedScene,
  injectBoard,
  injectVideo,
  injectLyrics,
  injectSpectrum,
  injectEffect,
  injectingObs,
  refreshingObs,
  obsActionMsg,
  onChangeObsHost,
  onChangeObsPort,
  onChangeObsPassword,
  onClearObsPw,
  onToggleShowObsPw,
  onProbeObs,
  onChangeSelectedScene,
  onToggleInject,
  onInjectObs,
  onRefreshObs,
  config,
  onUpdatePlayerCapConfig,
}) => {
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

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="OBS 播控接线台与五源自动注入"
      onClick={onClose}
      className="fixed inset-0 z-[72] flex justify-end bg-black/50 backdrop-blur-[4px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="canto-glass-sheet flex h-full w-full max-w-[680px] flex-col border-l border-[var(--canto-hairline-strong)] shadow-[0_32px_90px_rgba(0,0,0,0.58)]"
      >
        {/* Dual-Lighting Hardware Masthead */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-5 py-4 text-[var(--canto-ink)]">
          <div className="min-w-0">
            <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.2em] text-[var(--canto-ink-muted)]">
              <Radio className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>OBS PATCHBAY // 五源接线与自动注入台</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h2 className="canto-serif text-lg font-semibold text-[var(--canto-ink)]">
                OBS 直播推流接线台
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
                  obsStatus?.ws_authenticated
                    ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-500"
                    : obsStatus?.obs_running
                    ? "border-amber-500/45 bg-amber-500/15 text-amber-500"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    obsStatus?.ws_authenticated
                      ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                      : obsStatus?.obs_running
                      ? "bg-amber-400"
                      : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                {obsStatus?.ws_authenticated
                  ? `已直连 OBS ${obsStatus.obs_version || ""}`
                  : obsStatus?.obs_running
                  ? `检测到 ${obsStatus.obs_process_name || "OBS"} 运行中`
                  : "OBS 未连接"}
              </span>
              {obsStatus?.ws_authenticated && obsStatus.existing_firefly_sources.length > 0 && (
                <span className="canto-mono rounded-full border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] text-[var(--canto-accent)]">
                  已有 {obsStatus.existing_firefly_sources.length} 个歌匣源
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 OBS 接线台"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Patchbay Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 [scrollbar-width:thin]">
          {/* SECTION 1: OBS WebSocket v5 Direct Link & Batch Auto-Inject */}
          <section className="space-y-3 rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
                <Wand2 className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span>OBS WebSocket v5 一键自动注入与远端刷缓存</span>
              </div>
              <button
                type="button"
                onClick={onProbeObs}
                disabled={probingObs}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-3 text-[11px] font-medium text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)] disabled:opacity-50"
              >
                {probingObs ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Plug className="h-3 w-3 text-[var(--canto-accent)]" />
                )}
                检测并连接
              </button>
            </div>

            {/* Host / Port / Password Row */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                value={obsHost}
                onChange={(e) => onChangeObsHost(e.target.value)}
                placeholder="127.0.0.1"
                title="OBS WebSocket 主机地址"
                className="canto-mono h-8 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)] sm:col-span-4"
              />
              <input
                value={obsPort}
                onChange={(e) => onChangeObsPort(e.target.value)}
                placeholder="4455"
                title="OBS WebSocket 端口（OBS 28+ 默认 4455）"
                className="canto-mono h-8 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)] sm:col-span-2"
              />
              <div className="relative flex items-center gap-1.5 sm:col-span-6">
                <div className="relative flex-1">
                  <input
                    type={showObsPw ? "text" : "password"}
                    value={obsPassword}
                    onChange={(e) => onChangeObsPassword(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && onProbeObs()}
                    placeholder={
                      obsPwCleared
                        ? "已清空密码（连接后生效）"
                        : obsHasSavedPw
                        ? "已保存密码（留空沿用）"
                        : "WebSocket 密码（如开启）"
                    }
                    className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] pl-2.5 pr-7 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  />
                  <button
                    type="button"
                    onClick={onToggleShowObsPw}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                    title={showObsPw ? "隐藏密码" : "显示密码"}
                  >
                    {showObsPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {obsHasSavedPw && !obsPassword && !obsPwCleared && (
                  <button
                    type="button"
                    onClick={onClearObsPw}
                    className="h-8 shrink-0 rounded-lg border border-[var(--canto-hairline)] px-2 text-[10px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-on-air)] hover:text-[var(--canto-on-air)]"
                  >
                    清除密码
                  </button>
                )}
              </div>
            </div>

            {obsStatus?.ws_authenticated ? (
              <div className="space-y-3 border-t border-[var(--canto-hairline)] pt-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-[11px] text-[var(--canto-ink-muted)]">目标 OBS 场景</span>
                  <select
                    value={selectedScene}
                    onChange={(e) => onChangeSelectedScene(e.target.value)}
                    className="h-8 min-w-[160px] flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  >
                    {obsStatus.scenes.map((s) => (
                      <option
                        key={s}
                        value={s}
                        className="bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]"
                      >
                        {s}
                        {s === obsStatus.current_scene ? "（当前场景）" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap gap-2 text-[11px]">
                  {(
                    [
                      { key: "board" as const, label: "点歌板源", checked: injectBoard },
                      { key: "video" as const, label: "独立视频源（OBS控音）", checked: injectVideo },
                      { key: "lyrics" as const, label: "逐字歌词源", checked: injectLyrics },
                      { key: "spectrum" as const, label: "音频频谱源", checked: injectSpectrum },
                      { key: "effect" as const, label: "特效字幕 PV", checked: injectEffect },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 transition-colors ${
                        item.checked
                          ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] font-medium text-[var(--canto-ink)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={(e) => onToggleInject(item.key, e.target.checked)}
                        className="accent-[var(--canto-accent)]"
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onInjectObs}
                    disabled={injectingObs}
                    className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-4 text-xs font-semibold text-[var(--canto-cta-ink)] shadow transition-transform hover:scale-[1.01] disabled:opacity-50"
                  >
                    {injectingObs ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5" />
                    )}
                    一键添加到 OBS（已有则更新）
                  </button>
                  <button
                    type="button"
                    onClick={onRefreshObs}
                    disabled={refreshingObs}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3.5 text-xs text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshingObs ? "animate-spin" : ""}`} />
                    刷新源缓存
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
                {obsStatus?.message ||
                  "点击「检测并连接」识别正在运行的 OBS 28+；请在 OBS 菜单「工具 → WebSocket 服务器设置」开启服务并将端口/密码填在上方。"}
              </p>
            )}

            {obsActionMsg && (
              <div
                className={`rounded-xl border px-3 py-2 text-[11px] ${
                  obsActionMsg.tone === "err"
                    ? "border-rose-500/40 bg-rose-500/12 text-rose-300"
                    : obsActionMsg.tone === "ok"
                    ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-300"
                    : "border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                }`}
              >
                {obsActionMsg.text}
              </div>
            )}
          </section>

          {/* SECTION 2: Signal Routing & Source Topology */}
          <section className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-4">
            <div className="canto-mono text-[10px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
              SIGNAL ROUTING &amp; TOPOLOGY // 音源路由与拆源结构
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[var(--canto-ink-secondary)]">OBS 链接绑定音源</span>
              <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
                {(
                  [
                    { id: "auto" as const, label: "自动融合" },
                    { id: "internal" as const, label: "锁点歌台" },
                    { id: "wesing" as const, label: "锁全民K歌" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeUrlSourceMode(opt.id)}
                    className={`rounded-md px-2.5 py-1 transition-all ${
                      urlSourceMode === opt.id
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-2 text-xs text-[var(--canto-ink)]">
                <span>视频与点歌板拆分为独立源</span>
                <input
                  type="checkbox"
                  checked={separateVideo}
                  onChange={(e) => onToggleSeparateVideo(e.target.checked)}
                  className="accent-[var(--canto-accent)]"
                />
              </label>

              <div className="inline-flex items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => onChangeLyricsMode("embedded")}
                  className={`flex-1 rounded-lg py-1 transition-all ${
                    !lyricsSeparate
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-secondary)]"
                  }`}
                >
                  歌词内嵌点歌板
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLyricsMode("separate")}
                  className={`flex-1 rounded-lg py-1 transition-all ${
                    lyricsSeparate
                      ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                      : "text-[var(--canto-ink-secondary)]"
                  }`}
                >
                  歌词独立 OBS 源
                </button>
              </div>
            </div>
          </section>

          {/* SECTION 3: 5-Channel Patch URL Directory */}
          <section className="space-y-2">
            <div className="canto-mono px-1 text-[10px] tracking-[0.18em] text-[var(--canto-ink-muted)]">
              5-CHANNEL BROWSER SOURCES // 五路独立 OBS 浏览器源直链
            </div>
            <div className="space-y-2">
              {sourceCards.map((src) => {
                const active = activeChannel === src.key;
                return (
                  <div
                    key={src.key}
                    onClick={() => onSelectChannel(src.key)}
                    className={`cursor-pointer rounded-xl border p-3 transition-all ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: src.accent }}
                        />
                        <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                          {src.code}
                        </span>
                        <span className="text-xs font-semibold text-[var(--canto-ink)]">
                          {src.title}
                        </span>
                      </div>
                      {active && (
                        <span className="canto-mono rounded-full bg-[var(--canto-cta-bg)] px-2 py-0.5 text-[9px] font-semibold text-[var(--canto-cta-ink)]">
                          监视器当前通道
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">{src.desc}</div>
                    <div
                      className="mt-2 flex items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <code className="canto-mono min-w-0 flex-1 truncate rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)]">
                        {src.url}
                      </code>
                      <button
                        type="button"
                        onClick={() => onCopyUrl(src.key, src.url)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[var(--canto-cta-bg)] px-2.5 text-[11px] font-semibold text-[var(--canto-cta-ink)] transition-transform hover:scale-105"
                      >
                        {copiedKey === src.key ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedKey === src.key ? "已复制" : "复制"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => fireflyApi.openExternalUrl(src.url).catch(() => {})}
                        title="在系统浏览器打开预览"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* SECTION 4: PlayerCap v4 Compatible Server (8765) */}
          <PlayerCapCompatCard compact config={config} onUpdateConfig={onUpdatePlayerCapConfig} />
        </div>
      </div>
    </div>
  );
};
