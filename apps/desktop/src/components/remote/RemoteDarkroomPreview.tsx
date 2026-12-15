import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Monitor } from "lucide-react";
import {
  normalizeLyricsStyleAndMotion,
  type EffectModInfo,
  type EffectWidgetConfig,
  type LyricsWidgetConfig,
  type OverlayConfig,
  type SpectrumWidgetConfig,
  type VideoWidgetConfig,
} from "../../types";
import {
  BOARD_THEMES,
  EFFECT_VISUALIZER_PRESETS,
  LYRICS_EFFECT_PRESETS,
  LYRICS_THEMES,
  LYRICS_WORD_MOTIONS,
  SPECTRUM_STYLES,
  type DarkroomChannel,
} from "../darkroom/darkroomPresets";
import type { RemoteSpectrumFeed } from "../../remote/useRemoteSpectrum";

interface RemoteDarkroomPreviewProps {
  channel: DarkroomChannel;
  overlay: OverlayConfig;
  videoCfg: VideoWidgetConfig;
  lyricsCfg: LyricsWidgetConfig;
  spectrumCfg: SpectrumWidgetConfig;
  effectCfg: EffectWidgetConfig;
  mods?: EffectModInfo[];
  activeTitle: string;
  activeArtist: string;
  activeCoverUrl?: string;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  suspended?: boolean;
}

/**
 * Handcrafted miniature vector/CSS art signature for each of the 18 Folia PV presets
 * (used in both the CH-05 live viewfinder and the 35mm Filmstrip Contact-Sheet Reel).
 */
export const EffectArtSignature: React.FC<{
  mode: string;
  accent: string;
  dayMode?: boolean;
}> = ({ mode, accent, dayMode = false }) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const gradId = `sig-fume-${uid}`;
  const stroke = dayMode ? "rgba(22,22,20,0.45)" : "rgba(244,241,234,0.38)";
  switch (mode) {
    case "fume":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={accent} stopOpacity="0.45" />
              <stop offset="100%" stopColor={accent} stopOpacity="0.04" />
            </linearGradient>
          </defs>
          <rect x="8" y="8" width="54" height="4" rx="2" fill={accent} opacity="0.85" />
          <rect x="8" y="16" width="82" height="6" rx="3" fill={`url(#${gradId})`} />
          <rect x="26" y="27" width="68" height="3.5" rx="1.75" fill={stroke} />
          <circle cx="102" cy="14" r="6" fill="none" stroke={accent} strokeWidth="1.2" opacity="0.65" />
        </svg>
      );
    case "pendolo":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <circle cx="60" cy="22" r="16" fill="none" stroke={stroke} strokeWidth="1.1" strokeDasharray="2 3" />
          <circle cx="60" cy="22" r="10" fill="none" stroke={accent} strokeWidth="1.4" opacity="0.85" />
          <line x1="60" y1="22" x2="71" y2="14" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="60" cy="22" r="2.2" fill={accent} />
        </svg>
      );
    case "hanabi":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return (
              <line
                key={deg}
                x1={60 + Math.cos(rad) * 4}
                y1={22 + Math.sin(rad) * 4}
                x2={60 + Math.cos(rad) * 15}
                y2={22 + Math.sin(rad) * 15}
                stroke={accent}
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.85"
              />
            );
          })}
          <circle cx="30" cy="16" r="2" fill={accent} opacity="0.55" />
          <circle cx="92" cy="28" r="2.4" fill={accent} opacity="0.5" />
        </svg>
      );
    case "nebbia":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          {[18, 34, 52, 70, 88, 102].map((x, i) => (
            <line
              key={x}
              x1={x}
              y1={6 + (i % 3) * 5}
              x2={x - 5}
              y2={20 + (i % 3) * 6}
              stroke={accent}
              strokeWidth="1.3"
              strokeLinecap="round"
              opacity={0.45 + (i % 3) * 0.18}
            />
          ))}
          <rect x="28" y="29" width="64" height="4" rx="2" fill={stroke} />
        </svg>
      );
    case "machi":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <line x1="6" y1="30" x2="114" y2="30" stroke={accent} strokeWidth="1.2" opacity="0.8" />
          <line x1="60" y1="30" x2="18" y2="44" stroke={stroke} strokeWidth="1" />
          <line x1="60" y1="30" x2="60" y2="44" stroke={accent} strokeWidth="1" opacity="0.65" />
          <line x1="60" y1="30" x2="102" y2="44" stroke={stroke} strokeWidth="1" />
          <rect x="24" y="13" width="12" height="17" fill="none" stroke={stroke} strokeWidth="1" />
          <rect x="44" y="8" width="16" height="22" fill="none" stroke={accent} strokeWidth="1.2" opacity="0.85" />
          <rect x="74" y="15" width="14" height="15" fill="none" stroke={stroke} strokeWidth="1" />
        </svg>
      );
    case "partita":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <rect x="14" y="8" width="38" height="4.5" rx="2" fill={stroke} />
          <rect x="34" y="19" width="50" height="5.5" rx="2.5" fill={accent} opacity="0.9" />
          <rect x="64" y="31" width="42" height="4.5" rx="2" fill={stroke} />
        </svg>
      );
    case "tilt":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <g transform="rotate(-7 60 22)">
            <rect x="20" y="10" width="56" height="4" rx="2" fill={stroke} />
            <rect x="24" y="19" width="74" height="6" rx="3" fill={accent} opacity="0.9" />
            <rect x="34" y="30" width="48" height="3.5" rx="1.7" fill={stroke} />
          </g>
        </svg>
      );
    case "claddagh":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <path d="M12 28 Q 42 8 60 22 T 108 16" fill="none" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M16 34 Q 48 16 64 28 T 106 24" fill="none" stroke={stroke} strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      );
    case "sonnet":
    case "tempera":
    case "lumiere":
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <polygon points="14,34 42,8 56,14 28,38" fill={accent} opacity="0.22" />
          <line x1="18" y1="34" x2="54" y2="8" stroke={accent} strokeWidth="1.4" opacity="0.9" />
          <rect x="42" y="17" width="60" height="5.5" rx="2.5" fill={accent} opacity="0.88" />
          <rect x="52" y="27" width="44" height="3.5" rx="1.7" fill={stroke} />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 120 44" className="h-full w-full">
          <circle cx="24" cy="22" r="9" fill={accent} opacity="0.2" />
          <rect x="18" y="14" width="68" height="5" rx="2.5" fill={accent} opacity="0.88" />
          <rect x="28" y="25" width="58" height="3.5" rx="1.7" fill={stroke} />
        </svg>
      );
  }
};

const MiniSpectrumCanvas: React.FC<{
  spectrumCfg: SpectrumWidgetConfig;
  spectrumFeed: RemoteSpectrumFeed;
  ecoMode: boolean;
  suspended?: boolean;
}> = ({ spectrumCfg, spectrumFeed, ecoMode, suspended = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cfgRef = useRef(spectrumCfg);
  cfgRef.current = spectrumCfg;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = 280;
    const h = 88;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const smooth = new Float32Array(32);
    let rafId = 0;
    let running = false;

    const draw = (advance: boolean) => {
      const cfg = cfgRef.current;
      const barCount = Math.min(32, Math.max(12, Math.round((cfg.bar_count || 28) * 0.7)));
      const accent = cfg.accent_color || "#e879f9";
      const style = cfg.style || "mirror";
      const sens = Math.min(2.2, Math.max(0.5, cfg.sensitivity || 1));

      const t = spectrumFeed.getLatest();
      const live = !ecoMode && !suspended && t.active;
      let residual = 0;

      for (let i = 0; i < barCount; i += 1) {
        const srcIdx = Math.min(31, Math.floor((i / barCount) * 28));
        const staticDemo = 0.24 + 0.2 * Math.sin(i * 0.55) + 0.1 * Math.cos(i * 0.31);
        const raw = live
          ? Math.min(1, ((t.bands[srcIdx] ?? 0) / 255) * sens)
          : Math.max(0.1, staticDemo);
        if (advance) {
          smooth[i] += (raw - smooth[i]) * (raw > smooth[i] ? 0.42 : 0.16);
          if (live && smooth[i] > residual) residual = smooth[i];
        } else {
          smooth[i] = raw;
        }
      }

      ctx.clearRect(0, 0, w, h);

      if (style === "ring") {
        const cx = w / 2;
        const cy = h / 2;
        const baseR = 20;
        for (let i = 0; i < barCount; i += 1) {
          const ang = (i / barCount) * Math.PI * 2 - Math.PI / 2;
          const len = 4 + smooth[i] * 18;
          ctx.strokeStyle = i % 3 === 0 ? "#f4f1ea" : accent;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * baseR, cy + Math.sin(ang) * baseR);
          ctx.lineTo(cx + Math.cos(ang) * (baseR + len), cy + Math.sin(ang) * (baseR + len));
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(cx, cy, baseR - 2, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(244,241,234,0.22)";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (style === "wave") {
        ctx.beginPath();
        for (let i = 0; i < barCount; i += 1) {
          const x = 14 + (i / (barCount - 1)) * (w - 28);
          const y = h / 2 - smooth[i] * 30;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        for (let i = barCount - 1; i >= 0; i -= 1) {
          const x = 14 + (i / (barCount - 1)) * (w - 28);
          const y = h / 2 + smooth[i] * 30;
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = `${accent}44`;
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else {
        const gap = 3;
        const bw = Math.max(2, (w - 28 - (barCount - 1) * gap) / barCount);
        for (let i = 0; i < barCount; i += 1) {
          const x = 14 + i * (bw + gap);
          const val = smooth[i];
          ctx.fillStyle = val > 0.78 ? "#f4f1ea" : accent;
          if (style === "mirror") {
            const half = Math.max(2, val * 34);
            ctx.fillRect(x, h / 2 - half, bw, half * 2);
          } else {
            const bh = Math.max(3, val * 62);
            ctx.fillRect(x, h - 12 - bh, bw, bh);
          }
        }
      }

      if (advance) {
        if (live || residual > 0.02) {
          rafId = window.requestAnimationFrame(tick);
        } else {
          running = false;
        }
      }
    };

    const tick = () => draw(true);
    const ensureLoop = () => {
      if (!running && !ecoMode && !suspended) {
        running = true;
        rafId = window.requestAnimationFrame(tick);
      }
    };

    draw(false);
    const unsub = spectrumFeed.subscribe((t) => {
      if (ecoMode || suspended) return;
      if (t.active) {
        ensureLoop();
      } else if (!running) {
        draw(false);
      }
    });

    return () => {
      unsub();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [spectrumFeed, ecoMode, suspended]);

  // Repaint static preview cleanly on style/bar/color changes without wiping buffer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const t = spectrumFeed.getLatest();
    if (!t.active || ecoMode || suspended) {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const w = 280;
      const h = 88;
      const barCount = Math.min(32, Math.max(12, Math.round((spectrumCfg.bar_count || 28) * 0.7)));
      const accent = spectrumCfg.accent_color || "#e879f9";
      const style = spectrumCfg.style || "mirror";
      ctx.clearRect(0, 0, w, h);
      const gap = 3;
      const bw = Math.max(2, (w - 28 - (barCount - 1) * gap) / barCount);
      for (let i = 0; i < barCount; i += 1) {
        const val = Math.max(0.1, 0.24 + 0.2 * Math.sin(i * 0.55) + 0.1 * Math.cos(i * 0.31));
        const x = 14 + i * (bw + gap);
        ctx.fillStyle = accent;
        if (style === "mirror") {
          const half = Math.max(2, val * 34);
          ctx.fillRect(x, h / 2 - half, bw, half * 2);
        } else {
          const bh = Math.max(3, val * 62);
          ctx.fillRect(x, h - 12 - bh, bw, bh);
        }
      }
    }
  }, [spectrumCfg.accent_color, spectrumCfg.bar_count, spectrumCfg.sensitivity, spectrumCfg.style, spectrumFeed, ecoMode, suspended]);

  return <canvas ref={canvasRef} className="h-[88px] w-full max-w-[280px]" />;
};

/**
 * Collapsible Zero-Bloat 5-Channel Live Miniature OBS Stage Monitor:
 * - Zero PixiJS / Three.js / Shaders (pure SVG/CSS + single CH-04 Canvas 2D)
 * - Instant 60fps WYSIWYG visual response while grading Board / Video / Lyrics / Spectrum / Effect PV
 */
export const RemoteDarkroomPreview: React.FC<RemoteDarkroomPreviewProps> = React.memo(({
  channel,
  overlay,
  videoCfg,
  lyricsCfg,
  spectrumCfg,
  effectCfg,
  mods = [],
  activeTitle,
  activeArtist,
  activeCoverUrl,
  spectrumFeed,
  ecoMode,
  suspended = false,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const pulseRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (channel !== "effect" || ecoMode || collapsed || suspended || !effectCfg.audio_reactive) {
      if (pulseRef.current) pulseRef.current.style.transform = "scale3d(1,1,1)";
      return;
    }
    let smooth = 0;
    return spectrumFeed.subscribe((t) => {
      const target = t.active ? t.bass : 0;
      smooth += (target - smooth) * 0.3;
      if (pulseRef.current) {
        const s = 1 + smooth * 0.22;
        pulseRef.current.style.transform = `scale3d(${s.toFixed(3)}, ${s.toFixed(3)}, 1)`;
      }
    });
  }, [channel, ecoMode, collapsed, suspended, effectCfg.audio_reactive, spectrumFeed]);

  const activeBoard = BOARD_THEMES.find((t) => t.id === overlay.theme) ?? BOARD_THEMES[0];
  const matchedPreset = EFFECT_VISUALIZER_PRESETS.find((p) => p.id === effectCfg.mode);
  const matchedMod = !matchedPreset ? mods.find((m) => m.id === effectCfg.mode) : undefined;
  const activeEffect = matchedPreset ?? {
    id: effectCfg.mode,
    name: matchedMod?.name || effectCfg.mode || "自定义模组",
    code: "MOD",
    tier: "第三方模组",
    accent: effectCfg.primary_color || "#a78bfa",
  };
  const effectAccent =
    effectCfg.color_mode === "custom" && effectCfg.primary_color
      ? effectCfg.primary_color
      : activeEffect.accent;
  const activeSpecStyle =
    SPECTRUM_STYLES.find((s) => s.id === spectrumCfg.style) ?? SPECTRUM_STYLES[0];
  const { effectStyle: lyricsStageId, wordMotion: lyricsWordMotionId } =
    normalizeLyricsStyleAndMotion(lyricsCfg);
  const activeLyricsEffect =
    LYRICS_EFFECT_PRESETS.find((e) => e.id === lyricsStageId) ?? LYRICS_EFFECT_PRESETS[0];
  const activeLyricsMotion =
    LYRICS_WORD_MOTIONS.find((m) => m.id === lyricsWordMotionId) ?? LYRICS_WORD_MOTIONS[0];
  const activeLyricsTheme =
    LYRICS_THEMES.find((t) => t.id === (lyricsCfg.theme || "transparent")) ?? LYRICS_THEMES[0];

  const metaLine = (() => {
    switch (channel) {
      case "board":
        return `CH-01 · ${activeBoard.name} · ${Math.round((overlay.opacity ?? 0.9) * 100)}%`;
      case "video":
        return `CH-02 · 16:9 视频源 · ${Math.round((videoCfg.scale ?? 1) * 100)}%`;
      case "lyrics":
        return `CH-03 · ${activeLyricsEffect.name} × ${activeLyricsMotion.name} · ${activeLyricsTheme.name}`;
      case "spectrum":
        return `CH-04 · ${activeSpecStyle.name} · ${spectrumCfg.bar_count} 段`;
      case "effect":
        return `CH-05 · ${activeEffect.name} · ${effectCfg.width}×${effectCfg.height}`;
    }
  })();

  const songTitle = activeTitle || "晴天 · 歌匣示例舞台";
  const songArtist = activeArtist || "Canto Live Preview";
  const boardAccent = overlay.accent_color || "#f5b95f";
  const aspectRatio = Math.min(2.4, Math.max(0.55, (effectCfg.width || 1920) / Math.max(1, effectCfg.height || 1080)));

  return (
    <section
      data-canto-keep-dark="true"
      className="overflow-hidden rounded-2xl border border-white/12 bg-[#0a0c12]/96 text-[#f4f1ea] shadow-[0_14px_38px_rgba(0,0,0,0.38)]"
    >
      {/* Monitor Tally Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
          <Monitor className="h-3.5 w-3.5 shrink-0 text-white/55" />
          <span className="canto-mono truncate text-[10px] font-semibold tracking-wider text-white/80">
            {metaLine}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? "展开实时微缩监视器" : "收起实时微缩监视器"}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/12 bg-white/6 px-2 py-0.5 text-[10px] text-white/70 active:scale-95"
        >
          <span>{collapsed ? "展开预览" : "收起"}</span>
          {collapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
        </button>
      </div>

      {!collapsed && (
        <div className="checkerboard-bg relative flex min-h-[126px] items-center justify-center overflow-hidden p-3">
          {/* CH-01: 6 Bespoke Board Architectures Live WYSIWYG */}
          {channel === "board" && (
            <div
              className="w-full max-w-[300px] border p-2.5 text-left transition-all duration-200"
              style={{
                borderRadius: overlay.theme === "cyber" ? "4px" : `${Math.min(20, overlay.corner_radius ?? 14)}px`,
                clipPath:
                  overlay.theme === "cyber"
                    ? "polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px)"
                    : undefined,
                borderColor: `${boardAccent}66`,
                backgroundColor:
                  overlay.theme === "sakura"
                    ? `rgba(250, 245, 238, ${Math.max(0.2, overlay.opacity ?? 0.85)})`
                    : `rgba(14, 18, 28, ${Math.max(0.18, overlay.opacity ?? 0.85)})`,
                color: overlay.theme === "sakura" ? "#1e1a18" : "#f4f1ea",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {overlay.theme === "sakura" && (
                    <span className="rounded bg-rose-600 px-1 py-0.5 text-[8px] font-bold text-white">
                      印
                    </span>
                  )}
                  <span className="text-[10px] font-bold tracking-wide" style={{ color: boardAccent }}>
                    {overlay.board_title || "歌匣 · 直播点歌台"}
                  </span>
                </div>
                <span className="canto-mono text-[8.5px] opacity-65">
                  {activeBoard.arch} · {overlay.max_visible_queue} 首
                </span>
              </div>

              <div className="mt-2 flex items-center gap-2.5">
                {overlay.theme === "vinyl" ? (
                  <div
                    className={`relative h-9 w-9 shrink-0 overflow-hidden rounded-full border-2 bg-[#0d0f15] ${
                      ecoMode ? "" : "canto-turntable-spin"
                    }`}
                    style={{ borderColor: boardAccent }}
                  >
                    {activeCoverUrl && (
                      <img
                        src={activeCoverUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover opacity-85"
                      />
                    )}
                  </div>
                ) : (
                  <div
                    className="h-9 w-9 shrink-0 overflow-hidden border"
                    style={{
                      borderRadius: overlay.theme === "bar" || overlay.theme === "sakura" ? "9999px" : "8px",
                      borderColor: `${boardAccent}88`,
                      background: `linear-gradient(135deg, ${boardAccent}55, rgba(255,255,255,0.08))`,
                    }}
                  >
                    {activeCoverUrl && (
                      <img
                        src={activeCoverUrl}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11.5px] font-bold">{songTitle}</p>
                  <p className="truncate text-[9.5px] opacity-65">{songArtist}</p>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/15">
                    <div className="h-full w-3/5 rounded-full" style={{ backgroundColor: boardAccent }} />
                  </div>
                </div>
              </div>

              {overlay.show_lyrics && (
                <p
                  className="mt-2 truncate border-t border-white/10 pt-1.5 text-center text-[10px] font-semibold"
                  style={{ color: boardAccent }}
                >
                  ♪ 故事的小黄花 · 从出生那年就飘着
                </p>
              )}
              {overlay.show_queue && (
                <div className="mt-1.5 flex items-center justify-between text-[8.5px] opacity-60">
                  <span>01 · 下一首待播示例</span>
                  <span className="canto-mono">QUEUE</span>
                </div>
              )}
            </div>
          )}

          {/* CH-02: 16:9 Video Stage Live Preview */}
          {channel === "video" && (
            <div
              className="relative flex aspect-video w-[210px] flex-col justify-between overflow-hidden border bg-gradient-to-br from-[#0e1726] via-[#12192b] to-[#090d16] p-2.5 shadow-lg transition-transform duration-200"
              style={{
                borderColor:
                  videoCfg.theme === "minimal"
                    ? "rgba(255,255,255,0.12)"
                    : `${videoCfg.accent_color || boardAccent}88`,
                borderRadius: `${Math.min(20, Math.max(4, Math.round((videoCfg.corner_radius ?? 16) * 0.7)))}px`,
                opacity: Math.max(0.35, videoCfg.opacity ?? 0.92),
                transform: `scale(${Math.min(1.06, Math.max(0.75, videoCfg.scale ?? 1))})`,
              }}
            >
              {videoCfg.show_hud ? (
                <div className="flex items-center justify-between gap-1 text-[9px]">
                  <span className="truncate font-semibold text-white/90">{songTitle}</span>
                  {videoCfg.show_requester && (
                    <span className="shrink-0 rounded bg-sky-400/20 px-1.5 py-0.5 text-[8px] text-sky-300">
                      观众点播
                    </span>
                  )}
                </div>
              ) : (
                <div />
              )}
              <div className="canto-mono text-center text-[10px] tracking-[0.22em] text-white/38">
                16:9 BV STAGE
              </div>
              {videoCfg.show_progress ? (
                <div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
                  <div className="h-full w-2/3 rounded-full bg-sky-400" />
                </div>
              ) : (
                <div />
              )}
            </div>
          )}

          {/* CH-03: Live Miniature Karaoke Lyrics Preview (10 Stage Layouts + Decoupled Opacities) */}
          {channel === "lyrics" && (() => {
            const theme = lyricsCfg.theme || "transparent";
            const bgAlpha = Math.max(0, Math.min(1, lyricsCfg.bg_opacity ?? 0.78));
            const txtAlpha = Math.max(0.2, Math.min(1, lyricsCfg.text_opacity ?? 1));
            const isLightSkin = theme === "playbill" && bgAlpha > 0.35;
            const accent = lyricsCfg.accent_color || boardAccent;
            const secondary =
              lyricsCfg.accent_secondary_color && /^#[0-9a-fA-F]{6}$/.test(lyricsCfg.accent_secondary_color)
                ? lyricsCfg.accent_secondary_color
                : accent;
            const unfilled =
              lyricsCfg.unfilled_color && /^#[0-9a-fA-F]{6}$/.test(lyricsCfg.unfilled_color)
                ? lyricsCfg.unfilled_color
                : isLightSkin
                  ? "rgba(42,33,24,0.48)"
                  : "rgba(255,255,255,0.48)";
            const strokeColor =
              lyricsCfg.stroke_color && /^#[0-9a-fA-F]{6}$/.test(lyricsCfg.stroke_color)
                ? lyricsCfg.stroke_color
                : "#000000";
            const strokePx = Math.max(0, Math.min(2.2, (lyricsCfg.stroke_width ?? 2) * 0.45));
            const glowStr = lyricsCfg.active_glow !== false ? (lyricsCfg.glow_intensity ?? 1) : 0;
            const shadowStr = lyricsCfg.text_shadow_strength ?? 0.85;
            const customBg =
              lyricsCfg.bg_color && /^#[0-9a-fA-F]{6}$/.test(lyricsCfg.bg_color)
                ? lyricsCfg.bg_color
                : null;
            const radiusCss =
              theme === "cyber" ? "4px" : `${Math.min(24, lyricsCfg.corner_radius ?? 16)}px`;

            const backdropStyle: React.CSSProperties =
              theme === "transparent" || bgAlpha <= 0.01
                ? { opacity: 0 }
                : theme === "stage_ribbon"
                  ? {
                      opacity: bgAlpha,
                      background:
                        "linear-gradient(90deg, transparent 0%, rgba(14,15,20,0.88) 18%, rgba(14,15,20,0.88) 82%, transparent 100%)",
                      borderColor: `${accent}44`,
                    }
                  : isLightSkin
                    ? {
                        opacity: bgAlpha,
                        borderRadius: radiusCss,
                        backgroundColor: customBg ?? "#f7f1e5",
                        borderColor: `${accent}80`,
                      }
                    : {
                        opacity: bgAlpha,
                        borderRadius: radiusCss,
                        backgroundColor: customBg ?? "#0c101a",
                        borderColor: `${accent}55`,
                      };

            const mainTextStyle: React.CSSProperties = {
              fontWeight: lyricsCfg.font_weight ?? 800,
              letterSpacing: `${Math.max(-1, Math.min(6, (lyricsCfg.letter_spacing ?? 1) * 0.45))}px`,
              lineHeight: lyricsCfg.line_height ?? 1.45,
              WebkitTextStroke: strokePx > 0 ? `${strokePx}px ${strokeColor}` : undefined,
              paintOrder: "stroke fill",
              textShadow:
                glowStr > 0
                  ? `0 0 ${Math.round(10 * glowStr)}px ${accent}99, 0 2px ${Math.round(7 * shadowStr)}px ${strokeColor}`
                  : shadowStr > 0
                    ? `0 2px ${Math.round(7 * shadowStr)}px ${strokeColor}`
                    : "none",
            };

            const sungSpan = (
              <>
                <span
                  style={{
                    backgroundImage: `linear-gradient(${lyricsStageId === "vertical_scroll" ? "180deg" : "90deg"}, ${accent}, ${secondary})`,
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                  }}
                >
                  刮风这天我试过
                </span>
                <span style={{ color: unfilled }}>握着你手</span>
              </>
            );

            return (
              <div className="relative w-full max-w-[300px] px-3 py-2.5 transition-all duration-200">
                {/* Independent plaque backdrop */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 border transition-all duration-200"
                  style={backdropStyle}
                />

                {/* Foreground layout silhouette with independent text_opacity */}
                <div
                  className="relative z-10"
                  style={{
                    opacity: txtAlpha,
                    textAlign: (lyricsCfg.align || "center") as "left" | "center" | "right",
                  }}
                >
                  {lyricsStageId === "vertical_scroll" ? (
                    <div className="flex h-[96px] flex-row-reverse items-center justify-center gap-3">
                      <p
                        className="text-[13px]"
                        style={{ ...mainTextStyle, writingMode: "vertical-rl", maxHeight: "90px" }}
                      >
                        {sungSpan}
                      </p>
                      {lyricsCfg.show_translation && (
                        <p
                          className="text-[9px]"
                          style={{
                            writingMode: "vertical-rl",
                            color: isLightSkin ? "rgba(42,33,24,0.72)" : lyricsCfg.text_color || "#ffffff",
                            opacity: 0.72,
                          }}
                        >
                          竖排诗笺译文
                        </p>
                      )}
                      <span
                        className="rounded border px-1 py-0.5 text-[8px] font-bold"
                        style={{ borderColor: accent, color: accent }}
                      >
                        歌
                      </span>
                    </div>
                  ) : lyricsStageId === "ktv_duet" ? (
                    <div className="flex flex-col gap-1.5">
                      <p className="text-left text-[13.5px]" style={mainTextStyle}>
                        {sungSpan}
                      </p>
                      <p className="text-right text-[11.5px] opacity-55" style={{ color: unfilled }}>
                        但偏偏雨渐渐大到我看你不见
                      </p>
                    </div>
                  ) : lyricsStageId === "editorial_split" ? (
                    <div className="grid grid-cols-[1.4fr_1px_1fr] items-center gap-2 text-left">
                      <div>
                        <span className="canto-mono text-[10px] font-bold" style={{ color: accent }}>
                          04
                        </span>
                        <p className="text-[13px]" style={mainTextStyle}>
                          {sungSpan}
                        </p>
                      </div>
                      <div className="h-10 w-[1px]" style={{ backgroundColor: `${accent}66` }} />
                      <p className="text-[9px] italic opacity-75" style={{ color: lyricsCfg.text_color }}>
                        Double-language editorial note
                      </p>
                    </div>
                  ) : lyricsStageId === "vinyl_marquee" ? (
                    <div className="flex items-center gap-2.5 text-left">
                      <div
                        className={`h-10 w-10 shrink-0 rounded-full border-2 bg-[#110e0d] ${
                          ecoMode ? "" : "canto-turntable-spin"
                        }`}
                        style={{ borderColor: accent }}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px]" style={mainTextStyle}>
                          {sungSpan}
                        </p>
                        {lyricsCfg.show_translation && (
                          <p className="truncate text-[9px] opacity-70" style={{ color: lyricsCfg.text_color }}>
                            Double-language translation preview
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <>
                      {lyricsStageId === "morpho_stage" && (
                        <div
                          className="canto-mono mb-1 flex items-center justify-between text-[8px] tracking-widest"
                          style={{ color: accent }}
                        >
                          <span>MORPHO // STAGE</span>
                          <span>01:24</span>
                        </div>
                      )}
                      {lyricsCfg.show_prev_next && lyricsStageId !== "morpho_stage" && (
                        <p
                          className="text-[10px]"
                          style={{
                            color: isLightSkin ? "rgba(42,33,24,0.5)" : lyricsCfg.text_color || "#ffffff",
                            opacity: 0.48,
                          }}
                        >
                          前一句歌词预览
                        </p>
                      )}
                      <p
                        className="mt-0.5 text-[14.5px]"
                        style={{
                          ...mainTextStyle,
                          transform:
                            lyricsStageId === "kinetic_slant" ? "skewX(-6deg) rotate(-1.5deg)" : undefined,
                        }}
                      >
                        {sungSpan}
                      </p>
                      {lyricsStageId === "waveform_horizon" && (
                        <div
                          className="my-1.5 h-[2px] w-full rounded-full"
                          style={{
                            background: `linear-gradient(90deg, transparent, ${accent}, ${secondary}, transparent)`,
                          }}
                        />
                      )}
                      {lyricsCfg.show_translation && (
                        <p
                          className="mt-0.5 text-[10px]"
                          style={{
                            color: isLightSkin ? "rgba(42,33,24,0.75)" : lyricsCfg.text_color || "#ffffff",
                            opacity: 0.78,
                          }}
                        >
                          Double-language translation preview
                        </p>
                      )}
                      {lyricsCfg.show_roma && (
                        <p
                          className="text-[9px]"
                          style={{
                            color:
                              lyricsCfg.roma_color && /^#[0-9a-fA-F]{6}$/.test(lyricsCfg.roma_color)
                                ? lyricsCfg.roma_color
                                : accent,
                            opacity: 0.85,
                          }}
                        >
                          Gua feng zhe tian wo shi guo wo zhe ni shou
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })()}

          {/* CH-04: Real Live Rust `/ws/spectrum` Canvas 2D Visualizer */}
          {channel === "spectrum" && (
            <div
              className="flex w-full max-w-[300px] items-center justify-center rounded-xl border px-2 py-1"
              style={{
                borderColor:
                  spectrumCfg.theme === "transparent"
                    ? "rgba(255,255,255,0.08)"
                    : `${spectrumCfg.accent_color || "#e879f9"}55`,
                backgroundColor:
                  spectrumCfg.theme === "transparent"
                    ? "transparent"
                    : `rgba(12, 15, 24, ${Math.max(0.25, spectrumCfg.opacity ?? 0.7)})`,
              }}
            >
              <MiniSpectrumCanvas
                spectrumCfg={spectrumCfg}
                spectrumFeed={spectrumFeed}
                ecoMode={ecoMode}
                suspended={suspended || collapsed}
              />
            </div>
          )}

          {/* CH-05: Morphing Multi-Aspect Effect PV Viewfinder */}
          {channel === "effect" && (
            <div className="flex w-full flex-col items-center gap-1.5">
              <div
                className="relative flex h-[92px] items-center justify-center overflow-hidden rounded-lg border border-white/25 transition-all duration-300"
                style={{
                  aspectRatio: String(aspectRatio),
                  maxWidth: "100%",
                  background: effectCfg.transparent
                    ? "transparent"
                    : effectCfg.is_daylight
                      ? "linear-gradient(135deg, #f4f1ea, #e5dfd1)"
                      : `linear-gradient(135deg, ${effectCfg.background_color || "#0c1222"}, ${effectCfg.primary_color || activeEffect.accent}38)`,
                }}
              >
                {/* Beat-reactive concentric pulse ring */}
                {effectCfg.audio_reactive && !ecoMode && (
                  <div
                    ref={pulseRef}
                    className="pointer-events-none absolute h-12 w-12 rounded-full border will-change-transform"
                    style={{ borderColor: `${effectAccent}55` }}
                  />
                )}
                <div className="h-[46px] w-[116px]">
                  <EffectArtSignature
                    mode={effectCfg.mode}
                    accent={effectAccent}
                    dayMode={effectCfg.is_daylight && !effectCfg.transparent}
                  />
                </div>
                <span className="canto-mono absolute bottom-1 right-1.5 rounded bg-black/70 px-1 py-0.5 text-[8px] text-white/80">
                  {effectCfg.transparent ? "ALPHA" : effectCfg.is_daylight ? "DAY" : "NIGHT"}
                </span>
              </div>
              <div className="canto-mono flex items-center gap-2 text-[9.5px] text-white/60">
                <span>{activeEffect.code} · {activeEffect.tier}</span>
                <span>·</span>
                <span>{effectCfg.width}×{effectCfg.height}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
});
RemoteDarkroomPreview.displayName = "RemoteDarkroomPreview";
