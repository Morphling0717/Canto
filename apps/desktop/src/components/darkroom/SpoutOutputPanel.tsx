import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  Film,
  Layers,
  Layout,
  Loader2,
  MessageSquareText,
  Music2,
  Power,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Wrench,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import {
  DEFAULT_SPOUT_FX,
  effectiveIncludeEffectBg,
  effectiveIncludeEffectLyrics,
  resolveCompositePlaneAssignments,
  resolveSpoutConfig,
  resolveStageBgSenderName,
  type AppConfig,
  type CompositeEffectLayerMode,
  type CompositePlane,
  type CompositePlaneAssignments,
  type ExternalSpoutSenderInfo,
  type ObsSourceParam,
  type SpoutAlphaMode,
  type SpoutChannelConfig,
  type SpoutConfig,
  type SpoutEffectLayerMode,
  type SpoutFxConfig,
  type SpoutGpuAdapterInfo,
  type SpoutStageLightStyle,
  type SpoutStatusSnapshot,
} from "../../types";
import {
  ShoostLayerStackBadge,
  SpoutSceneDiagram,
  type SpoutPresetId,
} from "./SpoutSceneIllustrations";
import { summarizeCompositePlanes } from "./StageCompositeEditor";

export interface SpoutOutputPanelProps {
  active: boolean;
  config: AppConfig;
  effectCanvasWidth: number;
  effectCanvasHeight: number;
  status: SpoutStatusSnapshot | null;
  onStatusChange: (next: SpoutStatusSnapshot) => void;
  onSwitchVideoAudioToDesktop: () => Promise<void>;
  onOpenCompositeEditor?: () => void;
}

type SpoutChannelKey =
  | "stage_composite"
  | "board"
  | "video"
  | "lyrics"
  | "spectrum"
  | "effect"
  | "stage_light"
  | "danmaku";

type GuideAppId = "shoost" | "vts" | "obs";
type InspectorTabId = "content" | "fx";

const RESOLUTION_PRESETS: { label: string; w: number; h: number }[] = [
  { label: "横屏 1080p · 16:9 (1920×1080)", w: 1920, h: 1080 },
  { label: "横屏 720p · 16:9 (1280×720)", w: 1280, h: 720 },
  { label: "横屏 2K · 16:9 (2560×1440)", w: 2560, h: 1440 },
  { label: "横屏 4K · 16:9 (3840×2160)", w: 3840, h: 2160 },
  { label: "竖屏手机 1080p · 9:16 (1080×1920)", w: 1080, h: 1920 },
  { label: "竖屏手机 2K · 9:16 (1440×2560)", w: 1440, h: 2560 },
  { label: "笔记本 16:10 (1920×1200)", w: 1920, h: 1200 },
  { label: "笔记本 2.5K · 16:10 (2560×1600)", w: 2560, h: 1600 },
  { label: "带鱼屏 21:9 (3440×1440)", w: 3440, h: 1440 },
  { label: "超宽屏 32:9 (5120×1440)", w: 5120, h: 1440 },
  { label: "方形画布 1:1 (1080×1080)", w: 1080, h: 1080 },
  { label: "复古屏 4:3 (1440×1080)", w: 1440, h: 1080 },
];

const WIDGET_RESOLUTION_PRESETS: Partial<
  Record<SpoutChannelKey, { label: string; w: number; h: number }[]>
> = {
  board: [
    { label: "推荐 · 高清紧凑点歌板 (960×960)", w: 960, h: 960 },
    { label: "超清大卡片 · 2K/4K 屏推荐 (1200×1200)", w: 1200, h: 1200 },
    { label: "省显存紧凑版 (720×840)", w: 720, h: 840 },
    { label: "横屏条形点歌栏专用 (1600×480)", w: 1600, h: 480 },
  ],
  lyrics: [
    { label: "推荐 · 超清横幅歌词 (1920×480)", w: 1920, h: 480 },
    { label: "2K 超清横幅歌词 (2560×640)", w: 2560, h: 640 },
    { label: "标准横幅歌词 (1280×360)", w: 1280, h: 360 },
    { label: "竖排诗笺 K-04 专用 (560×1440)", w: 560, h: 1440 },
  ],
  spectrum: [
    { label: "推荐 · 超清音频频谱 (1920×360)", w: 1920, h: 360 },
    { label: "2K 超清频谱条 (2560×480)", w: 2560, h: 480 },
    { label: "标准紧凑频谱条 (1280×256)", w: 1280, h: 256 },
  ],
  danmaku: [
    { label: "推荐 · 2× 超清竖版弹幕栏 (960×1440)", w: 960, h: 1440 },
    { label: "2× 紧凑游戏侧栏 (840×1280)", w: 840, h: 1280 },
    { label: "2× 竖屏长条弹幕 (1080×1920)", w: 1080, h: 1920 },
    { label: "1.5× 平衡省显存 (720×1080)", w: 720, h: 1080 },
    { label: "1× 轻量兼容版 (480×720)", w: 480, h: 720 },
  ],
};

const CHANNEL_META: {
  key: SpoutChannelKey;
  title: string;
  subtitle: string;
  dot: string;
  icon: React.ComponentType<{ className?: string }>;
  supportsRoute: boolean;
  supportsDemo: boolean;
  lightweightTag?: string;
}[] = [
  {
    key: "stage_composite",
    title: "单路总舞台",
    subtitle: "特效、点歌板、频谱和点播视频合在一个透明画面里",
    dot: "#34d399",
    icon: Layers,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "effect",
    title: "特效歌词舞台",
    subtitle: "18 套文字 PV 动效，可拆成背景与前景做皮套夹心",
    dot: "#fb7185",
    icon: Sparkles,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "stage_light",
    title: "律动舞台光",
    subtitle: "跟着歌曲封面自动变色、踩鼓点发光的舞台氛围光",
    dot: "#c084fc",
    icon: Sun,
    supportsRoute: false,
    supportsDemo: false,
    lightweightTag: "超省资源",
  },
  {
    key: "board",
    title: "透明点歌板",
    subtitle: "显示当前歌名、待播队列与弹幕点歌提示",
    dot: "#f5b95f",
    icon: Layout,
    supportsRoute: true,
    supportsDemo: false,
  },
  {
    key: "lyrics",
    title: "轻量逐字歌词",
    subtitle: "透明滚动卡拉 OK 歌词，支持日语注音与双语翻译",
    dot: "#2dd4bf",
    icon: Music2,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "spectrum",
    title: "实时音频频谱",
    subtitle: "随歌声实时跳动的透明声波条",
    dot: "#e879f9",
    icon: Activity,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "video",
    title: "B 站视频画面",
    subtitle: "有人点视频时自动浮现，平时保持全透明隐藏",
    dot: "#38bdf8",
    icon: Film,
    supportsRoute: false,
    supportsDemo: false,
  },
  {
    key: "danmaku",
    title: "实时弹幕姬",
    subtitle: "10 套内置主题 + 礼物/SC/盲盒/上舰，与 HUD 合批零额外进程",
    dot: "#fb923c",
    icon: MessageSquareText,
    supportsRoute: false,
    supportsDemo: true,
    lightweightTag: "零新增进程",
  },
];

const PLAYSTYLE_PRESETS: {
  id: SpoutPresetId;
  badge: string;
  title: string;
  desc: string;
}[] = [
  {
    id: "stage_simple",
    badge: "新手推荐",
    title: "一图全包",
    desc: "特效、点歌板、频谱和视频合在一个源里，可自由拖拽排版",
  },
  {
    id: "vtuber_2layer",
    badge: "VTuber 最省心",
    title: "VTuber 两源夹心",
    desc: "只需 2 个源（Stage BG + Stage）：每个组件放皮套前或皮套后自由选",
  },
  {
    id: "shoost_sandwich",
    badge: "多源精调",
    title: "经典多源夹心",
    desc: "把背景、前景、舞台光与点歌板拆成独立源，适合逐个在 Shoost 摆位",
  },
  {
    id: "vts_light",
    badge: "游戏直播",
    title: "轻量省电脑",
    desc: "只送出透明歌词、频谱和点歌板，边打大作也流畅",
  },
  {
    id: "obs_high_fps",
    badge: "替代网页源",
    title: "OBS 顺滑直连",
    desc: "觉得 OBS 浏览器源偶尔掉帧时用它，画质更顺滑",
  },
];

const LIGHT_STYLES: { id: SpoutStageLightStyle; label: string; hint: string }[] = [
  { id: "aurora", label: "极光幕", hint: "顶部流动丝绸光带" },
  { id: "stage_rim", label: "舞台轮廓光", hint: "两侧聚光与舞台斜束" },
  { id: "pulse_wash", label: "节拍柔光", hint: "中央呼吸光与鼓点波纹" },
];

function detectActivePreset(cfg: SpoutConfig): SpoutPresetId | "custom" | null {
  if (!cfg.master_enabled) return null;
  const { stage_composite, effect, stage_light, board, lyrics, spectrum, video } = cfg;
  if (
    stage_composite.enabled &&
    !effect.enabled &&
    !stage_light.enabled &&
    !board.enabled &&
    !lyrics.enabled &&
    !spectrum.enabled &&
    !video.enabled
  ) {
    return cfg.composite_options.effect_layer_mode === "fg_only"
      ? "vtuber_2layer"
      : "stage_simple";
  }
  if (
    !stage_composite.enabled &&
    effect.enabled &&
    cfg.effect_layer_mode === "split_bg_fg" &&
    stage_light.enabled &&
    board.enabled &&
    !lyrics.enabled &&
    !spectrum.enabled &&
    !video.enabled
  ) {
    return "shoost_sandwich";
  }
  if (
    !stage_composite.enabled &&
    !effect.enabled &&
    !stage_light.enabled &&
    board.enabled &&
    lyrics.enabled &&
    spectrum.enabled &&
    !video.enabled
  ) {
    return "vts_light";
  }
  if (
    !stage_composite.enabled &&
    effect.enabled &&
    cfg.effect_layer_mode === "full" &&
    !stage_light.enabled &&
    board.enabled &&
    video.enabled &&
    !lyrics.enabled &&
    !spectrum.enabled
  ) {
    return "obs_high_fps";
  }
  return "custom";
}

const PlainSlider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, unit = "", onChange }) => (
  <div className="space-y-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-[var(--canto-ink-secondary)]">{label}</span>
      <span className="canto-mono font-semibold text-[var(--canto-ink)]">
        {value.toFixed(step < 0.1 ? 2 : 1)}
        {unit}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="h-1.5 w-full cursor-pointer accent-[var(--canto-accent)]"
    />
  </div>
);

/**
 * Plain-Chinese, editorial 2-column『画面直连（Spout2）』panel.
 * Features progressive disclosure:
 * - Left: 4 visual SVG playstyle cards + app-switched 3-step guide
 * - Right: collapsed 7-channel overview <-> focused single-channel inspector (Content / FX tabs)
 * - Footer: quiet 1-line health bar + on-demand troubleshooting drawer
 */
export const SpoutOutputPanel: React.FC<SpoutOutputPanelProps> = ({
  active,
  config,
  effectCanvasWidth,
  effectCanvasHeight,
  status,
  onStatusChange,
  onSwitchVideoAudioToDesktop,
  onOpenCompositeEditor,
}) => {
  const desktop = isTauriRuntime();
  const [draft, setDraft] = useState<SpoutConfig>(() => resolveSpoutConfig(config.spout));
  const [inspectKey, setInspectKey] = useState<SpoutChannelKey | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("content");
  const [showAdvancedChannel, setShowAdvancedChannel] = useState(false);
  const [showAlphaCompat, setShowAlphaCompat] = useState(false);
  const [guideApp, setGuideApp] = useState<GuideAppId>("shoost");
  const [showTroubleshoot, setShowTroubleshoot] = useState(false);
  const [copiedSourceName, setCopiedSourceName] = useState<string | null>(null);

  const [adapters, setAdapters] = useState<SpoutGpuAdapterInfo[]>([]);
  const [activeSenders, setActiveSenders] = useState<ExternalSpoutSenderInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [probingSenders, setProbingSenders] = useState(false);
  const [fixingVideoAudio, setFixingVideoAudio] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);

  const fxDebounceRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const draftRef = useRef<SpoutConfig>(draft);
  draftRef.current = draft;

  useEffect(() => {
    setDraft(resolveSpoutConfig(config.spout));
  }, [config.spout]);

  const refreshDiagnostics = useCallback(async () => {
    if (!desktop) return;
    setProbingSenders(true);
    try {
      const [st, gpus, senders] = await Promise.all([
        fireflyApi.getSpoutStatus(),
        fireflyApi.listSpoutGpuAdapters(),
        fireflyApi.listActiveSpoutSenders(),
      ]);
      onStatusChange(st);
      setAdapters(gpus);
      setActiveSenders(senders);
    } catch (err) {
      setNotice({ tone: "err", text: `读取画面直连状态失败：${String(err)}` });
    } finally {
      setProbingSenders(false);
    }
  }, [desktop, onStatusChange]);

  useEffect(() => {
    if (!active || !desktop) return;
    void refreshDiagnostics();
    const timer = window.setInterval(() => {
      fireflyApi
        .getSpoutStatus()
        .then(onStatusChange)
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [active, desktop, refreshDiagnostics, onStatusChange]);

  useEffect(() => {
    return () => {
      if (fxDebounceRef.current) window.clearTimeout(fxDebounceRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const copySourceName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      setCopiedSourceName(name);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedSourceName(null);
      }, 1500);
    } catch {
      // ignore
    }
  };

  const commitConfig = useCallback(
    async (next: SpoutConfig, silent = false) => {
      setDraft(next);
      draftRef.current = next;
      if (!desktop) return;
      if (!silent) setBusy(true);
      try {
        const st = await fireflyApi.applySpoutConfig(next);
        onStatusChange(st);
        if (!silent) {
          setNotice({
            tone: st.last_error ? "err" : "ok",
            text: st.last_error
              ? `部分画面未能启动：${st.last_error}`
              : next.master_enabled
              ? `已生效，当前正在送出 ${st.active_sender_count} 路画面`
              : "已关闭画面直连",
          });
          fireflyApi
            .listActiveSpoutSenders()
            .then(setActiveSenders)
            .catch(() => {});
        }
      } catch (err) {
        setNotice({ tone: "err", text: String(err) });
      } finally {
        if (!silent) setBusy(false);
      }
    },
    [desktop, onStatusChange],
  );

  const scheduleFxCommit = useCallback(
    (next: SpoutConfig) => {
      setDraft(next);
      draftRef.current = next;
      if (fxDebounceRef.current) window.clearTimeout(fxDebounceRef.current);
      fxDebounceRef.current = window.setTimeout(() => {
        void commitConfig(draftRef.current, true);
      }, 65);
    },
    [commitConfig],
  );

  const handleApplyPreset = async (presetId: SpoutPresetId) => {
    if (!desktop) return;
    setBusy(true);
    setNotice(null);
    if (presetId === "obs_high_fps") setGuideApp("obs");
    else if (presetId === "shoost_sandwich" || presetId === "vtuber_2layer") setGuideApp("shoost");
    try {
      const st = await fireflyApi.applySpoutPreset(presetId);
      onStatusChange(st);
      const senders = await fireflyApi.listActiveSpoutSenders().catch(() => []);
      setActiveSenders(senders);
      const presetTitle = PLAYSTYLE_PRESETS.find((p) => p.id === presetId)?.title ?? "玩法";
      setNotice({
        tone: "ok",
        text: `已切换到「${presetTitle}」，当前共 ${st.active_sender_count} 路画面正在送出`,
      });
    } catch (err) {
      setNotice({ tone: "err", text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const updateChannel = (
    key: SpoutChannelKey,
    patch: Partial<SpoutChannelConfig>,
    debounced = false,
  ) => {
    const next: SpoutConfig = {
      ...draftRef.current,
      [key]: { ...draftRef.current[key], ...patch },
    };
    if (debounced) scheduleFxCommit(next);
    else void commitConfig(next);
  };

  const updateChannelFx = (
    key: SpoutChannelKey,
    fxPatch: Partial<SpoutFxConfig>,
    debounced = true,
  ) => {
    const next: SpoutConfig = {
      ...draftRef.current,
      [key]: {
        ...draftRef.current[key],
        fx: { ...draftRef.current[key].fx, ...fxPatch },
      },
    };
    if (debounced) scheduleFxCommit(next);
    else void commitConfig(next);
  };

  const setAllChannelsAlphaMode = (mode: SpoutAlphaMode) => {
    const cur = draftRef.current;
    const patchCh = (ch: SpoutChannelConfig): SpoutChannelConfig => ({
      ...ch,
      fx: { ...ch.fx, alpha_mode: mode },
    });
    const next: SpoutConfig = {
      ...cur,
      stage_composite: patchCh(cur.stage_composite),
      board: patchCh(cur.board),
      video: patchCh(cur.video),
      lyrics: patchCh(cur.lyrics),
      spectrum: patchCh(cur.spectrum),
      effect: patchCh(cur.effect),
      stage_light: patchCh(cur.stage_light),
      danmaku: patchCh(cur.danmaku),
    };
    void commitConfig(next);
    const label =
      mode === "unity_blend_compat"
        ? "Shoost 透明校正"
        : mode === "premultiplied"
          ? "预乘直通"
          : "标准模式（OBS / VTS）";
    setNotice({ tone: "ok", text: `已将全部通道切换为「${label}」` });
  };

  const unifiedAlphaMode = useMemo<SpoutAlphaMode | "mixed">(() => {
    const modes = CHANNEL_META.map((m) => draft[m.key].fx.alpha_mode);
    const first = modes[0] ?? "straight";
    return modes.every((m) => m === first) ? first : "mixed";
  }, [draft]);

  const hasEnabledStraight = useMemo(() => {
    const enabled = CHANNEL_META.filter((m) => draft[m.key].enabled);
    if (enabled.length === 0) return draft.stage_composite.fx.alpha_mode === "straight";
    return enabled.some((m) => draft[m.key].fx.alpha_mode === "straight");
  }, [draft]);

  const syncFxToAllChannels = (sourceFx: SpoutFxConfig) => {
    const cur = draftRef.current;
    const copy = { ...sourceFx };
    const next: SpoutConfig = {
      ...cur,
      stage_composite: { ...cur.stage_composite, fx: { ...copy } },
      board: { ...cur.board, fx: { ...copy } },
      video: { ...cur.video, fx: { ...copy } },
      lyrics: { ...cur.lyrics, fx: { ...copy } },
      spectrum: { ...cur.spectrum, fx: { ...copy } },
      effect: { ...cur.effect, fx: { ...copy } },
      stage_light: { ...cur.stage_light, fx: { ...copy } },
      danmaku: { ...cur.danmaku, fx: { ...copy } },
    };
    void commitConfig(next);
    setNotice({ tone: "ok", text: "已把这套画面光效应用到全部通道" });
  };

  const channelTelemetryMap = useMemo(() => {
    const m = new Map<string, SpoutStatusSnapshot["channels"][number]>();
    for (const ch of status?.channels ?? []) {
      m.set(ch.channel_id, ch);
    }
    return m;
  }, [status]);

  const activePreset = useMemo(() => detectActivePreset(draft), [draft]);

  const hasVideoAudioConflict =
    draft.master_enabled &&
    config.video_audio_output === "obs_overlay" &&
    (draft.video.enabled ||
      (draft.stage_composite.enabled && draft.composite_options.include_video));

  const crossGpuConflicts = useMemo(
    () => activeSenders.filter((s) => s.compatible_with_active_gpu === false),
    [activeSenders],
  );

  const stageBgSenderName = resolveStageBgSenderName(draft.stage_composite.sender_name);
  const compositePlaneSummary = useMemo(
    () =>
      summarizeCompositePlanes(
        draft.composite_options,
        config.overlay.effect?.mode ?? "classic",
      ),
    [draft.composite_options, config.overlay.effect?.mode],
  );

  // Source name chips shown in the Shoost/OBS guide so users know the exact names to pick
  const enabledSourceChips = useMemo(() => {
    const chips: string[] = [];
    const compositeUsesBgSender =
      draft.stage_composite.enabled &&
      draft.composite_options.effect_layer_mode === "fg_only";
    if (draft.stage_composite.enabled) {
      if (compositeUsesBgSender) {
        chips.push(stageBgSenderName);
      }
      chips.push(draft.stage_composite.sender_name);
    }
    if (draft.effect.enabled) {
      if (draft.effect_layer_mode === "split_bg_fg") {
        if (!chips.includes(`${draft.effect.sender_name} BG`)) {
          chips.push(`${draft.effect.sender_name} BG`);
        }
        chips.push(`${draft.effect.sender_name} FG`);
      } else {
        chips.push(draft.effect.sender_name);
      }
    }
    if (draft.stage_light.enabled) chips.push(draft.stage_light.sender_name);
    if (draft.board.enabled) chips.push(draft.board.sender_name);
    if (draft.lyrics.enabled) chips.push(draft.lyrics.sender_name);
    if (draft.spectrum.enabled) chips.push(draft.spectrum.sender_name);
    if (draft.video.enabled) chips.push(draft.video.sender_name);
    if (draft.danmaku.enabled) chips.push(draft.danmaku.sender_name);
    return chips.length > 0 ? chips : [draft.stage_composite.sender_name];
  }, [draft, stageBgSenderName]);

  const inspectedMeta = inspectKey
    ? CHANNEL_META.find((m) => m.key === inspectKey) ?? null
    : null;
  const inspectedChannel = inspectKey ? draft[inspectKey] : null;

  const openInspector = (key: SpoutChannelKey) => {
    setInspectKey(key);
    setInspectorTab("content");
    setShowAdvancedChannel(false);
    setShowAlphaCompat(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* CONDITIONAL TOP ALERTS (Only rendered when action is genuinely needed) */}
      {(!desktop || hasVideoAudioConflict || crossGpuConflicts.length > 0 || notice) && (
        <div className="shrink-0 space-y-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)]/70 px-5 py-3">
          {!desktop && (
            <div className="rounded-xl border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-3.5 py-2 text-xs text-[var(--canto-ink)]">
              画面直连功能仅在 Windows 电脑端可用，当前网页模式仅供预览设置。
            </div>
          )}

          {hasVideoAudioConflict && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                <div>
                  <div className="font-semibold text-[var(--canto-ink)]">
                    提示：现在点播 B 站视频可能会没声音
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                    当前视频声音设成了由 OBS 网页源播放；如果你改用画面直连，点右侧改成「桌面出声」就能正常听到。
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={fixingVideoAudio}
                onClick={async () => {
                  setFixingVideoAudio(true);
                  try {
                    await onSwitchVideoAudioToDesktop();
                    setNotice({
                      tone: "ok",
                      text: "已改好声音设置：B 站视频现在会直接从电脑桌面出声",
                    });
                  } finally {
                    setFixingVideoAudio(false);
                  }
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-3 text-[11px] font-semibold text-[var(--canto-cta-ink)] hover:opacity-90 disabled:opacity-50"
              >
                {fixingVideoAudio ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Check className="h-3 w-3" />
                )}
                <span>一键改好声音</span>
              </button>
            </div>
          )}

          {crossGpuConflicts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-on-air)]/45 bg-[var(--canto-on-air)]/10 px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--canto-on-air)]" />
                <div>
                  <div className="font-semibold text-[var(--canto-ink)]">
                    检测到双显卡不一致，对方软件可能会黑屏
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                    「{crossGpuConflicts[0].name}」正运行在另一张显卡上，对齐到同一张显卡后画面就能正常显示。
                  </p>
                </div>
              </div>
              {crossGpuConflicts[0].adapter_luid ? (
                <button
                  type="button"
                  onClick={() =>
                    void commitConfig({
                      ...draftRef.current,
                      gpu_adapter_luid: crossGpuConflicts[0].adapter_luid ?? null,
                      gpu_adapter_name: crossGpuConflicts[0].adapter_name ?? null,
                    })
                  }
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-3 text-[11px] font-semibold text-[var(--canto-cta-ink)] hover:opacity-90"
                >
                  一键对齐显卡
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowTroubleshoot(true)}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-[11px] font-medium text-[var(--canto-ink)]"
                >
                  打开排障工具
                </button>
              )}
            </div>
          )}

          {notice && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11.5px] ${
                notice.tone === "err"
                  ? "border-[var(--canto-on-air)]/45 bg-[var(--canto-on-air)]/10 text-[var(--canto-on-air)]"
                  : notice.tone === "ok"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-[var(--canto-ink)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {/* MAIN 2-COLUMN WORKSPACE */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[376px_minmax(0,1fr)] md:overflow-hidden">
        {/* LEFT COLUMN: Step 1 (Playstyles with SVG diagrams) + Step 2 (App-switched 3-step guide) */}
        <div className="flex min-h-0 flex-col gap-4 md:overflow-y-auto md:pr-1 [scrollbar-width:thin]">
          {/* Step 1: 4 Visual Playstyle Cards */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--canto-accent-soft)] text-[11px] font-bold text-[var(--canto-accent)]">
                  1
                </span>
                <h3 className="text-[13px] font-semibold text-[var(--canto-ink)]">
                  选一种开播玩法
                </h3>
              </div>
              {activePreset === "custom" && (
                <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                  当前为自定义组合
                </span>
              )}
            </div>

            <div className="space-y-2">
              {PLAYSTYLE_PRESETS.map((preset) => {
                const isSelected = activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!desktop || busy}
                    onClick={() => void handleApplyPreset(preset.id)}
                    className={`group flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition-all disabled:opacity-50 ${
                      isSelected
                        ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]/70 shadow-sm"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)]"
                    }`}
                  >
                    <div className="shrink-0 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1 text-[var(--canto-ink)]">
                      <SpoutSceneDiagram presetId={preset.id} active={isSelected} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[var(--canto-ink)]">
                          {preset.title}
                        </span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            isSelected
                              ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                              : "border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                          }`}
                        >
                          {isSelected ? "当前使用" : preset.badge}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-[var(--canto-ink-secondary)]">
                        {preset.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Step 2: Interactive Software Wiring Guide */}
          <section className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--canto-accent-soft)] text-[11px] font-bold text-[var(--canto-accent)]">
                  2
                </span>
                <h3 className="text-[12.5px] font-semibold text-[var(--canto-ink)]">
                  在直播软件里这样加
                </h3>
              </div>

              <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                {(
                  [
                    ["shoost", "Shoost"],
                    ["vts", "VTS"],
                    ["obs", "OBS"],
                  ] as [GuideAppId, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setGuideApp(id)}
                    className={`rounded-lg px-2 py-0.5 transition-all ${
                      guideApp === id
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {guideApp === "shoost" && (
              <div className="space-y-2 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
                <ol className="space-y-1.5">
                  <li className="flex gap-2">
                    <span className="canto-mono shrink-0 text-[var(--canto-accent)]">01</span>
                    <span>
                      先在 Shoost 顶部打开{" "}
                      <strong className="font-semibold text-[var(--canto-ink)]">
                        设置 → Spout设置
                      </strong>
                      ，勾选开启「Spout捕获」。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="canto-mono shrink-0 text-[var(--canto-accent)]">02</span>
                    <span>
                      新建图层切到{" "}
                      <strong className="font-semibold text-[var(--canto-ink)]">Spout 捕获</strong>
                      ，在下拉里选中下面对应的名字，混合模式保持「正常」就能自动透明。
                    </span>
                  </li>
                </ol>

                {draft.stage_composite.enabled &&
                draft.composite_options.effect_layer_mode === "fg_only" ? (
                  <ShoostLayerStackBadge
                    bgTitle="后景（皮套后）"
                    bgLabel={stageBgSenderName}
                    bgSummary={compositePlaneSummary.backText}
                    fgTitle="前景（皮套前）"
                    fgLabel={draft.stage_composite.sender_name}
                    fgSummary={compositePlaneSummary.frontText}
                  />
                ) : (
                  draft.effect.enabled &&
                  draft.effect_layer_mode === "split_bg_fg" && <ShoostLayerStackBadge />
                )}

                {hasEnabledStraight && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-accent-soft)] px-2.5 py-2 text-[11px]">
                    <span className="text-[var(--canto-ink)]">
                      觉得 Shoost 里半透明卡片发灰偏透？开启透明校正即可与歌匣预览对齐。
                    </span>
                    <button
                      type="button"
                      disabled={!desktop || busy}
                      onClick={() => setAllChannelsAlphaMode("unity_blend_compat")}
                      className="shrink-0 rounded-lg bg-[var(--canto-cta-bg)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--canto-cta-ink)] hover:opacity-90 disabled:opacity-50"
                    >
                      一键开启 Shoost 透明校正
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[10.5px] text-[var(--canto-ink-muted)]">点名称可复制：</span>
                  {enabledSourceChips.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => void copySourceName(name)}
                      className="canto-mono inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
                    >
                      <span>{name}</span>
                      {copiedSourceName === name ? (
                        <Check className="h-2.5 w-2.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-2.5 w-2.5 text-[var(--canto-ink-muted)]" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {guideApp === "vts" && (
              <ol className="space-y-1.5 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
                <li className="flex gap-2">
                  <span className="canto-mono shrink-0 text-[var(--canto-accent)]">01</span>
                  <span>
                    在 VTube Studio 打开{" "}
                    <strong className="font-semibold text-[var(--canto-ink)]">
                      设置 → 相机 → Spout2 配置
                    </strong>
                    ，打开「激活 Spout2」。
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="canto-mono shrink-0 text-[var(--canto-accent)]">02</span>
                  <span>
                    VTS 会把你的透明皮套送进{" "}
                    <strong className="font-semibold text-[var(--canto-ink)]">
                      Shoost 中间层
                    </strong>{" "}
                    或 OBS，不需要绿幕抠像。
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="canto-mono shrink-0 text-[var(--canto-accent)]">03</span>
                  <span>再把歌匣的背景放最底层、歌词放最顶层，就能做出立体舞台效果。</span>
                </li>
              </ol>
            )}

            {guideApp === "obs" && (
              <div className="space-y-2 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
                <ol className="space-y-1.5">
                  <li className="flex gap-2">
                    <span className="canto-mono shrink-0 text-[var(--canto-accent)]">01</span>
                    <span>
                      在 OBS 安装 Spout2 插件后，点来源「+」添加{" "}
                      <strong className="font-semibold text-[var(--canto-ink)]">Spout2 捕获</strong>。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="canto-mono shrink-0 text-[var(--canto-accent)]">02</span>
                    <span>在下拉列表里选中下面对应的歌匣画面名称，默认混合模式就会自动透明。</span>
                  </li>
                </ol>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {enabledSourceChips.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => void copySourceName(name)}
                      className="canto-mono inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
                    >
                      <span>{name}</span>
                      {copiedSourceName === name ? (
                        <Check className="h-2.5 w-2.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-2.5 w-2.5 text-[var(--canto-ink-muted)]" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* RIGHT COLUMN: Overview List <-> Single-Channel Focused Inspector */}
        <div className="flex min-h-0 flex-col rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] md:overflow-hidden">
          {!inspectedMeta || !inspectedChannel ? (
            <>
              {/* Overview Header + Master Power Switch */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] px-4 py-3">
                <div>
                  <h3 className="text-[13px] font-semibold text-[var(--canto-ink)]">
                    要送出哪些画面
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                    {draft.master_enabled
                      ? "点右侧「调节」可单独改画布比例、文字发光和鼓点色散"
                      : "点左侧任意玩法可直接开播，或先勾选画面再点右侧总开关"}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!desktop || busy}
                  onClick={() =>
                    void commitConfig({
                      ...draftRef.current,
                      master_enabled: !draftRef.current.master_enabled,
                    })
                  }
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-all disabled:opacity-50 ${
                    draft.master_enabled
                      ? "border-[var(--canto-accent)] bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] shadow-sm"
                      : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                  }`}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {draft.master_enabled
                      ? `已开启 · ${status?.active_sender_count ?? 0} 路`
                      : "开启画面直连"}
                  </span>
                </button>
              </div>

              {/* Global Receiver Alpha Blend Compatibility Bar */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/45 px-4 py-2">
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--canto-ink-secondary)]">
                  <span className="font-medium text-[var(--canto-ink)]">透明混合适配</span>
                  {unifiedAlphaMode === "mixed" && (
                    <span className="rounded-full border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--canto-accent)]">
                      各路单独设置
                    </span>
                  )}
                </div>
                <div className="inline-flex flex-wrap items-center gap-1">
                  {(
                    [
                      ["straight", "标准（OBS / VTS）"],
                      ["unity_blend_compat", "Shoost 透明校正"],
                      ["premultiplied", "预乘直通"],
                    ] as [SpoutAlphaMode, string][]
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      disabled={!desktop || busy}
                      onClick={() => setAllChannelsAlphaMode(mode)}
                      className={`rounded-lg border px-2 py-1 text-[10.5px] transition-colors disabled:opacity-50 ${
                        unifiedAlphaMode === mode
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Collapsed 7-Channel Clean List */}
              <div className="min-h-0 flex-1 divide-y divide-[var(--canto-hairline)] overflow-y-auto [scrollbar-width:thin]">
                {CHANNEL_META.map((meta) => {
                  const Icon = meta.icon;
                  const ch = draft[meta.key];
                  const telPrimary =
                    meta.key === "effect" && draft.effect_layer_mode === "split_bg_fg"
                      ? channelTelemetryMap.get("effect_bg")
                      : channelTelemetryMap.get(meta.key);
                  const telSecondary =
                    meta.key === "effect" && draft.effect_layer_mode === "split_bg_fg"
                      ? channelTelemetryMap.get("effect_fg")
                      : meta.key === "stage_composite" &&
                        draft.composite_options.effect_layer_mode === "fg_only"
                        ? channelTelemetryMap.get("stage_composite_bg")
                        : undefined;
                  const isLive = Boolean(
                    draft.master_enabled && (telPrimary?.running || telSecondary?.running),
                  );
                  const liveFps = Math.max(telPrimary?.fps ?? 0, telSecondary?.fps ?? 0);
                  const displayName =
                    meta.key === "effect" && draft.effect_layer_mode === "split_bg_fg"
                      ? `${ch.sender_name} BG / FG`
                      : meta.key === "stage_composite" &&
                        draft.composite_options.effect_layer_mode === "fg_only"
                        ? `${stageBgSenderName} + ${ch.sender_name}`
                        : ch.sender_name;

                  return (
                    <div
                      key={meta.key}
                      className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                        ch.enabled ? "bg-[var(--canto-accent-soft)]/25" : "hover:bg-[var(--canto-surface-hover)]/50"
                      }`}
                    >
                      {/* Left: Switch + Title + Subtitle */}
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          role="switch"
                          aria-label={`开关 ${meta.title}`}
                          aria-checked={ch.enabled}
                          disabled={!desktop || busy}
                          onClick={() => updateChannel(meta.key, { enabled: !ch.enabled })}
                          className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-40 ${
                            ch.enabled
                              ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]"
                              : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]"
                          }`}
                        >
                          <span
                            className={`block h-3.5 w-3.5 rounded-full transition-transform ${
                              ch.enabled
                                ? "translate-x-4 bg-[var(--canto-text-on-accent)]"
                                : "translate-x-0.5 bg-[var(--canto-ink-secondary)]"
                            }`}
                          />
                        </button>

                        <div
                          onClick={() => openInspector(meta.key)}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: meta.dot }}
                            />
                            <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--canto-ink-secondary)]" />
                            <span className="text-[12.5px] font-semibold text-[var(--canto-ink)]">
                              {meta.title}
                            </span>
                            {meta.lightweightTag && (
                              <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 py-0 text-[9.5px] text-[var(--canto-ink-secondary)]">
                                {meta.lightweightTag}
                              </span>
                            )}
                            {telPrimary?.reused_effect_surface && (
                              <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-1.5 py-0 text-[9.5px] text-[var(--canto-ink-secondary)]">
                                智能省资源
                              </span>
                            )}
                            {meta.key === "video" &&
                              isLive &&
                              telPrimary &&
                              !telPrimary.uses_webview &&
                              liveFps === 0 && (
                                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0 text-[9.5px] text-emerald-600 dark:text-emerald-300">
                                  待机零占用
                                </span>
                              )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                            <span className="truncate">{meta.subtitle}</span>
                          </div>
                        </div>
                      </div>

                      {/* Right: Source name + live status + Inspect button */}
                      <div className="flex shrink-0 items-center gap-2">
                        <div className="hidden text-right sm:block">
                          <div className="canto-mono text-[10.5px] font-medium text-[var(--canto-ink-secondary)]">
                            {displayName}
                          </div>
                          <div className="canto-mono mt-0.5 flex items-center justify-end gap-1 text-[10px] text-[var(--canto-ink-muted)]">
                            {isLive && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            )}
                            <span>
                              {isLive && liveFps > 0 ? `${liveFps.toFixed(0)} fps · ` : ""}
                              {ch.width}×{ch.height}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => openInspector(meta.key)}
                          className="inline-flex h-8 items-center gap-0.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                        >
                          <span>调节</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            /* FOCUSED SINGLE-CHANNEL INSPECTOR VIEW */
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setInspectKey(null)}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 text-[11px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>全部画面</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: inspectedMeta.dot }}
                    />
                    <span className="text-[13px] font-semibold text-[var(--canto-ink)]">
                      {inspectedMeta.title}
                    </span>
                  </div>
                </div>

                {/* 2 clean sub-tabs: Content vs Light/FX */}
                <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setInspectorTab("content")}
                    className={`rounded-lg px-3 py-1 transition-all ${
                      inspectorTab === "content"
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    尺寸与内容
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab("fx")}
                    className={`rounded-lg px-3 py-1 transition-all ${
                      inspectorTab === "fx"
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    画面光效
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs [scrollbar-width:thin]">
                {inspectorTab === "content" ? (
                  <>
                    {/* Channel-specific friendly controls */}
                    {inspectedMeta.key === "stage_composite" && (
                      <div className="space-y-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3.5">
                        {onOpenCompositeEditor && (
                          <button
                            type="button"
                            onClick={onOpenCompositeEditor}
                            className="flex w-full items-center justify-between gap-2 rounded-xl border border-[var(--canto-accent)]/55 bg-[var(--canto-accent-soft)] px-3 py-2 text-left transition-all hover:opacity-95"
                          >
                            <div className="min-w-0">
                              <div className="text-[12px] font-semibold text-[var(--canto-ink)]">
                                打开自由拖拽排版编辑器（06 全包舞台）
                              </div>
                              <div className="mt-0.5 text-[10.5px] text-[var(--canto-ink-secondary)]">
                                像排画布一样拖动点歌板、歌词、频谱和视频的位置与大小，横/竖屏独立记忆
                              </div>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                          </button>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--canto-ink)]">
                            皮套夹心层级
                          </span>
                          <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[11px]">
                            {(
                              [
                                ["full", "单路一图全包"],
                                ["fg_only", "VTuber 双层夹心"],
                              ] as [CompositeEffectLayerMode, string][]
                            ).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() =>
                                  void commitConfig({
                                    ...draftRef.current,
                                    composite_options: {
                                      ...draftRef.current.composite_options,
                                      effect_layer_mode: val,
                                    },
                                  })
                                }
                                className={`rounded-lg px-2.5 py-1 transition-all ${
                                  draft.composite_options.effect_layer_mode === val
                                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                                    : "text-[var(--canto-ink-secondary)]"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--canto-ink)]">
                            {draft.composite_options.effect_layer_mode === "fg_only"
                              ? "画面组件与前后景分配"
                              : "画面里要包含哪些内容"}
                          </span>
                          {draft.composite_options.effect_layer_mode === "fg_only" && (
                            <span className="text-[10px] text-[var(--canto-ink-muted)]">
                              后景={stageBgSenderName} · 前景={draft.stage_composite.sender_name}
                            </span>
                          )}
                        </div>
                        {(() => {
                          const comp = draft.composite_options;
                          const planes = resolveCompositePlaneAssignments(comp);
                          const wantBg = effectiveIncludeEffectBg(comp);
                          const wantLy = effectiveIncludeEffectLyrics(comp);
                          const is2Layer = comp.effect_layer_mode === "fg_only";
                          const commitCompPatch = (
                            patch: Partial<SpoutConfig["composite_options"]>,
                          ) => {
                            const nextComp = {
                              ...draftRef.current.composite_options,
                              ...patch,
                            };
                            const nb = effectiveIncludeEffectBg(nextComp);
                            const nl = effectiveIncludeEffectLyrics(nextComp);
                            nextComp.include_effect_bg = nb;
                            nextComp.include_effect_lyrics = nl;
                            nextComp.include_effect = nb || nl;
                            void commitConfig({
                              ...draftRef.current,
                              composite_options: nextComp,
                            });
                          };
                          const flipPlane = (
                            k: keyof CompositePlaneAssignments,
                            val: CompositePlane,
                          ) => {
                            commitCompPatch({
                              plane_assignments: { ...planes, [k]: val },
                            });
                          };
                          const rows: {
                            key: keyof CompositePlaneAssignments;
                            label: string;
                            on: boolean;
                            toggle: () => void;
                          }[] = [
                            {
                              key: "effect_bg",
                              label: "特效舞台背景",
                              on: wantBg,
                              toggle: () => commitCompPatch({ include_effect_bg: !wantBg }),
                            },
                            {
                              key: "effect_lyrics",
                              label: "特效 PV 歌词",
                              on: wantLy,
                              toggle: () => commitCompPatch({ include_effect_lyrics: !wantLy }),
                            },
                            {
                              key: "stage_light",
                              label: "律动舞台光",
                              on: Boolean(comp.include_stage_light),
                              toggle: () =>
                                commitCompPatch({
                                  include_stage_light: !comp.include_stage_light,
                                }),
                            },
                            {
                              key: "board",
                              label: "透明点歌板",
                              on: Boolean(comp.include_board),
                              toggle: () =>
                                commitCompPatch({ include_board: !comp.include_board }),
                            },
                            {
                              key: "spectrum",
                              label: "音频频谱",
                              on: Boolean(comp.include_spectrum),
                              toggle: () =>
                                commitCompPatch({ include_spectrum: !comp.include_spectrum }),
                            },
                            {
                              key: "lyrics",
                              label: "轻量逐字歌词",
                              on: Boolean(comp.include_lyrics),
                              toggle: () =>
                                commitCompPatch({ include_lyrics: !comp.include_lyrics }),
                            },
                            {
                              key: "video",
                              label: "B 站视频自动浮现",
                              on: Boolean(comp.include_video),
                              toggle: () =>
                                commitCompPatch({ include_video: !comp.include_video }),
                            },
                            {
                              key: "danmaku",
                              label: "实时弹幕姬",
                              on: Boolean(comp.include_danmaku),
                              toggle: () =>
                                commitCompPatch({ include_danmaku: !comp.include_danmaku }),
                            },
                          ];

                          return (
                            <div className="space-y-1.5">
                              {rows.map((row) => (
                                <div
                                  key={row.key}
                                  className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 transition-colors ${
                                    row.on
                                      ? "border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)]"
                                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/45 opacity-70"
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={row.toggle}
                                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11px] font-medium text-[var(--canto-ink)]"
                                  >
                                    <span
                                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${
                                        row.on
                                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]"
                                          : "border-[var(--canto-hairline-strong)] text-transparent"
                                      }`}
                                    >
                                      <Check className="h-2.5 w-2.5" />
                                    </span>
                                    <span className="truncate">{row.label}</span>
                                  </button>
                                  {is2Layer && (
                                    <div className="inline-flex shrink-0 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10px]">
                                      {(
                                        [
                                          ["back", "后景"],
                                          ["front", "前景"],
                                        ] as [CompositePlane, string][]
                                      ).map(([pVal, pLabel]) => (
                                        <button
                                          key={pVal}
                                          type="button"
                                          disabled={!row.on}
                                          onClick={() => flipPlane(row.key, pVal)}
                                          className={`rounded-md px-2 py-0.5 font-medium transition-all disabled:opacity-35 ${
                                            row.on && planes[row.key] === pVal
                                              ? pVal === "back"
                                                ? "bg-sky-500/85 text-slate-950"
                                                : "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                                              : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                                          }`}
                                        >
                                          {pLabel}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {inspectedMeta.key === "effect" && (
                      <div className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--canto-ink)]">
                            皮套夹心分层
                          </span>
                          <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[11px]">
                            {(
                              [
                                ["full", "合在一起"],
                                ["split_bg_fg", "拆成背景 + 前景"],
                              ] as [SpoutEffectLayerMode, string][]
                            ).map(([val, label]) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() =>
                                  void commitConfig({
                                    ...draftRef.current,
                                    effect_layer_mode: val,
                                  })
                                }
                                className={`rounded-lg px-2.5 py-1 transition-all ${
                                  draft.effect_layer_mode === val
                                    ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                                    : "text-[var(--canto-ink-secondary)]"
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <p className="text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                          拆成两层后，歌匣会分别送出{" "}
                          <span className="canto-mono text-[var(--canto-ink)]">
                            {inspectedChannel.sender_name} BG
                          </span>
                          （垫在皮套后）和{" "}
                          <span className="canto-mono text-[var(--canto-ink)]">
                            {inspectedChannel.sender_name} FG
                          </span>
                          （透明歌词飘在皮套前），18 套特效全部自动适配。
                        </p>
                      </div>
                    )}

                    {inspectedMeta.key === "stage_light" && (
                      <div className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3.5">
                        <div className="text-xs font-semibold text-[var(--canto-ink)]">
                          舞台光风格（随歌自动换色、踩鼓点发光）
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {LIGHT_STYLES.map((st) => (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() =>
                                void commitConfig({
                                  ...draftRef.current,
                                  stage_light_style: st.id,
                                })
                              }
                              className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                                draft.stage_light_style === st.id
                                  ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)]"
                              }`}
                            >
                              <div className="text-xs font-semibold text-[var(--canto-ink)]">
                                {st.label}
                              </div>
                              <div className="mt-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                                {st.hint}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Canvas size & FPS */}
                    {(() => {
                      const widgetPresets = WIDGET_RESOLUTION_PRESETS[inspectedMeta.key] ?? [];
                      const allPresets = [...widgetPresets, ...RESOLUTION_PRESETS];
                      const isWidgetChannel = widgetPresets.length > 0;
                      const currentKey = `${inspectedChannel.width}x${inspectedChannel.height}`;
                      const matchedPreset = allPresets.some(
                        (p) => `${p.w}x${p.h}` === currentKey,
                      );
                      return (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                          <div className="space-y-1.5 sm:col-span-7">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                                {isWidgetChannel ? "挂件画布尺寸（矢量自动铺满）" : "画面尺寸与屏幕比例"}
                              </label>
                              {isWidgetChannel && (
                                <span className="text-[10px] text-[var(--canto-ink-muted)]">
                                  画布越大字越锐利
                                </span>
                              )}
                            </div>
                            <select
                              value={matchedPreset ? currentKey : "custom"}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === "sync_effect") {
                                  updateChannel(inspectedMeta.key, {
                                    width: effectCanvasWidth,
                                    height: effectCanvasHeight,
                                  });
                                  return;
                                }
                                const hit = allPresets.find((p) => `${p.w}x${p.h}` === val);
                                if (hit) {
                                  updateChannel(inspectedMeta.key, { width: hit.w, height: hit.h });
                                }
                              }}
                              className="h-9 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                            >
                              {isWidgetChannel && (
                                <optgroup label="推荐紧凑挂件尺寸（在 Shoost 里最好拖拽、最清晰）">
                                  {widgetPresets.map((p) => (
                                    <option key={p.label} value={`${p.w}x${p.h}`}>
                                      {p.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label={isWidgetChannel ? "全屏画布尺寸" : "常用屏幕比例"}>
                                <option value="sync_effect">
                                  跟着放映室画布走 ({effectCanvasWidth}×{effectCanvasHeight})
                                </option>
                                {RESOLUTION_PRESETS.map((p) => (
                                  <option key={p.label} value={`${p.w}x${p.h}`}>
                                    {p.label}
                                  </option>
                                ))}
                              </optgroup>
                              {!matchedPreset && (
                                <option value="custom">
                                  自定义 ({inspectedChannel.width}×{inspectedChannel.height})
                                </option>
                              )}
                            </select>
                          </div>

                          <div className="space-y-1.5 sm:col-span-5">
                            <label className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                              流畅度（帧率）
                            </label>
                            <div className="grid grid-cols-3 gap-1">
                              {[30, 60, 120].map((fps) => (
                                <button
                                  key={fps}
                                  type="button"
                                  onClick={() =>
                                    updateChannel(inspectedMeta.key, { target_fps: fps }, true)
                                  }
                                  className={`canto-mono h-9 rounded-xl border text-[11px] transition-colors ${
                                    inspectedChannel.target_fps === fps
                                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                                  }`}
                                >
                                  {fps} 帧
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {inspectedMeta.key === "danmaku" && inspectedChannel.width < 720 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/95">
                        <span>
                          当前 1× 纹理（{inspectedChannel.width}×{inspectedChannel.height}）在 Shoost / 2K 屏放大后会发糊，建议升级 2× 矢量超清。
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateChannel(
                              "danmaku",
                              {
                                width: 960,
                                height: 1440,
                                fx: {
                                  ...inspectedChannel.fx,
                                  alpha_mode: "unity_blend_compat",
                                },
                              },
                              true,
                            )
                          }
                          className="shrink-0 rounded-lg border border-amber-300/60 bg-amber-400/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100 transition-colors hover:bg-amber-400/30"
                        >
                          一键切 960×1440（2× 超清 + Shoost 兼容）
                        </button>
                      </div>
                    )}

                    {/* Custom Width x Height + Idle Demo */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-1.5">
                        <span className="text-[11px] text-[var(--canto-ink-muted)]">宽</span>
                        <input
                          type="number"
                          min={256}
                          max={5120}
                          step={2}
                          value={inspectedChannel.width}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              [inspectedMeta.key]: {
                                ...prev[inspectedMeta.key],
                                width: Math.max(256, parseInt(e.target.value, 10) || 1920),
                              },
                            }))
                          }
                          onBlur={() => void commitConfig(draftRef.current)}
                          className="canto-mono w-14 bg-transparent text-xs text-[var(--canto-ink)] outline-none"
                        />
                        <span className="text-[11px] text-[var(--canto-ink-muted)]">× 高</span>
                        <input
                          type="number"
                          min={256}
                          max={3840}
                          step={2}
                          value={inspectedChannel.height}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              [inspectedMeta.key]: {
                                ...prev[inspectedMeta.key],
                                height: Math.max(256, parseInt(e.target.value, 10) || 1080),
                              },
                            }))
                          }
                          onBlur={() => void commitConfig(draftRef.current)}
                          className="canto-mono w-14 bg-transparent text-xs text-[var(--canto-ink)] outline-none"
                        />
                      </div>

                      {inspectedMeta.supportsDemo && (
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-1.5 text-[11.5px] text-[var(--canto-ink)]">
                          <input
                            type="checkbox"
                            checked={inspectedChannel.demo_when_idle}
                            onChange={(e) =>
                              updateChannel(inspectedMeta.key, {
                                demo_when_idle: e.target.checked,
                              })
                            }
                            className="accent-[var(--canto-accent)]"
                          />
                          <span>没播歌时放演示画面（方便排版）</span>
                        </label>
                      )}
                    </div>

                    {/* Collapsible Source Name + Route + Alignment Test Frame */}
                    <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/55">
                      <button
                        type="button"
                        onClick={() => setShowAdvancedChannel((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-[11.5px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                          <span>改源名称、切换跟随音源或显示对齐测试图</span>
                        </span>
                        {showAdvancedChannel ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {showAdvancedChannel && (
                        <div className="space-y-3 border-t border-[var(--canto-hairline)] p-3.5">
                          <div className="space-y-1">
                            <label className="text-[11px] text-[var(--canto-ink-secondary)]">
                              在 Shoost / OBS 里显示的名字（请用英文和数字，方便软件识别）
                            </label>
                            <input
                              value={inspectedChannel.sender_name}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  [inspectedMeta.key]: {
                                    ...prev[inspectedMeta.key],
                                    sender_name: e.target.value,
                                  },
                                }))
                              }
                              onBlur={() => void commitConfig(draftRef.current)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void commitConfig(draftRef.current);
                              }}
                              className="canto-mono h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {inspectedMeta.supportsRoute && (
                              <select
                                value={inspectedChannel.source_route}
                                onChange={(e) =>
                                  updateChannel(inspectedMeta.key, {
                                    source_route: e.target.value as ObsSourceParam,
                                  })
                                }
                                className="h-8 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 text-[11.5px] text-[var(--canto-ink)] outline-none"
                              >
                                <option value="auto">歌曲来源：自动联动（歌匣 + 外部播放器）</option>
                                <option value="internal">歌曲来源：只看歌匣内播</option>
                                <option value="wesing">歌曲来源：只看全民K歌</option>
                              </select>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                updateChannel(
                                  inspectedMeta.key,
                                  { test_pattern: !inspectedChannel.test_pattern },
                                  true,
                                )
                              }
                              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[11px] font-medium transition-colors ${
                                inspectedChannel.test_pattern
                                  ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                              }`}
                            >
                              <span>
                                {inspectedChannel.test_pattern
                                  ? "关闭对齐测试图"
                                  : "显示对齐测试图"}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  /* TAB 2: VISUAL FX & COMPATIBILITY */
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] text-[var(--canto-ink-secondary)]">
                        拖动滑块立刻生效，不需要重启直播软件
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => syncFxToAllChannels(inspectedChannel.fx)}
                          className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                        >
                          应用到全部画面
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateChannelFx(inspectedMeta.key, { ...DEFAULT_SPOUT_FX }, false)
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>恢复默认</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {!inspectedMeta.lightweightTag && (
                        <>
                          <PlainSlider
                            label="文字发光强度"
                            value={inspectedChannel.fx.bloom_intensity}
                            min={0}
                            max={2}
                            step={0.05}
                            onChange={(v) =>
                              updateChannelFx(inspectedMeta.key, { bloom_intensity: v })
                            }
                          />
                          <PlainSlider
                            label="发光范围"
                            value={inspectedChannel.fx.bloom_threshold}
                            min={0.1}
                            max={1}
                            step={0.05}
                            onChange={(v) =>
                              updateChannelFx(inspectedMeta.key, { bloom_threshold: v })
                            }
                          />
                          <PlainSlider
                            label="鼓点故障色散"
                            value={inspectedChannel.fx.bass_chromatic}
                            min={0}
                            max={1}
                            step={0.05}
                            onChange={(v) =>
                              updateChannelFx(inspectedMeta.key, { bass_chromatic: v })
                            }
                          />
                        </>
                      )}
                      <PlainSlider
                        label="边缘柔化"
                        value={inspectedChannel.fx.edge_feather}
                        min={0}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateChannelFx(inspectedMeta.key, { edge_feather: v })}
                      />
                      <PlainSlider
                        label="色彩鲜艳度"
                        value={inspectedChannel.fx.saturation}
                        min={0}
                        max={2.2}
                        step={0.05}
                        onChange={(v) => updateChannelFx(inspectedMeta.key, { saturation: v })}
                      />
                      <PlainSlider
                        label="画面亮度"
                        value={inspectedChannel.fx.brightness}
                        min={0.3}
                        max={2.2}
                        step={0.05}
                        onChange={(v) => updateChannelFx(inspectedMeta.key, { brightness: v })}
                      />
                      <PlainSlider
                        label="明暗对比"
                        value={inspectedChannel.fx.gamma}
                        min={0.5}
                        max={2.2}
                        step={0.05}
                        onChange={(v) => updateChannelFx(inspectedMeta.key, { gamma: v })}
                      />
                      <PlainSlider
                        label="整体不透明度"
                        value={inspectedChannel.fx.opacity}
                        min={0.1}
                        max={1}
                        step={0.05}
                        onChange={(v) => updateChannelFx(inspectedMeta.key, { opacity: v })}
                      />
                    </div>

                    {/* Collapsible Alpha / Flip Y Compatibility Accordion */}
                    <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/55">
                      <button
                        type="button"
                        onClick={() => setShowAlphaCompat((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-[11.5px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      >
                        <span>画面边缘出现灰边、黑边或上下倒置？</span>
                        {showAlphaCompat ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {showAlphaCompat && (
                        <div className="space-y-3 border-t border-[var(--canto-hairline)] p-3.5">
                          <div className="space-y-1.5">
                            <div className="text-[11px] text-[var(--canto-ink-secondary)]">
                              透明混合适配（Shoost 线性渲染建议选「Shoost 透明校正」，OBS / VTS 保持标准模式）
                            </div>
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                              {(
                                [
                                  ["straight", "标准模式（OBS / VTS）"],
                                  ["unity_blend_compat", "Shoost 透明校正"],
                                  ["premultiplied", "预乘直通"],
                                ] as [SpoutAlphaMode, string][]
                              ).map(([mode, label]) => (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() =>
                                    updateChannelFx(
                                      inspectedMeta.key,
                                      { alpha_mode: mode },
                                      false,
                                    )
                                  }
                                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors ${
                                    inspectedChannel.fx.alpha_mode === mode
                                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1.5 text-[11.5px] text-[var(--canto-ink)]">
                            <input
                              type="checkbox"
                              checked={inspectedChannel.fx.flip_y}
                              onChange={(e) =>
                                updateChannelFx(
                                  inspectedMeta.key,
                                  { flip_y: e.target.checked },
                                  false,
                                )
                              }
                              className="accent-[var(--canto-accent)]"
                            />
                            <span>上下翻转画面（如果对方软件里字是倒的再勾这个）</span>
                          </label>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* QUIET FOOTER HEALTH BAR + ON-DEMAND TROUBLESHOOTING TRAY */}
      <div className="shrink-0 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[11.5px]">
          <div className="flex min-w-0 items-center gap-2 text-[var(--canto-ink-secondary)]">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                crossGpuConflicts.length > 0
                  ? "bg-[var(--canto-on-air)]"
                  : status?.running
                  ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.55)]"
                  : "bg-[var(--canto-hairline-strong)]"
              }`}
            />
            <span className="truncate">
              {crossGpuConflicts.length > 0
                ? "发现双显卡不一致，请打开右侧排障工具一键对齐"
                : status?.running
                ? `画面通道正常 · ${status.active_adapter?.name ?? "高性能显卡"}`
                : `待机中 · ${
                    status?.active_adapter?.name ??
                    adapters.find((a) => a.is_high_performance_default)?.name ??
                    "默认使用高性能独显"
                  }`}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowTroubleshoot((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
          >
            <Wrench className="h-3 w-3 text-[var(--canto-accent)]" />
            <span>{showTroubleshoot ? "收起排障工具" : "画面出不来？打开排障工具"}</span>
            {showTroubleshoot ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronUp className="h-3 w-3" />
            )}
          </button>
        </div>

        {showTroubleshoot && (
          <div className="max-h-[250px] space-y-3 overflow-y-auto border-t border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/90 px-5 py-3.5 text-xs [scrollbar-width:thin]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-[var(--canto-ink)]">
                  双显卡对齐与活跃画面排查
                </div>
                <p className="text-[11px] text-[var(--canto-ink-muted)]">
                  笔记本电脑如果同时有核显和独显，需要让歌匣和 Shoost / OBS 用同一张显卡才能互相看到画面。
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!desktop}
                  onClick={() => fireflyApi.openWindowsGraphicsSettings().catch(() => {})}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 text-[11px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>打开 Windows 显卡设置</span>
                </button>
                <button
                  type="button"
                  disabled={!desktop || probingSenders}
                  onClick={() => void refreshDiagnostics()}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2.5 text-[11px] font-medium text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                >
                  <RefreshCw className={`h-3 w-3 ${probingSenders ? "animate-spin" : ""}`} />
                  <span>重新检测</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="space-y-1 sm:col-span-6">
                <label className="text-[11px] text-[var(--canto-ink-secondary)]">
                  选择歌匣使用的显卡
                </label>
                <select
                  value={draft.gpu_adapter_luid ? String(draft.gpu_adapter_luid) : "auto"}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "auto") {
                      void commitConfig({
                        ...draftRef.current,
                        gpu_adapter_luid: null,
                        gpu_adapter_name: null,
                      });
                    } else {
                      const hit = adapters.find((a) => String(a.luid) === val);
                      void commitConfig({
                        ...draftRef.current,
                        gpu_adapter_luid: hit ? hit.luid : Number(val),
                        gpu_adapter_name: hit?.name ?? null,
                      });
                    }
                  }}
                  className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                >
                  <option value="auto">
                    自动选高性能显卡
                    {adapters.find((a) => a.is_high_performance_default)
                      ? `（${adapters.find((a) => a.is_high_performance_default)?.name}）`
                      : ""}
                  </option>
                  {adapters.map((a) => (
                    <option key={a.luid} value={String(a.luid)}>
                      {a.name} ({Math.round(a.dedicated_vram_mb / 1024)}GB 显存)
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1 sm:col-span-6">
                <div className="text-[11px] text-[var(--canto-ink-secondary)]">
                  当前电脑里可被接收的 Spout 画面（{activeSenders.length}）
                </div>
                {activeSenders.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--canto-hairline)] px-3 py-1.5 text-[11px] text-[var(--canto-ink-muted)]">
                    暂未检测到正在发送的画面
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {activeSenders.map((snd) => (
                      <div
                        key={snd.name}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[11px]"
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            snd.compatible_with_active_gpu === false
                              ? "bg-[var(--canto-on-air)]"
                              : "bg-emerald-500"
                          }`}
                        />
                        <span className="canto-mono text-[var(--canto-ink)]">{snd.name}</span>
                        <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                          {snd.width}×{snd.height}
                        </span>
                        {snd.compatible_with_active_gpu === false && snd.adapter_luid && (
                          <button
                            type="button"
                            onClick={() =>
                              void commitConfig({
                                ...draftRef.current,
                                gpu_adapter_luid: snd.adapter_luid ?? null,
                                gpu_adapter_name: snd.adapter_name ?? null,
                              })
                            }
                            className="rounded bg-[var(--canto-cta-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--canto-cta-ink)]"
                          >
                            切到同卡
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Quiet technical summary line for support / bug reports */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--canto-hairline)] pt-2 text-[10.5px] text-[var(--canto-ink-muted)]">
              <span>运行权限：{status?.is_elevated_admin ? "管理员" : "标准用户"}</span>
              <span>后台渲染页面：{status?.active_webview_count ?? 0} 个</span>
              <span>
                系统帧计数：
                {status?.framecount_registry_enabled === true
                  ? "已开启"
                  : status?.framecount_registry_enabled === false
                  ? "已关闭"
                  : "默认"}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
