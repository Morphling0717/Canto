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
    { label: "推荐 · 960×960", w: 960, h: 960 },
    { label: "大图 · 1200×1200", w: 1200, h: 1200 },
    { label: "紧凑 · 720×840", w: 720, h: 840 },
    { label: "横条 · 1600×480", w: 1600, h: 480 },
  ],
  lyrics: [
    { label: "推荐 · 横幅 1920×480", w: 1920, h: 480 },
    { label: "高清横幅 · 2560×640", w: 2560, h: 640 },
    { label: "标准横幅 · 1280×360", w: 1280, h: 360 },
    { label: "竖排歌词 · 560×1440", w: 560, h: 1440 },
  ],
  spectrum: [
    { label: "推荐 · 1920×360", w: 1920, h: 360 },
    { label: "高清 · 2560×480", w: 2560, h: 480 },
    { label: "紧凑 · 1280×256", w: 1280, h: 256 },
  ],
  danmaku: [
    { label: "推荐 · 竖版 960×1440", w: 960, h: 1440 },
    { label: "紧凑侧栏 · 840×1280", w: 840, h: 1280 },
    { label: "长条竖版 · 1080×1920", w: 1080, h: 1920 },
    { label: "标准竖版 · 720×1080", w: 720, h: 1080 },
    { label: "轻量竖版 · 480×720", w: 480, h: 720 },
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
  skipBloomFx?: boolean;
}[] = [
  {
    key: "stage_composite",
    title: "组合画面",
    subtitle: "将特效、点歌板、频谱、视频和弹幕合并输出",
    dot: "#34d399",
    icon: Layers,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "effect",
    title: "特效歌词",
    subtitle: "动态歌词画面，可拆分为背景与前景两层",
    dot: "#fb7185",
    icon: Sparkles,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "stage_light",
    title: "舞台灯光",
    subtitle: "随歌曲封面变色并跟随节拍跳动的氛围灯光",
    dot: "#c084fc",
    icon: Sun,
    supportsRoute: false,
    supportsDemo: false,
    skipBloomFx: true,
  },
  {
    key: "board",
    title: "点歌板",
    subtitle: "显示当前歌曲、待播队列与点歌提示",
    dot: "#f5b95f",
    icon: Layout,
    supportsRoute: true,
    supportsDemo: false,
  },
  {
    key: "lyrics",
    title: "逐字歌词",
    subtitle: "透明滚动歌词字幕，支持注音与翻译",
    dot: "#2dd4bf",
    icon: Music2,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "spectrum",
    title: "音频频谱",
    subtitle: "随音频实时跳动的频谱条",
    dot: "#e879f9",
    icon: Activity,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "video",
    title: "点播视频",
    subtitle: "播放B站视频时显示，平时保持透明",
    dot: "#38bdf8",
    icon: Film,
    supportsRoute: false,
    supportsDemo: false,
  },
  {
    key: "danmaku",
    title: "弹幕",
    subtitle: "直播间弹幕、礼物、醒目留言与上舰消息",
    dot: "#fb923c",
    icon: MessageSquareText,
    supportsRoute: false,
    supportsDemo: true,
    skipBloomFx: true,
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
    badge: "推荐",
    title: "单层合并",
    desc: "所有组件合并为一个画面源输出，支持自由拖拽排版",
  },
  {
    id: "vtuber_2layer",
    badge: "虚拟主播",
    title: "前后双层",
    desc: "输出前后两层画面（Stage BG + Stage），分别放在虚拟形象前后",
  },
  {
    id: "shoost_sandwich",
    badge: "独立多源",
    title: "多路独立输出",
    desc: "将特效背景、前景、灯光与点歌板拆分为独立源，方便分别摆放",
  },
  {
    id: "vts_light",
    badge: "轻量",
    title: "仅挂件输出",
    desc: "仅输出点歌板、逐字歌词和频谱，适合游戏直播",
  },
  {
    id: "obs_high_fps",
    badge: "OBS",
    title: "OBS 多源输出",
    desc: "通过 Spout2 插件将特效、点歌板与视频送入 OBS",
  },
];

const LIGHT_STYLES: { id: SpoutStageLightStyle; label: string; hint: string }[] = [
  { id: "aurora", label: "极光", hint: "顶部流动光带" },
  { id: "stage_rim", label: "轮廓光", hint: "两侧聚光灯束" },
  { id: "pulse_wash", label: "节拍柔光", hint: "中央呼吸柔光" },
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
 * 2-column Spout2 output panel.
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
      setNotice({ tone: "err", text: `读取 Spout2 状态失败：${String(err)}` });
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
              ? `已生效，当前输出 ${st.active_sender_count} 路画面`
              : "已关闭 Spout2 输出",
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
      const presetTitle = PLAYSTYLE_PRESETS.find((p) => p.id === presetId)?.title ?? "预设";
      setNotice({
        tone: "ok",
        text: `已切换为「${presetTitle}」，当前输出 ${st.active_sender_count} 路画面`,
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
              Spout2 输出仅在 Windows 桌面端可用，当前网页端仅供预览。
            </div>
          )}

          {hasVideoAudioConflict && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-accent)]/50 bg-[var(--canto-accent-soft)] px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                <div>
                  <div className="font-semibold text-[var(--canto-ink)]">
                    当前点播视频声音设为由 OBS 网页源播放
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                    使用 Spout2 输出视频画面时，请切换为桌面出声。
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
                      text: "已切换为桌面播放视频声音",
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
                <span>切换为桌面出声</span>
              </button>
            </div>
          )}

          {crossGpuConflicts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-on-air)]/45 bg-[var(--canto-on-air)]/10 px-3.5 py-2.5 text-xs">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--canto-on-air)]" />
                <div>
                  <div className="font-semibold text-[var(--canto-ink)]">
                    检测到显卡不一致，接收端可能黑屏
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                    「{crossGpuConflicts[0].name}」运行在另一张显卡上，请切换为同一张显卡。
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
                  切换到同一显卡
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowTroubleshoot(true)}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-[11px] font-medium text-[var(--canto-ink)]"
                >
                  排障设置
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
                  选择输出方案
                </h3>
              </div>
              {activePreset === "custom" && (
                <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                  自定义组合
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
                  软件接入步骤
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
                    <span className="shrink-0 font-semibold text-[var(--canto-accent)]">1.</span>
                    <span>
                      在 Shoost 打开{" "}
                      <strong className="font-semibold text-[var(--canto-ink)]">
                        设置 → Spout设置
                      </strong>
                      ，勾选开启「Spout捕获」。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="shrink-0 font-semibold text-[var(--canto-accent)]">2.</span>
                    <span>
                      新建{" "}
                      <strong className="font-semibold text-[var(--canto-ink)]">Spout 捕获</strong>{" "}
                      图层，选择下方对应的源名称，混合模式保持「正常」。
                    </span>
                  </li>
                </ol>

                {draft.stage_composite.enabled &&
                draft.composite_options.effect_layer_mode === "fg_only" ? (
                  <ShoostLayerStackBadge
                    bgTitle="后层（形象后方）"
                    bgLabel={stageBgSenderName}
                    bgSummary={compositePlaneSummary.backText}
                    fgTitle="前层（形象前方）"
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
                      若在 Shoost 中半透明背景偏灰，可开启透明校正。
                    </span>
                    <button
                      type="button"
                      disabled={!desktop || busy}
                      onClick={() => setAllChannelsAlphaMode("unity_blend_compat")}
                      className="shrink-0 rounded-lg bg-[var(--canto-cta-bg)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--canto-cta-ink)] hover:opacity-90 disabled:opacity-50"
                    >
                      开启 Shoost 透明校正
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[10.5px] text-[var(--canto-ink-muted)]">点击复制：</span>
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
                  <span className="shrink-0 font-semibold text-[var(--canto-accent)]">1.</span>
                  <span>
                    在 VTube Studio 打开{" "}
                    <strong className="font-semibold text-[var(--canto-ink)]">
                      设置 → 相机 → Spout2 配置
                    </strong>
                    ，开启「激活 Spout2」。
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="shrink-0 font-semibold text-[var(--canto-accent)]">2.</span>
                  <span>
                    将 VTube Studio 输出的画面放入{" "}
                    <strong className="font-semibold text-[var(--canto-ink)]">
                      Shoost 中间层
                    </strong>{" "}
                    或 OBS。
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="shrink-0 font-semibold text-[var(--canto-accent)]">3.</span>
                  <span>将后层放在底层、前层放在顶层即可组合前后层次。</span>
                </li>
              </ol>
            )}

            {guideApp === "obs" && (
              <div className="space-y-2 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
                <ol className="space-y-1.5">
                  <li className="flex gap-2">
                    <span className="shrink-0 font-semibold text-[var(--canto-accent)]">1.</span>
                    <span>
                      在 OBS 安装 Spout2 插件后，点击来源「+」添加{" "}
                      <strong className="font-semibold text-[var(--canto-ink)]">Spout2 捕获</strong>。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="shrink-0 font-semibold text-[var(--canto-accent)]">2.</span>
                    <span>在下拉列表中选择下方对应的源名称。</span>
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
                <h3 className="text-[13px] font-semibold text-[var(--canto-ink)]">
                  输出通道
                </h3>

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
                      : "开启 Spout2 输出"}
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
                                打开组合画面排版
                              </div>
                              <div className="mt-0.5 text-[10.5px] text-[var(--canto-ink-secondary)]">
                                拖拽调整各组件的位置、大小与前后层级
                              </div>
                            </div>
                            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                          </button>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--canto-ink)]">
                            输出层级
                          </span>
                          <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[11px]">
                            {(
                              [
                                ["full", "单层合并"],
                                ["fg_only", "前后双层"],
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
                              ? "包含组件与前后层"
                              : "包含组件"}
                          </span>
                          {draft.composite_options.effect_layer_mode === "fg_only" && (
                            <span className="text-[10px] text-[var(--canto-ink-muted)]">
                              后层={stageBgSenderName} · 前层={draft.stage_composite.sender_name}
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
                              label: "特效背景",
                              on: wantBg,
                              toggle: () => commitCompPatch({ include_effect_bg: !wantBg }),
                            },
                            {
                              key: "effect_lyrics",
                              label: "特效歌词",
                              on: wantLy,
                              toggle: () => commitCompPatch({ include_effect_lyrics: !wantLy }),
                            },
                            {
                              key: "stage_light",
                              label: "舞台灯光",
                              on: Boolean(comp.include_stage_light),
                              toggle: () =>
                                commitCompPatch({
                                  include_stage_light: !comp.include_stage_light,
                                }),
                            },
                            {
                              key: "board",
                              label: "点歌板",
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
                              label: "逐字歌词",
                              on: Boolean(comp.include_lyrics),
                              toggle: () =>
                                commitCompPatch({ include_lyrics: !comp.include_lyrics }),
                            },
                            {
                              key: "video",
                              label: "点播视频",
                              on: Boolean(comp.include_video),
                              toggle: () =>
                                commitCompPatch({ include_video: !comp.include_video }),
                            },
                            {
                              key: "danmaku",
                              label: "弹幕",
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
                                          ["back", "后层"],
                                          ["front", "前层"],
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
                            输出层级
                          </span>
                          <div className="inline-flex rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[11px]">
                            {(
                              [
                                ["full", "单层合并"],
                                ["split_bg_fg", "前后双层"],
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
                          前后双层将分别输出{" "}
                          <span className="canto-mono text-[var(--canto-ink)]">
                            {inspectedChannel.sender_name} BG
                          </span>
                          （后层背景）和{" "}
                          <span className="canto-mono text-[var(--canto-ink)]">
                            {inspectedChannel.sender_name} FG
                          </span>
                          （前层透明歌词）。
                        </p>
                      </div>
                    )}

                    {inspectedMeta.key === "stage_light" && (
                      <div className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3.5">
                        <div className="text-xs font-semibold text-[var(--canto-ink)]">
                          灯光样式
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
                            <label className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
                              画布尺寸
                            </label>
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
                                <optgroup label="推荐尺寸">
                                  {widgetPresets.map((p) => (
                                    <option key={p.label} value={`${p.w}x${p.h}`}>
                                      {p.label}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label={isWidgetChannel ? "全屏尺寸" : "常用比例"}>
                                <option value="sync_effect">
                                  跟随特效画布 ({effectCanvasWidth}×{effectCanvasHeight})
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
                              帧率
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
                          当前尺寸（{inspectedChannel.width}×{inspectedChannel.height}）偏小，放大后可能模糊，建议切换为 960×1440。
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
                          切换为 960×1440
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
                          <span>空闲时显示示例内容</span>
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
                          <span>源名称、歌曲来源与测试图</span>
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
                              Spout2 源名称（建议使用英文与数字）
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
                                <option value="auto">歌曲来源：自动切换</option>
                                <option value="internal">歌曲来源：仅内置播放</option>
                                <option value="wesing">歌曲来源：仅全民K歌</option>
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
                                  ? "关闭测试图"
                                  : "显示测试图"}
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
                      <span className="text-[11.5px] font-semibold text-[var(--canto-ink)]">
                        画面效果调节
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => syncFxToAllChannels(inspectedChannel.fx)}
                          className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                        >
                          应用到全部通道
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
                      {!inspectedMeta.skipBloomFx && (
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
                        <span>透明混合与画面翻转</span>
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
                              透明混合模式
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
                            <span>上下翻转画面</span>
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
                ? "检测到显卡不一致，请在排障设置中切换为同一显卡"
                : status?.running
                ? `运行中 · ${status.active_adapter?.name ?? "默认显卡"}`
                : `未运行 · ${
                    status?.active_adapter?.name ??
                    adapters.find((a) => a.is_high_performance_default)?.name ??
                    "自动选择显卡"
                  }`}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowTroubleshoot((v) => !v)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
          >
            <Wrench className="h-3 w-3 text-[var(--canto-accent)]" />
            <span>{showTroubleshoot ? "收起排障设置" : "排障设置"}</span>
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
              <div className="font-semibold text-[var(--canto-ink)]">
                显卡选择与活动源列表
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!desktop}
                  onClick={() => fireflyApi.openWindowsGraphicsSettings().catch(() => {})}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 text-[11px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Windows 显卡设置</span>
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
                  输出显卡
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
                  当前系统活动 Spout2 源（{activeSenders.length}）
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
