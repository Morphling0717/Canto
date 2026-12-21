import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import {
  formatTime,
  type LyricCandidateSummary,
  type LyricMatchStatus,
  type StageSnapshot,
} from "../../types";

interface LyricPickerPopoverProps {
  snapshot: StageSnapshot;
  /** `"capsule"` renders a compact upward popover button for the bottom transport capsule;
   *  `"inline"` renders an expandable card inside Darkroom `03 逐字歌词`. */
  variant?: "capsule" | "inline";
  /** Incrementing nonce triggered by the `open_lyric_picker` shortcut. */
  openRequestNonce?: number;
  /** Live formatted shortcut hint (e.g. `"Alt+Y"`). */
  shortcutHint?: string;
}

function providerLabel(provider?: string | null): string {
  switch ((provider ?? "").toLowerCase()) {
    case "qq":
      return "QQ音乐";
    case "netease":
      return "网易云";
    case "kugou":
      return "酷狗";
    case "kuwo":
      return "酷我";
    case "lrclib":
      return "LRCLIB";
    case "wesing":
      return "全民K歌";
    case "local":
      return "本地";
    case "migu":
      return "咪咕";
    default:
      return provider || "自动";
  }
}

function statusMeta(
  status: LyricMatchStatus | undefined,
  provider?: string | null,
  hasLyrics?: boolean,
): { label: string; tone: "neutral" | "accent" | "amber" | "emerald"; detail?: string } {
  const prov = provider ? ` · ${providerLabel(provider)}` : "";
  switch (status) {
    case "searching":
      return { label: "正在跨源找词…", tone: "neutral" };
    case "manual_locked":
      return {
        label: `已手动锁定${prov}`,
        tone: "emerald",
        detail: "本首生效，切歌后自动恢复智能匹配",
      };
    case "cross_version_fallback":
      return {
        label: `跨版本兜底${prov}`,
        tone: "amber",
        detail: "这首歌时长与原版有差异，如歌词快慢对不上可用下方 ±0.5s 微调或换一条",
      };
    case "auto_matched":
      return { label: `跨源补词${prov}`, tone: "accent" };
    case "native":
      return { label: `原源歌词${prov}`, tone: "accent" };
    case "pure_music":
      return { label: "纯音乐 / 无人声", tone: "neutral" };
    case "empty":
      return {
        label: "未匹配到歌词",
        tone: "amber",
        detail: "可调整歌名关键词手动搜一条，支持 QQ / 网易云 / 酷狗 / 酷我 / LRCLIB",
      };
    default:
      return hasLyrics
        ? { label: `歌词已就绪${prov}`, tone: "accent" }
        : { label: "等待歌词", tone: "neutral" };
  }
}

export const LyricPickerPopover: React.FC<LyricPickerPopoverProps> = ({
  snapshot,
  variant = "capsule",
  openRequestNonce = 0,
  shortcutHint,
}) => {
  const [open, setOpen] = useState(false);
  const lastOpenNonceRef = useRef(openRequestNonce);
  useEffect(() => {
    if (openRequestNonce !== lastOpenNonceRef.current) {
      lastOpenNonceRef.current = openRequestNonce;
      if (openRequestNonce > 0) {
        setOpen(true);
      }
    }
  }, [openRequestNonce]);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<LyricCandidateSummary[]>([]);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const lastTrackSigRef = useRef<string>("");

  const activeSrc = snapshot.capture?.active_source ?? "internal";
  const extOut =
    activeSrc !== "internal" && snapshot.stage_output?.title ? snapshot.stage_output : null;
  const np = snapshot.now_playing;
  const isVideoStage = !extOut && np?.effective_mode === "video_stage";

  const activeTarget = useMemo(() => {
    if (extOut) {
      return {
        sourceId: extOut.source_id,
        sourceLabel: extOut.source_label || "外部播放器",
        trackKey: `${extOut.source_id}:${extOut.track_key}`,
        title: extOut.title,
        artist: extOut.artist,
        durationSecs: extOut.duration_secs > 1 ? Math.round(extOut.duration_secs) : null,
        hasLyrics: (extOut.lyrics?.length ?? 0) > 0,
        status: extOut.lyric_match_status,
        provider: extOut.lyric_matched_provider,
        manuallyLocked: Boolean(extOut.lyrics_manually_locked),
        trackOffsetMs: extOut.track_lyric_offset_ms ?? 0,
      };
    }
    if (np && !isVideoStage) {
      return {
        sourceId: "internal",
        sourceLabel: "歌匣内置",
        trackKey: `internal:${np.item.id}`,
        title: np.item.media.title,
        artist: np.item.media.artist,
        durationSecs:
          np.duration_secs > 1
            ? Math.round(np.duration_secs)
            : np.item.media.duration_secs ?? null,
        hasLyrics: (np.lyrics?.length ?? 0) > 0,
        status: np.lyric_match_status,
        provider: np.lyric_matched_provider,
        manuallyLocked: Boolean(np.lyrics_manually_locked),
        trackOffsetMs: np.track_lyric_offset_ms ?? 0,
      };
    }
    return null;
  }, [extOut, np, isVideoStage]);

  const defaultQuery = useMemo(() => {
    if (!activeTarget) return "";
    const t = activeTarget.title.trim();
    const a = activeTarget.artist.trim();
    return a ? `${t} ${a}` : t;
  }, [activeTarget]);

  const runSearch = useCallback(
    async (q: string, dur: number | null) => {
      const trimmed = q.trim();
      if (!trimmed) return;
      setSearching(true);
      setErrorMsg(null);
      try {
        const res = await fireflyApi.searchLyricCandidates(trimmed, dur);
        setCandidates(res);
        setSearchedOnce(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setSearching(false);
      }
    },
    [],
  );

  // Reset search box whenever track switches
  useEffect(() => {
    const sig = activeTarget?.trackKey ?? "";
    if (sig !== lastTrackSigRef.current) {
      lastTrackSigRef.current = sig;
      setQuery(defaultQuery);
      setCandidates([]);
      setSearchedOnce(false);
      setErrorMsg(null);
    }
  }, [activeTarget?.trackKey, defaultQuery]);

  // Auto-run search on open if current track hasn't been searched yet
  useEffect(() => {
    if (open && activeTarget && !searchedOnce && !searching && defaultQuery) {
      setQuery((prev) => (prev.trim() ? prev : defaultQuery));
      void runSearch(defaultQuery, activeTarget.durationSecs);
    }
  }, [open, activeTarget, searchedOnce, searching, defaultQuery, runSearch]);

  // Close capsule popover on outside click / Escape
  useEffect(() => {
    if (!open || variant !== "capsule") return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, variant]);

  const handleApply = async (cand: LyricCandidateSummary) => {
    if (!activeTarget) return;
    const key = `${cand.provider}:${cand.identifier}`;
    setApplyingId(key);
    setErrorMsg(null);
    try {
      await fireflyApi.applyLyricCandidate(cand, activeTarget.sourceId);
      if (variant === "capsule") {
        setOpen(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingId(null);
    }
  };

  const handleResetAuto = async () => {
    if (!activeTarget) return;
    setErrorMsg(null);
    try {
      await fireflyApi.resetAutoLyrics(activeTarget.sourceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const nudgeOffset = (deltaMs: number) => {
    if (!activeTarget) return;
    const next = Math.max(-10000, Math.min(10000, activeTarget.trackOffsetMs + deltaMs));
    fireflyApi.setTrackLyricOffsetMs(next, activeTarget.sourceId).catch(() => {});
  };

  const resetOffset = () => {
    if (!activeTarget) return;
    fireflyApi.setTrackLyricOffsetMs(0, activeTarget.sourceId).catch(() => {});
  };

  const badge = statusMeta(
    activeTarget?.status,
    activeTarget?.provider,
    activeTarget?.hasLyrics,
  );
  const needsAttention =
    Boolean(activeTarget) &&
    (activeTarget?.status === "empty" || activeTarget?.status === "cross_version_fallback");

  const panelBody = (
    <div className="space-y-2.5">
      {/* Header & Current Match Status */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[11.5px] font-semibold text-[var(--canto-ink)]">
              当前歌词管理
            </span>
            {activeTarget && (
              <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9px] text-[var(--canto-ink-muted)]">
                {activeTarget.sourceLabel}
              </span>
            )}
          </div>
          {activeTarget ? (
            <div className="mt-0.5 truncate text-[10.5px] text-[var(--canto-ink-secondary)]">
              {activeTarget.title}
              {activeTarget.artist ? ` · ${activeTarget.artist}` : ""}
            </div>
          ) : (
            <div className="mt-0.5 text-[10.5px] text-[var(--canto-ink-muted)]">
              当前没有正在播放的音乐曲目
            </div>
          )}
        </div>
        {variant === "capsule" && (
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {activeTarget && (
        <>
          {/* Match Status Pill + Reset Auto */}
          <div
            className={`flex items-start justify-between gap-2 rounded-xl border px-2.5 py-2 text-[10.5px] ${
              badge.tone === "amber"
                ? "border-amber-400/40 bg-amber-500/12 text-amber-200"
                : badge.tone === "emerald"
                ? "border-emerald-400/35 bg-emerald-500/12 text-emerald-200"
                : badge.tone === "accent"
                ? "border-[var(--canto-accent)]/35 bg-[var(--canto-accent-soft)]/50 text-[var(--canto-ink)]"
                : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]/70 text-[var(--canto-ink-secondary)]"
            }`}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-medium">
                {activeTarget.status === "searching" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : activeTarget.manuallyLocked ? (
                  <Lock className="h-3 w-3" />
                ) : badge.tone === "amber" ? (
                  <AlertTriangle className="h-3 w-3" />
                ) : (
                  <Sparkles className="h-3 w-3 text-[var(--canto-accent)]" />
                )}
                <span>{badge.label}</span>
              </div>
              {badge.detail && (
                <p className="mt-0.5 text-[9.5px] leading-relaxed opacity-80">{badge.detail}</p>
              )}
            </div>
            {activeTarget.manuallyLocked && (
              <button
                type="button"
                onClick={handleResetAuto}
                className="shrink-0 rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-[9.5px] font-medium text-[var(--canto-ink)] transition-colors hover:bg-white/20"
              >
                恢复自动
              </button>
            )}
          </div>

          {/* Ephemeral Per-Track ±0.5s Offset Nudger */}
          <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)]/55 px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--canto-ink)]">
                <Clock className="h-3 w-3 text-[var(--canto-accent)]" />
                <span>本首临时对齐</span>
                <span className="text-[9px] font-normal text-[var(--canto-ink-muted)]">
                  切歌自动归零
                </span>
              </div>
              <span
                className={`canto-mono text-[10.5px] font-semibold ${
                  activeTarget.trackOffsetMs !== 0
                    ? "text-[var(--canto-accent)]"
                    : "text-[var(--canto-ink-secondary)]"
                }`}
              >
                {activeTarget.trackOffsetMs >= 0 ? "+" : ""}
                {(activeTarget.trackOffsetMs / 1000).toFixed(1)}s
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-5 gap-1">
              <button
                type="button"
                onClick={() => nudgeOffset(-1000)}
                className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)]/50 hover:text-[var(--canto-ink)]"
              >
                -1.0s
              </button>
              <button
                type="button"
                onClick={() => nudgeOffset(-500)}
                className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)]/50 hover:text-[var(--canto-ink)]"
              >
                -0.5s
              </button>
              <button
                type="button"
                onClick={resetOffset}
                disabled={activeTarget.trackOffsetMs === 0}
                title="归零本首偏移"
                className="flex items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)]/50 hover:text-[var(--canto-ink)] disabled:opacity-35"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => nudgeOffset(500)}
                className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)]/50 hover:text-[var(--canto-ink)]"
              >
                +0.5s
              </button>
              <button
                type="button"
                onClick={() => nudgeOffset(1000)}
                className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1 text-[10px] font-medium text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)]/50 hover:text-[var(--canto-ink)]"
              >
                +1.0s
              </button>
            </div>
          </div>

          {/* Manual Candidate Search Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query, activeTarget.durationSecs);
            }}
            className="flex items-center gap-1.5"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--canto-ink-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入歌名或歌手，跨平台换歌词…"
                className="w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] py-1.5 pl-8 pr-2.5 text-[11px] text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !query.trim()}
              className="flex h-[30px] shrink-0 items-center gap-1 rounded-xl bg-[var(--canto-accent)] px-3 text-[11px] font-semibold text-[var(--canto-text-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "搜词"}
            </button>
          </form>

          {errorMsg && (
            <div className="rounded-lg border border-rose-400/35 bg-rose-500/12 px-2.5 py-1.5 text-[10px] text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Candidate Results List */}
          <div className="max-h-[240px] space-y-1.5 overflow-y-auto pr-0.5">
            {searching && candidates.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-[11px] text-[var(--canto-ink-muted)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                正在并发检索 QQ / 网易云 / 酷狗 / 酷我 / LRCLIB…
              </div>
            ) : candidates.length === 0 ? (
              <div className="py-5 text-center text-[10.5px] text-[var(--canto-ink-muted)]">
                {searchedOnce
                  ? "未找到匹配的歌词候选，试试只搜纯歌名（去掉副标题或歌手）"
                  : "点「搜词」即可检索跨平台歌词版本"}
              </div>
            ) : (
              candidates.map((cand) => {
                const key = `${cand.provider}:${cand.identifier}`;
                const isApplying = applyingId === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={Boolean(applyingId)}
                    onClick={() => void handleApply(cand)}
                    className="group flex w-full flex-col gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)]/55 px-2.5 py-2 text-left transition-colors hover:border-[var(--canto-accent)]/55 hover:bg-[var(--canto-surface-hover)] disabled:opacity-55"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--canto-ink)]">
                        {cand.title}
                        {cand.artist && (
                          <span className="ml-1.5 text-[10px] font-normal text-[var(--canto-ink-muted)]">
                            {cand.artist}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {cand.duration_secs ? (
                          <span className="canto-mono text-[9.5px] text-[var(--canto-ink-muted)]">
                            {formatTime(cand.duration_secs)}
                          </span>
                        ) : null}
                        <span className="rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--canto-ink-secondary)]">
                          {providerLabel(cand.provider)}
                        </span>
                        {isApplying ? (
                          <Loader2 className="h-3 w-3 animate-spin text-[var(--canto-accent)]" />
                        ) : (
                          <Check className="h-3 w-3 text-[var(--canto-accent)] opacity-0 transition-opacity group-hover:opacity-100" />
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {cand.has_word_timings && (
                        <span className="rounded bg-amber-500/20 px-1 py-0.2 text-[8.5px] font-medium text-amber-200">
                          逐字
                        </span>
                      )}
                      {cand.has_translation && (
                        <span className="rounded bg-sky-500/20 px-1 py-0.2 text-[8.5px] font-medium text-sky-200">
                          翻译
                        </span>
                      )}
                      {cand.has_roma && (
                        <span className="rounded bg-violet-500/20 px-1 py-0.2 text-[8.5px] font-medium text-violet-200">
                          罗马音
                        </span>
                      )}
                      {cand.has_furigana && (
                        <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[8.5px] font-medium text-emerald-200">
                          注音
                        </span>
                      )}
                      {cand.preview_line && (
                        <span className="min-w-0 flex-1 truncate text-[9.5px] text-[var(--canto-ink-muted)]">
                          “{cand.preview_line}”
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );

  if (variant === "inline") {
    return (
      <div className="rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 p-3">
        {panelBody}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative flex items-center">
      <button
        type="button"
        disabled={!activeTarget}
        onClick={() => setOpen((v) => !v)}
        title={
          activeTarget
            ? `换歌词 / 本首微调（${badge.label}${shortcutHint ? ` · ${shortcutHint}` : ""}）`
            : `播放歌曲时可手动换歌词与微调偏移${shortcutHint ? `（${shortcutHint}）` : ""}`
        }
        className={`relative flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[10.5px] font-medium transition-colors disabled:opacity-30 ${
          open
            ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
            : needsAttention
            ? "bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
            : activeTarget?.manuallyLocked || (activeTarget?.trackOffsetMs ?? 0) !== 0
            ? "bg-[var(--canto-accent-soft)] text-[var(--canto-accent)] hover:bg-[var(--canto-surface-hover)]"
            : "text-[var(--canto-ink-secondary)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
        }`}
      >
        <Search className="h-3 w-3" />
        <span className="hidden md:inline">换词</span>
        {needsAttention && !open && (
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        )}
      </button>

      {open && (
        <div className="absolute bottom-full right-0 z-50 pb-3">
          <div className="canto-glass-sheet w-[360px] rounded-2xl border border-[var(--canto-hairline-strong)] p-3.5 shadow-[0_22px_54px_rgba(0,0,0,0.52)]">
            {panelBody}
          </div>
        </div>
      )}
    </div>
  );
};
