import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Check,
  Film,
  Layers,
  Minus,
  Plus,
  Sparkles,
  Subtitles,
  Waves,
} from "lucide-react";
import type {
  AppConfig,
  EffectModInfo,
  EffectWidgetConfig,
  LyricsWidgetConfig,
  OverlayConfig,
  SpectrumWidgetConfig,
  StageSnapshot,
  VideoWidgetConfig,
} from "../../types";
import {
  resolveEffectWidget,
  resolveLyricsWidget,
  resolveSpectrumWidget,
  resolveVideoWidget,
} from "../../types";
import {
  BOARD_THEMES,
  LYRICS_COLOR_PALETTES,
  LYRICS_EFFECT_PRESETS,
  LYRICS_THEMES,
  LYRICS_WORD_MOTIONS,
  SPECTRUM_STYLES,
  SPECTRUM_THEMES,
  VIDEO_THEMES,
  type DarkroomChannel,
} from "../darkroom/darkroomPresets";
import {
  MobileColorSwatches,
  MobileFontSelect,
  MobileSlider,
  MobileToggle,
} from "./RemoteDarkroomControls";
import { RemoteDarkroomEffectChannel } from "./RemoteDarkroomEffectChannel";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import { RemoteDarkroomPreview } from "./RemoteDarkroomPreview";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";
import { hapticTick } from "../../remote/remotePhysics";

interface RemoteDarkroomTabProps {
  snapshot: StageSnapshot;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  isActive?: boolean;
  sendCmd: (payload: Record<string, unknown>) => boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: (force?: boolean) => Promise<void>;
  patchSnapshot: (updater: (prev: StageSnapshot) => StageSnapshot) => void;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

type SubBank = "layout" | "color" | "type";

const CHANNELS: { id: DarkroomChannel; code: string; label: string; dot: string }[] = [
  { id: "board", code: "01", label: "点歌板", dot: "#f5b95f" },
  { id: "video", code: "02", label: "视频源", dot: "#38bdf8" },
  { id: "lyrics", code: "03", label: "逐字歌词", dot: "#34d399" },
  { id: "spectrum", code: "04", label: "音频频谱", dot: "#e879f9" },
  { id: "effect", code: "05", label: "特效 PV", dot: "#fb7185" },
];

export const RemoteDarkroomTab: React.FC<RemoteDarkroomTabProps> = React.memo(({
  snapshot,
  spectrumFeed,
  ecoMode,
  isActive = true,
  sendCmd,
  remoteFetch,
  refreshSnapshot,
  patchSnapshot,
  onToast,
}) => {
  const [channel, setChannel] = useState<DarkroomChannel>("board");
  const [bank, setBank] = useState<SubBank>("layout");
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [loadingFonts, setLoadingFonts] = useState(false);
  const [mods, setMods] = useState<EffectModInfo[]>([]);

  // IME-safe local drafts for text inputs so incoming WS echoes never interrupt Chinese composition
  const [boardTitleDraft, setBoardTitleDraft] = useState(snapshot.config.overlay.board_title ?? "");
  const [marqueeTextDraft, setMarqueeTextDraft] = useState(
    snapshot.config.overlay.marquee_custom_text ?? "",
  );
  const composingTitleRef = useRef(false);
  const composingMarqueeRef = useRef(false);

  // Single-flight serialized overlay config writer: eliminates out-of-order POST clobbers & lost edits
  const latestConfigRef = useRef<AppConfig>(snapshot.config);
  const pendingOverlayRef = useRef<OverlayConfig | null>(null);
  const inFlightFlushRef = useRef(false);
  const dirtyWhileInFlightRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const offsetDraftRef = useRef<number>(snapshot.config.lyric_offset_ms ?? 0);

  if (!pendingOverlayRef.current && !inFlightFlushRef.current) {
    latestConfigRef.current = snapshot.config;
    offsetDraftRef.current = snapshot.config.lyric_offset_ms ?? 0;
  } else {
    // Keep non-overlay top-level config fields (e.g. volume, lyric_offset_ms, global_video_enabled)
    // freshly merged from latest snapshot so overlay writes NEVER clobber concurrent controls!
    latestConfigRef.current = {
      ...snapshot.config,
      overlay: pendingOverlayRef.current ?? latestConfigRef.current.overlay,
    };
  }

  const overlay = snapshot.config.overlay;
  const videoCfg = useMemo(() => resolveVideoWidget(overlay), [overlay]);
  const lyricsCfg = useMemo(() => resolveLyricsWidget(overlay), [overlay]);
  const spectrumCfg = useMemo(() => resolveSpectrumWidget(overlay), [overlay]);
  const effectCfg = useMemo(() => resolveEffectWidget(overlay), [overlay]);

  useEffect(() => {
    if (!composingTitleRef.current && !pendingOverlayRef.current) {
      setBoardTitleDraft(overlay.board_title ?? "");
    }
  }, [overlay.board_title]);

  useEffect(() => {
    if (!composingMarqueeRef.current && !pendingOverlayRef.current) {
      setMarqueeTextDraft(overlay.marquee_custom_text ?? "");
    }
  }, [overlay.marquee_custom_text]);

  const loadFonts = useCallback(async () => {
    setLoadingFonts(true);
    try {
      const res = await fetch("/api/system/fonts", { cache: "no-store" });
      if (res.ok) {
        const list = (await res.json()) as string[];
        if (Array.isArray(list)) setSystemFonts(list);
      }
    } catch {
      // ignore
    } finally {
      setLoadingFonts(false);
    }
  }, []);

  const loadMods = useCallback(async () => {
    try {
      const res = await fetch("/api/effects/mods", { cache: "no-store" });
      if (res.ok) {
        const list = (await res.json()) as EffectModInfo[];
        if (Array.isArray(list)) setMods(list);
      }
    } catch {
      // ignore
    }
  }, []);

  const flushConfig = useCallback(async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (!pendingOverlayRef.current) return;
    if (inFlightFlushRef.current) {
      dirtyWhileInFlightRef.current = true;
      return;
    }

    inFlightFlushRef.current = true;
    try {
      while (pendingOverlayRef.current) {
        dirtyWhileInFlightRef.current = false;
        const overlayToSend = pendingOverlayRef.current;
        pendingOverlayRef.current = null;
        const payload: AppConfig = {
          ...latestConfigRef.current,
          overlay: overlayToSend,
        };
        await remoteFetch("/api/config", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (!dirtyWhileInFlightRef.current && !pendingOverlayRef.current) {
          break;
        }
      }
    } catch (e) {
      pendingOverlayRef.current = null;
      void refreshSnapshot(true);
      onToast("error", "同步放映室参数失败", e instanceof Error ? e.message : String(e));
    } finally {
      inFlightFlushRef.current = false;
    }
  }, [remoteFetch, refreshSnapshot, onToast]);

  useEffect(() => {
    void loadFonts();
    void loadMods();
    const onPageHide = () => {
      void flushConfig();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      void flushConfig();
    };
  }, [loadFonts, loadMods, flushConfig]);

  // Flush any pending debounced edits immediately when switching away from 04 放映室
  useEffect(() => {
    if (!isActive) {
      void flushConfig();
    }
  }, [isActive, flushConfig]);

  const scheduleOverlayUpdate = useCallback(
    (updater: (cur: OverlayConfig) => OverlayConfig, immediate = false) => {
      const baseOverlay = pendingOverlayRef.current ?? latestConfigRef.current.overlay;
      const nextOverlay = updater(baseOverlay);
      pendingOverlayRef.current = nextOverlay;
      const nextCfg: AppConfig = {
        ...latestConfigRef.current,
        overlay: nextOverlay,
      };
      latestConfigRef.current = nextCfg;
      patchSnapshot((prev) => ({ ...prev, config: { ...prev.config, overlay: nextOverlay } }));

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (immediate) {
        void flushConfig();
      } else {
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          void flushConfig();
        }, 180);
      }
    },
    [patchSnapshot, flushConfig],
  );

  const updateBoard = useCallback(
    (patch: Partial<OverlayConfig>, immediate = false) =>
      scheduleOverlayUpdate((cur) => ({ ...cur, ...patch }), immediate),
    [scheduleOverlayUpdate],
  );

  const updateVideo = useCallback(
    (patch: Partial<VideoWidgetConfig>, immediate = false) =>
      scheduleOverlayUpdate(
        (cur) => ({ ...cur, video: { ...resolveVideoWidget(cur), ...patch } }),
        immediate,
      ),
    [scheduleOverlayUpdate],
  );

  const updateLyrics = useCallback(
    (patch: Partial<LyricsWidgetConfig>, immediate = false) =>
      scheduleOverlayUpdate(
        (cur) => ({ ...cur, lyrics: { ...resolveLyricsWidget(cur), ...patch } }),
        immediate,
      ),
    [scheduleOverlayUpdate],
  );

  const updateSpectrum = useCallback(
    (patch: Partial<SpectrumWidgetConfig>, immediate = false) =>
      scheduleOverlayUpdate(
        (cur) => ({ ...cur, spectrum: { ...resolveSpectrumWidget(cur), ...patch } }),
        immediate,
      ),
    [scheduleOverlayUpdate],
  );

  const updateEffect = useCallback(
    (patch: Partial<EffectWidgetConfig>, immediate = false) =>
      scheduleOverlayUpdate(
        (cur) => ({ ...cur, effect: { ...resolveEffectWidget(cur), ...patch } }),
        immediate,
      ),
    [scheduleOverlayUpdate],
  );

  const adjustHostLyricOffset = async (delta: number) => {
    const cur = offsetDraftRef.current;
    // Match backend hard clamp [-2000, 2000] so UI never overshoots and snaps back
    const next = delta === 0 ? 0 : Math.max(-2000, Math.min(2000, cur + delta));
    offsetDraftRef.current = next;
    latestConfigRef.current = { ...latestConfigRef.current, lyric_offset_ms: next };
    patchSnapshot((prev) => ({
      ...prev,
      config: { ...prev.config, lyric_offset_ms: next },
    }));
    try {
      await remoteFetch("/api/config/lyric_offset", {
        method: "POST",
        body: JSON.stringify({ offset_ms: next }),
      });
    } catch (e) {
      void refreshSnapshot(true);
      onToast("error", "调整全局歌词偏移失败", e instanceof Error ? e.message : String(e));
    }
  };

  const hostOffset = snapshot.config.lyric_offset_ms ?? 0;

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
      {/* Quick Switches + Global OBS Lyric Offset */}
      <section className="flex flex-col gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              const nextEnabled = !snapshot.config.global_video_enabled;
              const ok = sendCmd({
                cmd: "set_global_video_enabled",
                enabled: nextEnabled,
              });
              if (!ok) {
                onToast("warning", "连接重连中，视频开关指令未送达");
              } else {
                latestConfigRef.current = {
                  ...latestConfigRef.current,
                  global_video_enabled: nextEnabled,
                };
              }
            }}
            className={`flex min-h-[42px] items-center justify-between rounded-xl border px-3 py-2 text-[11.5px] font-medium transition active:scale-[0.98] ${
              snapshot.config.global_video_enabled
                ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5" />
              全局视频
            </span>
            <span className="canto-mono text-[10px]">
              {snapshot.config.global_video_enabled ? "ON" : "OFF"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const ok = sendCmd({ cmd: "toggle_desktop_lyrics" });
              if (ok) {
                onToast("info", "已切换桌面浮窗提词器");
              } else {
                onToast("warning", "连接重连中，指令未送达");
              }
            }}
            className="flex min-h-[42px] items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3 py-2 text-[11.5px] font-medium text-[var(--canto-ink-primary)] transition active:scale-[0.98]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Subtitles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              桌面提词窗
            </span>
            <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">显/隐</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 px-3 py-1.5">
          <span className="text-[11px] text-[var(--canto-ink-secondary)]">全局 OBS 歌词偏移</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void adjustHostLyricOffset(-50)}
              aria-label="全局歌词偏移减 50 毫秒"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] active:scale-95"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void adjustHostLyricOffset(0)}
              className="canto-mono min-w-[64px] py-1.5 text-center text-[11.5px] font-semibold text-[var(--canto-accent)]"
              title="点击归零"
            >
              {hostOffset >= 0 ? `+${hostOffset}ms` : `${hostOffset}ms`}
            </button>
            <button
              type="button"
              onClick={() => void adjustHostLyricOffset(50)}
              aria-label="全局歌词偏移加 50 毫秒"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* 5 OBS Channel Selector Strip */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
        {CHANNELS.map((ch) => {
          const active = channel === ch.id;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={(e) => {
                hapticTick();
                setChannel(ch.id);
                if (ch.id === "spectrum" && bank === "type") setBank("layout");
                e.currentTarget.scrollIntoView({
                  behavior: "smooth",
                  inline: "center",
                  block: "nearest",
                });
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition active:scale-95 ${
                active
                  ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/90 text-[var(--canto-ink-secondary)]"
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ch.dot }} />
              <span className="canto-mono text-[10px] opacity-70">{ch.code}</span>
              <span>{ch.label}</span>
            </button>
          );
        })}
      </div>

      {/* Zero-Bloat Collapsible 5-Channel Live Miniature OBS Stage Monitor */}
      <RemoteDarkroomPreview
        channel={channel}
        overlay={overlay}
        videoCfg={videoCfg}
        lyricsCfg={lyricsCfg}
        spectrumCfg={spectrumCfg}
        effectCfg={effectCfg}
        mods={mods}
        activeTitle={
          snapshot.stage_output && snapshot.stage_output.source !== "internal"
            ? snapshot.stage_output.title
            : snapshot.now_playing?.item.media.title ?? ""
        }
        activeArtist={
          snapshot.stage_output && snapshot.stage_output.source !== "internal"
            ? snapshot.stage_output.artist
            : snapshot.now_playing?.item.media.artist ?? ""
        }
        activeCoverUrl={resolveRemoteCoverUrl(
          snapshot.stage_output && snapshot.stage_output.source !== "internal"
            ? snapshot.stage_output.cover_url
            : snapshot.now_playing?.item.media.cover.url,
          200,
        )}
        spectrumFeed={spectrumFeed}
        ecoMode={ecoMode}
        suspended={!isActive}
      />

      {/* Main Grading Console Card */}
      <section className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/90 p-3.5 backdrop-blur-xl">
        {/* Channel-specific 3-bank switcher for CH-01..CH-04 */}
        {channel !== "effect" && (
          <div
            className={`mb-3 grid gap-1 rounded-xl bg-[var(--canto-surface-2)] p-1 ${
              channel === "spectrum" ? "grid-cols-2" : "grid-cols-3"
            }`}
          >
            <button
              type="button"
              onClick={() => setBank("layout")}
              className={`rounded-lg py-1.5 text-[11px] font-medium ${
                bank === "layout"
                  ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                  : "text-[var(--canto-ink-muted)]"
              }`}
            >
              构图内容
            </button>
            <button
              type="button"
              onClick={() => setBank("color")}
              className={`rounded-lg py-1.5 text-[11px] font-medium ${
                bank === "color"
                  ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                  : "text-[var(--canto-ink-muted)]"
              }`}
            >
              色彩光影
            </button>
            {channel !== "spectrum" && (
              <button
                type="button"
                onClick={() => setBank("type")}
                className={`rounded-lg py-1.5 text-[11px] font-medium ${
                  bank === "type"
                    ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                    : "text-[var(--canto-ink-muted)]"
                }`}
              >
                字型细节
              </button>
            )}
          </div>
        )}

        {/* ================= CH-01: BOARD ================= */}
        {channel === "board" && bank === "layout" && (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2">
              {BOARD_THEMES.map((t) => {
                const active = (overlay.theme || "firefly") === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      updateBoard({ theme: t.id, accent_color: t.accent }, true);
                      onToast("success", `点歌板已切换：${t.name}`);
                    }}
                    className={`flex flex-col items-start rounded-2xl border p-2.5 text-left transition active:scale-[0.98] ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--canto-ink-primary)]">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.accent }} />
                        {t.name}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-[var(--canto-accent)]" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[10px] text-[var(--canto-ink-muted)]">{t.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <label className="mb-1 block text-[11px] text-[var(--canto-ink-secondary)]">点歌板主标题</label>
              <input
                type="text"
                value={boardTitleDraft}
                onCompositionStart={() => {
                  composingTitleRef.current = true;
                }}
                onCompositionEnd={(e) => {
                  composingTitleRef.current = false;
                  const val = e.currentTarget.value;
                  setBoardTitleDraft(val);
                  updateBoard({ board_title: val });
                }}
                onChange={(e) => {
                  const val = e.target.value;
                  setBoardTitleDraft(val);
                  if (!composingTitleRef.current) {
                    updateBoard({ board_title: val });
                  }
                }}
                onBlur={() => void flushConfig()}
                placeholder="歌匣 · CANTO 点歌台"
                className="h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none focus:border-[var(--canto-accent)]"
              />
            </div>

            <MobileToggle
              label="板内嵌逐字歌词"
              checked={overlay.show_lyrics}
              onChange={(v) => updateBoard({ show_lyrics: v }, true)}
            />
            <MobileToggle
              label="内嵌双语翻译"
              checked={overlay.show_translation}
              onChange={(v) => updateBoard({ show_translation: v }, true)}
            />
            <MobileToggle
              label="显示待播队列"
              checked={overlay.show_queue}
              onChange={(v) => updateBoard({ show_queue: v }, true)}
            />
            <MobileToggle
              label="显示点歌观众昵称"
              checked={overlay.show_requester}
              onChange={(v) => updateBoard({ show_requester: v }, true)}
            />
            <MobileToggle
              label="队列超长自动无缝轮播"
              checked={overlay.queue_auto_scroll ?? true}
              onChange={(v) => updateBoard({ queue_auto_scroll: v }, true)}
            />
            <MobileSlider
              label="可见队列条数"
              valueText={`${overlay.max_visible_queue} 首`}
              min={1}
              max={12}
              step={1}
              value={overlay.max_visible_queue}
              onChange={(v) => updateBoard({ max_visible_queue: v })}
            />
            <MobileSlider
              label="卡片宽度"
              valueText={`${overlay.card_width ?? 420}px`}
              min={320}
              max={760}
              step={10}
              value={overlay.card_width ?? 420}
              onChange={(v) => updateBoard({ card_width: v })}
            />
            <MobileSlider
              label="整体缩放"
              valueText={`${Math.round(overlay.scale * 100)}%`}
              min={0.6}
              max={1.6}
              step={0.05}
              value={overlay.scale}
              onChange={(v) => updateBoard({ scale: v })}
            />

            <MobileToggle
              label="顶部/底部滚动公告条"
              checked={overlay.show_marquee ?? false}
              onChange={(v) => updateBoard({ show_marquee: v }, true)}
            />
            {overlay.show_marquee && (
              <div className="flex flex-col gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/50 p-2.5">
                <input
                  type="text"
                  value={marqueeTextDraft}
                  onCompositionStart={() => {
                    composingMarqueeRef.current = true;
                  }}
                  onCompositionEnd={(e) => {
                    composingMarqueeRef.current = false;
                    const val = e.currentTarget.value;
                    setMarqueeTextDraft(val);
                    updateBoard({ marquee_custom_text: val });
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setMarqueeTextDraft(val);
                    if (!composingMarqueeRef.current) {
                      updateBoard({ marquee_custom_text: val });
                    }
                  }}
                  onBlur={() => void flushConfig()}
                  placeholder="自定义滚动提示文本（留空自动生成指令提示）"
                  className="h-10 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none"
                />
                <MobileSlider
                  label="滚动周期（越小越快）"
                  valueText={`${overlay.marquee_speed ?? 24}s`}
                  min={8}
                  max={60}
                  step={2}
                  value={overlay.marquee_speed ?? 24}
                  onChange={(v) => updateBoard({ marquee_speed: v })}
                />
                <MobileSlider
                  label="公告字号"
                  valueText={`${overlay.marquee_font_size ?? 12}px`}
                  min={10}
                  max={22}
                  step={1}
                  value={overlay.marquee_font_size ?? 12}
                  onChange={(v) => updateBoard({ marquee_font_size: v })}
                />
              </div>
            )}
          </div>
        )}

        {channel === "board" && bank === "color" && (
          <div className="flex flex-col gap-2.5">
            <MobileColorSwatches
              label="点歌板强调色"
              value={overlay.accent_color}
              onChange={(c) => updateBoard({ accent_color: c })}
            />
            <MobileSlider
              label="背景不透明度"
              valueText={`${Math.round(overlay.opacity * 100)}%`}
              min={0.2}
              max={1}
              step={0.02}
              value={overlay.opacity}
              onChange={(v) => updateBoard({ opacity: v })}
            />
            <MobileSlider
              label="卡片圆角"
              valueText={`${overlay.corner_radius}px`}
              min={0}
              max={36}
              step={2}
              value={overlay.corner_radius}
              onChange={(v) => updateBoard({ corner_radius: v })}
            />
            <MobileToggle
              label="封面氛围流光底晕"
              checked={overlay.cover_ambient_glow ?? true}
              onChange={(v) => updateBoard({ cover_ambient_glow: v }, true)}
            />
            <MobileToggle
              label="启用动效与粒子动画"
              checked={overlay.enable_animations ?? true}
              onChange={(v) => updateBoard({ enable_animations: v }, true)}
            />
          </div>
        )}

        {channel === "board" && bank === "type" && (
          <div className="flex flex-col gap-2.5">
            <MobileFontSelect
              label="点歌板字体"
              value={overlay.font_family ?? ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={() => void loadFonts()}
              onChange={(f) => updateBoard({ font_family: f }, true)}
            />
            <MobileSlider
              label="全局字号缩放"
              valueText={`${Math.round((overlay.font_scale ?? 1) * 100)}%`}
              min={0.75}
              max={1.6}
              step={0.05}
              value={overlay.font_scale ?? 1}
              onChange={(v) => updateBoard({ font_scale: v })}
            />
            <MobileSlider
              label="主标题字号倍率"
              valueText={`${Math.round((overlay.title_font_scale ?? 1) * 100)}%`}
              min={0.75}
              max={1.6}
              step={0.05}
              value={overlay.title_font_scale ?? 1}
              onChange={(v) => updateBoard({ title_font_scale: v })}
            />
          </div>
        )}

        {/* ================= CH-02: VIDEO ================= */}
        {channel === "video" && bank === "layout" && (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2">
              {VIDEO_THEMES.map((t) => {
                const active = videoCfg.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updateVideo({ theme: t.id, accent_color: t.accent }, true)}
                    className={`flex flex-col items-start rounded-2xl border p-2.5 text-left ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--canto-ink-primary)]">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.accent }} />
                        {t.name}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-[var(--canto-accent)]" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[10px] text-[var(--canto-ink-muted)]">{t.desc}</p>
                  </button>
                );
              })}
            </div>
            <MobileToggle
              label="16:9 铺满 OBS 画布"
              checked={videoCfg.fill_canvas}
              onChange={(v) => updateVideo({ fill_canvas: v }, true)}
            />
            <MobileToggle
              label="显示顶部歌名 HUD"
              checked={videoCfg.show_hud}
              onChange={(v) => updateVideo({ show_hud: v }, true)}
            />
            <MobileToggle
              label="显示点歌观众"
              checked={videoCfg.show_requester}
              onChange={(v) => updateVideo({ show_requester: v }, true)}
            />
            <MobileToggle
              label="显示底部细进度条"
              checked={videoCfg.show_progress}
              onChange={(v) => updateVideo({ show_progress: v }, true)}
            />
            <MobileSlider
              label="视频源宽度"
              valueText={`${videoCfg.width}px`}
              min={480}
              max={1920}
              step={20}
              value={videoCfg.width}
              onChange={(v) => updateVideo({ width: v })}
            />
            <MobileSlider
              label="缩放比例"
              valueText={`${Math.round(videoCfg.scale * 100)}%`}
              min={0.5}
              max={1.5}
              step={0.05}
              value={videoCfg.scale}
              onChange={(v) => updateVideo({ scale: v })}
            />
          </div>
        )}

        {channel === "video" && bank === "color" && (
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() =>
                updateVideo(
                  {
                    theme: overlay.theme === "bar" ? "firefly" : overlay.theme,
                    accent_color: overlay.accent_color,
                  },
                  true,
                )
              }
              className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] py-2 text-[11px] font-medium text-[var(--canto-ink-secondary)]"
            >
              一键同步点歌板皮肤与配色
            </button>
            <MobileColorSwatches
              label="边框强调色"
              value={videoCfg.accent_color}
              onChange={(c) => updateVideo({ accent_color: c })}
            />
            <MobileSlider
              label="不透明度"
              valueText={`${Math.round(videoCfg.opacity * 100)}%`}
              min={0.2}
              max={1}
              step={0.02}
              value={videoCfg.opacity}
              onChange={(v) => updateVideo({ opacity: v })}
            />
            <MobileSlider
              label="圆角"
              valueText={`${videoCfg.corner_radius}px`}
              min={0}
              max={36}
              step={2}
              value={videoCfg.corner_radius}
              onChange={(v) => updateVideo({ corner_radius: v })}
            />
            <MobileToggle
              label="启用边框微动效"
              checked={videoCfg.enable_animations}
              onChange={(v) => updateVideo({ enable_animations: v }, true)}
            />
          </div>
        )}

        {channel === "video" && bank === "type" && (
          <div className="flex flex-col gap-2.5">
            <MobileFontSelect
              label="视频 HUD 字体"
              value={videoCfg.font_family ?? ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={() => void loadFonts()}
              onChange={(f) => updateVideo({ font_family: f }, true)}
            />
            <MobileSlider
              label="HUD 字号倍率"
              valueText={`${Math.round(videoCfg.font_scale * 100)}%`}
              min={0.75}
              max={1.6}
              step={0.05}
              value={videoCfg.font_scale}
              onChange={(v) => updateVideo({ font_scale: v })}
            />
          </div>
        )}

        {/* ================= CH-03: LYRICS ================= */}
        {channel === "lyrics" && bank === "layout" && (
          <div className="flex flex-col gap-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-0.5 text-[11px]">
                <span className="font-medium text-[var(--canto-ink-secondary)]">字幕底板皮肤（10 套）</span>
                <span className="text-[10px] text-[var(--canto-ink-muted)]">切换保留配色</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LYRICS_THEMES.map((t) => {
                  const active = lyricsCfg.theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => updateLyrics({ theme: t.id }, true)}
                      className={`flex items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left text-[11.5px] ${
                        active
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12 font-semibold text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 text-[var(--canto-ink-primary)]"
                      }`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: t.accent }}
                        />
                        <span className="truncate">{t.name}</span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <div className="mb-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                舞台排版架构（10 套）
              </div>
              <div className="flex flex-col gap-1.5">
                {LYRICS_EFFECT_PRESETS.map((p) => {
                  const active = (lyricsCfg.effect_style ?? "morpho_stage") === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updateLyrics({ effect_style: p.id }, true)}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left ${
                        active
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: p.accent }}
                          />
                          <span className="text-[12px] font-semibold text-[var(--canto-ink-primary)]">
                            {p.name}
                          </span>
                          <span className="rounded-full bg-[var(--canto-surface-2)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-muted)]">
                            {p.badge}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">{p.desc}</div>
                      </div>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--canto-accent)]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--canto-ink-secondary)]">
                  独立逐字动效（8 选 1）
                </span>
                <span className="text-[10px] text-[var(--canto-ink-muted)]">自由混搭</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LYRICS_WORD_MOTIONS.map((m) => {
                  const active = (lyricsCfg.word_motion ?? "sweep") === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => updateLyrics({ word_motion: m.id }, true)}
                      className={`flex items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left text-[11.5px] ${
                        active
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12 font-semibold text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)]"
                      }`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: m.accent }}
                        />
                        <span className="truncate">{m.name}</span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--canto-surface-2)] p-1">
              {(
                [
                  { id: "left", label: "左对齐", icon: <AlignLeft className="h-3.5 w-3.5" /> },
                  { id: "center", label: "居中", icon: <AlignCenter className="h-3.5 w-3.5" /> },
                  { id: "right", label: "右对齐", icon: <AlignRight className="h-3.5 w-3.5" /> },
                ] as const
              ).map((al) => (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => updateLyrics({ align: al.id }, true)}
                  className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium ${
                    lyricsCfg.align === al.id
                      ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                      : "text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {al.icon}
                  <span>{al.label}</span>
                </button>
              ))}
            </div>

            <MobileToggle
              label="跟随歌声节拍律动"
              desc="驱动蓝闪蝶展翅、声波地平、冲击波与光环实时随节拍跳动"
              checked={lyricsCfg.audio_reactive !== false}
              onChange={(v) => updateLyrics({ audio_reactive: v }, true)}
            />
            <MobileToggle
              label="显示上下句预告"
              desc="仅控制 OBS / Spout 歌词源，不影响提词器"
              checked={lyricsCfg.show_prev_next}
              onChange={(v) => updateLyrics({ show_prev_next: v }, true)}
            />
            <MobileToggle
              label="显示中文翻译"
              checked={lyricsCfg.show_translation}
              onChange={(v) => updateLyrics({ show_translation: v }, true)}
            />
            <MobileToggle
              label="显示罗马音 / 粤拼"
              checked={lyricsCfg.show_roma ?? true}
              onChange={(v) => updateLyrics({ show_roma: v }, true)}
            />
            <MobileToggle
              label="显示日语振假名 (Ruby)"
              checked={lyricsCfg.show_furigana ?? true}
              onChange={(v) => updateLyrics({ show_furigana: v }, true)}
            />
            <MobileSlider
              label="舞台光效与粒子强度"
              valueText={`${Math.round((lyricsCfg.stage_fx_intensity ?? 1) * 100)}%`}
              min={0}
              max={1.8}
              step={0.05}
              value={lyricsCfg.stage_fx_intensity ?? 1}
              onChange={(v) => updateLyrics({ stage_fx_intensity: v })}
            />
            <MobileSlider
              label="逐字动效幅度"
              valueText={`${Math.round((lyricsCfg.motion_intensity ?? 1) * 100)}%`}
              min={0.2}
              max={1.8}
              step={0.05}
              value={lyricsCfg.motion_intensity ?? 1}
              onChange={(v) => updateLyrics({ motion_intensity: v })}
            />
            <MobileSlider
              label="上下句间距"
              valueText={`${Math.round(lyricsCfg.context_line_gap ?? 6)}px`}
              min={0}
              max={24}
              step={1}
              value={lyricsCfg.context_line_gap ?? 6}
              onChange={(v) => updateLyrics({ context_line_gap: v })}
            />
            <MobileSlider
              label="歌词条宽度"
              valueText={`${lyricsCfg.width}px`}
              min={360}
              max={1400}
              step={20}
              value={lyricsCfg.width}
              onChange={(v) => updateLyrics({ width: v })}
            />
            <MobileSlider
              label="整体缩放"
              valueText={`${Math.round(lyricsCfg.scale * 100)}%`}
              min={0.5}
              max={2.0}
              step={0.05}
              value={lyricsCfg.scale}
              onChange={(v) => updateLyrics({ scale: v })}
            />
          </div>
        )}

        {channel === "lyrics" && bank === "color" && (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--canto-surface-2)] p-1">
              {(
                [
                  { id: "custom", label: "自由配色" },
                  { id: "cover_auto", label: "随封面换色" },
                ] as const
              ).map((cm) => (
                <button
                  key={cm.id}
                  type="button"
                  onClick={() => updateLyrics({ color_mode: cm.id }, true)}
                  className={`rounded-lg py-1.5 text-[11px] font-medium ${
                    (lyricsCfg.color_mode ?? "custom") === cm.id
                      ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                      : "text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {cm.label}
                </button>
              ))}
            </div>

            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <div className="mb-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                一键套用直播间配色
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {LYRICS_COLOR_PALETTES.map((p) => {
                  const matched =
                    (lyricsCfg.color_mode ?? "custom") !== "cover_auto" &&
                    lyricsCfg.accent_color.toLowerCase() === p.accent_color.toLowerCase() &&
                    (lyricsCfg.stroke_color ?? "#000000").toLowerCase() ===
                      p.stroke_color.toLowerCase();
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        updateLyrics(
                          {
                            color_mode: "custom",
                            accent_color: p.accent_color,
                            accent_secondary_color: p.accent_secondary_color,
                            unfilled_color: p.unfilled_color,
                            text_color: p.text_color,
                            roma_color: p.roma_color,
                            stroke_color: p.stroke_color,
                          },
                          true,
                        )
                      }
                      className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-[11px] ${
                        matched
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12 font-semibold text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)]"
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/25"
                        style={{
                          background: `linear-gradient(135deg, ${p.accent_color}, ${p.accent_secondary_color})`,
                          boxShadow: `0 0 0 1.5px ${p.stroke_color}`,
                        }}
                      />
                      <span className="truncate">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                updateLyrics({ color_mode: "custom", accent_color: overlay.accent_color }, true)
              }
              className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] py-2 text-[11px] font-medium text-[var(--canto-ink-secondary)]"
            >
              一键同步点歌板强调色 ({overlay.accent_color})
            </button>
            <MobileColorSwatches
              label="已唱主色"
              value={lyricsCfg.accent_color}
              onChange={(c) => updateLyrics({ color_mode: "custom", accent_color: c })}
            />
            <MobileColorSwatches
              label="流光副色"
              value={lyricsCfg.accent_secondary_color || "#fff3d1"}
              onChange={(c) => updateLyrics({ color_mode: "custom", accent_secondary_color: c })}
              showPresets={false}
            />
            <MobileColorSwatches
              label="描边与阴影色"
              value={lyricsCfg.stroke_color || "#000000"}
              onChange={(c) => updateLyrics({ stroke_color: c })}
              showPresets={false}
            />
            <MobileColorSwatches
              label="翻译与上下句色"
              value={lyricsCfg.text_color}
              onChange={(c) => updateLyrics({ text_color: c })}
              showPresets={false}
            />
            <MobileSlider
              label="唱字发光强度"
              valueText={`${Math.round((lyricsCfg.glow_intensity ?? 1) * 100)}%`}
              min={0}
              max={2}
              step={0.05}
              value={lyricsCfg.glow_intensity ?? 1}
              onChange={(v) => updateLyrics({ glow_intensity: v })}
            />
            <MobileSlider
              label="立体阴影深度"
              valueText={`${Math.round((lyricsCfg.text_shadow_strength ?? 0.85) * 100)}%`}
              min={0}
              max={1.5}
              step={0.05}
              value={lyricsCfg.text_shadow_strength ?? 0.85}
              onChange={(v) => updateLyrics({ text_shadow_strength: v })}
            />
            <MobileSlider
              label="字体不透明度"
              valueText={`${Math.round((lyricsCfg.text_opacity ?? 1) * 100)}%`}
              min={0.2}
              max={1}
              step={0.02}
              value={lyricsCfg.text_opacity ?? 1}
              onChange={(v) => updateLyrics({ text_opacity: v, opacity: 1 })}
            />
            <MobileSlider
              label="底板不透明度"
              valueText={
                lyricsCfg.theme === "transparent"
                  ? "无底板"
                  : `${Math.round((lyricsCfg.bg_opacity ?? 0.78) * 100)}%`
              }
              min={0}
              max={1}
              step={0.02}
              value={lyricsCfg.bg_opacity ?? 0.78}
              onChange={(v) => updateLyrics({ bg_opacity: v })}
            />
            {lyricsCfg.theme !== "transparent" && (
              <MobileSlider
                label="底板圆角"
                valueText={`${lyricsCfg.corner_radius}px`}
                min={0}
                max={48}
                step={2}
                value={lyricsCfg.corner_radius}
                onChange={(v) => updateLyrics({ corner_radius: v })}
              />
            )}
            <MobileToggle
              label="唱句高亮辉光"
              checked={lyricsCfg.active_glow ?? true}
              onChange={(v) => updateLyrics({ active_glow: v }, true)}
            />
            <MobileToggle
              label="启用逐字与切行动效"
              checked={lyricsCfg.enable_animations}
              onChange={(v) => updateLyrics({ enable_animations: v }, true)}
            />
          </div>
        )}

        {channel === "lyrics" && bank === "type" && (
          <div className="flex flex-col gap-2.5">
            <MobileFontSelect
              label="歌词字体"
              value={lyricsCfg.font_family ?? ""}
              fonts={systemFonts}
              loading={loadingFonts}
              onRefresh={() => void loadFonts()}
              onChange={(f) => updateLyrics({ font_family: f }, true)}
            />
            <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70 p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--canto-ink-secondary)]">字体粗细</span>
                <span className="canto-mono font-semibold text-[var(--canto-accent)]">
                  {lyricsCfg.font_weight ?? 800}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {(
                  [
                    { value: 400, label: "常规" },
                    { value: 600, label: "半粗" },
                    { value: 700, label: "粗体" },
                    { value: 800, label: "特粗" },
                    { value: 900, label: "超黑" },
                  ] as const
                ).map((w) => (
                  <button
                    key={w.value}
                    type="button"
                    onClick={() => updateLyrics({ font_weight: w.value }, true)}
                    className={`rounded-lg py-1.5 text-[11px] font-medium ${
                      (lyricsCfg.font_weight ?? 800) === w.value
                        ? "bg-[var(--canto-accent)] text-[#161410] font-semibold"
                        : "bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]"
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
            <MobileSlider
              label="主词字号倍率"
              valueText={`${Math.round(lyricsCfg.font_scale * 100)}%`}
              min={0.65}
              max={2.4}
              step={0.05}
              value={lyricsCfg.font_scale}
              onChange={(v) => updateLyrics({ font_scale: v })}
            />
            <MobileSlider
              label="翻译 / 音译比例"
              valueText={`${Math.round((lyricsCfg.sub_font_scale ?? 0.85) * 100)}%`}
              min={0.55}
              max={1.35}
              step={0.05}
              value={lyricsCfg.sub_font_scale ?? 0.85}
              onChange={(v) => updateLyrics({ sub_font_scale: v })}
            />
            <MobileSlider
              label="歌词字距"
              valueText={`${(lyricsCfg.letter_spacing ?? 1).toFixed(1)}px`}
              min={-2}
              max={16}
              step={0.5}
              value={lyricsCfg.letter_spacing ?? 1}
              onChange={(v) => updateLyrics({ letter_spacing: v })}
            />
            <MobileSlider
              label="歌词行距"
              valueText={`${(lyricsCfg.line_height ?? 1.45).toFixed(2)}`}
              min={1.0}
              max={2.2}
              step={0.05}
              value={lyricsCfg.line_height ?? 1.45}
              onChange={(v) => updateLyrics({ line_height: v })}
            />
            <MobileSlider
              label="描边粗细"
              valueText={`${(lyricsCfg.stroke_width ?? 2).toFixed(1)}px`}
              min={0}
              max={6}
              step={0.5}
              value={lyricsCfg.stroke_width ?? 2}
              onChange={(v) => updateLyrics({ stroke_width: v })}
            />
          </div>
        )}

        {/* ================= CH-04: SPECTRUM ================= */}
        {channel === "spectrum" && bank === "layout" && (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2">
              {SPECTRUM_STYLES.map((st) => {
                const active = spectrumCfg.style === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => updateSpectrum({ style: st.id }, true)}
                    className={`flex flex-col items-start rounded-2xl border p-2.5 text-left ${
                      active
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/12"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)]/70"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--canto-ink-primary)]">
                        <Waves className="h-3.5 w-3.5" style={{ color: st.accent }} />
                        {st.name}
                      </span>
                      {active && <Check className="h-3.5 w-3.5 text-[var(--canto-accent)]" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[10px] text-[var(--canto-ink-muted)]">{st.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SPECTRUM_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => updateSpectrum({ theme: t.id }, true)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium ${
                    spectrumCfg.theme === t.id
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
                  }`}
                >
                  {t.name}
                </button>
              ))}
            </div>

            <MobileSlider
              label="频段柱数量"
              valueText={`${spectrumCfg.bar_count} 段`}
              min={16}
              max={64}
              step={4}
              value={spectrumCfg.bar_count}
              onChange={(v) => updateSpectrum({ bar_count: v })}
            />
            <MobileSlider
              label="画布宽度"
              valueText={`${spectrumCfg.width}px`}
              min={260}
              max={1600}
              step={20}
              value={spectrumCfg.width}
              onChange={(v) => updateSpectrum({ width: v })}
            />
            <MobileSlider
              label="画布高度"
              valueText={`${spectrumCfg.height}px`}
              min={60}
              max={420}
              step={10}
              value={spectrumCfg.height}
              onChange={(v) => updateSpectrum({ height: v })}
            />
            <MobileSlider
              label="律动灵敏度"
              valueText={`${Math.round(spectrumCfg.sensitivity * 100)}%`}
              min={0.4}
              max={2.2}
              step={0.05}
              value={spectrumCfg.sensitivity}
              onChange={(v) => updateSpectrum({ sensitivity: v })}
            />
            <MobileSlider
              label="整体缩放"
              valueText={`${Math.round(spectrumCfg.scale * 100)}%`}
              min={0.6}
              max={1.6}
              step={0.05}
              value={spectrumCfg.scale}
              onChange={(v) => updateSpectrum({ scale: v })}
            />
          </div>
        )}

        {channel === "spectrum" && bank === "color" && (
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--canto-surface-2)] p-1">
              {[
                { id: "accent", label: "双色渐变" },
                { id: "cover_auto", label: "封面取色" },
                { id: "rainbow", label: "极光彩虹" },
              ].map((cm) => (
                <button
                  key={cm.id}
                  type="button"
                  onClick={() => updateSpectrum({ color_mode: cm.id }, true)}
                  className={`rounded-lg py-1.5 text-[11px] font-medium ${
                    spectrumCfg.color_mode === cm.id
                      ? "bg-[var(--canto-surface-1)] text-[var(--canto-ink-primary)] shadow-sm"
                      : "text-[var(--canto-ink-muted)]"
                  }`}
                >
                  {cm.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => updateSpectrum({ accent_color: overlay.accent_color }, true)}
              className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] py-2 text-[11px] font-medium text-[var(--canto-ink-secondary)]"
            >
              一键同步点歌板强调色 ({overlay.accent_color})
            </button>
            <MobileColorSwatches
              label="主频谱色"
              value={spectrumCfg.accent_color}
              onChange={(c) => updateSpectrum({ accent_color: c })}
            />
            <MobileColorSwatches
              label="副渐变色"
              value={spectrumCfg.secondary_color}
              onChange={(c) => updateSpectrum({ secondary_color: c })}
              showPresets={false}
            />
            <MobileSlider
              label="不透明度"
              valueText={`${Math.round(spectrumCfg.opacity * 100)}%`}
              min={0.2}
              max={1}
              step={0.02}
              value={spectrumCfg.opacity}
              onChange={(v) => updateSpectrum({ opacity: v })}
            />
            <MobileSlider
              label="底板圆角"
              valueText={`${spectrumCfg.corner_radius}px`}
              min={0}
              max={36}
              step={2}
              value={spectrumCfg.corner_radius}
              onChange={(v) => updateSpectrum({ corner_radius: v })}
            />
            <MobileToggle
              label="霓虹发光辉光"
              checked={spectrumCfg.glow}
              onChange={(v) => updateSpectrum({ glow: v }, true)}
            />
          </div>
        )}

        {/* ================= CH-05: EFFECT PV ================= */}
        {channel === "effect" && (
          <RemoteDarkroomEffectChannel
            effectCfg={effectCfg}
            boardAccent={overlay.accent_color}
            mods={mods}
            systemFonts={systemFonts}
            loadingFonts={loadingFonts}
            onRefreshFonts={() => void loadFonts()}
            onSwitchMode={(mode, label) => {
              // Single serialized write path (eliminates WS + HTTP double-write race)
              updateEffect({ mode }, true);
              onToast("success", `特效文字 PV 已切换：${label || mode}`);
            }}
            onUpdateEffect={(patch) => updateEffect(patch)}
          />
        )}
      </section>

      <div className="flex items-center justify-center gap-1.5 text-[10px] text-[var(--canto-ink-muted)]">
        <Layers className="h-3 w-3" />
        <span>所有调色实时同步至主机与 OBS 独立浏览器源</span>
        <Sparkles className="h-3 w-3" />
      </div>
    </div>
  );
});
RemoteDarkroomTab.displayName = "RemoteDarkroomTab";
