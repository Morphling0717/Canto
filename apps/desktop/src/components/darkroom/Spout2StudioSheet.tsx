import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Film,
  Layers,
  Layout,
  Loader2,
  Monitor,
  Music2,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import {
  DEFAULT_SPOUT_FX,
  resolveSpoutConfig,
  type AppConfig,
  type ExternalSpoutSenderInfo,
  type ObsSourceParam,
  type SpoutAlphaMode,
  type SpoutBoardCorner,
  type SpoutChannelConfig,
  type SpoutConfig,
  type SpoutEffectLayerMode,
  type SpoutFxConfig,
  type SpoutGpuAdapterInfo,
  type SpoutStageLightStyle,
  type SpoutStatusSnapshot,
} from "../../types";

interface Spout2StudioSheetProps {
  open: boolean;
  onClose: () => void;
  config: AppConfig;
  effectCanvasWidth: number;
  effectCanvasHeight: number;
  status: SpoutStatusSnapshot | null;
  onStatusChange: (next: SpoutStatusSnapshot) => void;
  onSwitchVideoAudioToDesktop: () => Promise<void>;
}

type SpoutChannelKey =
  | "stage_composite"
  | "board"
  | "video"
  | "lyrics"
  | "spectrum"
  | "effect"
  | "stage_light";

const RESOLUTION_PRESETS: { label: string; w: number; h: number }[] = [
  { label: "16:9 · 1080p (1920×1080)", w: 1920, h: 1080 },
  { label: "16:9 · 720p (1280×720)", w: 1280, h: 720 },
  { label: "16:9 · 2K QHD (2560×1440)", w: 2560, h: 1440 },
  { label: "16:9 · 4K UHD (3840×2160)", w: 3840, h: 2160 },
  { label: "16:10 · 1920×1200", w: 1920, h: 1200 },
  { label: "16:10 · 2.5K (2560×1600)", w: 2560, h: 1600 },
  { label: "21:9 · 带鱼屏 (3440×1440)", w: 3440, h: 1440 },
  { label: "32:9 · 超宽屏 (5120×1440)", w: 5120, h: 1440 },
  { label: "4:3 · 复古屏 (1440×1080)", w: 1440, h: 1080 },
  { label: "1:1 · 方形 (1080×1080)", w: 1080, h: 1080 },
  { label: "9:16 · 竖屏 1080p (1080×1920)", w: 1080, h: 1920 },
  { label: "9:16 · 竖屏 2K (1440×2560)", w: 1440, h: 2560 },
];

const CHANNEL_META: {
  key: SpoutChannelKey;
  code: string;
  title: string;
  subtitle: string;
  dot: string;
  icon: React.ComponentType<{ className?: string }>;
  supportsRoute: boolean;
  supportsDemo: boolean;
  pureGpu?: boolean;
}[] = [
  {
    key: "stage_composite",
    code: "00",
    title: "单路总合成",
    subtitle: "一源全包：特效 PV + 点歌板 + 频谱 + BV 视频联动",
    dot: "#34d399",
    icon: Layers,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "effect",
    code: "05",
    title: "特效 PV 舞台",
    subtitle: "18 套特效引擎 · 支持 Shoost 景深双路 BG + FG",
    dot: "#fb7185",
    icon: Sparkles,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "stage_light",
    code: "06",
    title: "动态舞台光",
    subtitle: "纯 GPU 着色器 · 歌曲主色盘 + 5 频段节拍联动",
    dot: "#c084fc",
    icon: Sun,
    supportsRoute: false,
    supportsDemo: false,
    pureGpu: true,
  },
  {
    key: "board",
    code: "01",
    title: "直播点歌板",
    subtitle: "透明卡片 · 队列 / 弹幕指令 / 封面主色同步",
    dot: "#f5b95f",
    icon: Layout,
    supportsRoute: true,
    supportsDemo: false,
  },
  {
    key: "lyrics",
    code: "03",
    title: "独立逐字歌词",
    subtitle: "轻量滚动逐字卡拉 OK · 日文注音 / 双语翻译",
    dot: "#2dd4bf",
    icon: Music2,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "spectrum",
    code: "04",
    title: "独立音频频谱",
    subtitle: "60fps 实时频谱律动 · 支持内外源自动切换",
    dot: "#e879f9",
    icon: Activity,
    supportsRoute: true,
    supportsDemo: true,
  },
  {
    key: "video",
    code: "02",
    title: "BV 视频舞台",
    subtitle: "点播视频自动浮现 · 无视频 100% 透明隐藏（静音防叠音）",
    dot: "#38bdf8",
    icon: Film,
    supportsRoute: false,
    supportsDemo: false,
  },
];

const ONE_CLICK_PRESETS: {
  id: string;
  badge: string;
  title: string;
  desc: string;
  accent: string;
}[] = [
  {
    id: "stage_simple",
    badge: "推荐新手",
    title: "⚡ 极简单路舞台",
    desc: "仅开 1 路 Canto - Stage（特效+点歌板+频谱+视频），Shoost / OBS 一拖开播",
    accent: "#34d399",
  },
  {
    id: "shoost_sandwich",
    badge: "VTuber 王牌",
    title: "🎭 Shoost 三层景深夹心",
    desc: "Effect BG（底）+ 皮套（中）+ Effect FG（顶）+ 0 WebView 舞台光 + 点歌板",
    accent: "#fb7185",
  },
  {
    id: "vts_light",
    badge: "超低显存",
    title: "✨ 轻量透明三件套",
    desc: "逐字歌词 + 音频频谱 + 点歌板，不启 3D 引擎，轻量叠加不占显存",
    accent: "#38bdf8",
  },
  {
    id: "obs_high_fps",
    badge: "替代浏览器源",
    title: "🎬 OBS Spout2 高刷直连",
    desc: "特效 PV + 点歌板 + BV 视频 60/120fps 显存直连，告别 OBS CEF 卡顿",
    accent: "#f5b95f",
  },
];

const CORNER_OPTIONS: { id: SpoutBoardCorner; label: string }[] = [
  { id: "top_right", label: "右上" },
  { id: "top_left", label: "左上" },
  { id: "bottom_right", label: "右下" },
  { id: "bottom_left", label: "左下" },
];

const LIGHT_STYLES: { id: SpoutStageLightStyle; label: string; hint: string }[] = [
  { id: "aurora", label: "极光幕", hint: "上部丝绸极光帘" },
  { id: "stage_rim", label: "舞台轮廓光", hint: "两侧轮廓+对角聚光束" },
  { id: "pulse_wash", label: "节拍柔光", hint: "中心呼吸光+鼓点涟漪" },
];

interface FxSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (v: number) => void;
}

const FxSlider: React.FC<FxSliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = "",
  onChange,
}) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-[10.5px]">
      <span className="text-[var(--canto-ink-secondary)]">{label}</span>
      <span className="canto-mono font-medium text-[var(--canto-ink)]">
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
 * Slide-Over Darkroom『Spout2 通用显存输出控制台 · Universal Spout2 GPU Output Studio』
 * Supports both Nocturne (dark) & Playbill (daylight) themes via `--canto-*` CSS variables.
 */
export const Spout2StudioSheet: React.FC<Spout2StudioSheetProps> = ({
  open,
  onClose,
  config,
  effectCanvasWidth,
  effectCanvasHeight,
  status,
  onStatusChange,
  onSwitchVideoAudioToDesktop,
}) => {
  const desktop = isTauriRuntime();
  const [draft, setDraft] = useState<SpoutConfig>(() => resolveSpoutConfig(config.spout));
  const [expandedKey, setExpandedKey] = useState<SpoutChannelKey | null>("stage_composite");
  const [adapters, setAdapters] = useState<SpoutGpuAdapterInfo[]>([]);
  const [activeSenders, setActiveSenders] = useState<ExternalSpoutSenderInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [probingSenders, setProbingSenders] = useState(false);
  const [fixingVideoAudio, setFixingVideoAudio] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);
  const fxDebounceRef = useRef<number | null>(null);
  const draftRef = useRef<SpoutConfig>(draft);
  draftRef.current = draft;

  // Keep local draft synced whenever persisted config changes externally
  useEffect(() => {
    setDraft(resolveSpoutConfig(config.spout));
  }, [config.spout]);

  // Escape closes cleanly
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

  // Poll live FPS & telemetry every 2s while drawer is open
  useEffect(() => {
    if (!open || !desktop) return;
    void refreshDiagnostics();
    const timer = window.setInterval(() => {
      fireflyApi
        .getSpoutStatus()
        .then(onStatusChange)
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [open, desktop, refreshDiagnostics, onStatusChange]);

  useEffect(() => {
    return () => {
      if (fxDebounceRef.current) window.clearTimeout(fxDebounceRef.current);
    };
  }, []);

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
              ? `部分通道异常：${st.last_error}`
              : next.master_enabled
              ? `Spout2 已实时生效（${st.active_sender_count} 路活跃）`
              : "Spout2 输出已关闭并释放显存",
          });
        }
        // Refresh external sender probe after channel topology change
        if (!silent) {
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

  const handleApplyPreset = async (presetId: string) => {
    if (!desktop) return;
    setBusy(true);
    setNotice(null);
    try {
      const st = await fireflyApi.applySpoutPreset(presetId);
      onStatusChange(st);
      const senders = await fireflyApi.listActiveSpoutSenders().catch(() => []);
      setActiveSenders(senders);
      setNotice({
        tone: "ok",
        text: `已一键套用场景预设，当前共 ${st.active_sender_count} 路 Spout2 正在推流`,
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
    };
    void commitConfig(next);
    setNotice({ tone: "ok", text: "已将当前 Alpha / 后处理参数同步到全部 7 路 Spout2 通道" });
  };

  const channelTelemetryMap = useMemo(() => {
    const m = new Map<string, SpoutStatusSnapshot["channels"][number]>();
    for (const ch of status?.channels ?? []) {
      m.set(ch.channel_id, ch);
    }
    return m;
  }, [status]);

  const hasVideoAudioConflict =
    draft.master_enabled &&
    config.video_audio_output === "obs_overlay" &&
    (draft.video.enabled ||
      (draft.stage_composite.enabled && draft.composite_options.include_video));

  const crossGpuConflicts = useMemo(
    () => activeSenders.filter((s) => s.compatible_with_active_gpu === false),
    [activeSenders],
  );

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Spout2 通用 GPU 显存输出控制台"
      onClick={onClose}
      className="fixed inset-0 z-[72] flex justify-end bg-black/50 backdrop-blur-[4px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="canto-glass-sheet flex h-full w-full max-w-[740px] flex-col border-l border-[var(--canto-hairline-strong)] shadow-[0_32px_90px_rgba(0,0,0,0.58)]"
      >
        {/* MASTHEAD */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-5 py-4 text-[var(--canto-ink)]">
          <div className="min-w-0">
            <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.2em] text-[var(--canto-ink-muted)]">
              <Zap className="h-3.5 w-3.5 text-emerald-400" />
              <span>SPOUT2.007 GPU ENGINE // 显存直连 · 零 CPU 回读</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h2 className="canto-serif text-lg font-semibold text-[var(--canto-ink)]">
                Spout2 通用显存输出台
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${
                  status?.running
                    ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-400"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    status?.running
                      ? "animate-pulse bg-emerald-400 shadow-[0_0_8px_#34d399]"
                      : "bg-[var(--canto-hairline-strong)]"
                  }`}
                />
                {status?.running
                  ? `推流中 · ${status.active_sender_count} 路`
                  : "待机（0 显存占用）"}
              </span>
              {status?.active_adapter && (
                <span className="canto-mono max-w-[240px] truncate rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                  {status.active_adapter.name}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Master Spout2 Power Toggle */}
            <button
              type="button"
              disabled={!desktop || busy}
              onClick={() =>
                void commitConfig({
                  ...draftRef.current,
                  master_enabled: !draftRef.current.master_enabled,
                })
              }
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-all disabled:opacity-50 ${
                draft.master_enabled
                  ? "border-emerald-500/60 bg-emerald-500/20 text-emerald-300 shadow-[0_0_16px_rgba(52,211,153,0.2)]"
                  : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
              }`}
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Power className="h-3.5 w-3.5" />
              )}
              <span>{draft.master_enabled ? "已开启" : "开启 Spout2"}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 Spout2 输出台"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* SCROLLABLE BODY */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 [scrollbar-width:thin]">
          {!desktop && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
              Spout2 DX11 显存输出仅在 Windows 桌面客户端（Tauri）内可用，当前浏览器遥控模式仅供预览配置。
            </div>
          )}

          {notice && (
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                notice.tone === "err"
                  ? "border-rose-500/45 bg-rose-500/12 text-rose-300"
                  : notice.tone === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-300"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="opacity-60 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* BV VIDEO AUDIO CONFLICT SMART ALERT */}
          {hasVideoAudioConflict && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-amber-500/12 px-4 py-3 text-xs">
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="space-y-0.5">
                  <div className="font-semibold text-amber-200">
                    BV 点播视频声音当前路由为「OBS 浏览器源」
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
                    Spout2 通道默认静音防叠音。若您不使用 OBS 浏览器源（仅用 Shoost / VTS），播放 B 站视频将无声音，建议一键改为「桌面端出声」。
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
                      text: "已切换 BV 视频声音为「桌面端出声」，请确保直播软件已捕获桌面音频",
                    });
                  } finally {
                    setFixingVideoAudio(false);
                  }
                }}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-400/20 px-3 text-[11px] font-semibold text-amber-100 transition-colors hover:bg-amber-400/30 disabled:opacity-50"
              >
                {fixingVideoAudio ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Check className="h-3 w-3" />
                )}
                一键切至桌面端出声
              </button>
            </div>
          )}

          {/* SECTION 1: 4 ONE-CLICK SCENE PRESETS */}
          <section className="space-y-2.5 rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
                <Wand2 className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span>一键开播场景预设（30 秒即刻可用）</span>
              </div>
              <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                SHOOST · VTS · OBS · WARUDO · VNYAN
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ONE_CLICK_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!desktop || busy}
                  onClick={() => void handleApplyPreset(p.id)}
                  className="group flex flex-col items-start gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-3 text-left transition-all hover:border-[var(--canto-accent)] hover:bg-[var(--canto-surface-hover)] disabled:opacity-50"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--canto-ink)]">{p.title}</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[9.5px] font-medium"
                      style={{
                        backgroundColor: `${p.accent}22`,
                        color: p.accent,
                        border: `1px solid ${p.accent}44`,
                      }}
                    >
                      {p.badge}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug text-[var(--canto-ink-secondary)]">
                    {p.desc}
                  </p>
                </button>
              ))}
            </div>
          </section>

          {/* SECTION 2: 7-CHANNEL MANAGEMENT DECK */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
                <Sliders className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span>7 路独立 / 合成通道与原生 GPU 后处理</span>
              </div>
              <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                宽 256–5120 · 高 256–3840 · 任意屏幕比例
              </span>
            </div>

            <div className="space-y-2">
              {CHANNEL_META.map((meta) => {
                const Icon = meta.icon;
                const ch = draft[meta.key];
                const isExpanded = expandedKey === meta.key;

                // Resolve live telemetry (for SplitBgFg effect, merge BG + FG)
                const telPrimary =
                  meta.key === "effect" && draft.effect_layer_mode === "split_bg_fg"
                    ? channelTelemetryMap.get("effect_bg")
                    : channelTelemetryMap.get(meta.key);
                const telSecondary =
                  meta.key === "effect" && draft.effect_layer_mode === "split_bg_fg"
                    ? channelTelemetryMap.get("effect_fg")
                    : undefined;
                const isLive = Boolean(telPrimary?.running || telSecondary?.running);
                const liveFps = Math.max(telPrimary?.fps ?? 0, telSecondary?.fps ?? 0);

                return (
                  <div
                    key={meta.key}
                    className={`overflow-hidden rounded-2xl border transition-colors ${
                      ch.enabled
                        ? "border-[var(--canto-accent)]/45 bg-[var(--canto-surface)]"
                        : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/75"
                    }`}
                  >
                    {/* Card Header Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        {/* Channel Enable Switch */}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ch.enabled}
                          disabled={!desktop || busy}
                          onClick={() => updateChannel(meta.key, { enabled: !ch.enabled })}
                          className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
                            ch.enabled
                              ? "border-emerald-400/60 bg-emerald-500/35"
                              : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${
                              ch.enabled
                                ? "left-[18px] bg-emerald-300 shadow-[0_0_8px_#34d399]"
                                : "left-0.5 bg-[var(--canto-ink-muted)]"
                            }`}
                          />
                        </button>

                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: meta.dot }}
                        />
                        <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                          {meta.code}
                        </span>
                        <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--canto-ink)]" />

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-[var(--canto-ink)]">
                              {meta.title}
                            </span>
                            <span className="canto-mono rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                              {meta.key === "effect" && draft.effect_layer_mode === "split_bg_fg"
                                ? `${ch.sender_name} BG / FG`
                                : ch.sender_name}
                            </span>
                            {meta.pureGpu && (
                              <span className="rounded-full border border-purple-400/45 bg-purple-500/15 px-1.5 py-0 text-[9.5px] font-medium text-purple-300">
                                纯 GPU · 0 WebView
                              </span>
                            )}
                            {telPrimary?.reused_effect_surface && (
                              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0 text-[9.5px] font-medium text-emerald-300">
                                复用特效显存
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[10.5px] text-[var(--canto-ink-muted)]">
                            {meta.subtitle}
                          </div>
                        </div>
                      </div>

                      {/* Right Controls: Live FPS Badge + Test Frame + Expand */}
                      <div className="flex shrink-0 items-center gap-1.5">
                        {isLive ? (
                          <span className="canto-mono inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            {liveFps > 0 ? `${liveFps.toFixed(0)} fps` : "就绪"} · {ch.width}×
                            {ch.height}
                          </span>
                        ) : (
                          <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                            {ch.width}×{ch.height}
                          </span>
                        )}

                        {ch.enabled && (
                          <button
                            type="button"
                            title="切换透明边界与 Alpha 混合自检测试帧（2 秒验证对齐与通透）"
                            onClick={() =>
                              updateChannel(meta.key, { test_pattern: !ch.test_pattern }, true)
                            }
                            className={`rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors ${
                              ch.test_pattern
                                ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                                : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                            }`}
                          >
                            校准帧
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setExpandedKey(isExpanded ? null : meta.key)}
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Expanded Channel Details & GPU Post-FX */}
                    {isExpanded && (
                      <div className="space-y-3 border-t border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 px-4 py-3.5 text-xs">
                        {/* Channel-Specific Superpowers */}
                        {meta.key === "stage_composite" && (
                          <div className="space-y-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                            <div className="text-[11px] font-semibold text-[var(--canto-ink)]">
                              单路总合成图层开关（按需组合）
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {(
                                [
                                  ["include_effect", "18 套特效 PV 底层"],
                                  ["include_lyrics", "轻量歌词（关特效时）"],
                                  ["include_board", "直播点歌板"],
                                  ["include_spectrum", "音频频谱条"],
                                  ["include_video", "BV 视频自动浮现"],
                                ] as const
                              ).map(([field, label]) => (
                                <label
                                  key={field}
                                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={Boolean(draft.composite_options[field])}
                                    onChange={(e) =>
                                      void commitConfig({
                                        ...draftRef.current,
                                        composite_options: {
                                          ...draftRef.current.composite_options,
                                          [field]: e.target.checked,
                                        },
                                      })
                                    }
                                    className="accent-[var(--canto-accent)]"
                                  />
                                  <span>{label}</span>
                                </label>
                              ))}
                            </div>
                            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                              <div className="space-y-1">
                                <div className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                                  点歌板停靠角落
                                </div>
                                <div className="grid grid-cols-4 gap-1">
                                  {CORNER_OPTIONS.map((c) => (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() =>
                                        void commitConfig({
                                          ...draftRef.current,
                                          composite_options: {
                                            ...draftRef.current.composite_options,
                                            board_corner: c.id,
                                          },
                                        })
                                      }
                                      className={`rounded-lg border py-1 text-[10.5px] transition-colors ${
                                        draft.composite_options.board_corner === c.id
                                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                                          : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                                      }`}
                                    >
                                      {c.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <FxSlider
                                label="点歌板缩放"
                                value={draft.composite_options.board_scale}
                                min={0.5}
                                max={1.5}
                                step={0.05}
                                unit="x"
                                onChange={(v) =>
                                  scheduleFxCommit({
                                    ...draftRef.current,
                                    composite_options: {
                                      ...draftRef.current.composite_options,
                                      board_scale: v,
                                    },
                                  })
                                }
                              />
                            </div>
                          </div>
                        )}

                        {meta.key === "effect" && (
                          <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-[var(--canto-ink)]">
                                Shoost 景深分层模式
                              </span>
                              <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[10.5px]">
                                {(
                                  [
                                    ["full", "单路完整 (Effect)"],
                                    ["split_bg_fg", "双路景深 (BG + FG)"],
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
                                    className={`rounded-md px-2.5 py-1 transition-colors ${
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
                            <p className="text-[10.5px] text-[var(--canto-ink-muted)]">
                              双路景深将自动拆发 <span className="canto-mono">{ch.sender_name} BG</span>（放皮套后）与{" "}
                              <span className="canto-mono">{ch.sender_name} FG</span>（纯透明特效歌词放皮套前），全部 18 套模式（含町景/雾笺/隐喻/静止）均已专项适配。
                            </p>
                          </div>
                        )}

                        {meta.key === "stage_light" && (
                          <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                            <div className="text-[11px] font-semibold text-[var(--canto-ink)]">
                              纯 GPU 动态光场风格（0 WebView2 · 随歌自动换色盘）
                            </div>
                            <div className="grid grid-cols-3 gap-1.5">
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
                                  className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                                    draft.stage_light_style === st.id
                                      ? "border-purple-400/65 bg-purple-500/18 text-[var(--canto-ink)]"
                                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                                  }`}
                                >
                                  <div className="text-[11px] font-semibold">{st.label}</div>
                                  <div className="text-[9.5px] opacity-75">{st.hint}</div>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Sender Name + Resolution Presets + Custom WxH + FPS */}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                          <div className="space-y-1 sm:col-span-5">
                            <label className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                              Spout2 发送源名称（纯英文 ASCII）
                            </label>
                            <input
                              value={ch.sender_name}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  [meta.key]: { ...prev[meta.key], sender_name: e.target.value },
                                }))
                              }
                              onBlur={() => void commitConfig(draftRef.current)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void commitConfig(draftRef.current);
                              }}
                              className="canto-mono h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                            />
                          </div>

                          <div className="space-y-1 sm:col-span-4">
                            <label className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                              屏幕比例与分辨率预设
                            </label>
                            <select
                              value={
                                RESOLUTION_PRESETS.some(
                                  (p) => p.w === ch.width && p.h === ch.height,
                                )
                                  ? `${ch.width}x${ch.height}`
                                  : "custom"
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === "sync_effect") {
                                  updateChannel(meta.key, {
                                    width: effectCanvasWidth,
                                    height: effectCanvasHeight,
                                  });
                                  return;
                                }
                                const hit = RESOLUTION_PRESETS.find(
                                  (p) => `${p.w}x${p.h}` === val,
                                );
                                if (hit) {
                                  updateChannel(meta.key, { width: hit.w, height: hit.h });
                                }
                              }}
                              className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                            >
                              <option value="sync_effect">
                                同步放映室特效画布 ({effectCanvasWidth}×{effectCanvasHeight})
                              </option>
                              {RESOLUTION_PRESETS.map((p) => (
                                <option key={p.label} value={`${p.w}x${p.h}`}>
                                  {p.label}
                                </option>
                              ))}
                              {!RESOLUTION_PRESETS.some(
                                (p) => p.w === ch.width && p.h === ch.height,
                              ) && (
                                <option value="custom">
                                  自定义 ({ch.width}×{ch.height})
                                </option>
                              )}
                            </select>
                          </div>

                          <div className="space-y-1 sm:col-span-3">
                            <label className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                              目标帧率
                            </label>
                            <div className="grid grid-cols-3 gap-1">
                              {[30, 60, 120].map((fps) => (
                                <button
                                  key={fps}
                                  type="button"
                                  onClick={() => updateChannel(meta.key, { target_fps: fps }, true)}
                                  className={`canto-mono h-8 rounded-lg border text-[11px] transition-colors ${
                                    ch.target_fps === fps
                                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)]"
                                  }`}
                                >
                                  {fps}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* Custom Width / Height + Route + Idle Demo */}
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 py-1">
                            <span className="text-[10px] text-[var(--canto-ink-muted)]">W</span>
                            <input
                              type="number"
                              min={256}
                              max={5120}
                              step={2}
                              value={ch.width}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  [meta.key]: {
                                    ...prev[meta.key],
                                    width: Math.max(256, parseInt(e.target.value, 10) || 1920),
                                  },
                                }))
                              }
                              onBlur={() => void commitConfig(draftRef.current)}
                              className="canto-mono w-16 bg-transparent text-xs text-[var(--canto-ink)] outline-none"
                            />
                            <span className="text-[10px] text-[var(--canto-ink-muted)]">× H</span>
                            <input
                              type="number"
                              min={256}
                              max={3840}
                              step={2}
                              value={ch.height}
                              onChange={(e) =>
                                setDraft((prev) => ({
                                  ...prev,
                                  [meta.key]: {
                                    ...prev[meta.key],
                                    height: Math.max(256, parseInt(e.target.value, 10) || 1080),
                                  },
                                }))
                              }
                              onBlur={() => void commitConfig(draftRef.current)}
                              className="canto-mono w-16 bg-transparent text-xs text-[var(--canto-ink)] outline-none"
                            />
                          </div>

                          {meta.supportsRoute && (
                            <select
                              value={ch.source_route}
                              onChange={(e) =>
                                updateChannel(meta.key, {
                                  source_route: e.target.value as ObsSourceParam,
                                })
                              }
                              className="h-7 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2 text-[11px] text-[var(--canto-ink)] outline-none"
                            >
                              <option value="auto">信号：自动联动（内/外源）</option>
                              <option value="internal">信号：仅歌匣内播</option>
                              <option value="wesing">信号：仅全民K歌</option>
                            </select>
                          )}

                          {meta.supportsDemo && (
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)]">
                              <input
                                type="checkbox"
                                checked={ch.demo_when_idle}
                                onChange={(e) =>
                                  updateChannel(meta.key, { demo_when_idle: e.target.checked })
                                }
                                className="accent-[var(--canto-accent)]"
                              />
                              <span>无歌时演示歌词</span>
                            </label>
                          )}
                        </div>

                        {/* GPU POST-FX PANEL (0.1ms VRAM Shader — Instant Live Drag) */}
                        <div className="space-y-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--canto-ink)]">
                              <Sparkles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                              <span>Spout2 原生 GPU 后处理（0.1ms · 拖动实时生效不重启）</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => syncFxToAllChannels(ch.fx)}
                                className="rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                              >
                                同步到全部通道
                              </button>
                              <button
                                type="button"
                                onClick={() => updateChannelFx(meta.key, { ...DEFAULT_SPOUT_FX }, false)}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                重置
                              </button>
                            </div>
                          </div>

                          {/* Alpha Mode + Flip Y */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                                Alpha 混合：
                              </span>
                              {(
                                [
                                  ["straight", "Straight（反预乘 · Shoost 正常推荐）"],
                                  ["premultiplied", "Premultiplied（原始预乘直通）"],
                                ] as [SpoutAlphaMode, string][]
                              ).map(([mode, label]) => (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() => updateChannelFx(meta.key, { alpha_mode: mode }, false)}
                                  className={`rounded-lg border px-2 py-1 text-[10.5px] transition-colors ${
                                    ch.fx.alpha_mode === mode
                                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                                      : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>

                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[10.5px] text-[var(--canto-ink)]">
                              <input
                                type="checkbox"
                                checked={ch.fx.flip_y}
                                onChange={(e) =>
                                  updateChannelFx(meta.key, { flip_y: e.target.checked }, false)
                                }
                                className="accent-[var(--canto-accent)]"
                              />
                              <span>垂直翻转 (Flip Y)</span>
                            </label>
                          </div>

                          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3">
                            {!meta.pureGpu && (
                              <>
                                <FxSlider
                                  label="GPU 辉光 Bloom"
                                  value={ch.fx.bloom_intensity}
                                  min={0}
                                  max={2}
                                  step={0.05}
                                  onChange={(v) => updateChannelFx(meta.key, { bloom_intensity: v })}
                                />
                                <FxSlider
                                  label="辉光阈值"
                                  value={ch.fx.bloom_threshold}
                                  min={0.1}
                                  max={1}
                                  step={0.05}
                                  onChange={(v) => updateChannelFx(meta.key, { bloom_threshold: v })}
                                />
                                <FxSlider
                                  label="低音 RGB 色散"
                                  value={ch.fx.bass_chromatic}
                                  min={0}
                                  max={1}
                                  step={0.05}
                                  onChange={(v) => updateChannelFx(meta.key, { bass_chromatic: v })}
                                />
                              </>
                            )}
                            <FxSlider
                              label="边缘柔和羽化"
                              value={ch.fx.edge_feather}
                              min={0}
                              max={1}
                              step={0.05}
                              onChange={(v) => updateChannelFx(meta.key, { edge_feather: v })}
                            />
                            <FxSlider
                              label="饱和度"
                              value={ch.fx.saturation}
                              min={0}
                              max={2.2}
                              step={0.05}
                              onChange={(v) => updateChannelFx(meta.key, { saturation: v })}
                            />
                            <FxSlider
                              label="亮度"
                              value={ch.fx.brightness}
                              min={0.3}
                              max={2.2}
                              step={0.05}
                              onChange={(v) => updateChannelFx(meta.key, { brightness: v })}
                            />
                            <FxSlider
                              label="Gamma 校正"
                              value={ch.fx.gamma}
                              min={0.5}
                              max={2.2}
                              step={0.05}
                              onChange={(v) => updateChannelFx(meta.key, { gamma: v })}
                            />
                            <FxSlider
                              label="不透明度"
                              value={ch.fx.opacity}
                              min={0.1}
                              max={1}
                              step={0.05}
                              onChange={(v) => updateChannelFx(meta.key, { opacity: v })}
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* SECTION 3: MULTI-GPU LUID DIAGNOSTICS & ACTIVE SYSTEM SENDERS */}
          <section className="space-y-3 rounded-2xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
                <Cpu className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span>显卡 LUID 诊断、跨卡检测与系统活跃 Spout2 源</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!desktop}
                  onClick={() => fireflyApi.openWindowsGraphicsSettings().catch(() => {})}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-[10.5px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                >
                  <ExternalLink className="h-3 w-3" />
                  Windows 图形性能设置
                </button>
                <button
                  type="button"
                  disabled={!desktop || probingSenders}
                  onClick={() => void refreshDiagnostics()}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] px-2.5 text-[10.5px] font-medium text-[var(--canto-ink)]"
                >
                  <RefreshCw className={`h-3 w-3 ${probingSenders ? "animate-spin" : ""}`} />
                  刷新探测
                </button>
              </div>
            </div>

            {/* GPU Adapter Selector */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <div className="space-y-1 sm:col-span-7">
                <label className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                  绑定 DXGI 渲染显卡（须与 Shoost / VTS / OBS 处于同一显卡）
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
                      const luidNum = Number(val);
                      const found = adapters.find((a) => a.luid === luidNum);
                      void commitConfig({
                        ...draftRef.current,
                        gpu_adapter_luid: luidNum,
                        gpu_adapter_name: found?.name ?? null,
                      });
                    }
                  }}
                  className="h-8 w-full rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
                >
                  <option value="auto">
                    自动高性能独显{adapters[0] ? `（${adapters[0].name}）` : ""}
                  </option>
                  {adapters.map((ad) => (
                    <option key={ad.luid_hex} value={String(ad.luid)}>
                      {ad.name} · {ad.dedicated_vram_mb} MB · LUID {ad.luid_hex}
                    </option>
                  ))}
                </select>
              </div>

              {/* Environment Diagnostic Pills */}
              <div className="grid grid-cols-2 gap-1.5 sm:col-span-5">
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                  <div className="text-[9.5px] text-[var(--canto-ink-muted)]">UAC / 进程权限</div>
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] font-medium text-[var(--canto-ink)]">
                    <ShieldCheck className="h-3 w-3 text-emerald-400" />
                    {status?.is_elevated_admin ? "管理员 (高权限)" : "标准用户"}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                  <div className="text-[9.5px] text-[var(--canto-ink-muted)]">
                    WebView / Framecount
                  </div>
                  <div className="canto-mono mt-0.5 text-[11px] font-medium text-[var(--canto-ink)]">
                    {status?.active_webview_count ?? 0} 实例 ·{" "}
                    {status?.framecount_registry_enabled === true
                      ? "FC 开"
                      : status?.framecount_registry_enabled === false
                      ? "FC 关"
                      : "FC 默认"}
                  </div>
                </div>
              </div>
            </div>

            {/* Cross-GPU Conflict Banner */}
            {crossGpuConflicts.length > 0 && (
              <div className="rounded-xl border border-rose-500/45 bg-rose-500/12 p-3 text-xs text-rose-200">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  检测到跨显卡不匹配（D3D11 共享纹理无法跨 GPU 直接打开）
                </div>
                <p className="mt-1 text-[11px] text-[var(--canto-ink-secondary)]">
                  以下外部 Spout2 源运行在与 Canto 不同的显卡上。请点击右侧「切至同卡」，或在 Windows 图形性能设置中将两个软件都设为「高性能独显」。
                </p>
              </div>
            )}

            {/* Live Active System Senders List */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] text-[var(--canto-ink-muted)]">
                当前系统注册的全部活跃 Spout2 发送源（{activeSenders.length}）
              </div>
              {activeSenders.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--canto-hairline)] px-3 py-2.5 text-[11px] text-[var(--canto-ink-muted)]">
                  暂未探测到活跃 Spout2 发送源（开启上方 Spout2 开关，或在 VTube Studio / OBS 激活 Spout2 后点击刷新探测）。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-1.5">
                  {activeSenders.map((snd) => (
                    <div
                      key={snd.name}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="canto-mono font-semibold text-[var(--canto-ink)]">
                            {snd.name}
                          </span>
                          <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                            {snd.width}×{snd.height}
                          </span>
                        </div>
                        {snd.adapter_name && (
                          <div className="truncate text-[10px] text-[var(--canto-ink-secondary)]">
                            显卡：{snd.adapter_name}
                          </div>
                        )}
                        {snd.probe_error && (
                          <div className="text-[10px] text-rose-400">{snd.probe_error}</div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {snd.compatible_with_active_gpu === true && (
                          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                            同显卡兼容
                          </span>
                        )}
                        {snd.compatible_with_active_gpu === false && (
                          <>
                            <span className="rounded-full border border-rose-500/45 bg-rose-500/15 px-2 py-0.5 text-[10px] text-rose-300">
                              跨卡冲突
                            </span>
                            {snd.adapter_luid && (
                              <button
                                type="button"
                                onClick={() =>
                                  void commitConfig({
                                    ...draftRef.current,
                                    gpu_adapter_luid: snd.adapter_luid ?? null,
                                    gpu_adapter_name: snd.adapter_name ?? null,
                                  })
                                }
                                className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30"
                              >
                                一键切至同卡
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* SECTION 4: 3-LINE QUICK WIRING CHEAT SHEET (Empirically verified on Shoost v0.17 + VTS + OBS) */}
          <section className="space-y-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-4 text-[11px] text-[var(--canto-ink-secondary)]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-ink)]">
              <Monitor className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>3 行接线速查（Shoost / VTube Studio / OBS）</span>
            </div>
            <div className="space-y-1.5 leading-relaxed">
              <div>
                <span className="font-semibold text-emerald-400">1. Shoost（推荐）：</span>
                先在 Shoost「设置 → Spout设置」中开启 <span className="font-semibold text-[var(--canto-ink)]">Spout捕获</span>；新建图层切换至 Spout 源，选{" "}
                <span className="canto-mono text-[var(--canto-ink)]">Canto - Stage</span>（单路）或摆三层夹心（底 <span className="canto-mono">Effect BG</span> + 中皮套 + 顶 <span className="canto-mono">Effect FG</span>），混合模式「正常」配 <span className="canto-mono">Straight</span> 即可通透无灰边。
              </div>
              <div>
                <span className="font-semibold text-sky-400">2. VTube Studio：</span>
                VTS 内置 Spout2 为发送端（设置 → 相机 → Spout2 配置 → 激活 Spout2），将透明皮套直接送入 Shoost 中间层或 OBS，与 Canto 源共同显存合图，无需绿幕抠像。
              </div>
              <div>
                <span className="font-semibold text-amber-400">3. OBS Studio：</span>
                安装 <span className="canto-mono">obs-spout2-plugin</span> → 添加「Spout2 捕获」→ 选择对应 Canto 源 → 混合模式选 <span className="canto-mono">Default</span>（配 <span className="canto-mono">Straight</span>）或 <span className="canto-mono">Premultiplied Alpha</span>（配 <span className="canto-mono">Premultiplied</span>）。
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
