import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  AlignCenterHorizontal,
  ArrowDown,
  ArrowUp,
  Check,
  Eye,
  Film,
  Image as ImageIcon,
  Layers,
  Layout,
  MessageSquareText,
  Monitor,
  Move,
  Music2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRound,
  Zap,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import { isShortcutRecording } from "../../utils/shortcuts";
import {
  cloneCompositeLayout,
  DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS,
  DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT,
  DEFAULT_PORTRAIT_COMPOSITE_LAYOUT,
  effectiveIncludeEffectBg,
  effectiveIncludeEffectLyrics,
  resolveCompositeLayout,
  resolveCompositePlaneAssignments,
  resolveStageBgSenderName,
  type CompositeEffectLayerMode,
  type CompositeLayoutSet,
  type CompositeLyricAutoPlaneRule,
  type CompositePlane,
  type CompositePlaneAssignments,
  type CompositeWidgetPlacement,
  type DanmakuAssistantConfig,
  type DiangeConfig,
  type EffectWidgetConfig,
  type NowPlaying,
  type ObsSourceParam,
  type OverlayConfig,
  type PlayerStatus,
  type QiegeConfig,
  type QueueItem,
  type SpoutCompositeConfig,
  type SpoutConfig,
  type SpoutStageLightStyle,
} from "../../types";
import { StageViewportContext } from "../../utils/stageViewport";
import {
  StageCompositeView,
  type CompositeMeasuredBox,
  type CompositeWidgetId,
} from "../StageCompositeView";
import { ShoostLayerStackBadge } from "./SpoutSceneIllustrations";

export interface CompositeLayoutTemplate {
  id: string;
  code: string;
  name: string;
  desc: string;
  badge: string;
  accent: string;
  /** Optional canvas resolution hint (only set for portrait template) */
  canvasSize?: { width: number; height: number };
  apply: (current: SpoutCompositeConfig) => SpoutCompositeConfig;
}

export const COMPOSITE_LAYOUT_TEMPLATES: CompositeLayoutTemplate[] = [
  {
    id: "classic_live",
    code: "CMP-01",
    name: "经典直播全包",
    desc: "单路输出，点歌板靠右上，频谱沉底，视频居中画中画",
    badge: "单路",
    accent: "#2dd4bf",
    apply: (cur) => ({
      ...cur,
      effect_layer_mode: "full",
      include_effect: true,
      include_effect_bg: true,
      include_effect_lyrics: true,
      include_stage_light: false,
      include_board: true,
      include_spectrum: true,
      include_lyrics: true,
      allow_lyrics_with_effect: false,
      include_video: true,
      clamp_to_safe_bounds: true,
      landscape_layout: cloneCompositeLayout(DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT),
      portrait_layout: cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT),
    }),
  },
  {
    id: "vtuber_sandwich_center",
    code: "CMP-02",
    name: "VTuber 居中夹心",
    desc: "背景与舞台光在皮套后，特效歌词与全部挂件在皮套前，四角避让 C 位",
    badge: "双层夹心",
    accent: "#fb7185",
    apply: (cur) => ({
      ...cur,
      effect_layer_mode: "fg_only",
      include_effect: true,
      include_effect_bg: true,
      include_effect_lyrics: true,
      plane_assignments: { ...DEFAULT_COMPOSITE_PLANE_ASSIGNMENTS },
      include_stage_light: true,
      include_board: true,
      include_spectrum: true,
      include_lyrics: true,
      allow_lyrics_with_effect: false,
      include_video: true,
      clamp_to_safe_bounds: true,
      landscape_layout: {
        board: { x: 0.85, y: 0.21, scale: 0.86, opacity: 1.0, z_index: 40 },
        lyrics: { x: 0.5, y: 0.84, scale: 0.96, opacity: 1.0, z_index: 30 },
        spectrum: { x: 0.23, y: 0.91, scale: 0.68, opacity: 0.92, z_index: 25 },
        video: { x: 0.22, y: 0.3, scale: 0.68, opacity: 1.0, z_index: 10 },
        danmaku: { x: 0.14, y: 0.54, scale: 0.85, opacity: 1.0, z_index: 35 },
        video_fullscreen: false,
      },
      portrait_layout: {
        board: { x: 0.5, y: 0.13, scale: 0.84, opacity: 1.0, z_index: 40 },
        lyrics: { x: 0.5, y: 0.8, scale: 0.92, opacity: 1.0, z_index: 30 },
        spectrum: { x: 0.5, y: 0.93, scale: 0.86, opacity: 0.92, z_index: 25 },
        video: { x: 0.5, y: 0.34, scale: 0.78, opacity: 1.0, z_index: 10 },
        danmaku: { x: 0.5, y: 0.56, scale: 0.86, opacity: 1.0, z_index: 35 },
        video_fullscreen: false,
      },
    }),
  },
  {
    id: "vtuber_avatar_front",
    code: "CMP-03",
    name: "皮套前置舞台",
    desc: "点歌板、频谱、视频与舞台背景退到皮套背后，仅特效歌词浮在皮套前",
    badge: "皮套 C 位",
    accent: "#38bdf8",
    apply: (cur) => ({
      ...cur,
      effect_layer_mode: "fg_only",
      include_effect: true,
      include_effect_bg: true,
      include_effect_lyrics: true,
      plane_assignments: {
        effect_bg: "back",
        effect_lyrics: "front",
        stage_light: "back",
        board: "back",
        spectrum: "back",
        video: "back",
        lyrics: "front",
        danmaku: "front",
      },
      include_stage_light: true,
      include_board: true,
      include_spectrum: true,
      include_lyrics: true,
      allow_lyrics_with_effect: false,
      include_video: true,
      clamp_to_safe_bounds: true,
      landscape_layout: {
        board: { x: 0.85, y: 0.21, scale: 0.88, opacity: 1.0, z_index: 40 },
        lyrics: { x: 0.5, y: 0.84, scale: 0.96, opacity: 1.0, z_index: 30 },
        spectrum: { x: 0.5, y: 0.92, scale: 0.86, opacity: 0.92, z_index: 25 },
        video: { x: 0.22, y: 0.3, scale: 0.72, opacity: 1.0, z_index: 10 },
        danmaku: { x: 0.14, y: 0.54, scale: 0.85, opacity: 1.0, z_index: 35 },
        video_fullscreen: false,
      },
      portrait_layout: {
        board: { x: 0.5, y: 0.13, scale: 0.84, opacity: 1.0, z_index: 40 },
        lyrics: { x: 0.5, y: 0.8, scale: 0.92, opacity: 1.0, z_index: 30 },
        spectrum: { x: 0.5, y: 0.93, scale: 0.86, opacity: 0.92, z_index: 25 },
        video: { x: 0.5, y: 0.34, scale: 0.78, opacity: 1.0, z_index: 10 },
        danmaku: { x: 0.5, y: 0.56, scale: 0.86, opacity: 1.0, z_index: 35 },
        video_fullscreen: false,
      },
    }),
  },
  {
    id: "vtuber_bgm_back_lyrics",
    code: "CMP-04",
    name: "放歌不挡脸壁纸",
    desc: "平时放歌时特效大字与舞台全退到皮套背后；唱歌时一键秒切到皮套前",
    badge: "放歌首选",
    accent: "#34d399",
    apply: (cur) => ({
      ...cur,
      effect_layer_mode: "fg_only",
      include_effect: true,
      include_effect_bg: true,
      include_effect_lyrics: true,
      plane_assignments: {
        effect_bg: "back",
        effect_lyrics: "back",
        stage_light: "back",
        board: "front",
        spectrum: "back",
        video: "back",
        lyrics: "back",
        danmaku: "front",
      },
      include_stage_light: true,
      include_board: true,
      include_spectrum: true,
      include_lyrics: true,
      allow_lyrics_with_effect: false,
      include_video: true,
      clamp_to_safe_bounds: true,
      landscape_layout: {
        board: { x: 0.86, y: 0.21, scale: 0.84, opacity: 1.0, z_index: 40 },
        lyrics: { x: 0.5, y: 0.84, scale: 0.96, opacity: 1.0, z_index: 30 },
        spectrum: { x: 0.5, y: 0.92, scale: 0.86, opacity: 0.92, z_index: 25 },
        video: { x: 0.22, y: 0.3, scale: 0.7, opacity: 1.0, z_index: 10 },
        danmaku: { x: 0.14, y: 0.54, scale: 0.85, opacity: 1.0, z_index: 35 },
        video_fullscreen: false,
      },
      portrait_layout: cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT),
    }),
  },
  {
    id: "minimal_acoustic",
    code: "CMP-05",
    name: "极简清唱舞台",
    desc: "关掉重特效，仅留舞台氛围光 + 逐字歌词 + 频谱，极低显卡占用",
    badge: "省显卡",
    accent: "#f5b95f",
    apply: (cur) => ({
      ...cur,
      effect_layer_mode: "full",
      include_effect: false,
      include_effect_bg: false,
      include_effect_lyrics: false,
      include_stage_light: true,
      include_board: true,
      include_spectrum: true,
      include_lyrics: true,
      allow_lyrics_with_effect: true,
      include_video: false,
      clamp_to_safe_bounds: true,
      landscape_layout: {
        board: { x: 0.17, y: 0.23, scale: 0.86, opacity: 1.0, z_index: 40 },
        lyrics: { x: 0.5, y: 0.78, scale: 1.06, opacity: 1.0, z_index: 30 },
        spectrum: { x: 0.5, y: 0.92, scale: 0.84, opacity: 0.92, z_index: 25 },
        video: { x: 0.5, y: 0.46, scale: 0.9, opacity: 1.0, z_index: 10 },
        danmaku: { x: 0.85, y: 0.48, scale: 0.88, opacity: 1.0, z_index: 35 },
        video_fullscreen: false,
      },
      portrait_layout: cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT),
    }),
  },
  {
    id: "portrait_mobile",
    code: "CMP-06",
    name: "竖屏歌回 9:16",
    desc: "一键切到 1080×1920 竖屏画布，点歌板置顶，歌词与频谱靠下",
    badge: "竖屏",
    accent: "#a78bfa",
    canvasSize: { width: 1080, height: 1920 },
    apply: (cur) => ({
      ...cur,
      effect_layer_mode: "full",
      include_effect: true,
      include_effect_bg: true,
      include_effect_lyrics: true,
      include_stage_light: false,
      include_board: true,
      include_spectrum: true,
      include_lyrics: true,
      allow_lyrics_with_effect: false,
      include_video: true,
      clamp_to_safe_bounds: true,
      portrait_layout: cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT),
    }),
  },
];

export function isFgOnlyUnsupportedEffectMode(mode: string): boolean {
  const m = (mode || "").trim().toLowerCase();
  return m === "metaphor" || m === "nebbia" || m === "still" || m.startsWith("mod:");
}

export function detectCompositeTemplateId(spout: SpoutConfig): string {
  const c = spout.composite_options;
  const w = spout.stage_composite.width || 1920;
  const h = spout.stage_composite.height || 1080;
  if (h > w) return "portrait_mobile";
  if (c.effect_layer_mode === "fg_only") {
    const p = resolveCompositePlaneAssignments(c);
    if (p.effect_lyrics === "back") return "vtuber_bgm_back_lyrics";
    if (p.board === "back" && p.spectrum === "back") return "vtuber_avatar_front";
    return "vtuber_sandwich_center";
  }
  if (!effectiveIncludeEffectBg(c) && !effectiveIncludeEffectLyrics(c) && c.include_lyrics) {
    return "minimal_acoustic";
  }
  return "classic_live";
}

export function summarizeCompositePlanes(
  comp: SpoutCompositeConfig,
  effectMode: string,
  effectiveLyricPlane?: CompositePlane | null,
): { backItems: string[]; frontItems: string[]; backText: string; frontText: string } {
  const planes = resolveCompositePlaneAssignments(comp);
  const wantBg = effectiveIncludeEffectBg(comp);
  const wantLy = effectiveIncludeEffectLyrics(comp);
  const unsplittable = isFgOnlyUnsupportedEffectMode(effectMode);
  const useAuto = Boolean(comp.lyric_auto_plane_rule && comp.lyric_auto_plane_rule !== "manual");
  const effLyPlane: CompositePlane =
    wantLy && useAuto && effectiveLyricPlane ? effectiveLyricPlane : planes.effect_lyrics;
  const lwLyPlane: CompositePlane =
    !wantLy && useAuto && effectiveLyricPlane ? effectiveLyricPlane : planes.lyrics;
  const showLwLyrics =
    comp.include_lyrics && (!wantLy || Boolean(comp.allow_lyrics_with_effect));

  const back: string[] = [];
  const front: string[] = [];
  const push = (plane: CompositePlane, label: string) => {
    if (plane === "back") back.push(label);
    else front.push(label);
  };

  if (unsplittable && (wantBg || wantLy)) {
    back.push("整套特效 PV");
  } else {
    if (wantBg) push(planes.effect_bg, "特效背景");
    if (wantLy) push(effLyPlane, "特效歌词");
  }
  if (comp.include_stage_light) push(planes.stage_light, "舞台光");
  if (comp.include_video) push(planes.video, "B站视频");
  if (comp.include_board) push(planes.board, "点歌板");
  if (comp.include_spectrum) push(planes.spectrum, "频谱");
  if (showLwLyrics) push(lwLyPlane, "逐字歌词");
  if (comp.include_danmaku) push(planes.danmaku, "弹幕姬");

  return {
    backItems: back,
    frontItems: front,
    backText: back.length > 0 ? back.join(" · ") : "空层（透明待机）",
    frontText: front.length > 0 ? front.join(" · ") : "空层（透明待机）",
  };
}

const WIDGET_LABELS: Record<CompositeWidgetId, { label: string; color: string }> = {
  board: { label: "点歌板", color: "#f5b95f" },
  lyrics: { label: "逐字歌词", color: "#34d399" },
  spectrum: { label: "音频频谱", color: "#e879f9" },
  video: { label: "B 站视频", color: "#38bdf8" },
  danmaku: { label: "弹幕姬", color: "#fb923c" },
};

const COMPOSITE_ASPECT_PRESETS = [
  { id: "16:9", label: "横屏 16:9", w: 1920, h: 1080 },
  { id: "16:10", label: "笔记本 16:10", w: 1920, h: 1200 },
  { id: "9:16", label: "竖屏 9:16", w: 1080, h: 1920 },
  { id: "21:9", label: "带鱼屏 21:9", w: 3440, h: 1440 },
] as const;

const LIGHT_STYLE_OPTIONS: { id: SpoutStageLightStyle; label: string }[] = [
  { id: "aurora", label: "极光幕" },
  { id: "stage_rim", label: "轮廓光" },
  { id: "pulse_wash", label: "节拍柔光" },
];

type ResizeHandleCorner = "nw" | "ne" | "sw" | "se";

function clampNum(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Lightweight CSS atmospheric preview mirroring Rust GPU `Stage Light` styles
 * (`aurora`, `stage_rim`, `pulse_wash`) composited strictly ABOVE opaque `Effect BG`.
 */
const StageLightPreviewOverlay: React.FC<{ styleId: SpoutStageLightStyle; zIndex?: number }> = ({
  styleId,
  zIndex = 2,
}) => {
  const background =
    styleId === "stage_rim"
      ? "radial-gradient(48% 92% at 2% 52%, rgba(245,185,95,0.38), transparent 64%), radial-gradient(48% 92% at 98% 52%, rgba(56,189,248,0.34), transparent 64%), linear-gradient(180deg, rgba(251,113,133,0.16) 0%, transparent 45%)"
      : styleId === "pulse_wash"
        ? "radial-gradient(62% 56% at 50% 52%, rgba(245,185,95,0.32), rgba(168,85,247,0.18) 46%, transparent 74%)"
        : "radial-gradient(85% 48% at 26% 6%, rgba(45,212,191,0.36), transparent 66%), radial-gradient(75% 44% at 74% 12%, rgba(192,132,252,0.34), transparent 66%), radial-gradient(60% 35% at 50% 2%, rgba(245,185,95,0.22), transparent 72%)";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
      style={{
        zIndex,
        background,
        mixBlendMode: "screen",
      }}
    />
  );
};

/**
 * Toggleable virtual VTuber avatar silhouette positioned strictly between Back plane (`z=1..4`)
 * and Front plane (`z=20..23`) so VTubers can see every component move behind/in front of their avatar live.
 */
const VirtualAvatarSilhouette: React.FC<{ portrait: boolean }> = ({ portrait }) => (
  <div
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 flex items-end justify-center overflow-hidden"
    style={{ zIndex: 10 }}
  >
    <div
      className="relative flex flex-col items-center"
      style={{
        width: portrait ? "68%" : "34%",
        height: portrait ? "58%" : "78%",
      }}
    >
      <svg
        viewBox="0 0 360 480"
        fill="none"
        className="h-full w-full drop-shadow-[0_0_28px_rgba(245,185,95,0.24)]"
      >
        <defs>
          <linearGradient id="canto-vtuber-fill" x1="180" y1="30" x2="180" y2="480" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
            <stop offset="65%" stopColor="rgba(245,185,95,0.14)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.06)" />
          </linearGradient>
        </defs>
        {/* Subtle studio halo ring behind silhouette */}
        <circle
          cx="180"
          cy="145"
          r="98"
          stroke="rgba(245,185,95,0.32)"
          strokeWidth="2"
          strokeDasharray="6 8"
        />
        {/* Stylised anime head & hair volume */}
        <path
          d="M180 62C136 62 110 94 108 138C106 168 118 196 135 212C146 222 162 228 180 228C198 228 214 222 225 212C242 196 254 168 252 138C250 94 224 62 180 62Z"
          fill="url(#canto-vtuber-fill)"
          stroke="rgba(255,255,255,0.48)"
          strokeWidth="2.5"
        />
        {/* Flowing side hair locks */}
        <path
          d="M114 148C94 185 90 250 104 316M246 148C266 185 270 250 256 316"
          stroke="rgba(255,255,255,0.34)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        {/* Neck + Shoulders + Torso */}
        <path
          d="M158 225V256C116 266 74 304 62 374L48 480H312L298 374C286 304 244 266 202 256V225"
          fill="url(#canto-vtuber-fill)"
          stroke="rgba(255,255,255,0.48)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
      </svg>
      <div className="absolute bottom-6 rounded-full border border-amber-300/45 bg-slate-950/75 px-4 py-1.5 text-[22px] font-semibold tracking-wide text-amber-200 backdrop-blur-md">
        中层：你的皮套位置参考（实际播歌时不会输出）
      </div>
    </div>
  </div>
);

export interface StageCompositeMonitorProps {
  spoutConfig: SpoutConfig;
  overlay: OverlayConfig;
  effectCfg: EffectWidgetConfig;
  danmaku?: Partial<DanmakuAssistantConfig> | null;
  stageSource: ObsSourceParam;
  status: PlayerStatus;
  nowPlaying: NowPlaying | null;
  videoNowPlaying: NowPlaying | null;
  videoStatus: PlayerStatus;
  queue: QueueItem[];
  diange?: DiangeConfig;
  qiege?: QiegeConfig;
  lyricOffsetMs: number;
  serverPort: number;
  useDemoData: boolean;
  effectPreviewBase: string;
  hostSize: { w: number; h: number };
  selectedWidget: CompositeWidgetId | null;
  onSelectWidget: (id: CompositeWidgetId | null) => void;
  showAvatarSilhouette: boolean;
  showVideoPlaceholder: boolean;
  effectiveLyricPlane?: CompositePlane | null;
  onChangePlacement: (
    widgetId: CompositeWidgetId,
    patch: Partial<CompositeWidgetPlacement>,
    finalCommit?: boolean,
  ) => void;
}

export const StageCompositeMonitor: React.FC<StageCompositeMonitorProps> = ({
  spoutConfig,
  overlay,
  effectCfg,
  danmaku,
  stageSource,
  status,
  nowPlaying,
  videoNowPlaying,
  videoStatus,
  queue,
  diange,
  qiege,
  lyricOffsetMs,
  serverPort,
  useDemoData,
  effectPreviewBase,
  hostSize,
  selectedWidget,
  onSelectWidget,
  showAvatarSilhouette,
  showVideoPlaceholder,
  effectiveLyricPlane = null,
  onChangePlacement,
}) => {
  const comp = spoutConfig.composite_options;
  const canvasW = Math.max(360, Math.min(5120, Math.round(spoutConfig.stage_composite.width || 1920)));
  const canvasH = Math.max(360, Math.min(3840, Math.round(spoutConfig.stage_composite.height || 1080)));

  const availW = Math.max(240, hostSize.w - 36);
  const availH = Math.max(200, hostSize.h - 36);
  const fitScale = Math.max(0.08, Math.min(availW / canvasW, availH / canvasH, 1));

  const { layout, isPortrait } = useMemo(
    () => resolveCompositeLayout(comp, canvasW, canvasH),
    [comp, canvasW, canvasH],
  );
  const planes = useMemo(() => resolveCompositePlaneAssignments(comp), [comp]);
  const wantEffBg = effectiveIncludeEffectBg(comp);
  const wantEffLy = effectiveIncludeEffectLyrics(comp);
  const anyEffect = wantEffBg || wantEffLy;
  const isFgOnly = comp.effect_layer_mode === "fg_only";
  const unsplittable = isFgOnlyUnsupportedEffectMode(effectCfg.mode);
  const useAutoRule = Boolean(comp.lyric_auto_plane_rule && comp.lyric_auto_plane_rule !== "manual");
  const effLyPlane: CompositePlane =
    wantEffLy && useAutoRule && effectiveLyricPlane ? effectiveLyricPlane : planes.effect_lyrics;
  const lwLyPlane: CompositePlane =
    !wantEffLy && useAutoRule && effectiveLyricPlane ? effectiveLyricPlane : planes.lyrics;
  const fgUnsupported = isFgOnly && wantEffLy && unsplittable && effLyPlane === "front";

  const bgIframeRef = useRef<HTMLIFrameElement | null>(null);
  const fgIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [backBoxes, setBackBoxes] = useState<
    Partial<Record<CompositeWidgetId, CompositeMeasuredBox>>
  >({});
  const [frontBoxes, setFrontBoxes] = useState<
    Partial<Record<CompositeWidgetId, CompositeMeasuredBox>>
  >({});
  const boxes = useMemo(() => ({ ...backBoxes, ...frontBoxes }), [backBoxes, frontBoxes]);
  const [snapGuides, setSnapGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });
  const [activeDrag, setActiveDrag] = useState<{
    kind: "move" | "resize";
    widgetId: CompositeWidgetId;
    corner?: ResizeHandleCorner;
    startClientX: number;
    startClientY: number;
    origPlacement: CompositeWidgetPlacement;
    origBox: CompositeMeasuredBox;
  } | null>(null);

  const lastPulseMsRef = useRef<number>(0);
  const pulseSpoutEditing = useCallback(() => {
    const now = performance.now();
    if (now - lastPulseMsRef.current >= 450) {
      lastPulseMsRef.current = now;
      void fireflyApi.notifySpoutLayoutEditing();
    }
  }, []);

  const updateBoxMap = (
    setter: React.Dispatch<
      React.SetStateAction<Partial<Record<CompositeWidgetId, CompositeMeasuredBox>>>
    >,
    id: CompositeWidgetId,
    box: CompositeMeasuredBox | null,
  ) => {
    setter((prev) => {
      const cur = prev[id];
      if (!box) {
        if (!cur) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      if (
        cur &&
        Math.abs(cur.left - box.left) < 1 &&
        Math.abs(cur.top - box.top) < 1 &&
        Math.abs(cur.width - box.width) < 1 &&
        Math.abs(cur.height - box.height) < 1
      ) {
        return prev;
      }
      return { ...prev, [id]: box };
    });
  };

  const handleReportBackBox = useCallback(
    (id: CompositeWidgetId, box: CompositeMeasuredBox | null) =>
      updateBoxMap(setBackBoxes, id, box),
    [],
  );
  const handleReportFrontBox = useCallback(
    (id: CompositeWidgetId, box: CompositeMeasuredBox | null) =>
      updateBoxMap(setFrontBoxes, id, box),
    [],
  );

  // Sync live draft EffectWidgetConfig into BG/Full and FG preview iframes
  const syncEffectIframes = useCallback(() => {
    const msg = {
      type: "firefly-effect-preview-config",
      config: { ...effectCfg, width: canvasW, height: canvasH },
      useDemo: useDemoData,
      lyricOffsetMs,
      previewVisualScale: fitScale,
    };
    try {
      bgIframeRef.current?.contentWindow?.postMessage(msg, "*");
    } catch {
      // ignore
    }
    try {
      fgIframeRef.current?.contentWindow?.postMessage(msg, "*");
    } catch {
      // ignore
    }
  }, [effectCfg, canvasW, canvasH, useDemoData, lyricOffsetMs, fitScale]);

  useEffect(() => {
    if (!anyEffect) return;
    syncEffectIframes();
    const onMessage = (evt: MessageEvent) => {
      const data = evt.data as { type?: string } | null;
      if (data?.type === "firefly-effect-preview-ready") {
        syncEffectIframes();
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [anyEffect, wantEffBg, wantEffLy, isFgOnly, unsplittable, syncEffectIframes]);

  // Stable ref for live drag context so pointermove/pointerup bind ONCE per drag (0 rebinds/px!)
  const dragCtxRef = useRef({
    fitScale,
    canvasW,
    canvasH,
    boxes,
    layout,
    onChangePlacement,
    pulseSpoutEditing,
  });
  dragCtxRef.current = {
    fitScale,
    canvasW,
    canvasH,
    boxes,
    layout,
    onChangePlacement,
    pulseSpoutEditing,
  };

  // Global pointer drag & corner resize listeners (bound strictly on `[activeDrag]`)
  useEffect(() => {
    if (!activeDrag) return;

    const onMove = (e: PointerEvent) => {
      const ctx = dragCtxRef.current;
      ctx.pulseSpoutEditing();
      const dxCanvas = (e.clientX - activeDrag.startClientX) / ctx.fitScale;
      const dyCanvas = (e.clientY - activeDrag.startClientY) / ctx.fitScale;

      if (activeDrag.kind === "move") {
        let nextX = clampNum(activeDrag.origPlacement.x + dxCanvas / ctx.canvasW, 0.0, 1.0);
        let nextY = clampNum(activeDrag.origPlacement.y + dyCanvas / ctx.canvasH, 0.0, 1.0);
        let guideX: number | null = null;
        let guideY: number | null = null;

        if (!e.altKey) {
          const snapTargetsX = [0.5, 0.05, 0.95];
          const snapTargetsY = [0.5, 0.05, 0.95];
          for (const key of ["board", "lyrics", "spectrum", "video", "danmaku"] as CompositeWidgetId[]) {
            if (key === activeDrag.widgetId) continue;
            if (!ctx.boxes[key]) continue;
            const p = ctx.layout[key];
            if (!p) continue;
            snapTargetsX.push(p.x);
            snapTargetsY.push(p.y);
          }
          const thresh = 0.012;
          for (const tx of snapTargetsX) {
            if (Math.abs(nextX - tx) < thresh) {
              nextX = tx;
              guideX = tx;
              break;
            }
          }
          for (const ty of snapTargetsY) {
            if (Math.abs(nextY - ty) < thresh) {
              nextY = ty;
              guideY = ty;
              break;
            }
          }
        }
        setSnapGuides({ x: guideX, y: guideY });
        ctx.onChangePlacement(
          activeDrag.widgetId,
          { x: round3(nextX), y: round3(nextY) },
          false,
        );
      } else {
        // Uniform corner resize around widget center
        const cx = activeDrag.origBox.left + activeDrag.origBox.width * 0.5;
        const cy = activeDrag.origBox.top + activeDrag.origBox.height * 0.5;
        const signX = activeDrag.corner === "ne" || activeDrag.corner === "se" ? 1 : -1;
        const signY = activeDrag.corner === "sw" || activeDrag.corner === "se" ? 1 : -1;
        const origHalfW = Math.max(24, activeDrag.origBox.width * 0.5);
        const origHalfH = Math.max(24, activeDrag.origBox.height * 0.5);
        const origDiag = Math.hypot(origHalfW, origHalfH);
        const curHalfW = Math.max(12, origHalfW + dxCanvas * signX);
        const curHalfH = Math.max(12, origHalfH + dyCanvas * signY);
        const curDiag = Math.hypot(curHalfW, curHalfH);
        const ratio = curDiag / Math.max(1, origDiag);
        const nextScale = clampNum(
          Math.round(activeDrag.origPlacement.scale * ratio * 100) / 100,
          0.3,
          2.0,
        );
        void cx;
        void cy;
        ctx.onChangePlacement(activeDrag.widgetId, { scale: nextScale }, false);
      }
    };

    const onUp = () => {
      setSnapGuides({ x: null, y: null });
      setActiveDrag(null);
      dragCtxRef.current.onChangePlacement(activeDrag.widgetId, {}, true);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [activeDrag]);

  // Arrow-key precision nudging when a widget is selected
  useEffect(() => {
    if (!selectedWidget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutRecording()) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "Escape") {
        onSelectWidget(null);
        return;
      }
      if (
        e.key !== "ArrowLeft" &&
        e.key !== "ArrowRight" &&
        e.key !== "ArrowUp" &&
        e.key !== "ArrowDown"
      ) {
        return;
      }
      e.preventDefault();
      pulseSpoutEditing();
      const step = e.shiftKey ? 0.002 : 0.01;
      const cur = layout[selectedWidget] ?? { x: 0.15, y: 0.5, scale: 0.9, opacity: 1.0, z_index: 35 };
      const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
      const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
      onChangePlacement(
        selectedWidget,
        {
          x: round3(clampNum(cur.x + dx, 0, 1)),
          y: round3(clampNum(cur.y + dy, 0, 1)),
        },
        true,
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedWidget, layout, onChangePlacement, onSelectWidget, pulseSpoutEditing]);

  const singleLayerFullEffect =
    !isFgOnly && ((wantEffBg && wantEffLy) || (unsplittable && anyEffect));
  const showFullEffectIframe = singleLayerFullEffect || (isFgOnly && unsplittable && anyEffect);
  const showBgEffectIframe = !showFullEffectIframe && wantEffBg;
  const showFgEffectIframe = !showFullEffectIframe && wantEffLy;

  const bgOrFullUrl = `${effectPreviewBase}?preview=1&source=${stageSource}${
    showBgEffectIframe ? "&layer=bg" : ""
  }`;
  const effectFgUrl = `${effectPreviewBase}?preview=1&source=${stageSource}&layer=fg`;

  const widgetPlaneOf = useCallback(
    (id: CompositeWidgetId): CompositePlane => {
      if (id === "lyrics") return lwLyPlane;
      return planes[id];
    },
    [planes, lwLyPlane],
  );

  // Sort hitboxes by depth plane (Back < Front) then z-index ascending so top widgets win pointer clicks
  const orderedWidgets = useMemo(() => {
    const ids = (["video", "spectrum", "lyrics", "board", "danmaku"] as CompositeWidgetId[]).filter(
      (id) => Boolean(boxes[id]),
    );
    return ids.sort((a, b) => {
      const pa = isFgOnly && widgetPlaneOf(a) === "front" ? 1000 : 0;
      const pb = isFgOnly && widgetPlaneOf(b) === "front" ? 1000 : 0;
      return pa + (layout[a]?.z_index ?? 35) - (pb + (layout[b]?.z_index ?? 35));
    });
  }, [boxes, layout, isFgOnly, widgetPlaneOf]);

  // Scale handle pixel size inversely with fitScale so handles stay crisp & easy to grab at any canvas size
  const invHandleScale = Math.max(1, 1 / fitScale);
  const handleSizePx = Math.round(11 * invHandleScale);
  const borderWidthPx = Math.max(1.5, Math.round(2 * invHandleScale));
  const badgeFontPx = Math.round(11 * invHandleScale);

  const bgEffectZ = isFgOnly && !showFullEffectIframe && planes.effect_bg === "front" ? 20 : 1;
  const lightZ = isFgOnly && planes.stage_light === "front" ? 21 : 2;
  const fgEffectZ = isFgOnly && effLyPlane === "front" ? 22 : 3;
  const hudOnlyFlag = wantEffLy && !comp.allow_lyrics_with_effect;

  return (
    <div
      className="relative overflow-hidden rounded-xl border border-white/20 shadow-[0_20px_54px_rgba(0,0,0,0.52)]"
      style={{
        width: `${Math.max(120, Math.round(canvasW * fitScale))}px`,
        height: `${Math.max(120, Math.round(canvasH * fitScale))}px`,
      }}
    >
      {/* True-resolution virtual stage scaled cleanly into the Reference Monitor */}
      <div
        style={{
          width: `${canvasW}px`,
          height: `${canvasH}px`,
          transform: `scale(${fitScale})`,
          transformOrigin: "top left",
          position: "relative",
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            onSelectWidget(null);
          }
        }}
      >
        <StageViewportContext.Provider value={{ w: canvasW, h: canvasH }}>
          {/* Effect BG / Full iframe (keeps stable React key so flipping zIndex never reloads WebGL!) */}
          {(showFullEffectIframe || showBgEffectIframe) && (
            <iframe
              key={`bg-${showBgEffectIframe ? "bg" : "full"}-${stageSource}`}
              ref={bgIframeRef}
              src={bgOrFullUrl}
              title="全包舞台特效背景预览"
              className="pointer-events-none absolute inset-0 border-0 bg-transparent"
              style={{ width: `${canvasW}px`, height: `${canvasH}px`, zIndex: bgEffectZ }}
              allow="autoplay"
            />
          )}

          {/* Stage Light preview (z=2 behind avatar or z=21 in front of avatar) */}
          {comp.include_stage_light && (
            <StageLightPreviewOverlay styleId={spoutConfig.stage_light_style} zIndex={lightZ} />
          )}

          {/* Effect PV Lyrics iframe (keeps stable React key -> ZERO reload teleport Back <-> Front!) */}
          {showFgEffectIframe && (
            <iframe
              key={`fg-${stageSource}`}
              ref={fgIframeRef}
              src={effectFgUrl}
              title="全包舞台特效歌词预览"
              className="pointer-events-none absolute inset-0 border-0 bg-transparent"
              style={{ width: `${canvasW}px`, height: `${canvasH}px`, zIndex: fgEffectZ }}
              allow="autoplay"
            />
          )}

          {/* Back Plane DOM HUD (strictly BEHIND virtual avatar at z=4) */}
          {isFgOnly && (
            <div className="pointer-events-none absolute inset-0" style={{ zIndex: 4 }}>
              <StageCompositeView
                stageSource={stageSource}
                status={status}
                nowPlaying={nowPlaying}
                videoNowPlaying={videoNowPlaying}
                videoStatus={videoStatus}
                queue={queue}
                overlay={overlay}
                composite={comp}
                danmaku={danmaku}
                diange={diange}
                qiege={qiege}
                volume={0}
                muted={true}
                lyricOffsetMs={lyricOffsetMs}
                serverPort={serverPort}
                hudOnly={hudOnlyFlag}
                planeFilter="back"
                effectiveLyricPlane={effectiveLyricPlane}
                disableVideo={false}
                demoWhenIdle={useDemoData}
                audioEnabled={false}
                editorShowVideoPlaceholder={showVideoPlaceholder}
                onReportWidgetBox={handleReportBackBox}
              />
            </div>
          )}

          {/* Virtual VTuber Avatar Silhouette (Middle Layer at z=10 in 2-Layer Sandwich) */}
          {isFgOnly && showAvatarSilhouette && <VirtualAvatarSilhouette portrait={isPortrait} />}

          {/* Front Plane (or All-in-One Single Layer) DOM HUD (strictly ABOVE avatar at z=23) */}
          <div className="pointer-events-none absolute inset-0" style={{ zIndex: 23 }}>
            <StageCompositeView
              stageSource={stageSource}
              status={status}
              nowPlaying={nowPlaying}
              videoNowPlaying={videoNowPlaying}
              videoStatus={videoStatus}
              queue={queue}
              overlay={overlay}
              composite={comp}
              danmaku={danmaku}
              diange={diange}
              qiege={qiege}
              volume={0}
              muted={true}
              lyricOffsetMs={lyricOffsetMs}
              serverPort={serverPort}
              hudOnly={hudOnlyFlag}
              planeFilter={isFgOnly ? "front" : "all"}
              effectiveLyricPlane={effectiveLyricPlane}
              disableVideo={false}
              demoWhenIdle={useDemoData}
              audioEnabled={false}
              editorShowVideoPlaceholder={showVideoPlaceholder}
              onReportWidgetBox={handleReportFrontBox}
            />
          </div>

          {/* Layer 6: Interactive Drag, Magnetic Snap Guides & Resize Overlay */}
          <div
            className="absolute inset-0"
            style={{ zIndex: 120 }}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) {
                onSelectWidget(null);
              }
            }}
          >
            {/* 5% Safe Margin Faint Guide (shown while actively dragging) */}
            {activeDrag && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute border border-dashed border-white/20"
                style={{
                  left: "5%",
                  top: "5%",
                  right: "5%",
                  bottom: "5%",
                  borderWidth: `${Math.max(1, Math.round(1.2 * invHandleScale))}px`,
                }}
              />
            )}

            {/* Magnetic Alignment Snap Hairlines */}
            {snapGuides.x !== null && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 bg-amber-400/90 shadow-[0_0_12px_rgba(251,191,36,0.9)]"
                style={{
                  left: `${snapGuides.x * 100}%`,
                  width: `${Math.max(1.5, Math.round(1.8 * invHandleScale))}px`,
                }}
              />
            )}
            {snapGuides.y !== null && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bg-amber-400/90 shadow-[0_0_12px_rgba(251,191,36,0.9)]"
                style={{
                  top: `${snapGuides.y * 100}%`,
                  height: `${Math.max(1.5, Math.round(1.8 * invHandleScale))}px`,
                }}
              />
            )}

            {/* Clickable / Draggable Widget Hitboxes */}
            {orderedWidgets.map((id) => {
              const box = boxes[id];
              if (!box) return null;
              const isSelected = selectedWidget === id;
              const meta = WIDGET_LABELS[id];
              const placement = layout[id];
              const isLockedFullscreenVideo = id === "video" && layout.video_fullscreen;
              const widgetPlane = widgetPlaneOf(id);
              const planeRank = isFgOnly && widgetPlane === "front" ? 100 : 0;

              return (
                <div
                  key={id}
                  role="button"
                  tabIndex={0}
                  aria-label={`选择并拖拽 ${meta.label}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectWidget(id);
                    if (isLockedFullscreenVideo) return;
                    pulseSpoutEditing();
                    setActiveDrag({
                      kind: "move",
                      widgetId: id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origPlacement: { ...placement },
                      origBox: { ...box },
                    });
                  }}
                  style={{
                    position: "absolute",
                    left: `${box.left}px`,
                    top: `${box.top}px`,
                    width: `${Math.max(24, box.width)}px`,
                    height: `${Math.max(24, box.height)}px`,
                    zIndex: isSelected ? 300 : planeRank + layout[id].z_index,
                    borderWidth: `${borderWidthPx}px`,
                    borderStyle: isSelected ? "solid" : "dashed",
                    borderColor: isSelected
                      ? isFgOnly && widgetPlane === "back"
                        ? "#38bdf8"
                        : "#f5b95f"
                      : `${meta.color}70`,
                    backgroundColor: isSelected ? "rgba(245,185,95,0.06)" : "transparent",
                    cursor: isLockedFullscreenVideo ? "pointer" : "grab",
                    borderRadius: `${Math.round(8 * invHandleScale)}px`,
                  }}
                  className="group transition-colors hover:bg-white/[0.04]"
                >
                  {/* Floating Widget Pill Tag */}
                  <div
                    style={{
                      position: "absolute",
                      top: `${-Math.round(24 * invHandleScale)}px`,
                      left: 0,
                      fontSize: `${badgeFontPx}px`,
                      padding: `${Math.round(2 * invHandleScale)}px ${Math.round(8 * invHandleScale)}px`,
                      borderRadius: `${Math.round(6 * invHandleScale)}px`,
                      backgroundColor: isSelected
                        ? isFgOnly && widgetPlane === "back"
                          ? "#38bdf8"
                          : "#f5b95f"
                        : "rgba(15,23,42,0.82)",
                      color: isSelected ? "#0f172a" : "#f8fafc",
                      whiteSpace: "nowrap",
                    }}
                    className={`pointer-events-none font-semibold shadow-md transition-opacity ${
                      isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    {isFgOnly ? `[${widgetPlane === "back" ? "后景" : "前景"}] ` : ""}
                    {meta.label} · {Math.round(placement.x * 100)}%, {Math.round(placement.y * 100)}%
                    {isLockedFullscreenVideo ? " · 满屏" : ` · ${placement.scale.toFixed(2)}x`}
                  </div>

                  {/* 4 Corner Uniform-Scale Resize Handles (when selected and not fullscreen video) */}
                  {isSelected &&
                    !isLockedFullscreenVideo &&
                    (["nw", "ne", "sw", "se"] as ResizeHandleCorner[]).map((corner) => {
                      const posStyle: React.CSSProperties = {
                        position: "absolute",
                        width: `${handleSizePx}px`,
                        height: `${handleSizePx}px`,
                        backgroundColor: "#f5b95f",
                        border: `${Math.max(1.5, Math.round(2 * invHandleScale))}px solid #0f172a`,
                        borderRadius: "9999px",
                        cursor:
                          corner === "nw" || corner === "se" ? "nwse-resize" : "nesw-resize",
                        ...(corner.includes("n")
                          ? { top: `${-handleSizePx * 0.5}px` }
                          : { bottom: `${-handleSizePx * 0.5}px` }),
                        ...(corner.includes("w")
                          ? { left: `${-handleSizePx * 0.5}px` }
                          : { right: `${-handleSizePx * 0.5}px` }),
                      };
                      return (
                        <div
                          key={corner}
                          style={posStyle}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            pulseSpoutEditing();
                            setActiveDrag({
                              kind: "resize",
                              widgetId: id,
                              corner,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              origPlacement: { ...placement },
                              origBox: { ...box },
                            });
                          }}
                        />
                      );
                    })}
                </div>
              );
            })}
          </div>
        </StageViewportContext.Provider>
      </div>

      {/* Gentle non-blocking compatibility banner for un-splittable 3D/mod effects in FgOnly mode */}
      {fgUnsupported && (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex items-center justify-center">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-slate-950/85 px-3 py-1 text-[11px] font-medium text-amber-200 shadow-lg backdrop-blur-md">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              当前特效不支持拆前景层：双层夹心会自动把整套特效放回背景层，你的皮套仍稳居前排
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export interface StageCompositeInspectorProps {
  spoutConfig: SpoutConfig;
  effectMode: string;
  effectTransparent?: boolean;
  effectiveLyricPlane?: CompositePlane | null;
  lyricPlaneOverridden?: boolean;
  selectedWidget: CompositeWidgetId | null;
  onSelectWidget: (id: CompositeWidgetId | null) => void;
  showAvatarSilhouette: boolean;
  onToggleAvatarSilhouette: (v: boolean) => void;
  showVideoPlaceholder: boolean;
  onToggleVideoPlaceholder: (v: boolean) => void;
  onUpdateSpout: (next: SpoutConfig, immediate?: boolean) => void;
  onToggleLiveLyricPlane?: (target?: CompositePlane) => void;
  planeShortcut?: string;
  onOpenSpoutModal: () => void;
}

const InspectorSlider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  disabled?: boolean;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, format, disabled = false, onChange }) => (
  <div className="space-y-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-2">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-[var(--canto-ink-secondary)]">{label}</span>
      <span className="canto-mono font-semibold text-[var(--canto-ink)]">{format(value)}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="h-1.5 w-full cursor-pointer accent-[var(--canto-accent)] disabled:opacity-40"
    />
  </div>
);

export const StageCompositeInspector: React.FC<StageCompositeInspectorProps> = ({
  spoutConfig,
  effectMode,
  effectTransparent = false,
  effectiveLyricPlane = null,
  lyricPlaneOverridden = false,
  selectedWidget,
  onSelectWidget,
  showAvatarSilhouette,
  onToggleAvatarSilhouette,
  showVideoPlaceholder,
  onToggleVideoPlaceholder,
  onUpdateSpout,
  onToggleLiveLyricPlane,
  planeShortcut = "Alt+P",
  onOpenSpoutModal,
}) => {
  const comp = spoutConfig.composite_options;
  const canvasW = spoutConfig.stage_composite.width || 1920;
  const canvasH = spoutConfig.stage_composite.height || 1080;
  const { layout, isPortrait } = useMemo(
    () => resolveCompositeLayout(comp, canvasW, canvasH),
    [comp, canvasW, canvasH],
  );
  const planes = useMemo(() => resolveCompositePlaneAssignments(comp), [comp]);
  const wantEffBg = effectiveIncludeEffectBg(comp);
  const wantEffLy = effectiveIncludeEffectLyrics(comp);
  const layoutKey: "landscape_layout" | "portrait_layout" = isPortrait
    ? "portrait_layout"
    : "landscape_layout";

  const updateComposite = (patch: Partial<SpoutCompositeConfig>, immediate = true) => {
    const nextComp: SpoutCompositeConfig = {
      ...comp,
      ...patch,
    };
    const nextBg = effectiveIncludeEffectBg(nextComp);
    const nextLy = effectiveIncludeEffectLyrics(nextComp);
    nextComp.include_effect_bg = nextBg;
    nextComp.include_effect_lyrics = nextLy;
    nextComp.include_effect = nextBg || nextLy;
    onUpdateSpout(
      {
        ...spoutConfig,
        composite_options: nextComp,
      },
      immediate,
    );
  };

  const updatePlane = (key: keyof CompositePlaneAssignments, value: CompositePlane) => {
    updateComposite(
      {
        plane_assignments: {
          ...planes,
          [key]: value,
        },
      },
      true,
    );
  };

  const updateCurrentLayout = (
    patch: Partial<CompositeLayoutSet>,
    immediate = false,
  ) => {
    const nextLayout: CompositeLayoutSet = {
      ...cloneCompositeLayout(layout),
      ...patch,
    };
    updateComposite({ [layoutKey]: nextLayout }, immediate);
  };

  const updateWidgetPlacement = (
    id: CompositeWidgetId,
    patch: Partial<CompositeWidgetPlacement>,
    immediate = false,
  ) => {
    const nextPlacement: CompositeWidgetPlacement = {
      ...layout[id],
      ...patch,
    };
    if (id === "video") {
      nextPlacement.z_index = clampNum(Math.round(nextPlacement.z_index), 0, 10);
    } else {
      nextPlacement.z_index = clampNum(Math.round(nextPlacement.z_index), 20, 100);
    }
    updateCurrentLayout({ [id]: nextPlacement }, immediate);
  };

  const resetCurrentLayout = () => {
    const defaults = isPortrait
      ? cloneCompositeLayout(DEFAULT_PORTRAIT_COMPOSITE_LAYOUT)
      : cloneCompositeLayout(DEFAULT_LANDSCAPE_COMPOSITE_LAYOUT);
    updateComposite({ [layoutKey]: defaults }, true);
  };

  const activeWidget: CompositeWidgetId = selectedWidget ?? "board";
  const activePlacement =
    layout[activeWidget] ?? { x: 0.15, y: 0.5, scale: 0.9, opacity: 1.0, z_index: 35 };
  const isFgOnly = comp.effect_layer_mode === "fg_only";
  const autoRule: CompositeLyricAutoPlaneRule = comp.lyric_auto_plane_rule ?? "manual";
  const useAutoRule = autoRule !== "manual";
  const effLyPlane: CompositePlane =
    wantEffLy && useAutoRule && effectiveLyricPlane ? effectiveLyricPlane : planes.effect_lyrics;
  const fgUnsupported =
    isFgOnly && wantEffLy && isFgOnlyUnsupportedEffectMode(effectMode) && effLyPlane === "front";
  const bgSenderName = resolveStageBgSenderName(spoutConfig.stage_composite.sender_name);
  const frontSenderName = spoutConfig.stage_composite.sender_name || "Canto - Stage";
  const planeSummary = useMemo(
    () => summarizeCompositePlanes(comp, effectMode, effectiveLyricPlane),
    [comp, effectMode, effectiveLyricPlane],
  );
  const bgOpaqueFrontWarning =
    isFgOnly && wantEffBg && planes.effect_bg === "front" && !effectTransparent;
  const lyricsAutoTargetPlane: CompositePlane =
    effectiveLyricPlane ?? (wantEffLy ? planes.effect_lyrics : planes.lyrics);

  const nudgeZIndex = (delta: -5 | 5) => {
    if (activeWidget === "video") return;
    const nextZ = clampNum(activePlacement.z_index + delta, 20, 100);
    updateWidgetPlacement(activeWidget, { z_index: nextZ }, true);
  };

  return (
    <aside className="canto-glass-sheet flex h-full min-h-0 flex-col overflow-hidden rounded-2xl text-xs select-none">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
          <span className="font-semibold text-[var(--canto-ink)]">全包舞台排版台</span>
        </div>
        <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
          {isPortrait ? "竖屏布局" : "横屏布局"} · {canvasW}×{canvasH}
        </span>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5 [scrollbar-width:thin]">
        {/* 1. Single-Layer vs VTuber 2-Layer Sandwich */}
        <section className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-[var(--canto-ink)]">
              输出层级模式
            </span>
            <span className="text-[10px] text-[var(--canto-ink-muted)]">
              {isFgOnly ? "仅 2 个源，皮套稳居 C 位" : "仅 1 个源，开箱即播"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[11px]">
            {(
              [
                ["full", "单路一图全包"],
                ["fg_only", "VTuber 双层夹心"],
              ] as [CompositeEffectLayerMode, string][]
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => updateComposite({ effect_layer_mode: mode }, true)}
                className={`rounded-lg py-1.5 transition-all ${
                  comp.effect_layer_mode === mode
                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {isFgOnly && (
            <>
              <ShoostLayerStackBadge
                bgTitle="后景（皮套后）"
                bgLabel={bgSenderName}
                bgSummary={planeSummary.backText}
                fgTitle="前景（皮套前）"
                fgLabel={frontSenderName}
                fgSummary={planeSummary.frontText}
              />
              <label className="mt-1.5 flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[11px] text-[var(--canto-ink)]">
                <span className="inline-flex items-center gap-1.5">
                  <UserRound className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                  <span>在监视器中显示虚拟皮套参考位</span>
                </span>
                <input
                  type="checkbox"
                  checked={showAvatarSilhouette}
                  onChange={(e) => onToggleAvatarSilhouette(e.target.checked)}
                  className="accent-[var(--canto-accent)]"
                />
              </label>
              {fgUnsupported && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-600 dark:text-amber-300">
                  当前 3D / 模组特效不支持拆分前景，会自动完整送往后景层，不会挡住皮套。
                </div>
              )}
              {bgOpaqueFrontWarning && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber-600 dark:text-amber-300">
                  特效舞台背景是不透明底幕，放前景会盖住皮套，通常建议放「后景」。
                </div>
              )}
            </>
          )}
        </section>

        {/* 2. Component Visibility, Per-Component Front/Back Assignment & Live Singing/BGM Rule */}
        <section className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-[var(--canto-ink)]">
              {isFgOnly ? "舞台组件与前后景分层" : "舞台包含的组件"}
            </span>
            {isFgOnly && (
              <span className="text-[10px] text-[var(--canto-ink-muted)]">每个组件自由选前/后</span>
            )}
          </div>

          <div className="space-y-1.5">
            {(
              [
                {
                  key: "effect_bg" as const,
                  label: "特效舞台背景",
                  hint: "流光 / 3D 底幕",
                  icon: ImageIcon,
                  enabled: wantEffBg,
                  plane: planes.effect_bg,
                  onToggle: () => updateComposite({ include_effect_bg: !wantEffBg }, true),
                  mutedReason: null as string | null,
                },
                {
                  key: "effect_lyrics" as const,
                  label: "特效 PV 歌词",
                  hint: "动态大字歌词",
                  icon: Sparkles,
                  enabled: wantEffLy,
                  plane: effLyPlane,
                  onToggle: () => updateComposite({ include_effect_lyrics: !wantEffLy }, true),
                  mutedReason:
                    isFgOnly && useAutoRule
                      ? `自动·当前${effLyPlane === "front" ? "前景" : "后景"}`
                      : null,
                },
                {
                  key: "stage_light" as const,
                  label: "律动舞台光",
                  hint: "纯 GPU 氛围光",
                  icon: Sun,
                  enabled: Boolean(comp.include_stage_light),
                  plane: planes.stage_light,
                  onToggle: () =>
                    updateComposite({ include_stage_light: !comp.include_stage_light }, true),
                  mutedReason: null,
                },
                {
                  key: "board" as const,
                  label: "点歌板",
                  hint: "排歌与点歌卡片",
                  icon: Layout,
                  enabled: Boolean(comp.include_board),
                  plane: planes.board,
                  onToggle: () => updateComposite({ include_board: !comp.include_board }, true),
                  mutedReason: null,
                },
                {
                  key: "spectrum" as const,
                  label: "音频频谱",
                  hint: "实时跳动声波",
                  icon: Activity,
                  enabled: Boolean(comp.include_spectrum),
                  plane: planes.spectrum,
                  onToggle: () =>
                    updateComposite({ include_spectrum: !comp.include_spectrum }, true),
                  mutedReason: null,
                },
                {
                  key: "lyrics" as const,
                  label: "逐字歌词",
                  hint: "轻量字幕条",
                  icon: Music2,
                  enabled: Boolean(comp.include_lyrics),
                  plane: !wantEffLy && useAutoRule && effectiveLyricPlane ? effectiveLyricPlane : planes.lyrics,
                  onToggle: () => updateComposite({ include_lyrics: !comp.include_lyrics }, true),
                  mutedReason:
                    wantEffLy && !comp.allow_lyrics_with_effect
                      ? "由特效歌词接管"
                      : !wantEffLy && isFgOnly && useAutoRule
                        ? `自动·当前${lyricsAutoTargetPlane === "front" ? "前景" : "后景"}`
                        : null,
                },
                {
                  key: "video" as const,
                  label: "B 站视频",
                  hint: "有视频自动浮现",
                  icon: Film,
                  enabled: Boolean(comp.include_video),
                  plane: planes.video,
                  onToggle: () => updateComposite({ include_video: !comp.include_video }, true),
                  mutedReason: null,
                },
                {
                  key: "danmaku" as const,
                  label: "实时弹幕姬",
                  hint: "10 套内置主题弹幕流",
                  icon: MessageSquareText,
                  enabled: Boolean(comp.include_danmaku),
                  plane: planes.danmaku,
                  onToggle: () => updateComposite({ include_danmaku: !comp.include_danmaku }, true),
                  mutedReason: null,
                },
              ]
            ).map(({ key, label, icon: Icon, enabled, plane, onToggle, mutedReason }) => {
              const planeLockedByAuto =
                isFgOnly &&
                useAutoRule &&
                ((key === "effect_lyrics" && wantEffLy) || (key === "lyrics" && !wantEffLy));
              const planeDisabled =
                !enabled || (key === "lyrics" && wantEffLy && !comp.allow_lyrics_with_effect);

              return (
                <div
                  key={key}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-2 py-1.5 transition-colors ${
                    enabled
                      ? "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/45 opacity-70"
                  }`}
                >
                  <button
                    type="button"
                    onClick={onToggle}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        enabled
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                          : "border-[var(--canto-hairline-strong)] text-[var(--canto-ink-muted)]"
                      }`}
                    >
                      {enabled ? <Check className="h-2.5 w-2.5" /> : <Icon className="h-2.5 w-2.5" />}
                    </span>
                    <span className="truncate text-[11px] font-medium text-[var(--canto-ink)]">
                      {label}
                    </span>
                    {mutedReason && enabled && (
                      <span className="shrink-0 rounded-full bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)]">
                        {mutedReason}
                      </span>
                    )}
                  </button>

                  {isFgOnly && (
                    <div className="inline-flex shrink-0 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                      {(
                        [
                          ["back", "后景"],
                          ["front", "前景"],
                        ] as [CompositePlane, string][]
                      ).map(([pVal, pLabel]) => {
                        const active = enabled && plane === pVal;
                        return (
                          <button
                            key={pVal}
                            type="button"
                            disabled={planeDisabled}
                            title={
                              planeLockedByAuto
                                ? "已启用自动切换规则，点击可临时覆盖当前这首歌"
                                : pVal === "back"
                                  ? `把「${label}」放到皮套后面（${bgSenderName}）`
                                  : `把「${label}」放到皮套前面（${frontSenderName}）`
                            }
                            onClick={() => {
                              if (planeLockedByAuto && onToggleLiveLyricPlane) {
                                onToggleLiveLyricPlane(pVal);
                              } else {
                                updatePlane(key, pVal);
                              }
                            }}
                            className={`rounded-md px-2 py-0.5 font-medium transition-all disabled:cursor-not-allowed disabled:opacity-35 ${
                              active
                                ? pVal === "back"
                                  ? "bg-sky-500/85 text-slate-950 shadow-sm"
                                  : "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow-sm"
                                : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                            }`}
                          >
                            {pLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!isFgOnly && (
            <p className="text-[10.5px] leading-relaxed text-[var(--canto-ink-muted)]">
              想把部分组件放到皮套后面（如平时放歌歌词置后、唱歌置前）？点上方切换到「VTuber 双层夹心」即可逐项自选。
            </p>
          )}

          {/* Singing Front / Casual BGM Back Auto-Switch Card */}
          {isFgOnly && (wantEffLy || comp.include_lyrics) && (
            <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--canto-ink)]">
                  唱歌在前 · 平时放歌在后
                </span>
                {onToggleLiveLyricPlane && (
                  <button
                    type="button"
                    onClick={() => onToggleLiveLyricPlane()}
                    title={
                      planeShortcut
                        ? `立刻把歌词在皮套前/后之间无缝瞬切（快捷键 ${planeShortcut}）`
                        : "立刻把歌词在皮套前/后之间无缝瞬切"
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      lyricsAutoTargetPlane === "front"
                        ? "border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                        : "border-sky-400/45 bg-sky-500/15 text-sky-400"
                    }`}
                  >
                    <span>
                      当前：{lyricsAutoTargetPlane === "front" ? "皮套前" : "皮套后"}
                      {lyricPlaneOverridden ? " · 本首临时" : ""}
                    </span>
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                {(
                  [
                    ["manual", "手动切换"],
                    ["singing_source_front", "K歌/伴奏置前"],
                    ["queue_front_idle_back", "点歌前·闲时后"],
                  ] as [CompositeLyricAutoPlaneRule, string][]
                ).map(([ruleId, ruleLabel]) => (
                  <button
                    key={ruleId}
                    type="button"
                    onClick={() => updateComposite({ lyric_auto_plane_rule: ruleId }, true)}
                    className={`rounded-md py-1 font-medium transition-all ${
                      autoRule === ruleId
                        ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow-sm"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {ruleLabel}
                  </button>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-[var(--canto-ink-muted)]">
                {autoRule === "manual"
                  ? planeShortcut
                    ? `直播中随时可点底部播控栏「词·前/词·后」或按 ${planeShortcut} 零卡顿穿越皮套。`
                    : "直播中随时可点底部播控栏「词·前/词·后」零卡顿穿越皮套。"
                  : autoRule === "singing_source_front"
                    ? planeShortcut
                      ? `检测到全民 K 歌或伴奏轨自动置前，平时放歌自动退回皮套后；按 ${planeShortcut} 可临时覆盖本首。`
                      : "检测到全民 K 歌或伴奏轨自动置前，平时放歌自动退回皮套后；手切可临时覆盖本首。"
                    : planeShortcut
                      ? `有观众点歌或全民 K 歌时自动置前，播空闲歌单时自动退回皮套后；按 ${planeShortcut} 可临时覆盖本首。`
                      : "有观众点歌或全民 K 歌时自动置前，播空闲歌单时自动退回皮套后；手切可临时覆盖本首。"}
              </p>
            </div>
          )}

          {comp.include_stage_light && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5">
              <span className="text-[10.5px] text-[var(--canto-ink-secondary)]">舞台光风格</span>
              <div className="inline-flex gap-1">
                {LIGHT_STYLE_OPTIONS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() =>
                      onUpdateSpout({ ...spoutConfig, stage_light_style: st.id }, true)
                    }
                    className={`rounded-md px-2 py-0.5 text-[10px] transition-colors ${
                      spoutConfig.stage_light_style === st.id
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {wantEffLy && comp.include_lyrics && (
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[10.5px] text-[var(--canto-ink-secondary)]">
              <span>特效 PV 歌词开启时仍叠加轻量逐字歌词</span>
              <input
                type="checkbox"
                checked={Boolean(comp.allow_lyrics_with_effect)}
                onChange={(e) =>
                  updateComposite({ allow_lyrics_with_effect: e.target.checked }, true)
                }
                className="accent-[var(--canto-accent)]"
              />
            </label>
          )}

          {comp.include_video && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5">
              <span className="text-[10.5px] text-[var(--canto-ink-secondary)]">B 站视频形态</span>
              <div className="inline-flex gap-1">
                {(
                  [
                    [false, "画中画 PiP"],
                    [true, "满屏自适应"],
                  ] as const
                ).map(([isFull, label]) => (
                  <button
                    key={String(isFull)}
                    type="button"
                    onClick={() => updateCurrentLayout({ video_fullscreen: isFull }, true)}
                    className={`rounded-md px-2 py-0.5 text-[10px] transition-colors ${
                      layout.video_fullscreen === isFull
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* 3. Canvas Aspect & Safety */}
        <section className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--canto-ink)]">
              <Monitor className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>画布比例（横/竖屏独立记忆）</span>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {COMPOSITE_ASPECT_PRESETS.map((p) => {
              const active = canvasW === p.w && canvasH === p.h;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onUpdateSpout(
                      {
                        ...spoutConfig,
                        stage_composite: {
                          ...spoutConfig.stage_composite,
                          width: p.w,
                          height: p.h,
                        },
                      },
                      true,
                    )
                  }
                  className={`rounded-xl border px-2.5 py-1.5 text-left transition-all ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <div className="text-[11px]">{p.label}</div>
                  <div className="canto-mono text-[9.5px] opacity-70">
                    {p.w}×{p.h}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <label className="flex cursor-pointer items-center justify-between gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[10.5px] text-[var(--canto-ink)]">
              <span className="inline-flex items-center gap-1 truncate">
                <ShieldCheck className="h-3 w-3 shrink-0 text-[var(--canto-accent)]" />
                <span>防出界安全框</span>
              </span>
              <input
                type="checkbox"
                checked={comp.clamp_to_safe_bounds !== false}
                onChange={(e) =>
                  updateComposite({ clamp_to_safe_bounds: e.target.checked }, true)
                }
                className="accent-[var(--canto-accent)]"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[10.5px] text-[var(--canto-ink)]">
              <span className="inline-flex items-center gap-1 truncate">
                <Eye className="h-3 w-3 shrink-0 text-sky-400" />
                <span>视频占位框</span>
              </span>
              <input
                type="checkbox"
                checked={showVideoPlaceholder}
                onChange={(e) => onToggleVideoPlaceholder(e.target.checked)}
                className="accent-[var(--canto-accent)]"
              />
            </label>
          </div>
        </section>

        {/* 4. Selected Widget Precision Controls */}
        <section className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--canto-ink)]">
              <Move className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>自由位置与大小微调</span>
            </span>
            <button
              type="button"
              onClick={resetCurrentLayout}
              title="恢复当前横/竖屏布局为默认位置"
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>重置布局</span>
            </button>
          </div>

          {/* Quick Widget Selector Pills */}
          <div className="grid grid-cols-5 gap-1">
            {(["board", "lyrics", "spectrum", "video", "danmaku"] as CompositeWidgetId[]).map((id) => {
              const selected = activeWidget === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectWidget(id)}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[10.5px] transition-all ${
                    selected
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: WIDGET_LABELS[id].color }}
                  />
                  <span>{WIDGET_LABELS[id].label.replace("B 站", "")}</span>
                </button>
              );
            })}
          </div>

          {isFgOnly && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5">
              <span className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                {WIDGET_LABELS[activeWidget].label} 所在图层
              </span>
              <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                {(
                  [
                    ["back", "皮套后（后景）"],
                    ["front", "皮套前（前景）"],
                  ] as [CompositePlane, string][]
                ).map(([pVal, pLabel]) => (
                  <button
                    key={pVal}
                    type="button"
                    onClick={() => updatePlane(activeWidget, pVal)}
                    className={`rounded-md px-2 py-0.5 font-medium transition-all ${
                      planes[activeWidget] === pVal
                        ? pVal === "back"
                          ? "bg-sky-500/85 text-slate-950 shadow-sm"
                          : "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow-sm"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {pLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="text-[10.5px] leading-relaxed text-[var(--canto-ink-muted)]">
            直接在左侧画布拖动组件即可移动，拖四角圆点缩放，按方向键微调，按住 Alt 暂时关闭磁吸。
          </p>

          <div className="grid grid-cols-2 gap-2">
            <InspectorSlider
              label="水平位置 X"
              value={activePlacement.x}
              min={0}
              max={1}
              step={0.005}
              disabled={activeWidget === "video" && layout.video_fullscreen}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => updateWidgetPlacement(activeWidget, { x: round3(v) }, false)}
            />
            <InspectorSlider
              label="垂直位置 Y"
              value={activePlacement.y}
              min={0}
              max={1}
              step={0.005}
              disabled={activeWidget === "video" && layout.video_fullscreen}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => updateWidgetPlacement(activeWidget, { y: round3(v) }, false)}
            />
            <InspectorSlider
              label="组件缩放"
              value={activePlacement.scale}
              min={0.3}
              max={2.0}
              step={0.02}
              disabled={activeWidget === "video" && layout.video_fullscreen}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => updateWidgetPlacement(activeWidget, { scale: round3(v) }, false)}
            />
            <InspectorSlider
              label="不透明度"
              value={activePlacement.opacity}
              min={0}
              max={1}
              step={0.02}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => updateWidgetPlacement(activeWidget, { opacity: round3(v) }, false)}
            />
          </div>

          {/* Center & Z-Order Row */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={activeWidget === "video" && layout.video_fullscreen}
              onClick={() => updateWidgetPlacement(activeWidget, { x: 0.5 }, true)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[10.5px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)] disabled:opacity-40"
            >
              <AlignCenterHorizontal className="h-3 w-3" />
              <span>水平居中</span>
            </button>

            {activeWidget === "video" ? (
              <span className="text-[10px] text-[var(--canto-ink-muted)]">
                视频固定位于挂件底层（确保三端一致）
              </span>
            ) : (
              <div className="inline-flex items-center gap-1">
                <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                  Z:{activePlacement.z_index}
                </span>
                <button
                  type="button"
                  onClick={() => nudgeZIndex(-5)}
                  title="下移一层"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <ArrowDown className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => nudgeZIndex(5)}
                  title="上移一层"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <ArrowUp className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Footer CTA: Jump directly to Spout2 Output Studio */}
      <div className="shrink-0 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5">
        <button
          type="button"
          onClick={onOpenSpoutModal}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-3 text-[11.5px] font-semibold text-[var(--canto-cta-ink)] shadow-sm transition-opacity hover:opacity-90"
        >
          <Zap className="h-3.5 w-3.5" />
          <span>前往画面直连（Spout2）一键推送到 Shoost / OBS</span>
        </button>
      </div>
    </aside>
  );
};
