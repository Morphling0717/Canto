import React, { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  Wand2,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import type { AppConfig, ObsProbeStatus, ObsSourceParam } from "../../types";
import { PlayerCapCompatCard } from "../PlayerCapCompatCard";
import type { DarkroomChannel } from "./darkroomPresets";

export interface PatchbaySourceCard {
  key: DarkroomChannel;
  code: string;
  title: string;
  sizeHint: string;
  desc: string;
  url: string;
  accent: string;
  extraUrls?: { key: string; label: string; url: string }[];
}

export interface ObsOutputPanelProps {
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
  injectDanmaku: boolean;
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

const INJECT_ITEMS: { key: DarkroomChannel; label: string; hint: string }[] = [
  { key: "board", label: "点歌板", hint: "当前歌曲与排队" },
  { key: "effect", label: "特效字幕", hint: "18 套文字 PV" },
  { key: "video", label: "点播视频", hint: "点 B 站视频出画面" },
  { key: "lyrics", label: "逐字歌词", hint: "轻量卡拉 OK" },
  { key: "spectrum", label: "音频频谱", hint: "实时声波律动" },
  { key: "danmaku", label: "弹幕姬", hint: "10 套内置主题 + 工坊包" },
];

/**
 * Plain-Chinese, editorial 2-column『接到 OBS / 直播姬』panel.
 * Strictly uses Canto dual-theme variables (`--canto-*`) for Nocturne & Playbill parity.
 */
export const ObsOutputPanel: React.FC<ObsOutputPanelProps> = ({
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
  injectDanmaku,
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
  const isCustomAddress =
    (obsHost.trim() !== "" && obsHost.trim() !== "127.0.0.1") ||
    (obsPort.trim() !== "" && obsPort.trim() !== "4455");

  const [showAddressFields, setShowAddressFields] = useState(isCustomAddress);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const injectChecked: Record<DarkroomChannel, boolean> = {
    board: injectBoard,
    video: injectVideo,
    lyrics: injectLyrics,
    spectrum: injectSpectrum,
    effect: injectEffect,
    composite: false,
    danmaku: injectDanmaku,
  };

  const selectedCount = Object.values(injectChecked).filter(Boolean).length;

  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[350px_minmax(0,1fr)] md:overflow-hidden">
      {/* LEFT COLUMN: Method 1 — Auto-Add to OBS (Recommended) */}
      <div className="flex min-h-0 flex-col gap-3.5 md:overflow-y-auto md:pr-1 [scrollbar-width:thin]">
        <section className="space-y-4 rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--canto-accent-soft)] text-[11px] font-bold text-[var(--canto-accent)]">
                  1
                </span>
                <h3 className="text-[13px] font-semibold text-[var(--canto-ink)]">
                  自动加进 OBS（最省事）
                </h3>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
                自动帮你配好透明背景、尺寸和 60 帧，不用逐个复制链接。
              </p>
            </div>
          </div>

          {/* Connection status strip */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  obsStatus?.ws_authenticated
                    ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                    : obsStatus?.obs_running
                    ? "bg-[var(--canto-accent)]"
                    : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              <span className="truncate font-medium text-[var(--canto-ink)]">
                {obsStatus?.ws_authenticated
                  ? `已连上 OBS ${obsStatus.obs_version || ""}`
                  : obsStatus?.obs_running
                  ? "检测到 OBS 正在运行"
                  : "尚未连接到 OBS"}
              </span>
            </div>
            {obsStatus?.ws_authenticated && obsStatus.existing_firefly_sources.length > 0 && (
              <span className="shrink-0 rounded-full bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--canto-accent)]">
                已有 {obsStatus.existing_firefly_sources.length} 个画面
              </span>
            )}
          </div>

          {/* Step-by-step plain hint when not yet authenticated */}
          {!obsStatus?.ws_authenticated && (
            <ol className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 px-3 py-2.5 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
              <li className="flex gap-2">
                <span className="canto-mono shrink-0 text-[var(--canto-accent)]">01</span>
                <span>
                  在 OBS 顶部菜单打开{" "}
                  <strong className="font-semibold text-[var(--canto-ink)]">
                    工具 → WebSocket 服务器设置
                  </strong>
                  ，勾选「开启」。
                </span>
              </li>
              <li className="flex gap-2">
                <span className="canto-mono shrink-0 text-[var(--canto-accent)]">02</span>
                <span>如果勾选了身份验证，把密码填在下面；没设密码直接点连接即可。</span>
              </li>
            </ol>
          )}

          {/* Password input + primary connect action */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={showObsPw ? "text" : "password"}
                  value={obsPassword}
                  onChange={(e) => onChangeObsPassword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && onProbeObs()}
                  placeholder={
                    obsPwCleared
                      ? "已清空密码（重连后生效）"
                      : obsHasSavedPw
                      ? "已记住密码（留空直接连）"
                      : "OBS 密码（没设就留空）"
                  }
                  className="h-9 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] pl-3 pr-8 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none transition-colors focus:border-[var(--canto-accent)]"
                />
                <button
                  type="button"
                  onClick={onToggleShowObsPw}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                  title={showObsPw ? "隐藏密码" : "显示密码"}
                >
                  {showObsPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              <button
                type="button"
                onClick={onProbeObs}
                disabled={probingObs}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-all disabled:opacity-50 ${
                  obsStatus?.ws_authenticated
                    ? "border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                    : "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow-sm hover:opacity-90"
                }`}
              >
                {probingObs ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plug className="h-3.5 w-3.5" />
                )}
                <span>{obsStatus?.ws_authenticated ? "重新检测" : "连接 OBS"}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setShowAddressFields((v) => !v)}
                className="inline-flex items-center gap-1 text-[var(--canto-ink-muted)] transition-colors hover:text-[var(--canto-ink)]"
              >
                <span>
                  {showAddressFields
                    ? "收起地址与端口"
                    : `本机默认 ${obsHost || "127.0.0.1"}:${obsPort || "4455"} · 修改`}
                </span>
                {showAddressFields ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>

              {obsHasSavedPw && !obsPassword && !obsPwCleared && (
                <button
                  type="button"
                  onClick={onClearObsPw}
                  className="text-[var(--canto-ink-muted)] transition-colors hover:text-[var(--canto-on-air)]"
                >
                  清除已存密码
                </button>
              )}
            </div>

            {showAddressFields && (
              <div className="grid grid-cols-3 gap-2 pt-0.5">
                <div className="col-span-2 space-y-1">
                  <label className="text-[10.5px] text-[var(--canto-ink-muted)]">
                    电脑地址（双机直播才需要改）
                  </label>
                  <input
                    value={obsHost}
                    onChange={(e) => onChangeObsHost(e.target.value)}
                    placeholder="127.0.0.1"
                    className="canto-mono h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10.5px] text-[var(--canto-ink-muted)]">端口</label>
                  <input
                    value={obsPort}
                    onChange={(e) => onChangeObsPort(e.target.value)}
                    placeholder="4455"
                    className="canto-mono h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Connected: Scene picker + source selection + one-click add */}
          {obsStatus?.ws_authenticated && (
            <div className="space-y-3 border-t border-[var(--canto-hairline)] pt-3.5">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  放到哪个 OBS 场景
                </label>
                <select
                  value={selectedScene}
                  onChange={(e) => onChangeSelectedScene(e.target.value)}
                  className="h-9 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                >
                  {obsStatus.scenes.map((s) => (
                    <option key={s} value={s}>
                      {s}
                      {s === obsStatus.current_scene ? "（当前场景）" : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                  要加哪些画面（已选 {selectedCount} 项）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {INJECT_ITEMS.map((item) => {
                    const checked = injectChecked[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => onToggleInject(item.key, !checked)}
                        title={item.hint}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] transition-all ${
                          checked
                            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)]"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3 text-[var(--canto-accent)]" />}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onInjectObs}
                  disabled={injectingObs || selectedCount === 0}
                  className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-4 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-sm transition-all hover:opacity-90 disabled:opacity-45"
                >
                  {injectingObs ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  <span>一键加进 OBS</span>
                </button>
                <button
                  type="button"
                  onClick={onRefreshObs}
                  disabled={refreshingObs}
                  title="如果 OBS 画面没更新，点这里强制刷新"
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshingObs ? "animate-spin" : ""}`} />
                  <span>刷新画面</span>
                </button>
              </div>
            </div>
          )}

          {/* Contextual error / feedback toast */}
          {!obsStatus?.ws_authenticated && obsStatus?.message && !obsActionMsg && (
            <div className="space-y-2">
              <p className="text-[11px] leading-relaxed text-[var(--canto-ink-muted)]">
                {obsStatus.message}
              </p>
              {obsStatus.obs_running &&
                obsHost.trim() !== "" &&
                obsHost.trim() !== "127.0.0.1" &&
                obsHost.trim().toLowerCase() !== "localhost" && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeObsHost("127.0.0.1");
                      window.setTimeout(() => onProbeObs(), 40);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
                  >
                    <Plug className="h-3 w-3" />
                    <span>当前填的是 {obsHost.trim()} · 改回本机 127.0.0.1 重试</span>
                  </button>
                )}
            </div>
          )}

          {obsActionMsg && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed ${
                obsActionMsg.tone === "err"
                  ? "border-[var(--canto-on-air)]/45 bg-[var(--canto-on-air)]/10 text-[var(--canto-on-air)]"
                  : obsActionMsg.tone === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-[var(--canto-ink)]"
                  : "border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
              }`}
            >
              {obsActionMsg.text}
            </div>
          )}
        </section>

        {/* Quiet helper tip */}
        <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)]/70 px-4 py-3 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
          <div className="font-medium text-[var(--canto-ink)]">使用 B 站直播姬或想自己排版？</div>
          <p className="mt-1">
            直接从右侧复制对应链接，在直播软件里新建「浏览器源」粘贴进去即可；已有源再次点「一键加进 OBS」会自动更新，不会重复建源。
          </p>
        </div>
      </div>

      {/* RIGHT COLUMN: Method 2 — Copy URLs + Collapsible Advanced */}
      <div className="flex min-h-0 flex-col gap-3.5 md:overflow-y-auto md:pr-1 [scrollbar-width:thin]">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--canto-accent-soft)] text-[11px] font-bold text-[var(--canto-accent)]">
              2
            </span>
            <h3 className="text-[13px] font-semibold text-[var(--canto-ink)]">
              复制链接手动添加（OBS / 直播姬通用）
            </h3>
          </div>
          <span className="text-[11px] text-[var(--canto-ink-muted)]">点卡片可切换背后预览</span>
        </div>

        <div className="space-y-2">
          {sourceCards.map((src) => {
            const active = activeChannel === src.key;
            const copied = copiedKey === src.key;
            return (
              <div
                key={src.key}
                onClick={() => onSelectChannel(src.key)}
                className={`group cursor-pointer rounded-2xl border px-3.5 py-3 transition-all ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]/70"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: src.accent }}
                    />
                    <span className="text-[13px] font-semibold text-[var(--canto-ink)]">
                      {src.title}
                    </span>
                    <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                      推荐 {src.sizeHint}
                    </span>
                  </div>
                  {active && (
                    <span className="rounded-full bg-[var(--canto-cta-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]">
                      正在预览
                    </span>
                  )}
                </div>

                <div className="mt-1 text-[11.5px] text-[var(--canto-ink-secondary)]">{src.desc}</div>

                {src.extraUrls && src.extraUrls.length > 0 ? (
                  <div className="mt-2.5 space-y-1.5" onClick={(e) => e.stopPropagation()}>
                    {src.extraUrls.map((eu) => {
                      const euCopied = copiedKey === eu.key;
                      return (
                        <div key={eu.key} className="flex items-center gap-1.5">
                          <span className="shrink-0 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-1 text-[10.5px] font-semibold text-[var(--canto-ink)]">
                            {eu.label}
                          </span>
                          <code className="canto-mono min-w-0 flex-1 truncate rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--canto-ink-secondary)] select-text">
                            {eu.url}
                          </code>
                          <button
                            type="button"
                            onClick={() => onCopyUrl(eu.key, eu.url)}
                            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition-all ${
                              euCopied
                                ? "border border-emerald-500/45 bg-emerald-500/15 text-[var(--canto-ink)]"
                                : "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] hover:opacity-90"
                            }`}
                          >
                            {euCopied ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{euCopied ? "已复制" : "复制"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => fireflyApi.openExternalUrl(eu.url).catch(() => {})}
                            title="在浏览器打开看看效果"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    className="mt-2.5 flex items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <code className="canto-mono min-w-0 flex-1 truncate rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--canto-ink-secondary)] select-text">
                      {src.url}
                    </code>
                    <button
                      type="button"
                      onClick={() => onCopyUrl(src.key, src.url)}
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-3 text-[11.5px] font-semibold transition-all ${
                        copied
                          ? "border border-emerald-500/45 bg-emerald-500/15 text-[var(--canto-ink)]"
                          : "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] hover:opacity-90"
                      }`}
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copied ? "已复制" : "复制"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fireflyApi.openExternalUrl(src.url).catch(() => {})}
                      title="在浏览器打开看看效果"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Collapsible Advanced: Topology + PlayerCap */}
        <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)]">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-medium text-[var(--canto-ink-secondary)] transition-colors hover:text-[var(--canto-ink)]"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>更多设置：画面组合方式与第三方网页挂件</span>
            </span>
            {showAdvanced ? (
              <ChevronUp className="h-4 w-4 shrink-0" />
            ) : (
              <ChevronDown className="h-4 w-4 shrink-0" />
            )}
          </button>

          {showAdvanced && (
            <div className="space-y-3.5 border-t border-[var(--canto-hairline)] p-4">
              {/* Source mode */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-[var(--canto-ink)]">
                    歌名与歌词跟随哪里
                  </div>
                  <div className="text-[11px] text-[var(--canto-ink-muted)]">
                    默认自动切换：用外部播放器唱歌时自动跟唱，停唱后切回歌匣
                  </div>
                </div>
                <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
                  {(
                    [
                      { id: "auto" as const, label: "自动联动" },
                      { id: "internal" as const, label: "只看歌匣" },
                      { id: "wesing" as const, label: "只看全民K歌" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeUrlSourceMode(opt.id)}
                      className={`rounded-lg px-2.5 py-1 transition-all ${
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

              {/* Split toggles */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => onToggleSeparateVideo(!separateVideo)}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-xs transition-colors ${
                    separateVideo
                      ? "border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)]/60 text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                  }`}
                >
                  <div>
                    <div className="font-medium text-[var(--canto-ink)]">点播视频单独做源</div>
                    <div className="text-[10.5px] text-[var(--canto-ink-muted)]">
                      {separateVideo ? "视频与点歌板分开摆放" : "视频直接嵌在点歌板里"}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      separateVideo
                        ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                        : "border border-[var(--canto-hairline)] text-[var(--canto-ink-muted)]"
                    }`}
                  >
                    {separateVideo ? "分开" : "合体"}
                  </span>
                </button>

                <div className="flex flex-col justify-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1.5">
                  <div className="inline-flex h-full items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onChangeLyricsMode("embedded")}
                      className={`flex-1 rounded-lg py-1.5 transition-all ${
                        !lyricsSeparate
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      歌词放进点歌板
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeLyricsMode("separate")}
                      className={`flex-1 rounded-lg py-1.5 transition-all ${
                        lyricsSeparate
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      歌词单独摆放
                    </button>
                  </div>
                </div>
              </div>

              {/* PlayerCap third-party compat (now seamlessly styled with Canto tokens) */}
              <PlayerCapCompatCard
                compact
                config={config}
                onUpdateConfig={onUpdatePlayerCapConfig}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
