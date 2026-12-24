import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpToLine,
  ChevronLeft,
  ChevronRight,
  Compass,
  Film,
  Music2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import { getActionShortcutLabel } from "../../utils/shortcuts";
import { resolveEffectiveMotionLevel, useUiMotionStore } from "../../motion/useUiMotionStore";
import { derivePosterGradient, useStageThemeStore } from "../../theme/stageTheme";
import {
  formatTime,
  getPriorityBadge,
  providerBadge,
  type QueueItem,
  type StageSnapshot,
} from "../../types";
import { resolveLocalAssetUrl, resolveMediaProxyUrl } from "../../utils/videoFade";
import { CoverImage } from "../CoverImage";
import { StageBackstageMonitor } from "./StageBackstageMonitor";

interface CantoCarouselViewProps {
  snapshot: StageSnapshot;
  videoSeekSignal?: { seq: number; trackId: string; secs: number } | null;
  previewVideoRef: React.RefObject<HTMLVideoElement | null>;
  onReturnCinema: () => void;
}

interface CarouselSleeve {
  key: string;
  kind: "history" | "now" | "queue" | "idle";
  title: string;
  artist: string;
  requester: string;
  coverUrl?: string | null;
  durationSecs: number;
  providerLabel: string;
  code: string;
  isVip: boolean;
  vipLabel: string | null;
  item?: QueueItem;
}

/**
 * Original Invention ① —『声匣弧轨 · Canto 3D Record-Chest Carousel』(Ctrl+B):
 * - Lifts the glass lid of the 『歌匣』 song-chest into a sweeping 3D curved arc of upright acrylic sleeves
 * - Natural live-broadcast timeline: History (left wing) <- Center Playhead (vinyl lifting out the TOP +
 *   floating live karaoke lyrics) -> Upcoming Queue (right wing, with SC/VIP physically raised +24px with brass clip)
 * - Precision bottom brass optical playhead ruler + wheel / keyboard / click kinetic mechanical scrubbing
 */
export const CantoCarouselView: React.FC<CantoCarouselViewProps> = ({
  snapshot,
  videoSeekSignal = null,
  previewVideoRef,
  onReturnCinema,
}) => {
  const [scope, setScope] = useState<"timeline" | "queue" | "idle">("timeline");
  const wheelLockRef = useRef(0);
  const motionLevel = useUiMotionStore(resolveEffectiveMotionLevel);
  const spotlightDim = useStageThemeStore((s) => s.spotlightDim);
  const spotlightStrength = useStageThemeStore((s) => s.spotlightStrength);

  const np = snapshot.now_playing;
  const activeSrc = snapshot.capture?.active_source ?? "internal";
  const isExternalActive = activeSrc !== "internal" && Boolean(snapshot.stage_output?.title);
  const extOut = isExternalActive ? snapshot.stage_output : null;
  const isPlaying = extOut ? extOut.status === "playing" : snapshot.status === "playing";
  const resolvedProxyUrl = resolveMediaProxyUrl(np?.proxy_url);
  const isVideoActive =
    Boolean(np) && np?.effective_mode === "video_stage" && Boolean(resolvedProxyUrl);

  const heroLyricNow = extOut?.lyric_now?.now.text || np?.lyric_now?.now.text || "";
  const heroLyricSub =
    extOut?.lyric_trans?.text ||
    extOut?.lyric_roma?.text ||
    np?.lyric_trans?.text ||
    np?.lyric_roma?.text ||
    extOut?.lyric_now?.next?.[0]?.text ||
    np?.lyric_now?.next?.[0]?.text ||
    "";

  const { sleeves, nowIdx } = useMemo<{ sleeves: CarouselSleeve[]; nowIdx: number }>(() => {
    const out: CarouselSleeve[] = [];
    let playheadIndex = 0;

    if (scope === "timeline") {
      // Left Wing: up to 5 most recently performed songs (oldest -> newest approaching playhead)
      const histSlice = snapshot.history.slice(0, 5).reverse();
      histSlice.forEach((item, i) => {
        const backNum = histSlice.length - i;
        out.push({
          key: `hist-${item.id}-${i}`,
          kind: "history",
          title: item.media.title,
          artist: item.media.artist || "未知歌手",
          requester: item.requester?.name || "演出记录",
          coverUrl: item.media.cover.url,
          durationSecs: item.media.duration_secs ?? 0,
          providerLabel: providerBadge(item.media.meta.provider).label,
          code: `-${String(backNum).padStart(2, "0")}`,
          isVip: false,
          vipLabel: null,
          item,
        });
      });

      // Center Playhead: Now Playing (internal or external)
      playheadIndex = out.length;
      if (extOut || np) {
        const prio = np ? getPriorityBadge(np.item.priority, np.item.sc_price_cny, np.item.requester) : null;
        out.push({
          key: `now-${extOut ? extOut.title : np?.item.id}`,
          kind: "now",
          title: extOut?.title || np?.item.media.title || "",
          artist: extOut?.artist || np?.item.media.artist || "未知歌手",
          requester: extOut?.source_label || np?.item.requester.name || "现场演出",
          coverUrl: extOut
            ? resolveLocalAssetUrl(extOut.cover_url)
            : np?.item.media.cover.url,
          durationSecs: extOut?.duration_secs || np?.duration_secs || 0,
          providerLabel: extOut
            ? extOut.source_label || "外部接管"
            : np
            ? providerBadge(np.item.media.meta.provider).label
            : "STAGE",
          code: "NOW",
          isVip: Boolean(prio),
          vipLabel: prio?.label ?? null,
          item: np?.item,
        });
      }

      // Right Wing: Upcoming Audience Queue
      snapshot.queue.forEach((item, idx) => {
        const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
        out.push({
          key: `q-${item.id}-${idx}`,
          kind: "queue",
          title: item.media.title,
          artist: item.media.artist || "未知歌手",
          requester: item.requester?.name || "点播",
          coverUrl: item.media.cover.url,
          durationSecs: item.media.duration_secs ?? 0,
          providerLabel: providerBadge(item.media.meta.provider).label,
          code: `Q${String(idx + 1).padStart(2, "0")}`,
          isVip: Boolean(prio),
          vipLabel: prio?.label ?? null,
          item,
        });
      });

      // Right Wing Tail: Idle Playlist Continuation (rotated past currently playing idle track so I01 != NOW)
      const idleTail = (() => {
        const list = snapshot.idle_playlist;
        if (list.length <= 1 || !np?.item.is_idle) return list;
        const curKey = `${np.item.media.meta.provider}:${np.item.media.meta.identifier}`;
        const idx = list.findIndex(
          (it) =>
            it.id === np.item.id ||
            `${it.media.meta.provider}:${it.media.meta.identifier}` === curKey,
        );
        return idx >= 0 ? [...list.slice(idx + 1), ...list.slice(0, idx)] : list;
      })();
      idleTail.slice(0, 10).forEach((item, idx) => {
        out.push({
          key: `idle-${item.id}-${idx}`,
          kind: "idle",
          title: item.media.title,
          artist: item.media.artist || "未知歌手",
          requester: "空闲垫场",
          coverUrl: item.media.cover.url,
          durationSecs: item.media.duration_secs ?? 0,
          providerLabel: providerBadge(item.media.meta.provider).label,
          code: `I${String(idx + 1).padStart(2, "0")}`,
          isVip: false,
          vipLabel: null,
          item,
        });
      });
    } else if (scope === "queue") {
      snapshot.queue.forEach((item, idx) => {
        const prio = getPriorityBadge(item.priority, item.sc_price_cny, item.requester);
        out.push({
          key: `qonly-${item.id}-${idx}`,
          kind: "queue",
          title: item.media.title,
          artist: item.media.artist || "未知歌手",
          requester: item.requester?.name || "点播",
          coverUrl: item.media.cover.url,
          durationSecs: item.media.duration_secs ?? 0,
          providerLabel: providerBadge(item.media.meta.provider).label,
          code: `Q${String(idx + 1).padStart(2, "0")}`,
          isVip: Boolean(prio),
          vipLabel: prio?.label ?? null,
          item,
        });
      });
      playheadIndex = 0;
    } else {
      snapshot.idle_playlist.slice(0, 24).forEach((item, idx) => {
        out.push({
          key: `ionly-${item.id}-${idx}`,
          kind: "idle",
          title: item.media.title,
          artist: item.media.artist || "未知歌手",
          requester: "空闲歌单",
          coverUrl: item.media.cover.url,
          durationSecs: item.media.duration_secs ?? 0,
          providerLabel: providerBadge(item.media.meta.provider).label,
          code: `I${String(idx + 1).padStart(2, "0")}`,
          isVip: false,
          vipLabel: null,
          item,
        });
      });
      playheadIndex = 0;
    }

    return { sleeves: out, nowIdx: Math.min(playheadIndex, Math.max(0, out.length - 1)) };
  }, [snapshot.history, snapshot.queue, snapshot.idle_playlist, np, extOut, scope]);

  const [focusedIdx, setFocusedIdx] = useState(nowIdx);
  const prevTrackIdRef = useRef<string | null>(null);

  // Snap playhead cleanly when scope changes or when the playing track changes
  useEffect(() => {
    setFocusedIdx(nowIdx);
  }, [scope, nowIdx]);

  useEffect(() => {
    const curId = extOut?.title || np?.item.id || null;
    if (curId && curId !== prevTrackIdRef.current && scope === "timeline") {
      prevTrackIdRef.current = curId;
      setFocusedIdx(nowIdx);
    }
  }, [np?.item.id, extOut?.title, nowIdx, scope]);

  const safeFocused = Math.min(Math.max(0, focusedIdx), Math.max(0, sleeves.length - 1));
  const focusedSleeve = sleeves[safeFocused] ?? null;

  const stepFocus = (delta: number) => {
    setFocusedIdx((cur) => Math.min(Math.max(0, cur + delta), Math.max(0, sleeves.length - 1)));
  };

  // ArrowLeft / ArrowRight / Enter navigation when Carousel is active
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "ArrowLeft" && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        stepFocus(-1);
      } else if (e.key === "ArrowRight" && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        stepFocus(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sleeves.length]);

  const handleWheel = (e: React.WheelEvent) => {
    const now = performance.now();
    if (now - wheelLockRef.current < 95) return;
    const dominant = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(dominant) < 6) return;
    wheelLockRef.current = now;
    stepFocus(dominant > 0 ? 1 : -1);
  };

  const handleEngageSleeve = async (sleeve: CarouselSleeve) => {
    if (sleeve.kind === "now") {
      await fireflyApi.togglePause().catch(() => {});
      return;
    }
    if (!sleeve.item) return;
    if (sleeve.kind === "queue") {
      if (
        sleeve.item.media.media_kind === "video" &&
        snapshot.config.global_video_enabled &&
        sleeve.item.playback_mode !== "video_stage"
      ) {
        await fireflyApi.toggleItemMode(sleeve.item.id);
      }
      await fireflyApi.playQueueItem(sleeve.item.id);
    } else {
      await fireflyApi.enqueueMedia(
        sleeve.item.media,
        sleeve.item.media.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only",
        true,
      );
    }
  };

  const scStageView = getActionShortcutLabel(snapshot.config, "toggle_stage_view");

  return (
    <div
      onWheel={handleWheel}
      className="relative flex h-full w-full flex-col justify-between overflow-y-auto overflow-x-hidden pl-[54px] pr-6 pb-[80px] pt-11 select-none"
    >
      {/* Top-Left Floating Back & Timeline Scope Switcher (shifts cleanly when left spine is pinned) */}
      <div
        className="pointer-events-none fixed top-2.5 z-[55] flex items-center gap-2 transition-[left] duration-300 ease-out"
        style={{ left: "var(--canto-spine-edge, 56px)" }}
      >
        <button
          type="button"
          onClick={onReturnCinema}
          title={`返回剧场主景 (${scStageView ? `${scStageView} / ` : ""}Esc)`}
          className="canto-capsule pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-[var(--canto-ink)] transition-transform hover:scale-[1.04]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>剧场主景</span>
        </button>

        <div className="canto-capsule pointer-events-auto inline-flex h-8 items-center rounded-full p-0.5 text-[10px]">
          {(
            [
              { id: "timeline" as const, label: "完整声匣弧轨" },
              {
                id: "queue" as const,
                label: `仅待播 ${String(snapshot.queue.length).padStart(2, "0")}`,
              },
              {
                id: "idle" as const,
                label: `空闲库 ${String(snapshot.idle_playlist.length).padStart(2, "0")}`,
              },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setScope(s.id)}
              className={`rounded-full px-2.5 py-1 transition-all ${
                scope === s.id
                  ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                  : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {scope === "timeline" && safeFocused !== nowIdx && (
          <button
            type="button"
            onClick={() => setFocusedIdx(nowIdx)}
            className="canto-capsule pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border-[var(--canto-accent)]/60 px-3 text-[10px] font-medium text-[var(--canto-accent)] transition-transform hover:scale-[1.04]"
          >
            <Compass className="h-3 w-3" /> 回到当前唱头
          </button>
        )}
      </div>

      {/* UPPER THEATER AIR: Floating Live Lyrics (on Now) OR Focused Sleeve Editorial Meta */}
      <div className="relative z-20 mx-auto flex min-h-[96px] max-w-2xl flex-col items-center justify-end text-center">
        {focusedSleeve ? (
          <>
            <div className="flex flex-wrap items-center justify-center gap-2 text-[10px]">
              <span
                className={`canto-mono rounded-full px-2.5 py-0.5 font-semibold tracking-[0.16em] ${
                  focusedSleeve.kind === "now"
                    ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : focusedSleeve.isVip
                    ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                    : "border border-[var(--canto-hairline-strong)] bg-[var(--canto-glass)] text-[var(--canto-ink-secondary)]"
                }`}
              >
                {focusedSleeve.kind === "now"
                  ? "PLAYHEAD // 正在演出"
                  : focusedSleeve.kind === "history"
                  ? `ARCHIVE // 已唱 ${focusedSleeve.code}`
                  : focusedSleeve.kind === "queue"
                  ? `UPCOMING // 待播 ${focusedSleeve.code}`
                  : `IDLE CRATE // ${focusedSleeve.code}`}
              </span>
              {focusedSleeve.vipLabel && focusedSleeve.kind !== "now" && (
                <span className="canto-mono rounded-full border border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] px-2.5 py-0.5 font-semibold text-[var(--canto-accent)]">
                  {focusedSleeve.vipLabel}
                </span>
              )}
              <span className="canto-mono text-[var(--canto-ink-muted)]">
                {focusedSleeve.providerLabel} · {focusedSleeve.requester}
              </span>
            </div>

            <h1
              key={focusedSleeve.key}
              className="canto-serif canto-title-unveil mt-2 line-clamp-1 text-[28px] font-semibold tracking-[0.04em] text-[var(--canto-ink)] drop-shadow-[0_4px_24px_rgba(0,0,0,0.22)] xl:text-[34px]"
            >
              {focusedSleeve.title}
            </h1>

            {focusedSleeve.kind === "now" && heroLyricNow ? (
              <div className="mt-1 space-y-0.5">
                <p className="canto-serif text-[17px] font-medium text-[var(--canto-accent)] drop-shadow">
                  {heroLyricNow}
                </p>
                {heroLyricSub && (
                  <p className="text-[12px] text-[var(--canto-ink-secondary)]">{heroLyricSub}</p>
                )}
              </div>
            ) : (
              <p className="mt-1 text-[13px] text-[var(--canto-ink-secondary)]">
                {focusedSleeve.artist}
                {focusedSleeve.durationSecs > 0
                  ? ` · ${formatTime(focusedSleeve.durationSecs)}`
                  : ""}
              </p>
            )}
          </>
        ) : (
          <div className="py-4">
            <h1 className="canto-serif text-2xl font-semibold text-[var(--canto-ink)]">
              声匣待命 · 静候来曲
            </h1>
            <p className="mt-1 text-xs text-[var(--canto-ink-muted)]">
              观众点歌或导入歌单后，实体唱片将自动排入此 3D 弧轨
            </p>
          </div>
        )}
      </div>

      {/* CENTERPIECE: 3D SWEPT RECORD-CHEST ARC (`perspective: 1600px`) */}
      <div className="relative my-auto flex flex-1 items-center justify-center">
        {/* Subtle Left / Right Mechanical Step Chevrons */}
        {sleeves.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => stepFocus(-1)}
              disabled={safeFocused <= 0}
              title="拨向上一张唱片 (←)"
              className="canto-capsule absolute left-2 z-40 flex h-10 w-10 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] transition-all hover:scale-110 hover:text-[var(--canto-ink)] disabled:opacity-20"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => stepFocus(1)}
              disabled={safeFocused >= sleeves.length - 1}
              title="拨向下一张唱片 (→)"
              className="canto-capsule absolute right-2 z-40 flex h-10 w-10 items-center justify-center rounded-full text-[var(--canto-ink-secondary)] transition-all hover:scale-110 hover:text-[var(--canto-ink)] disabled:opacity-20"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}

        {/* 3D Perspective Stage Chamber */}
        <div
          className="relative flex h-[390px] w-full items-center justify-center xl:h-[430px]"
          style={{ perspective: "1650px", transformStyle: "preserve-3d" }}
        >
          {sleeves.map((sleeve, idx) => {
            const offset = idx - safeFocused;
            if (Math.abs(offset) > 4) return null;

            const absOff = Math.abs(offset);
            const isCenter = offset === 0;
            const isNowSleeve = sleeve.kind === "now";
            const showBvInCenter = isCenter && isNowSleeve && isVideoActive && Boolean(np);

            const tx = isCenter
              ? 0
              : Math.sign(offset) * ((showBvInCenter ? 310 : 238) + (absOff - 1) * 144);
            const tz = -absOff * 112;
            const ry = isCenter ? 0 : -Math.sign(offset) * Math.min(54, 29 + (absOff - 1) * 9);
            const baseScale = isCenter ? 1.04 : Math.max(0.68, 0.86 - (absOff - 1) * 0.065);
            // SC / VIP Queue Sleeves physically rise +24px ABOVE the entire rack!
            const vipLift = sleeve.isVip && sleeve.kind === "queue" ? -26 : 0;
            const ty = (isCenter ? 16 : 24 + absOff * 10) + vipLift;
            const opacity = isCenter ? 1 : Math.max(0.32, 0.88 - (absOff - 1) * 0.17);
            const dimOverlay =
              !isCenter && spotlightDim
                ? Math.min(0.62, spotlightStrength * (0.42 + absOff * 0.18))
                : 0;

            return (
              <div
                key={sleeve.key}
                onClick={() => {
                  if (!isCenter) {
                    setFocusedIdx(idx);
                  } else {
                    void handleEngageSleeve(sleeve);
                  }
                }}
                style={{
                  transform: `translate3d(${tx}px, ${ty}px, ${tz}px) rotateY(${ry}deg) scale(${baseScale})`,
                  opacity,
                  zIndex: 50 - absOff * 10,
                  transition:
                    motionLevel === "off"
                      ? "none"
                      : "transform 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 380ms ease",
                  transformStyle: "preserve-3d",
                }}
                className="group absolute cursor-pointer"
              >
                {/* TOP-LIFTING GROOVED VINYL DISC (rises out the TOP mouth of the sleeve like a mechanical jukebox!) */}
                {isCenter && !showBvInCenter && (
                  <div
                    className="pointer-events-none absolute left-1/2 top-0 h-[232px] w-[232px] transition-all duration-700 ease-out xl:h-[260px] xl:w-[260px]"
                    style={{
                      transform: `translate3d(-50%, ${
                        isNowSleeve && isPlaying ? "-76px" : "-28px"
                      }, -20px)`,
                      opacity: isNowSleeve ? 0.98 : 0.72,
                    }}
                  >
                    <div
                      className={`relative h-full w-full rounded-full border border-white/15 bg-[#0e1014] shadow-[0_-10px_40px_rgba(0,0,0,0.45)] ${
                        isNowSleeve && isPlaying && motionLevel !== "off"
                          ? "animate-spin-slow"
                          : ""
                      }`}
                      style={{
                        backgroundImage:
                          "repeating-radial-gradient(circle at center, rgba(255,255,255,0.065) 0px, rgba(255,255,255,0.065) 1px, transparent 1.6px, transparent 5px), conic-gradient(from 20deg, rgba(255,255,255,0.08), transparent 32%, rgba(255,255,255,0.05) 60%, transparent 88%)",
                      }}
                    >
                      <div className="absolute left-1/2 top-1/2 flex h-[78px] w-[78px] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-full border border-[var(--canto-accent)]/80 bg-[#1a1d24]">
                        <CoverImage
                          src={sleeve.coverUrl}
                          alt=""
                          serverPort={snapshot.config.server_port}
                          className="h-full w-full object-cover opacity-85"
                          fallback={
                            <div
                              className="h-full w-full"
                              style={{ background: derivePosterGradient(sleeve.title) }}
                            />
                          }
                        />
                        <div className="absolute h-3.5 w-3.5 rounded-full border border-[var(--canto-accent)] bg-[#090b0e]" />
                      </div>
                    </div>
                  </div>
                )}

                {/* VIP / SC BRASS MAGNETIC CLIP clamped to top edge of elevated sleeve */}
                {sleeve.isVip && sleeve.vipLabel && (
                  <div className="pointer-events-none absolute -top-3.5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-t-md border border-[var(--canto-accent)] bg-[var(--canto-accent)] px-3 py-0.5 text-[9px] font-bold tracking-[0.12em] text-[var(--canto-text-on-accent)] shadow-[0_6px_18px_rgba(223,176,91,0.45)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    <span className="canto-mono whitespace-nowrap">{sleeve.vipLabel}</span>
                  </div>
                )}

                {/* PHYSICAL ACRYLIC RECORD SLEEVE (or 16:9 Live BV Screen when active) */}
                <div
                  data-stage-flight-target={isCenter ? "hero-cover" : undefined}
                  style={{ background: derivePosterGradient(sleeve.title + sleeve.key) }}
                  className={`relative overflow-hidden rounded-[8px] border transition-shadow duration-300 ${
                    showBvInCenter
                      ? "h-[276px] w-[490px] xl:h-[310px] xl:w-[550px]"
                      : "h-[268px] w-[268px] xl:h-[304px] xl:w-[304px]"
                  } ${
                    isCenter
                      ? "border-white/75 shadow-[0_38px_96px_rgba(0,0,0,0.62),0_0_0_1px_rgba(255,255,255,0.16)]"
                      : sleeve.isVip
                      ? "border-[var(--canto-accent)]/85 shadow-[0_26px_64px_rgba(0,0,0,0.52)]"
                      : "border-white/20 shadow-[0_24px_58px_rgba(0,0,0,0.48)]"
                  }`}
                >
                  {showBvInCenter && np ? (
                    <div className="h-full w-full" onClick={(e) => e.stopPropagation()}>
                      <StageBackstageMonitor
                        snapshot={snapshot}
                        np={np}
                        videoSeekSignal={videoSeekSignal}
                        previewVideoRef={previewVideoRef}
                      />
                    </div>
                  ) : (
                    <>
                      <CoverImage
                        src={sleeve.coverUrl}
                        alt={sleeve.title}
                        serverPort={snapshot.config.server_port}
                        className="h-full w-full object-cover"
                        fallback={
                          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-white">
                            <span className="canto-serif text-[110px] font-semibold leading-none text-white/[0.10]">
                              {sleeve.title.slice(0, 1) || "歌"}
                            </span>
                          </div>
                        }
                      />

                      {/* Spotlight depth shading for non-focused wings */}
                      {dimOverlay > 0 && (
                        <div
                          className="pointer-events-none absolute inset-0 bg-[#080a0f]"
                          style={{ opacity: dimOverlay }}
                        />
                      )}

                      {/* Subtle Acrylic Top Glint + Optical Bottom Meta Bar */}
                      <div
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            "linear-gradient(180deg, rgba(255,255,255,0.14) 0%, transparent 26%, transparent 62%, rgba(7,9,13,0.88) 100%)",
                        }}
                      />

                      {/* Corner Optical Index Stamp */}
                      <div className="absolute left-3 top-3 flex items-center gap-1.5">
                        <span className="canto-mono rounded bg-black/55 px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.14em] text-white backdrop-blur-md">
                          {sleeve.code}
                        </span>
                      </div>

                      {/* Sleeve Footer Label + Center Action Cluster */}
                      <div className="absolute inset-x-3 bottom-3 flex items-end justify-between gap-2 text-white">
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold leading-tight drop-shadow">
                            {sleeve.title}
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-white/75">
                            {sleeve.artist}
                          </div>
                        </div>

                        {isCenter && (
                          <div
                            className="flex shrink-0 items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => handleEngageSleeve(sleeve)}
                              title={
                                isNowSleeve
                                  ? isPlaying
                                    ? "暂停"
                                    : "继续播放"
                                  : sleeve.kind === "history"
                                  ? "返场重播"
                                  : "送上唱头立即播放"
                              }
                              className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-black shadow-lg transition-transform hover:scale-110"
                            >
                              {isNowSleeve && isPlaying ? (
                                <Pause className="h-3.5 w-3.5 fill-current" />
                              ) : sleeve.kind === "history" ? (
                                <RotateCcw className="h-3.5 w-3.5" />
                              ) : (
                                <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                              )}
                            </button>

                            {sleeve.kind === "queue" && sleeve.item && (
                              <>
                                {sleeve.item.media.media_kind === "video" && (
                                  <button
                                    type="button"
                                    onClick={() => fireflyApi.toggleItemMode(sleeve.item!.id)}
                                    title="切换视频出画面/纯音频"
                                    className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:text-[var(--canto-accent)]"
                                  >
                                    {sleeve.item.playback_mode === "video_stage" ? (
                                      <Film className="h-3.5 w-3.5" />
                                    ) : (
                                      <Music2 className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => fireflyApi.promoteQueueItem(sleeve.item!.id)}
                                  title="置顶队列首位"
                                  className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:text-[var(--canto-accent)]"
                                >
                                  <ArrowUpToLine className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => fireflyApi.removeQueueItem(sleeve.item!.id)}
                                  title="移出队列"
                                  className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur hover:bg-[var(--canto-on-air)]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Soft Ground Reflection Shadow under Each Acrylic Sleeve */}
                <div
                  className="pointer-events-none mx-auto mt-3 h-3 w-[82%] rounded-full bg-black/45 blur-md"
                  style={{ opacity: isCenter ? 0.72 : 0.35 }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* LOWER PRECISION BRASS OPTICAL PLAYHEAD RULER (`机械声匣游标标尺`) */}
      <div className="relative z-20 mx-auto flex w-full max-w-[780px] flex-col items-center gap-2 pb-1">
        {/* Clickable Mechanical Detent Tick Track */}
        <div className="relative flex w-full items-center justify-center gap-2 px-4">
          <span className="canto-mono hidden text-[9px] tracking-[0.2em] text-[var(--canto-ink-muted)] sm:inline">
            HISTORY
          </span>

          <div className="relative flex flex-1 items-end justify-center gap-1.5 border-b border-[var(--canto-hairline-strong)] pb-2 pt-3">
            {sleeves.map((s, idx) => {
              const active = idx === safeFocused;
              const isNow = s.kind === "now";
              return (
                <button
                  key={`tick-${s.key}`}
                  type="button"
                  onClick={() => setFocusedIdx(idx)}
                  title={`${s.code} · ${s.title}`}
                  className="group relative flex h-7 w-4 items-end justify-center"
                >
                  <span
                    className={`block rounded-full transition-all duration-200 ${
                      active
                        ? "h-6 w-[3px] bg-[var(--canto-accent)] shadow-[0_0_10px_var(--canto-accent)]"
                        : isNow
                        ? "h-5 w-[2.5px] bg-[var(--canto-ink)]"
                        : s.isVip
                        ? "h-4 w-[2.5px] bg-[var(--canto-accent)]/85"
                        : s.kind === "history"
                        ? "h-2.5 w-[1.5px] bg-[var(--canto-ink-muted)]/50 group-hover:h-4 group-hover:bg-[var(--canto-ink)]"
                        : "h-3 w-[1.5px] bg-[var(--canto-hairline-strong)] group-hover:h-4 group-hover:bg-[var(--canto-ink)]"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <span className="canto-mono hidden text-[9px] tracking-[0.2em] text-[var(--canto-ink-muted)] sm:inline">
            UPCOMING
          </span>
        </div>

        {/* Ruler Readout */}
        <div className="canto-mono flex items-center gap-3 text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
          <span className="text-[var(--canto-accent)]">▲ PLAYHEAD</span>
          <span>
            {String(safeFocused + 1).padStart(2, "0")} / {String(sleeves.length).padStart(2, "0")}
          </span>
          <span className="hidden opacity-75 sm:inline">· 滚轮 / ← → 拨动声匣 · 点击正中唱头播控</span>
        </div>
      </div>
    </div>
  );
};
