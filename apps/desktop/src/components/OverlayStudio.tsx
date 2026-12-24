import React, { Suspense, useEffect, useRef, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  Film,
  Layers,
  Layout,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Music2,
  Palette,
  Radio,
  Sparkles,
  Zap,
} from "lucide-react";
import { fireflyApi } from "../api/bridge";
import {
  stageOutputToNowPlaying,
  type NowPlaying,
  type PlayerStatus,
  type StageSnapshot,
} from "../types";
import { ObsOverlayView, type ObsWidgetMode } from "./ObsOverlayView";
import {
  DanmakuOverlayWidget,
  type DanmakuAuditionFxSignal,
} from "./danmaku/DanmakuOverlayWidget";
import { normalizeCantoThemeId } from "./theme/cantoThemeSuites";
import { useCoverColors } from "../utils/coverColor";
import { resolveLocalAssetUrl } from "../utils/videoFade";
import type { CompositeWidgetId } from "./StageCompositeView";
import {
  DEMO_AUDIO_NOW_PLAYING,
  DEMO_QUEUE,
  DEMO_VIDEO_NOW_PLAYING,
  type DarkroomBackdrop,
  type DarkroomChannel,
} from "./darkroom/darkroomPresets";
import { FilmstripReelDock } from "./darkroom/FilmstripReelDock";
import { GradingConsoleDeck } from "./darkroom/GradingConsoleDeck";
import {
  StageCompositeInspector,
  StageCompositeMonitor,
} from "./darkroom/StageCompositeEditor";
import type { StageOutputTab } from "./darkroom/StageOutputModal";
import { useOverlayStudioState } from "./darkroom/useOverlayStudioState";
import { getActionShortcutLabel } from "../utils/shortcuts";

const StageOutputModal = React.lazy(() =>
  import("./darkroom/StageOutputModal").then((m) => ({ default: m.StageOutputModal })),
);
const ThemeSuiteSyncModal = React.lazy(() =>
  import("./darkroom/ThemeSuiteSyncModal").then((m) => ({ default: m.ThemeSuiteSyncModal })),
);

export interface OverlayFocusRequest {
  channel?: DarkroomChannel;
  outputModal?: StageOutputTab | null;
  seq: number;
}

interface OverlayStudioProps {
  snapshot: StageSnapshot;
  focusRequest?: OverlayFocusRequest | null;
}

const CHANNEL_TABS: {
  id: DarkroomChannel;
  code: string;
  label: string;
  dot: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "board", code: "01", label: "点歌板", dot: "#f5b95f", icon: Layout },
  { id: "video", code: "02", label: "视频源", dot: "#38bdf8", icon: Film },
  { id: "lyrics", code: "03", label: "逐字歌词", dot: "#34d399", icon: Music2 },
  { id: "spectrum", code: "04", label: "音频频谱", dot: "#e879f9", icon: Activity },
  { id: "effect", code: "05", label: "特效 PV", dot: "#fb7185", icon: Sparkles },
  { id: "composite", code: "06", label: "全包舞台", dot: "#2dd4bf", icon: Layers },
  { id: "danmaku", code: "07", label: "弹幕姬", dot: "#fb923c", icon: MessageSquareText },
];

const BACKDROP_MODES: { id: DarkroomBackdrop; label: string }[] = [
  { id: "checker", label: "透明棋盘" },
  { id: "dark", label: "暗场夜播" },
  { id: "light", label: "亮场游戏" },
  { id: "stage", label: "剧场暖幕" },
];

function formatAspectTag(w: number, h: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = w / d;
  const rh = h / d;
  if (rw === 8 && rh === 5) return "16:10";
  if (rw === 5 && rh === 8) return "10:16";
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  if (Math.abs(w / h - 21 / 9) < 0.08) return "21:9";
  if (Math.abs(w / h - 32 / 9) < 0.08) return "32:9";
  return `${(w / h).toFixed(2)}:1`;
}

/**
 * 『04 放映室 · 暗房放映机与 35mm 调色控制台』
 * - Single-viewport zero-page-scroll broadcast screening studio
 * - Top unified 6-channel switcher rail + quick active URL copy + OBS/Spout2 modal triggers + Cinema Expand
 * - Left Calibrated Reference Monitor (data-obs-monitor daylight shield, 4-surface backdrop, 1:1 WYSIWYG)
 * - Bottom 35mm Contact-Sheet Filmstrip Reel (18 visualizers + Folium mods / live theme & LUT auditioning)
 * - Right Braun 3-Bank Grading Console (Layout / Color / Type / Mods) or Composite Inspector
 */
export const OverlayStudio: React.FC<OverlayStudioProps> = ({
  snapshot,
  focusRequest = null,
}) => {
  const [activeChannel, setActiveChannel] = useState<DarkroomChannel>(
    focusRequest?.channel ?? "board",
  );
  const [useDemoData, setUseDemoData] = useState(true);
  const [backdrop, setBackdrop] = useState<DarkroomBackdrop>("checker");
  const [cinemaExpanded, setCinemaExpanded] = useState(false);
  const [outputModalTab, setOutputModalTab] = useState<StageOutputTab | null>(
    focusRequest?.outputModal ?? null,
  );
  const [suiteModalOpen, setSuiteModalOpen] = useState(false);
  const [danmakuAuditionFx, setDanmakuAuditionFx] = useState<DanmakuAuditionFxSignal | null>(null);
  const [danmakuArrivalSeq, setDanmakuArrivalSeq] = useState(0);
  const auditionCountRef = useRef(0);
  const lastFocusSeqRef = useRef<number>(focusRequest?.seq ?? 0);

  const triggerDanmakuAuditionFx = (
    opts?: Omit<DanmakuAuditionFxSignal, "seq">,
  ) => {
    const kinds: readonly ("gift" | "guard" | "super_chat")[] = ["gift", "guard", "super_chat"];
    const nextSeq = auditionCountRef.current + 1;
    auditionCountRef.current = nextSeq;
    if (opts) {
      setDanmakuAuditionFx({ seq: nextSeq, ...opts });
    } else {
      setDanmakuAuditionFx({ seq: nextSeq, kind: kinds[(nextSeq - 1) % kinds.length] });
    }
  };
  const triggerDanmakuArrival = () => {
    setDanmakuArrivalSeq((v) => v + 1);
  };

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusRequest.seq;
    if (focusRequest.channel) setActiveChannel(focusRequest.channel);
    if (focusRequest.outputModal !== undefined) {
      setOutputModalTab(focusRequest.outputModal);
    }
  }, [focusRequest]);

  // CH-06 visual selection & guide overlays
  const [selectedCompositeWidget, setSelectedCompositeWidget] = useState<CompositeWidgetId | null>(
    "board",
  );
  const [showCompositeAvatar, setShowCompositeAvatar] = useState(true);
  const [showCompositeVideoPlaceholder, setShowCompositeVideoPlaceholder] = useState(true);

  // Real-time Monitor Viewport Measurements (Width & Height for exact zero-clip fit)
  const previewHostRef = useRef<HTMLDivElement | null>(null);
  const previewInnerRef = useRef<HTMLDivElement | null>(null);
  const [previewHostSize, setPreviewHostSize] = useState<{ w: number; h: number }>({
    w: 720,
    h: 440,
  });
  const [previewContentSize, setPreviewContentSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });

  useEffect(() => {
    const host = previewHostRef.current;
    const inner = previewInnerRef.current;
    if (!host && !inner) return;
    const measure = () => {
      if (host) {
        const w = host.clientWidth;
        const h = host.clientHeight;
        setPreviewHostSize((prev) =>
          Math.abs(prev.w - w) < 2 && Math.abs(prev.h - h) < 2 ? prev : { w, h },
        );
      }
      if (inner) {
        const w = inner.offsetWidth;
        const h = inner.offsetHeight;
        setPreviewContentSize((prev) =>
          Math.abs(prev.w - w) < 1 && Math.abs(prev.h - h) < 1 ? prev : { w, h },
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    if (host) ro.observe(host);
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [activeChannel, cinemaExpanded]);

  const studio = useOverlayStudioState({
    snapshot,
    activeChannel,
    useDemoData,
    previewHostSize,
  });

  // Follow exact same stage routing as live `overlay-main.tsx` for 1:1 WYSIWYG
  let routedLiveNp: NowPlaying | null = snapshot.now_playing ?? null;
  let routedLiveStatus: PlayerStatus = snapshot.status;
  let routedLiveRate =
    routedLiveNp?.effective_mode === "video_stage" ? snapshot.config.video_playback_rate ?? 1 : 1;

  if (activeChannel !== "video") {
    if (studio.urlSourceMode === "wesing") {
      if (snapshot.wesing_output) {
        routedLiveNp = stageOutputToNowPlaying(snapshot.wesing_output);
        routedLiveStatus = snapshot.wesing_output.status;
        routedLiveRate = snapshot.wesing_output.playback_rate ?? 1;
      } else {
        routedLiveNp = null;
        routedLiveStatus = "idle";
      }
    } else if (studio.urlSourceMode === "auto" && snapshot.stage_output) {
      const isExt = snapshot.stage_output.source !== "internal";
      const allowExt =
        activeChannel === "lyrics" ||
        activeChannel === "spectrum" ||
        snapshot.config.capture?.show_external_on_board !== false;
      if (isExt && allowExt) {
        routedLiveNp = stageOutputToNowPlaying(snapshot.stage_output);
        routedLiveStatus = snapshot.stage_output.status;
        routedLiveRate = snapshot.stage_output.playback_rate ?? 1;
      }
    }
  }

  const demoNow = activeChannel === "video" ? DEMO_VIDEO_NOW_PLAYING : DEMO_AUDIO_NOW_PLAYING;
  const needVideoDemoFallback =
    useDemoData && activeChannel === "video" && routedLiveNp?.effective_mode !== "video_stage";
  const previewNowPlaying =
    (useDemoData && !routedLiveNp) || needVideoDemoFallback ? demoNow : routedLiveNp;
  const previewQueue = useDemoData && snapshot.queue.length === 0 ? DEMO_QUEUE : snapshot.queue;
  const previewStatus: PlayerStatus =
    (useDemoData && !routedLiveNp) || needVideoDemoFallback ? "playing" : routedLiveStatus;
  const danmakuPreviewCoverUrl = resolveLocalAssetUrl(previewNowPlaying?.item.media.cover.url);
  const danmakuPreviewCoverPalette = useCoverColors(
    danmakuPreviewCoverUrl,
    activeChannel === "danmaku" && studio.danmakuCfg.color_mode === "cover_auto",
    snapshot.config.server_port,
  );
  const effectivePreviewWidget: ObsWidgetMode =
    activeChannel === "effect" || activeChannel === "composite" || activeChannel === "danmaku"
      ? "lyrics"
      : activeChannel === "board" && !studio.separateVideo
        ? "all"
        : activeChannel;

  // Non-effect monitor auto-fit (scales smoothly by BOTH width & height so nothing clips)
  const isFluidVideo = effectivePreviewWidget === "video" && studio.videoCfg.fill_canvas;
  const nonEffectAvailW = Math.max(120, previewHostSize.w - 36);
  const nonEffectAvailH = Math.max(120, previewHostSize.h - 36);
  const nonEffectFitScale =
    activeChannel !== "effect" &&
    activeChannel !== "composite" &&
    !isFluidVideo &&
    previewContentSize.w > 0 &&
    previewContentSize.h > 0
      ? Math.max(
          0.25,
          Math.min(
            1,
            nonEffectAvailW / previewContentSize.w,
            nonEffectAvailH / previewContentSize.h,
          ),
        )
      : 1;

  const backdropStyle: React.CSSProperties | undefined =
    backdrop === "stage"
      ? {
          background:
            "radial-gradient(65% 65% at 24% 22%, rgba(245,185,95,0.22), transparent 62%), radial-gradient(60% 60% at 78% 76%, rgba(190,24,93,0.18), transparent 66%), linear-gradient(145deg, #17120f 0%, #1d1516 50%, #0e0c10 100%)",
        }
      : undefined;

  const backdropClass =
    backdrop === "light"
      ? "preview-backdrop-light"
      : backdrop === "dark"
        ? "preview-backdrop-dark"
        : backdrop === "stage"
          ? ""
          : "checkerboard-bg";

  return (
    <div className="canto-deck relative flex h-full w-full flex-col overflow-hidden pl-[64px] pr-5 pt-11 pb-[86px] sm:pl-[74px] sm:pr-7">
      <div className="mx-auto flex h-full w-full max-w-[1520px] flex-col gap-3">
        {/* TOP UNIFIED BROADCAST FILM-CHANNEL RAIL */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 select-none">
          <div className="flex flex-wrap items-center gap-1.5">
            {CHANNEL_TABS.map((ch) => {
              const Icon = ch.icon;
              const active = activeChannel === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setActiveChannel(ch.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-all ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: ch.dot }}
                  />
                  <span className="canto-mono text-[9.5px] opacity-65">{ch.code}</span>
                  <Icon className="h-3.5 w-3.5" />
                  <span>{ch.label}</span>
                  {ch.id === "effect" && (
                    <span
                      className={`canto-mono rounded-full px-1.5 py-0 text-[9px] ${
                        active
                          ? "bg-black/15"
                          : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                      }`}
                    >
                      {studio.modVisualizers.length > 0
                        ? 18 + studio.modVisualizers.length
                        : studio.effectMods.some((m) => m.enabled)
                          ? "18+"
                          : 18}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Right: Active URL Quick-Copy + Signal Switch + Output Modals + Cinema Expand */}
          <div className="flex flex-wrap items-center gap-1.5">
            {activeChannel === "composite" && studio.isComposite2Layer ? (
              <div className="canto-capsule inline-flex h-8 items-center overflow-hidden rounded-full p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void studio.copyUrl("composite_back", studio.compositeBackUrl)}
                  title={`复制 OBS 后景（皮套后）链接：${studio.compositeBackUrl}`}
                  className="inline-flex h-full items-center gap-1 rounded-full px-2.5 font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
                >
                  {studio.copiedKey === "composite_back" ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 text-sky-400" />
                  )}
                  <span>{studio.copiedKey === "composite_back" ? "已复制后景" : "复制后景"}</span>
                </button>
                <span className="h-3.5 w-[1px] bg-[var(--canto-hairline)]" />
                <button
                  type="button"
                  onClick={() => void studio.copyUrl("composite_front", studio.compositeFrontUrl)}
                  title={`复制 OBS 前景（皮套前）链接：${studio.compositeFrontUrl}`}
                  className="inline-flex h-full items-center gap-1 rounded-full px-2.5 font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
                >
                  {studio.copiedKey === "composite_front" ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 text-[var(--canto-accent)]" />
                  )}
                  <span>{studio.copiedKey === "composite_front" ? "已复制前景" : "复制前景"}</span>
                </button>
              </div>
            ) : (
              <div className="canto-capsule inline-flex h-8 items-center overflow-hidden rounded-full p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() =>
                    void studio.copyUrl(studio.activeSourceCard.key, studio.activeSourceCard.url)
                  }
                  title={`一键复制当前频道 OBS 地址：${studio.activeSourceCard.url}`}
                  className="inline-flex h-full items-center gap-1.5 rounded-full px-2.5 font-medium text-[var(--canto-ink)] transition-colors hover:bg-[var(--canto-surface-hover)]"
                >
                  {studio.copiedKey === studio.activeSourceCard.key ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3 text-[var(--canto-accent)]" />
                  )}
                  <span>
                    {studio.copiedKey === studio.activeSourceCard.key ? "已复制链接" : "复制本源"}
                  </span>
                </button>
                <span className="h-3.5 w-[1px] bg-[var(--canto-hairline)]" />
                <button
                  type="button"
                  onClick={() =>
                    fireflyApi.openExternalUrl(studio.activeSourceCard.url).catch(() => {})
                  }
                  title="在系统浏览器打开当前 OBS 源预览"
                  className="flex h-full items-center justify-center rounded-full px-2 text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                >
                  <ExternalLink className="h-3 w-3" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setSuiteModalOpen(true)}
              title="将内置主题或工坊主题包一键同步到点歌板 / 逐字歌词 / 弹幕姬（保留各自排版与字号）"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-3 text-[11px] font-semibold text-[var(--canto-accent)] transition-all hover:bg-[var(--canto-accent)] hover:text-black"
            >
              <Palette className="h-3.5 w-3.5" />
              <span>主题套装</span>
            </button>

            <button
              type="button"
              onClick={() => setUseDemoData((v) => !v)}
              title="在内置演示曲目与当前实时播放信号间切换预览"
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-all ${
                useDemoData
                  ? "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] text-[var(--canto-ink)]"
                  : "border-emerald-500/45 bg-emerald-500/12 text-emerald-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  useDemoData
                    ? "bg-[var(--canto-accent)]"
                    : "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                }`}
              />
              <span>{useDemoData ? "演示样片" : "实况信号"}</span>
            </button>

            <button
              type="button"
              onClick={() => setOutputModalTab("spout")}
              title="用 Spout2 把透明画面直接送进 Shoost、VTS 工作流或 OBS"
              className="canto-capsule inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  studio.spoutStatus?.running
                    ? "animate-pulse bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                    : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              <Zap className="h-3 w-3 text-[var(--canto-accent)]" />
              <span>
                {studio.spoutStatus?.running
                  ? `直连中 · ${studio.spoutStatus.active_sender_count}路`
                  : "画面直连"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setOutputModalTab("obs")}
              title="一键把画面加进 OBS，或复制链接给 OBS / B 站直播姬"
              className="canto-capsule inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold text-[var(--canto-ink)] transition-all hover:border-[var(--canto-accent)]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  studio.obsStatus?.ws_authenticated
                    ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                    : studio.obsStatus?.obs_running
                      ? "bg-[var(--canto-accent)]"
                      : "bg-[var(--canto-hairline-strong)]"
                }`}
              />
              <Radio className="h-3 w-3 text-[var(--canto-accent)]" />
              <span>{studio.obsStatus?.ws_authenticated ? "OBS 已连接" : "接到 OBS"}</span>
            </button>

            <button
              type="button"
              onClick={() => setCinemaExpanded((v) => !v)}
              title={cinemaExpanded ? "恢复双翼调色布局" : "收起右侧调色台，进入全宽剧场审片"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium transition-all ${
                cinemaExpanded
                  ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {cinemaExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">{cinemaExpanded ? "退出扩幕" : "剧场扩幕"}</span>
            </button>
          </div>
        </header>

        {/* MAIN DARKROOM SPLIT STAGE */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
          {/* LEFT WING: CALIBRATED BROADCAST REFERENCE MONITOR + BOTTOM 35MM FILMSTRIP */}
          <div
            className={`flex min-h-0 flex-col gap-2.5 ${
              cinemaExpanded ? "lg:col-span-12" : "lg:col-span-7 xl:col-span-8"
            }`}
          >
            <section className="canto-glass-sheet relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
              {/* Monitor Bezel Telemetry Top Strip */}
              <div className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2 text-[11px] text-[var(--canto-ink-secondary)] select-none">
                <div className="canto-mono flex min-w-0 items-center gap-2 text-[10px] tracking-[0.12em]">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      useDemoData
                        ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]"
                        : "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                    }`}
                  />
                  <span className="shrink-0 font-semibold text-[var(--canto-ink)]">
                    {studio.activeSourceCard.code} ·{" "}
                    {CHANNEL_TABS.find((c) => c.id === activeChannel)?.label}
                  </span>
                  <span className="hidden opacity-35 sm:inline">·</span>
                  <span className="hidden truncate text-[var(--canto-ink-muted)] sm:inline">
                    {activeChannel === "effect"
                      ? `${formatAspectTag(studio.effW, studio.effH)} · ${studio.effW}×${studio.effH} @60fps · ${Math.round(studio.effectFitScale * 100)}%`
                      : activeChannel === "composite"
                        ? `${formatAspectTag(studio.spoutCfg.stage_composite.width || 1920, studio.spoutCfg.stage_composite.height || 1080)} · ${studio.spoutCfg.stage_composite.width || 1920}×${studio.spoutCfg.stage_composite.height || 1080} · 拖拽排版`
                        : nonEffectFitScale < 0.999
                          ? `1:1 实时监视 · ${Math.round(nonEffectFitScale * 100)}%`
                          : "1:1 真实像素监视"}
                  </span>
                </div>

                {/* Universal 4-Surface Backdrop Switcher */}
                <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                  {BACKDROP_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setBackdrop(m.id)}
                      className={`rounded-md px-2 py-0.5 transition-colors ${
                        backdrop === m.id
                          ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                          : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Monitor Screening Glass Viewport */}
              <div
                ref={previewHostRef}
                data-obs-monitor="true"
                style={backdropStyle}
                className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 ${backdropClass}`}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-3 h-3 w-3 border-l border-t border-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-3 h-3 w-3 border-r border-t border-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-3 left-3 h-3 w-3 border-b border-l border-white/25"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-3 right-3 h-3 w-3 border-b border-r border-white/25"
                />

                {activeChannel === "composite" ? (
                  <StageCompositeMonitor
                    spoutConfig={studio.spoutCfg}
                    overlay={studio.overlay}
                    effectCfg={studio.effectCfg}
                    danmaku={studio.danmakuCfg}
                    stageSource={studio.urlSourceMode}
                    status={previewStatus}
                    nowPlaying={previewNowPlaying}
                    videoNowPlaying={snapshot.now_playing ?? null}
                    videoStatus={snapshot.status}
                    queue={previewQueue}
                    diange={snapshot.config.diange}
                    qiege={snapshot.config.qiege}
                    lyricOffsetMs={studio.effectiveLyricOffsetMs}
                    serverPort={snapshot.config.server_port}
                    useDemoData={useDemoData}
                    effectPreviewBase={studio.effectPreviewBase}
                    hostSize={previewHostSize}
                    selectedWidget={selectedCompositeWidget}
                    onSelectWidget={setSelectedCompositeWidget}
                    showAvatarSilhouette={showCompositeAvatar}
                    showVideoPlaceholder={showCompositeVideoPlaceholder}
                    effectiveLyricPlane={snapshot.effective_lyric_plane ?? null}
                    onChangePlacement={studio.handleCompositePlacementChange}
                  />
                ) : activeChannel === "effect" ? (
                  <div
                    className="relative overflow-hidden rounded-xl border border-white/20 shadow-[0_20px_54px_rgba(0,0,0,0.52)]"
                    style={{
                      width: `${Math.max(120, Math.round(studio.effW * studio.effectFitScale))}px`,
                      height: `${Math.max(120, Math.round(studio.effH * studio.effectFitScale))}px`,
                    }}
                  >
                    <iframe
                      ref={studio.effectIframeRef}
                      src={studio.effectPreviewUrl}
                      title="歌匣特效字幕源实时预览"
                      className="border-0 bg-transparent"
                      style={{
                        width: `${studio.effW}px`,
                        height: `${studio.effH}px`,
                        transform: `scale(${studio.effectFitScale})`,
                        transformOrigin: "top left",
                      }}
                      allow="autoplay"
                    />
                  </div>
                ) : (
                  <div
                    className={isFluidVideo ? "w-full max-w-[780px]" : undefined}
                    style={
                      !isFluidVideo && nonEffectFitScale < 0.999 && previewContentSize.w > 0
                        ? {
                            width: `${Math.ceil(previewContentSize.w * nonEffectFitScale)}px`,
                            height:
                              previewContentSize.h > 0
                                ? `${Math.ceil(previewContentSize.h * nonEffectFitScale)}px`
                                : undefined,
                            flexShrink: 0,
                          }
                        : undefined
                    }
                  >
                    <div
                      ref={previewInnerRef}
                      className={isFluidVideo ? "w-full" : "inline-block"}
                      style={
                        !isFluidVideo && nonEffectFitScale < 0.999
                          ? {
                              transform: `scale(${nonEffectFitScale})`,
                              transformOrigin: "top left",
                            }
                          : undefined
                      }
                    >
                      {activeChannel === "danmaku" ? (
                        <DanmakuOverlayWidget
                          serverPort={snapshot.config.server_port}
                          config={studio.danmakuCfg}
                          forceDemoOnly={useDemoData}
                          demoWhenIdle={useDemoData}
                          coverPalette={danmakuPreviewCoverPalette}
                          auditionFxSignal={danmakuAuditionFx}
                          auditionArrivalSeq={danmakuArrivalSeq}
                        />
                      ) : (
                        <ObsOverlayView
                          widget={effectivePreviewWidget}
                          stageSource={studio.urlSourceMode}
                          status={previewStatus}
                          nowPlaying={previewNowPlaying}
                          queue={previewQueue}
                          overlay={studio.overlay}
                          diange={snapshot.config.diange}
                          qiege={snapshot.config.qiege}
                          volume={snapshot.config.video_volume ?? snapshot.config.volume}
                          muted={true}
                          pauseFadeEnabled={snapshot.config.pause_fade_enabled !== false}
                          pauseFadeMs={snapshot.config.pause_fade_ms ?? 450}
                          videoPlaybackRate={routedLiveRate}
                          lyricOffsetMs={studio.effectiveLyricOffsetMs}
                          serverPort={snapshot.config.server_port}
                          demoClockLoop={
                            useDemoData &&
                            ((activeChannel === "lyrics" && !routedLiveNp) ||
                              (activeChannel === "spectrum" && routedLiveStatus !== "playing"))
                          }
                          isLiveObs={false}
                          audioEnabled={false}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* BOTTOM 35MM CONTACT-SHEET FILMSTRIP REEL DOCK */}
            <FilmstripReelDock
              activeChannel={activeChannel}
              activePresetId={studio.activeReelPresetId}
              effectGroupFilter={studio.effectGroupFilter}
              modVisualizers={studio.modVisualizers}
              onChangeEffectGroupFilter={studio.setEffectGroupFilter}
              onSelectPreset={studio.handleSelectReelPreset}
            />
          </div>

          {/* RIGHT WING: GRADING CONSOLE OR COMPOSITE INSPECTOR */}
          {!cinemaExpanded && (
            <div className="min-h-0 lg:col-span-5 xl:col-span-4">
              {activeChannel === "composite" ? (
                <StageCompositeInspector
                  spoutConfig={studio.spoutCfg}
                  effectMode={studio.effectCfg.mode}
                  effectTransparent={Boolean(studio.effectCfg.transparent)}
                  effectiveLyricPlane={snapshot.effective_lyric_plane ?? null}
                  lyricPlaneOverridden={Boolean(snapshot.lyric_plane_overridden)}
                  selectedWidget={selectedCompositeWidget}
                  onSelectWidget={setSelectedCompositeWidget}
                  showAvatarSilhouette={showCompositeAvatar}
                  onToggleAvatarSilhouette={setShowCompositeAvatar}
                  showVideoPlaceholder={showCompositeVideoPlaceholder}
                  onToggleVideoPlaceholder={setShowCompositeVideoPlaceholder}
                  onUpdateSpout={studio.commitSpoutConfig}
                  planeShortcut={getActionShortcutLabel(
                    snapshot.config,
                    "toggle_stage_lyric_plane",
                  )}
                  onToggleLiveLyricPlane={(target) => {
                    fireflyApi.toggleStageLyricPlane(target ?? null).catch(() => {});
                  }}
                  onOpenSpoutModal={() => setOutputModalTab("spout")}
                />
              ) : (
                <GradingConsoleDeck
                  activeChannel={activeChannel}
                  snapshot={snapshot}
                  config={snapshot.config}
                  overlay={studio.overlay}
                  videoCfg={studio.videoCfg}
                  lyricsCfg={studio.lyricsCfg}
                  spectrumCfg={studio.spectrumCfg}
                  effectCfg={studio.effectCfg}
                  danmakuCfg={studio.danmakuCfg}
                  effectiveLyricOffsetMs={studio.effectiveLyricOffsetMs}
                  obsStatus={studio.obsStatus}
                  systemFonts={studio.systemFonts}
                  loadingFonts={studio.loadingFonts}
                  onRefreshFonts={() => void studio.loadSystemFonts()}
                  onUpdateBoard={studio.updateBoard}
                  onUpdateVideo={studio.updateVideo}
                  onUpdateLyrics={studio.updateLyrics}
                  onUpdateSpectrum={studio.updateSpectrum}
                  onUpdateEffect={studio.updateEffect}
                  onUpdateDanmaku={studio.updateDanmaku}
                  onUpdateEffectModeTuning={studio.updateEffectModeTuning}
                  onChangeLyricOffsetMs={(v) =>
                    studio.scheduleSlider("lyric_offset_ms", v, (_latest, val) => {
                      fireflyApi.setLyricOffsetMs(val).catch(() => {});
                    })
                  }
                  effectMods={studio.effectMods}
                  modVisualizers={studio.modVisualizers}
                  modRuntimeErrors={studio.modRuntimeErrors}
                  importingMod={studio.importingMod}
                  modActionMsg={studio.modActionMsg}
                  onImportEffectMod={(file) => void studio.handleImportEffectMod(file)}
                  onToggleEffectMod={(id, enabled, expectedSha256) =>
                    void studio.handleToggleEffectMod(id, enabled, expectedSha256)
                  }
                  onDeleteEffectMod={(id) => void studio.handleDeleteEffectMod(id)}
                  onRefreshMods={() => void studio.loadEffectMods(true)}
                  onUpdatePlayerCapConfig={studio.handleUpdatePlayerCap}
                  onAuditionDanmakuFx={triggerDanmakuAuditionFx}
                  onAuditionDanmakuArrival={triggerDanmakuArrival}
                  onOpenSuiteSync={() => setSuiteModalOpen(true)}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* LAZY 3-CHANNEL ONE-CLICK THEME SUITE SYNC MODAL */}
      {suiteModalOpen && (
        <Suspense fallback={null}>
          <ThemeSuiteSyncModal
            initialTheme={normalizeCantoThemeId(
              activeChannel === "lyrics"
                ? studio.lyricsCfg.theme
                : activeChannel === "danmaku"
                  ? studio.danmakuCfg.theme
                  : studio.overlay.theme,
              "nocturne",
            )}
            currentFontFamily={
              activeChannel === "lyrics"
                ? studio.lyricsCfg.font_family
                : activeChannel === "danmaku"
                  ? studio.danmakuCfg.font_family
                  : studio.overlay.font_family
            }
            onApply={studio.applyThemeSuiteToCoreStages}
            onClose={() => setSuiteModalOpen(false)}
          />
        </Suspense>
      )}

      {/* UNIFIED CANTO STAGE OUTPUT STUDIO (OBS / LIVE + SPOUT2) — mounted only when open */}
      {outputModalTab !== null && (
        <Suspense fallback={null}>
          <StageOutputModal
            tab={outputModalTab}
            onChangeTab={setOutputModalTab}
            onClose={() => setOutputModalTab(null)}
            obsProps={{
              activeChannel,
              onSelectChannel: (ch) => setActiveChannel(ch),
              sourceCards: studio.sourceCards,
              copiedKey: studio.copiedKey,
              onCopyUrl: (key, url) => void studio.copyUrl(key, url),
              separateVideo: studio.separateVideo,
              lyricsSeparate: studio.lyricsSeparate,
              urlSourceMode: studio.urlSourceMode,
              onToggleSeparateVideo: (v) => studio.updateBoard({ separate_video_source: v }),
              onChangeLyricsMode: (mode) => studio.updateBoard({ lyrics_mode: mode }),
              onChangeUrlSourceMode: studio.setUrlSourceMode,
              obsHost: studio.obsHost,
              obsPort: studio.obsPort,
              obsPassword: studio.obsPassword,
              obsHasSavedPw: studio.obsHasSavedPw,
              obsPwCleared: studio.obsPwCleared,
              showObsPw: studio.showObsPw,
              obsStatus: studio.obsStatus,
              probingObs: studio.probingObs,
              selectedScene: studio.selectedScene,
              injectBoard: studio.injectBoard,
              injectVideo: studio.injectVideo,
              injectLyrics: studio.injectLyrics,
              injectSpectrum: studio.injectSpectrum,
              injectEffect: studio.injectEffect,
              injectDanmaku: studio.injectDanmaku,
              injectingObs: studio.injectingObs,
              refreshingObs: studio.refreshingObs,
              obsActionMsg: studio.obsActionMsg,
              onChangeObsHost: studio.setObsHost,
              onChangeObsPort: studio.setObsPort,
              onChangeObsPassword: (v) => {
                studio.setObsPassword(v);
                studio.setObsPwCleared(false);
              },
              onClearObsPw: () => studio.setObsPwCleared(true),
              onToggleShowObsPw: () => studio.setShowObsPw((v) => !v),
              onProbeObs: () => void studio.runProbeObs(),
              onChangeSelectedScene: studio.setSelectedScene,
              onToggleInject: (key, v) => {
                if (key === "board") studio.setInjectBoard(v);
                else if (key === "video") studio.setInjectVideo(v);
                else if (key === "lyrics") studio.setInjectLyrics(v);
                else if (key === "spectrum") studio.setInjectSpectrum(v);
                else if (key === "danmaku") studio.setInjectDanmaku(v);
                else studio.setInjectEffect(v);
              },
              onInjectObs: () => void studio.handleInjectObs(),
              onRefreshObs: () => void studio.handleRefreshObs(),
              config: snapshot.config,
              onUpdatePlayerCapConfig: studio.handleUpdatePlayerCap,
            }}
            spoutProps={{
              config: snapshot.config,
              effectCanvasWidth: studio.effW,
              effectCanvasHeight: studio.effH,
              status: studio.spoutStatus,
              onStatusChange: studio.setSpoutStatus,
              onSwitchVideoAudioToDesktop: studio.handleSwitchVideoAudioToDesktop,
              onOpenCompositeEditor: () => {
                setOutputModalTab(null);
                setActiveChannel("composite");
              },
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
