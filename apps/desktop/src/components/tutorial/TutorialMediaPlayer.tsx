import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Film,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  WifiOff,
  X,
} from "lucide-react";
import { TUTORIAL_MEDIA_ENDPOINTS } from "../../data/tutorialChapters";

interface MediaSourceCandidate {
  id: string;
  kind: "mp4" | "webp";
  label: string;
  url: string;
}

interface TutorialMediaPlayerProps {
  mediaFile: string;
  title: string;
  extraDiagramFile?: string;
  extraDiagramLabel?: string;
  fallbackSteps?: Array<{ title: string; detail: string }>;
}

// Session-level CDN memory: if a mirror (e.g. HK node) times out once, skip it on subsequent chapters
// so switching lessons feels instant instead of waiting another timeout every time.
const sessionFailedNodes = new Set<string>();
let sessionPreferredNode: string | null = null;

function nodeKeyOf(id: string): string {
  return id.split("-")[0] || id;
}

function buildCandidates(file: string, replayNonce: number): MediaSourceCandidate[] {
  const qs = replayNonce > 0 ? `?r=${replayNonce}` : "";
  const mp4File = file.replace(/\.webp$/i, ".mp4");
  const webpFile = file.replace(/\.mp4$/i, ".webp");
  const list: MediaSourceCandidate[] = [];

  // Prefer razor-sharp 1920x1140 anti-banding H.264 MP4 first (hardware-decoded in WebView2,
  // zero 8-bit darkroom color blocks, supports pause/scrub/0.75x slow-mo), then seamlessly
  // fall back to 1280x760 WebP if an older mirror only hosts WebP.
  if (import.meta.env.DEV) {
    list.push({
      id: "dev-mp4",
      kind: "mp4",
      label: "本地超清 1080p+",
      url: `${TUTORIAL_MEDIA_ENDPOINTS.dev}/${mp4File}${qs}`,
    });
  }
  const remoteNodes: Array<{ key: string; mp4Label: string; webpLabel: string; base: string }> = [
    { key: "hk", mp4Label: "香港高速节点 · 超清", webpLabel: "香港高速节点", base: TUTORIAL_MEDIA_ENDPOINTS.hk },
    { key: "jsdelivr", mp4Label: "全球 CDN · 超清", webpLabel: "全球 CDN", base: TUTORIAL_MEDIA_ENDPOINTS.jsdelivr },
    { key: "githubRaw", mp4Label: "GitHub 备用源 · 超清", webpLabel: "GitHub 备用源", base: TUTORIAL_MEDIA_ENDPOINTS.githubRaw },
  ];
  remoteNodes.sort((a, b) => {
    if (sessionPreferredNode === a.key) return -1;
    if (sessionPreferredNode === b.key) return 1;
    const aFail = sessionFailedNodes.has(a.key) ? 1 : 0;
    const bFail = sessionFailedNodes.has(b.key) ? 1 : 0;
    return aFail - bFail;
  });
  for (const n of remoteNodes) {
    list.push({ id: `${n.key}-mp4`, kind: "mp4", label: n.mp4Label, url: `${n.base}/${mp4File}${qs}` });
  }
  if (import.meta.env.DEV) {
    list.push({
      id: "dev-webp",
      kind: "webp",
      label: "本地动图兜底",
      url: `${TUTORIAL_MEDIA_ENDPOINTS.dev}/${webpFile}${qs}`,
    });
  }
  for (const n of remoteNodes) {
    list.push({ id: `${n.key}-webp`, kind: "webp", label: n.webpLabel, url: `${n.base}/${webpFile}${qs}` });
  }
  return list;
}

function fmtSec(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const s = Math.floor(secs);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

/**
 * Multi-CDN 1920x1140 Anti-Banding H.264 MP4 + WebP Fallback Tutorial Stage Player:
 * - Failover chain: Local Dev -> HK Server (firefly.uliuli.cn) -> jsDelivr -> GitHub Raw -> WebP -> Offline Step Card
 * - Native hardware-decoded `<video>` playback eliminates WebP macroblocking & color banding on 2.5K/4K screens,
 *   and unlocks Play/Pause, 0.75x slow-motion, interactive scrub bar, instant Replay, and Fullscreen Lightbox.
 */
export const TutorialMediaPlayer: React.FC<TutorialMediaPlayerProps> = ({
  mediaFile,
  title,
  extraDiagramFile,
  extraDiagramLabel,
  fallbackSteps = [],
}) => {
  const [viewMode, setViewMode] = useState<"anim" | "diagram">("anim");
  const [sourceIdx, setSourceIdx] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "offline">("loading");
  const [replayNonce, setReplayNonce] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Interactive MP4 transport state
  const [paused, setPaused] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<1 | 0.75>(1);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lightboxVideoRef = useRef<HTMLVideoElement | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const activeFile = viewMode === "diagram" && extraDiagramFile ? extraDiagramFile : mediaFile;

  const candidates = useMemo(
    () => buildCandidates(activeFile, replayNonce),
    [activeFile, replayNonce],
  );
  const current = candidates[sourceIdx] ?? null;

  // Reset to primary view whenever chapter changes
  useEffect(() => {
    setViewMode("anim");
    setSourceIdx(0);
    setStatus("loading");
    setReplayNonce(0);
    setLightboxOpen(false);
    setPaused(false);
    setCurTime(0);
    setDuration(0);
  }, [mediaFile]);

  // Reset source index when switching between main walkthrough and external OBS/Shoost recording
  useEffect(() => {
    setSourceIdx(0);
    setStatus("loading");
    setPaused(false);
    setCurTime(0);
    setDuration(0);
  }, [activeFile]);

  // Sync playback rate and avoid double-decoding while Lightbox is open
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
      if (lightboxOpen) {
        videoRef.current.pause();
      } else if (!paused && status === "ready") {
        void videoRef.current.play().catch(() => {});
      }
    }
    if (lightboxVideoRef.current) {
      lightboxVideoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, status, lightboxOpen, paused]);

  // Failover timeout (fast local dev check, 3.5s per remote CDN node with session memory)
  useEffect(() => {
    if (timeoutRef.current) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (status === "ready" && current) {
      const nk = nodeKeyOf(current.id);
      if (nk !== "dev") {
        sessionFailedNodes.delete(nk);
        sessionPreferredNode = nk;
      }
      return;
    }
    if (status !== "loading" || !current) return;
    const timeoutMs = current.id.startsWith("dev-") ? 2200 : 3500;
    timeoutRef.current = window.setTimeout(() => {
      const nk = nodeKeyOf(current.id);
      if (nk !== "dev") sessionFailedNodes.add(nk);
      if (sourceIdx + 1 < candidates.length) {
        setSourceIdx((i) => i + 1);
      } else {
        setStatus("offline");
      }
    }, timeoutMs);
    return () => {
      if (timeoutRef.current) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [status, sourceIdx, current, candidates.length]);

  const closeLightbox = () => {
    const lb = lightboxVideoRef.current;
    const main = videoRef.current;
    if (lb && main && Number.isFinite(lb.currentTime)) {
      main.currentTime = lb.currentTime;
      setCurTime(lb.currentTime);
    }
    setLightboxOpen(false);
  };

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeLightbox();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightboxOpen]);

  const handleLoadError = () => {
    if (current) {
      const nk = nodeKeyOf(current.id);
      if (nk !== "dev") sessionFailedNodes.add(nk);
    }
    if (sourceIdx + 1 < candidates.length) {
      setSourceIdx((i) => i + 1);
      setStatus("loading");
    } else {
      setStatus("offline");
    }
  };

  const handleTogglePlay = () => {
    const v = lightboxOpen ? lightboxVideoRef.current : videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const handleReplay = () => {
    if (current?.kind === "mp4") {
      const v = lightboxOpen ? lightboxVideoRef.current : videoRef.current;
      if (v) {
        v.currentTime = 0;
        void v.play().catch(() => {});
        setPaused(false);
        setCurTime(0);
        return;
      }
    }
    setStatus("loading");
    setReplayNonce((n) => n + 1);
  };

  const handleSeek = (nextSec: number) => {
    const v = lightboxOpen ? lightboxVideoRef.current : videoRef.current;
    if (!v || !Number.isFinite(duration) || duration <= 0) return;
    const clamped = Math.max(0, Math.min(duration, nextSec));
    v.currentTime = clamped;
    setCurTime(clamped);
  };

  const handleRetryOnline = () => {
    setSourceIdx(0);
    setStatus("loading");
    setReplayNonce((n) => n + 1);
  };

  const isMp4 = current?.kind === "mp4";

  return (
    <>
      <div
        data-canto-keep-dark="true"
        className="overflow-hidden rounded-2xl border border-[var(--canto-hairline-strong)] bg-[#0c0e14] shadow-[0_14px_36px_rgba(0,0,0,0.34)]"
      >
        {/* Top Micro Stage Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#12151f] px-3.5 py-2 text-[11px] text-[#d6d0c4]">
          <div className="flex items-center gap-1.5">
            {extraDiagramFile ? (
              <div className="inline-flex rounded-full border border-white/12 bg-black/30 p-0.5 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setViewMode("anim")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-all ${
                    viewMode === "anim"
                      ? "bg-[#f5b95f] font-semibold text-[#16130d]"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  <Play className="h-2.5 w-2.5 fill-current" />
                  操作演示
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("diagram")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-all ${
                    viewMode === "diagram"
                      ? "bg-[#f5b95f] font-semibold text-[#16130d]"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  <Film className="h-2.5 w-2.5" />
                  {extraDiagramLabel || "外部软件实机演示"}
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#f4f1ea]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#f5b95f]" />
                超清自动缩放实机演示
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {status === "ready" && current && (
              <span className="canto-mono hidden rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[9.5px] text-white/55 sm:inline">
                {current.label}
              </span>
            )}
            {status === "ready" && isMp4 && (
              <>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  title={paused ? "继续播放" : "暂停细看当前画面"}
                  className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-2.5 py-0.5 text-[10.5px] text-white/85 transition-colors hover:border-[#f5b95f]/60 hover:text-white"
                >
                  {paused ? (
                    <>
                      <Play className="h-2.5 w-2.5 fill-current" /> 继续
                    </>
                  ) : (
                    <>
                      <Pause className="h-2.5 w-2.5" /> 暂停
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPlaybackRate((r) => (r === 1 ? 0.75 : 1))}
                  title="切换 0.75× 慢放细看每个点击位置"
                  className={`canto-mono inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                    playbackRate === 0.75
                      ? "border-[#f5b95f]/70 bg-[#f5b95f]/18 text-[#f5b95f]"
                      : "border-white/12 bg-white/6 text-white/75 hover:border-[#f5b95f]/60 hover:text-white"
                  }`}
                >
                  {playbackRate === 0.75 ? "0.75× 慢放" : "1×"}
                </button>
              </>
            )}
            {status === "ready" && (
              <button
                type="button"
                onClick={handleReplay}
                title="从头重播"
                className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-2.5 py-0.5 text-[10.5px] text-white/85 transition-colors hover:border-[#f5b95f]/60 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                重播
              </button>
            )}
            {status === "ready" && (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                title="点击全屏放大看清每一个按钮"
                className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-2.5 py-0.5 text-[10.5px] text-white/85 transition-colors hover:border-[#f5b95f]/60 hover:text-white"
              >
                <Maximize2 className="h-3 w-3" />
                放大
              </button>
            )}
          </div>
        </div>

        {/* Media Viewport (Fixed 1920:1140 aspect ratio -> zero layout shift, crisp native pixels) */}
        <div
          className="relative flex w-full items-center justify-center bg-[#0e1017]"
          style={{ aspectRatio: "1920 / 1140" }}
        >
          {status !== "offline" && current ? (
            <>
              {isMp4 ? (
                <video
                  ref={videoRef}
                  key={`${activeFile}-${current.id}-${replayNonce}`}
                  src={current.url}
                  autoPlay
                  loop
                  muted
                  playsInline
                  preload="auto"
                  onLoadedData={(e) => {
                    const v = e.currentTarget;
                    v.playbackRate = playbackRate;
                    setDuration(v.duration || 0);
                    setStatus("ready");
                    void v.play().catch(() => {});
                  }}
                  onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime)}
                  onError={handleLoadError}
                  onClick={handleTogglePlay}
                  className={`h-full w-full object-contain transition-opacity duration-300 ${
                    status === "ready" ? "cursor-pointer opacity-100" : "opacity-0"
                  }`}
                />
              ) : (
                <img
                  key={`${activeFile}-${current.id}-${replayNonce}`}
                  src={current.url}
                  alt={title}
                  onLoad={() => setStatus("ready")}
                  onError={handleLoadError}
                  onClick={() => status === "ready" && setLightboxOpen(true)}
                  className={`h-full w-full object-contain transition-opacity duration-300 ${
                    status === "ready" ? "cursor-zoom-in opacity-100" : "opacity-0"
                  }`}
                />
              )}
              {status === "loading" && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-xs text-white/70">
                  <Loader2 className="h-5 w-5 animate-spin text-[#f5b95f]" />
                  <span>正在加载超清教程演示（{current.label}）…</span>
                </div>
              )}
            </>
          ) : (
            /* Clean Offline Illustrated Fallback Card */
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center text-[#e2ddd2]">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#f5b95f]/35 bg-[#f5b95f]/12 text-[#f5b95f]">
                <WifiOff className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold">当前处于离线模式 · 下方图文步骤与一键跳转仍可正常使用</div>
                <p className="mt-1 text-xs text-white/60">
                  教程视频在线懒加载以保持安装包轻量；联网后点下方按钮即可加载超清演示。
                </p>
              </div>
              {fallbackSteps.length > 0 && (
                <div className="mt-1 grid w-full max-w-[560px] grid-cols-1 gap-1.5 text-left sm:grid-cols-2">
                  {fallbackSteps.slice(0, 4).map((s, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="mr-1.5 font-bold text-[#f5b95f]">{idx + 1}.</span>
                      <span className="text-white/90">{s.title}</span>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={handleRetryOnline}
                className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-[#f5b95f]/50 bg-[#f5b95f]/15 px-3.5 py-1.5 text-xs font-medium text-[#f5b95f] transition-colors hover:bg-[#f5b95f] hover:text-[#16130d]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新加载演示
              </button>
            </div>
          )}
        </div>

        {/* Sleek Scrub Bar (only when ultra-crisp MP4 is active) */}
        {status === "ready" && isMp4 && duration > 0 && (
          <div className="flex items-center gap-2.5 border-t border-white/8 bg-[#10131c] px-3.5 py-1.5 text-[10.5px] text-white/65">
            <span className="canto-mono w-8 text-right">{fmtSec(curTime)}</span>
            <input
              type="range"
              min={0}
              max={duration}
              step={0.05}
              value={Math.min(curTime, duration)}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="拖动查看教程任意步骤"
              className="h-1 flex-1 cursor-pointer accent-[#f5b95f]"
            />
            <span className="canto-mono w-8">{fmtSec(duration)}</span>
          </div>
        )}
      </div>

      {/* Fullscreen Lightbox portaled to document.body so ancestor transform/backdrop-filter never clips `position: fixed` */}
      {lightboxOpen &&
        current &&
        status === "ready" &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${title} 放大预览`}
            data-canto-keep-dark="true"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeLightbox();
            }}
            className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-black/86 p-4 backdrop-blur-xl"
          >
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="relative flex max-h-[94vh] w-full max-w-[1520px] flex-col overflow-hidden rounded-2xl border border-white/18 bg-[#0e1017] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 text-xs text-white/85">
                <span className="font-semibold">{title}</span>
                <div className="flex items-center gap-2">
                  {isMp4 && (
                    <>
                      <button
                        type="button"
                        onClick={handleTogglePlay}
                        className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-[11px] hover:border-[#f5b95f]"
                      >
                        {paused ? <Play className="h-3 w-3 fill-current" /> : <Pause className="h-3 w-3" />}
                        {paused ? "继续" : "暂停"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaybackRate((r) => (r === 1 ? 0.75 : 1))}
                        className="canto-mono inline-flex items-center rounded-full border border-white/15 bg-white/8 px-2.5 py-1 text-[11px] hover:border-[#f5b95f]"
                      >
                        {playbackRate === 0.75 ? "0.75× 慢放" : "1×"}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleReplay}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-[11px] hover:border-[#f5b95f]"
                  >
                    <RotateCcw className="h-3 w-3" /> 重播
                  </button>
                  <button
                    type="button"
                    onClick={closeLightbox}
                    aria-label="关闭放大预览"
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-white/8 hover:bg-white/18"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {isMp4 ? (
                <video
                  ref={lightboxVideoRef}
                  key={`lb-${activeFile}-${current.id}-${replayNonce}`}
                  src={current.url}
                  autoPlay
                  loop
                  muted
                  playsInline
                  controls
                  onLoadedData={(e) => {
                    e.currentTarget.playbackRate = playbackRate;
                    e.currentTarget.currentTime = curTime;
                    if (paused) e.currentTarget.pause();
                  }}
                  onPlay={() => setPaused(false)}
                  onPause={() => setPaused(true)}
                  className="max-h-[calc(94vh-52px)] w-full object-contain"
                />
              ) : (
                <img
                  key={`lb-${activeFile}-${current.id}-${replayNonce}`}
                  src={current.url}
                  alt={title}
                  className="max-h-[calc(94vh-52px)] w-full object-contain"
                />
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
