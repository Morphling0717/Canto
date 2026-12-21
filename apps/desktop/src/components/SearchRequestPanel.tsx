import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Disc3,
  Film,
  FolderInput,
  Layers,
  Loader2,
  Music2,
  Play,
  Rows3,
  Search,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { fireflyApi } from "../api/bridge";
import { launchCoverFlight, type RectSnapshot } from "../motion/FlightPortal";
import { useTrackPointerDrag } from "../motion/useTrackPointerDrag";
import { derivePosterGradient, deriveSpineAccentColor } from "../theme/stageTheme";
import { isShortcutRecording } from "../utils/shortcuts";
import {
  formatTime,
  providerBadge,
  type MediaInfo,
  type PlaybackMode,
  type StageSnapshot,
} from "../types";
import { CoverImage } from "./CoverImage";
import { AuditionPlatterDeck } from "./request/AuditionPlatterDeck";
import { ShortwaveSourceTuner } from "./request/ShortwaveSourceTuner";
import { TapeImporterSheet } from "./request/TapeImporterSheet";

const QUICK_INSPIRATIONS = [
  { label: "夜曲", hint: "华语经典", source: "all" },
  { label: "晴天", hint: "吉他弹唱", source: "all" },
  { label: "稻香", hint: "轻快暖场", source: "all" },
  { label: "打上花火", hint: "日系动画", source: "all" },
  { label: "周杰伦", hint: "全网聚合", source: "all" },
];

type CrateViewMode = "spines" | "crate";

function isPlaylistImportUri(raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  // Windows local folder path (e.g. D:\Music or C:/Music)
  if (/^[A-Za-z]:[\\/]/.test(s)) return true;
  const lower = s.toLowerCase();
  if (lower.includes("music.163.com") && (lower.includes("playlist") || lower.includes("discover/recommend/taste"))) {
    return true;
  }
  if (lower.includes("y.qq.com") && (lower.includes("/playlist/") || lower.includes("details.html"))) {
    return true;
  }
  if ((lower.includes("kugou.com") || lower.includes("kuwo.cn") || lower.includes("music.migu.cn")) && lower.includes("playlist")) {
    return true;
  }
  if (lower.includes("bilibili.com") && (lower.includes("favlist") || lower.includes("collectiondetail") || lower.includes("/lists/"))) {
    return true;
  }
  return false;
}

interface SearchRequestPanelProps {
  snapshot: StageSnapshot;
  focusSearchNonce?: number;
  onOpenPlaylists?: () => void;
  onNavigateStage?: () => void;
}

/**
 * 『02 点播 · 黑胶试听台与电台检索舱 (Audition Booth & Radio-Tuner Crate)』
 * - Idle State: Open full-bleed Listening Stage with centered Acoustic Search Beam + Braun Shortwave Tuner
 * - Smart Paste: Automatically detects playlist URLs / local paths right inside the Search Beam
 * - Active State: Search Beam lifts cleanly to top, unfolding the Asymmetrical Split Audition Booth:
 *   Left 56% Kinetic Record-Crate Flipper (Spine Index / 3D Overlapping Crate Stack + drag & keyboard DJ flow)
 *   Right 44% Live OKLab-tinted Vinyl Turntable / 16:9 BV Film-Frame & 3-Key Broadcast Launcher
 */
export const SearchRequestPanel: React.FC<SearchRequestPanelProps> = ({
  snapshot,
  focusSearchNonce = 0,
  onOpenPlaylists,
  onNavigateStage,
}) => {
  const [provider, setProvider] = useState("all");
  const [keyword, setKeyword] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<MediaInfo[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [crateMode, setCrateMode] = useState<CrateViewMode>("spines");
  const [error, setError] = useState<string | null>(null);

  // Archive target playlist (defaults to active idle playlist)
  const [archivePlaylistId, setArchivePlaylistId] = useState<string>(
    snapshot.active_playlist_id || snapshot.saved_playlists[0]?.id || "default",
  );

  // Magnetic Tape-Deck Importer state
  const [tapeOpen, setTapeOpen] = useState(false);
  const [playlistUri, setPlaylistUri] = useState("");
  const [targetPlaylistId, setTargetPlaylistId] = useState<string>("__new__");
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);

  // Transient action feedback banner on Right Platter
  const [lastActionNotice, setLastActionNotice] = useState<{
    kind: "play" | "queue" | "archive";
    text: string;
  } | null>(null);

  const searchSeqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const crateWheelLockRef = useRef(0);

  useEffect(() => {
    if (focusSearchNonce <= 0) return;
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 50);
    return () => window.clearTimeout(t);
  }, [focusSearchNonce]);

  useEffect(() => {
    if (
      targetPlaylistId !== "__new__" &&
      !snapshot.saved_playlists.some((p) => p.id === targetPlaylistId)
    ) {
      setTargetPlaylistId("__new__");
    }
  }, [snapshot.saved_playlists, targetPlaylistId]);

  useEffect(() => {
    if (!snapshot.saved_playlists.some((p) => p.id === archivePlaylistId)) {
      setArchivePlaylistId(
        snapshot.active_playlist_id || snapshot.saved_playlists[0]?.id || "default",
      );
    }
  }, [snapshot.saved_playlists, snapshot.active_playlist_id, archivePlaylistId]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const flashNotice = useCallback((kind: "play" | "queue" | "archive", text: string) => {
    setLastActionNotice({ kind, text });
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setLastActionNotice(null);
    }, 3200);
  }, []);

  const playlistDetected = useMemo(() => isPlaylistImportUri(keyword), [keyword]);

  const doImportUri = useCallback(
    async (rawUri: string, fromMainBeam = false) => {
      const uri = rawUri.trim();
      if (!uri) return;
      setImporting(true);
      setImportMsg(null);
      setError(null);
      try {
        const target = targetPlaylistId === "__new__" ? null : targetPlaylistId;
        const count = await fireflyApi.importPlaylistTo(target, uri);
        const msg = `已成功灌录归档 ${count} 首曲目至曲目册`;
        setImportMsg(msg);
        flashNotice("archive", msg);
        if (fromMainBeam) {
          setKeyword("");
        } else {
          setPlaylistUri("");
        }
      } catch (e) {
        const msg = `歌单灌录失败：${String(e)}`;
        setImportMsg(msg);
        if (fromMainBeam) setError(msg);
      } finally {
        setImporting(false);
      }
    },
    [targetPlaylistId, flashNotice],
  );

  const doSearch = useCallback(
    async (queryOverride?: string, providerOverride?: string) => {
      const q = (queryOverride ?? keyword).trim();
      const src = providerOverride ?? provider;
      if (!q) return;
      if (queryOverride !== undefined) setKeyword(queryOverride);
      if (providerOverride !== undefined) setProvider(providerOverride);

      if (queryOverride === undefined && isPlaylistImportUri(q)) {
        await doImportUri(q, true);
        return;
      }

      const seq = ++searchSeqRef.current;
      setHasSearched(true);
      setLoading(true);
      setError(null);
      try {
        const items = await fireflyApi.searchMedia(src, q, 1, 20);
        if (seq !== searchSeqRef.current) return;
        setResults(items);
        setSelectedIdx(0);
      } catch (e) {
        if (seq !== searchSeqRef.current) return;
        setError(String(e));
      } finally {
        if (seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [keyword, provider, doImportUri],
  );

  // Re-query automatically when tuning the shortwave dial in active results mode
  const handleTuneProvider = (nextProvider: string) => {
    setProvider(nextProvider);
    if (hasSearched && keyword.trim() && !isPlaylistImportUri(keyword)) {
      void doSearch(keyword, nextProvider);
    }
  };

  const safeIdx = Math.min(Math.max(0, selectedIdx), Math.max(0, results.length - 1));
  const selectedMedia = results[safeIdx] ?? null;

  const handleLaunchOnAir = useCallback(
    async (
      item: MediaInfo,
      mode: PlaybackMode,
      coverEl?: HTMLElement | null,
      fromRect?: RectSnapshot | null,
    ) => {
      if (item.cover.url && (coverEl || fromRect)) {
        launchCoverFlight({
          src: item.cover.url,
          title: item.title,
          fromElement: coverEl,
          fromRect,
          targetSelector: '[data-stage-flight-target="transport-cover"]',
          targetBorderRadius: "9999px",
        });
      }
      await fireflyApi.enqueueMedia(item, mode, true);
      flashNotice(
        "play",
        mode === "video_stage"
          ? `已推上 16:9 银幕：${item.title}`
          : `已推上主舞台播控：${item.title}`,
      );
    },
    [flashNotice],
  );

  const handleInsertQueue = useCallback(
    async (item: MediaInfo) => {
      const mode: PlaybackMode =
        item.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only";
      await fireflyApi.enqueueMedia(item, mode, false);
      flashNotice("queue", `已滑入待播匣：${item.title}`);
    },
    [snapshot.config.global_video_enabled, flashNotice],
  );

  const handleArchiveToFolio = useCallback(
    async (item: MediaInfo) => {
      const targetId = archivePlaylistId || snapshot.active_playlist_id;
      const targetName =
        snapshot.saved_playlists.find((p) => p.id === targetId)?.name || "当前歌单";
      await fireflyApi.addMediaToPlaylist(targetId, item);
      flashNotice("archive", `已归档「${item.title}」→ ${targetName}`);
    },
    [archivePlaylistId, snapshot.active_playlist_id, snapshot.saved_playlists, flashNotice],
  );

  const {
    activeDrag: activeRequestDrag,
    startPointerDrag: startRequestPointerDrag,
    ghostPortal: requestDragGhost,
  } = useTrackPointerDrag<MediaInfo>({
    serverPort: snapshot.config.server_port,
    dropSelector: "[data-platter-drop-zone]",
    idleHint: "拖至右侧唱盘插播 / 待播匣 / 收藏",
    getTargetId: (el) => el.getAttribute("data-platter-drop-zone"),
    resolveTargetLabel: (zone) => {
      if (zone === "play") return "⚡ 松手推上主舞台播控";
      if (zone === "queue") return "+ 松手滑入待播匣";
      if (zone === "archive") {
        const targetId = archivePlaylistId || snapshot.active_playlist_id;
        const targetName =
          snapshot.saved_playlists.find((p) => p.id === targetId)?.name || "当前歌单";
        return `★ 收藏至「${targetName}」`;
      }
      return null;
    },
    onDrop: (zone, item, dropRect) => {
      if (zone === "play") {
        const mode: PlaybackMode =
          item.media_kind === "video" && snapshot.config.global_video_enabled
            ? "video_stage"
            : "audio_only";
        void handleLaunchOnAir(item, mode, null, dropRect);
      } else if (zone === "queue") {
        void handleInsertQueue(item);
      } else if (zone === "archive") {
        void handleArchiveToFolio(item);
      }
    },
  });

  // Keep selected row visible in spine list
  useEffect(() => {
    if (crateMode !== "spines") return;
    const row = rowRefs.current[safeIdx];
    row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [safeIdx, crateMode]);

  // DJ Keyboard Flow: ArrowUp/Down flip crate, Shift+Enter play, Q queue, S archive, / refocus beam
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isShortcutRecording()) return;
      if (tapeOpen || document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const inInput = tag === "input" || tag === "textarea" || tag === "select";

      if (e.key === "/" && !inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }

      if (results.length === 0) return;

      if (e.key === "ArrowDown" && !e.altKey && !e.ctrlKey) {
        if (inInput && target !== inputRef.current) return;
        e.preventDefault();
        setSelectedIdx((cur) => Math.min(results.length - 1, cur + 1));
      } else if (e.key === "ArrowUp" && !e.altKey && !e.ctrlKey) {
        if (inInput && target !== inputRef.current) return;
        e.preventDefault();
        setSelectedIdx((cur) => Math.max(0, cur - 1));
      } else if (e.key === "Enter" && e.shiftKey && selectedMedia) {
        e.preventDefault();
        const mode: PlaybackMode =
          selectedMedia.media_kind === "video" && snapshot.config.global_video_enabled
            ? "video_stage"
            : "audio_only";
        void handleLaunchOnAir(selectedMedia, mode);
      } else if (!inInput && !e.ctrlKey && !e.metaKey && !e.altKey && selectedMedia) {
        if (e.code === "KeyQ") {
          e.preventDefault();
          void handleInsertQueue(selectedMedia);
        } else if (e.code === "KeyS") {
          e.preventDefault();
          void handleArchiveToFolio(selectedMedia);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    tapeOpen,
    results.length,
    selectedMedia,
    snapshot.config.global_video_enabled,
    handleLaunchOnAir,
    handleInsertQueue,
    handleArchiveToFolio,
  ]);

  const handleCrateWheel = (e: React.WheelEvent) => {
    if (crateMode !== "crate" || results.length <= 1) return;
    const now = performance.now();
    if (now - crateWheelLockRef.current < 95) return;
    if (Math.abs(e.deltaY) < 8) return;
    crateWheelLockRef.current = now;
    setSelectedIdx((cur) =>
      Math.min(results.length - 1, Math.max(0, cur + (e.deltaY > 0 ? 1 : -1))),
    );
  };

  const inActiveBooth = hasSearched || results.length > 0;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden pl-[64px] pr-5 pt-11 pb-[86px] sm:pl-[74px] sm:pr-7">
      {!inActiveBooth ? (
        /* ============================================================================
           STATE 1: OPEN ATMOSPHERIC IDLE LISTENING STAGE (ZERO BULKY FORM BOXES)
           ============================================================================ */
        <div className="relative mx-auto flex h-full w-full max-w-[960px] flex-col items-center justify-center">
          {/* Top-Left Subtle Eyebrow */}
          <div className="canto-mono mb-4 flex items-center gap-2.5 text-[10px] tracking-[0.26em] text-[var(--canto-ink-muted)]">
            <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
            <span>02 // AUDITION BOOTH &amp; SHORTWAVE CRATE</span>
            <span className="opacity-35">·</span>
            <span>待播 {String(snapshot.queue.length).padStart(2, "0")}</span>
          </div>

          {/* Monumental Editorial Prompt */}
          <h1 className="canto-serif text-center text-3xl font-semibold tracking-tight text-[var(--canto-ink)] sm:text-[40px] sm:leading-[1.2]">
            今夜想挑哪张唱片，或贴入一段 BV 胶片？
          </h1>
          <p className="mt-2.5 text-center text-xs text-[var(--canto-ink-secondary)]">
            输入歌名、歌手、BV号，或直接粘贴任意平台歌单链接——搜索光束将自动识别并一键灌录
          </p>

          {/* Giant Floating Acoustic Search Beam */}
          <div className="mt-7 w-full">
            <div className="canto-glass-sheet flex h-[62px] items-center gap-3 rounded-2xl px-3 pl-5 transition-all focus-within:border-[var(--canto-accent)]">
              {playlistDetected ? (
                <FolderInput className="h-5 w-5 shrink-0 text-[var(--canto-accent)]" />
              ) : (
                <Search className="h-5 w-5 shrink-0 text-[var(--canto-accent)]" />
              )}
              <input
                ref={inputRef}
                autoFocus
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void doSearch()}
                placeholder="搜歌名 / 歌手 / BV1xxxxxxxxx / 粘贴歌单或本地文件夹路径..."
                className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none"
              />
              {keyword && (
                <button
                  type="button"
                  onClick={() => {
                    setKeyword("");
                    inputRef.current?.focus();
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void doSearch()}
                disabled={loading || importing || !keyword.trim()}
                className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-[var(--canto-cta-bg)] px-6 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-40"
              >
                {loading || importing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : playlistDetected ? (
                  <FolderInput className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>{playlistDetected ? "识别为歌单 · 一键灌录" : "调谐检索"}</span>
              </button>
            </div>

            {/* Smart Inline Target Folio Picker when a Playlist URI is Pasted */}
            {playlistDetected && (
              <div className="animate-toast-in mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] px-4 py-2 text-xs text-[var(--canto-ink)]">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Disc3 className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                  已智能识别为歌单 / 本地目录链接，按下回车将直接导入归档：
                </span>
                <select
                  value={targetPlaylistId}
                  onChange={(e) => setTargetPlaylistId(e.target.value)}
                  className="h-7 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 text-[11px] text-[var(--canto-ink)] outline-none"
                >
                  <option value="__new__">自动新建独立歌单</option>
                  {snapshot.saved_playlists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      合并到：{pl.name} ({pl.items.length})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {error && (
              <div className="mt-3 rounded-xl border-l-2 border-[var(--canto-on-air)] bg-[var(--canto-glass)] px-4 py-2 text-xs text-[var(--canto-on-air)]">
                {error}
              </div>
            )}
            {importMsg && !error && (
              <div className="mt-3 rounded-xl border-l-2 border-emerald-500 bg-[var(--canto-glass)] px-4 py-2 text-xs text-[var(--canto-ink)]">
                {importMsg}
              </div>
            )}
          </div>

          {/* Braun Shortwave 10-Band Frequency Tuner */}
          <div className="mt-5 w-full">
            <ShortwaveSourceTuner value={provider} onChange={setProvider} />
          </div>

          {/* Floating Vinyl Inspiration Chips + Discreet Magnetic Tape-Loader Trigger */}
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
            {QUICK_INSPIRATIONS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => void doSearch(chip.label, chip.source)}
                className="canto-capsule group inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs text-[var(--canto-ink-secondary)] transition-all hover:-translate-y-0.5 hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              >
                <Disc3 className="h-3.5 w-3.5 text-[var(--canto-accent)] transition-transform duration-300 group-hover:rotate-90" />
                <span className="font-medium text-[var(--canto-ink)]">{chip.label}</span>
                <span className="text-[10px] opacity-55">{chip.hint}</span>
              </button>
            ))}

            <span className="mx-1 hidden h-4 w-[1px] bg-[var(--canto-hairline-strong)] sm:inline-block" />

            <button
              type="button"
              onClick={() => setTapeOpen(true)}
              className="canto-capsule inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[var(--canto-ink)] transition-all hover:-translate-y-0.5 hover:border-[var(--canto-accent)]"
            >
              <FolderInput className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
              <span>磁带直通灌录歌单</span>
            </button>

            {onOpenPlaylists && (
              <button
                type="button"
                onClick={onOpenPlaylists}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--canto-hairline)] px-3 py-1.5 text-xs text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
              >
                <span>03 曲目册</span>
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      ) : (
        /* ============================================================================
           STATE 2: LIFTED BEAM + ASYMMETRICAL SPLIT AUDITION BOOTH
           ============================================================================ */
        <div className="mx-auto flex h-full w-full max-w-[1420px] flex-col gap-3.5">
          {/* Top Compact Lifted Search Beam & Shortwave Tuner */}
          <div className="shrink-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setHasSearched(false);
                  setResults([]);
                  setError(null);
                }}
                title="清空并返回待机试听台"
                className="canto-capsule inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs text-[var(--canto-ink-secondary)] transition-colors hover:text-[var(--canto-ink)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">试听台</span>
              </button>

              <div className="canto-glass-sheet flex h-10 min-w-[220px] flex-1 items-center gap-2 rounded-xl px-3 focus-within:border-[var(--canto-accent)]">
                {playlistDetected ? (
                  <FolderInput className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                ) : (
                  <Search className="h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
                )}
                <input
                  ref={inputRef}
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void doSearch()}
                  placeholder="继续搜歌、粘贴 BV 号或歌单链接 (/ 快捷聚焦)..."
                  className="h-full min-w-0 flex-1 bg-transparent text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none sm:text-sm"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyword("");
                      inputRef.current?.focus();
                    }}
                    className="rounded-full p-1 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void doSearch()}
                  disabled={loading || importing || !keyword.trim()}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[var(--canto-cta-bg)] px-3 text-[11px] font-semibold text-[var(--canto-cta-ink)] disabled:opacity-45"
                >
                  {loading || importing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : null}
                  <span>{playlistDetected ? "一键灌录" : "检索"}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setTapeOpen(true)}
                title="磁带直通灌录歌单"
                className="canto-capsule inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
              >
                <FolderInput className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span className="hidden md:inline">灌录歌单</span>
              </button>

              {onOpenPlaylists && (
                <button
                  type="button"
                  onClick={onOpenPlaylists}
                  className="canto-capsule inline-flex h-10 shrink-0 items-center gap-1 rounded-xl px-3 text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                >
                  <span className="hidden lg:inline">曲目册</span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                </button>
              )}
            </div>

            <ShortwaveSourceTuner value={provider} onChange={handleTuneProvider} compact />

            {error && (
              <div className="rounded-xl border-l-2 border-[var(--canto-on-air)] bg-[var(--canto-glass)] px-3.5 py-2 text-xs text-[var(--canto-on-air)]">
                {error}
              </div>
            )}
          </div>

          {/* Asymmetrical Split Audition Theater: Left Kinetic Crate Flipper + Right Live Audition Platter */}
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
            {/* LEFT WING (~56%): KINETIC RECORD-CRATE FLIPPER */}
            <section className="canto-glass-sheet flex min-h-0 flex-col overflow-hidden rounded-2xl p-4 lg:col-span-7">
              {/* Crate Header + Spine/Stack View Switcher */}
              <div className="mb-3 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--canto-hairline)] pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="canto-mono text-[10px] font-semibold tracking-[0.2em] text-[var(--canto-ink-muted)]">
                    CATALOG CRATE
                  </span>
                  <span className="canto-mono rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-secondary)]">
                    {loading ? "TUNING..." : `${String(results.length).padStart(2, "0")} 枚唱片`}
                  </span>
                </div>

                {/* Live Left-Wing Mode Switcher: Clean Spine Index vs 3D Overlapping Crate Stack */}
                <div className="inline-flex items-center rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setCrateMode("spines")}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-all ${
                      crateMode === "spines"
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    <Rows3 className="h-3 w-3" /> 条匣
                  </button>
                  <button
                    type="button"
                    onClick={() => setCrateMode("crate")}
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-all ${
                      crateMode === "crate"
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)]"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    <Layers className="h-3 w-3" /> 叠翻匣
                  </button>
                </div>
              </div>

              {/* Crate Body */}
              {loading && results.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 text-xs text-[var(--canto-ink-muted)]">
                  <Loader2 className="h-6 w-6 animate-spin text-[var(--canto-accent)]" />
                  <span className="canto-mono tracking-[0.16em]">TUNING BROADCAST CHANNELS...</span>
                </div>
              ) : results.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-xs text-[var(--canto-ink-muted)]">
                  <Music2 className="h-8 w-8 opacity-40" />
                  <span>当前频道未检索到匹配唱片，可拨动上方短波调谐尺切换音源再试</span>
                </div>
              ) : crateMode === "spines" ? (
                /* MODE A: ULTRA-CLEAN KINETIC RECORD-SPINE LIST (ZERO REPETITIVE 4-BUTTON CLUTTER) */
                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {results.map((item, idx) => {
                    const key = `${item.meta.provider}-${item.meta.identifier}-${idx}`;
                    const active = idx === safeIdx;
                    const badge = providerBadge(item.meta.provider);
                    const isVideo = item.media_kind === "video";
                    const spineColor = deriveSpineAccentColor(`${item.title}-${item.artist}-${idx}`);

                    return (
                      <div
                        key={key}
                        ref={(el) => {
                          rowRefs.current[idx] = el;
                        }}
                        onPointerDown={(e) => {
                          setSelectedIdx(idx);
                          startRequestPointerDrag(e, item, item);
                        }}
                        onMouseEnter={() => {
                          if (!activeRequestDrag) setSelectedIdx(idx);
                        }}
                        onClick={() => setSelectedIdx(idx)}
                        onDoubleClick={(e) => {
                          const coverEl = e.currentTarget.querySelector<HTMLElement>(
                            "[data-crate-cover]",
                          );
                          const mode: PlaybackMode =
                            isVideo && snapshot.config.global_video_enabled
                              ? "video_stage"
                              : "audio_only";
                          void handleLaunchOnAir(item, mode, coverEl);
                        }}
                        className={`group relative flex cursor-pointer items-center gap-3 overflow-hidden rounded-xl border px-3 py-2 pl-4 transition-all duration-200 select-none ${
                          active
                            ? "translate-x-1 border-[var(--canto-accent)]/65 bg-[var(--canto-accent-soft)] shadow-sm"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)]"
                        }`}
                      >
                        {/* Spine Color Edge */}
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: active ? "var(--canto-accent)" : spineColor }}
                          className={`absolute bottom-1.5 left-1 top-1.5 w-[3px] rounded-full transition-opacity ${
                            active ? "opacity-100" : "opacity-65"
                          }`}
                        />

                        {/* Index + Micro LED */}
                        <div className="flex w-7 shrink-0 flex-col items-center justify-center gap-0.5">
                          <span
                            className={`canto-mono text-[11px] font-semibold ${
                              active
                                ? "text-[var(--canto-accent)]"
                                : "text-[var(--canto-ink-muted)]"
                            }`}
                          >
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          {active && <span className="canto-led-active h-1 w-1 rounded-full" />}
                        </div>

                        {/* Crisp Square Album Sleeve */}
                        <div
                          data-crate-cover
                          className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-[var(--canto-hairline-strong)] shadow-sm"
                          style={{ background: derivePosterGradient(item.title + idx) }}
                        >
                          <CoverImage
                            src={item.cover.url}
                            alt={item.title}
                            serverPort={snapshot.config.server_port}
                            className="h-full w-full object-cover"
                            fallback={
                              <div className="flex h-full w-full items-center justify-center text-white/60">
                                {isVideo ? (
                                  <Film className="h-4 w-4" />
                                ) : (
                                  <Music2 className="h-4 w-4" />
                                )}
                              </div>
                            }
                          />
                        </div>

                        {/* Clean Single-Focus Track Meta */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isVideo && (
                              <Film className="h-3.5 w-3.5 shrink-0 text-[var(--canto-accent)]" />
                            )}
                            <span className="truncate text-[13px] font-semibold text-[var(--canto-ink)]">
                              {item.title}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--canto-ink-secondary)]">
                            <span className="truncate">{item.artist || "未知歌手"}</span>
                            <span
                              className={`canto-mono shrink-0 rounded border px-1 py-0 text-[9px] ${badge.color}`}
                            >
                              {badge.label}
                            </span>
                          </div>
                        </div>

                        {/* Right Edge: Duration + Single Quick-Fire Lightning Trigger on Active Row */}
                        <div className="flex shrink-0 items-center gap-2">
                          {item.duration_secs ? (
                            <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                              {formatTime(item.duration_secs)}
                            </span>
                          ) : null}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const coverEl = e.currentTarget
                                .closest(".group")
                                ?.querySelector<HTMLElement>("[data-crate-cover]");
                              const mode: PlaybackMode =
                                isVideo && snapshot.config.global_video_enabled
                                  ? "video_stage"
                                  : "audio_only";
                              void handleLaunchOnAir(item, mode, coverEl);
                            }}
                            title="闪电插播（双击整行亦可）"
                            className={`flex h-7 w-7 items-center justify-center rounded-full transition-all ${
                              active
                                ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)] opacity-100 shadow hover:scale-110"
                                : "pointer-events-none opacity-0"
                            }`}
                          >
                            <Zap className="h-3.5 w-3.5 fill-current" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* MODE B: TRUE 3D RECORD-SHOP UPRIGHT VINYL BIN FLIPPER (`叠翻匣`) */
                <div
                  onWheel={handleCrateWheel}
                  className="relative flex min-h-0 flex-1 flex-col items-center justify-between overflow-hidden py-2 select-none"
                >
                  <div className="canto-mono text-[10px] tracking-[0.16em] text-[var(--canto-ink-muted)]">
                    滚轮或 ↑ ↓ 如唱片店立匣逐张向后翻阅 · 拖拽直投右侧唱盘
                  </div>

                  {/* True 3D Upright Vinyl-Shop Crate Stack (Upcoming sleeves stand upward behind front sleeve; flipped sleeves fold forward) */}
                  <div
                    className="relative my-1 flex w-full flex-1 items-center justify-center pt-16"
                    style={{ perspective: "1200px" }}
                  >
                    {results.map((item, idx) => {
                      const offset = idx - safeIdx;
                      if (offset < -1 || offset > 4) return null;
                      const isFront = offset === 0;
                      const isFlippedPast = offset < 0;
                      const translateY = isFlippedPast ? 116 : -offset * 34;
                      const translateZ = isFlippedPast ? 42 : -offset * 68;
                      const rotateX = isFlippedPast ? -62 : isFront ? 0 : -8;
                      const scale = isFront
                        ? 1
                        : isFlippedPast
                        ? 0.94
                        : Math.max(0.78, 1 - offset * 0.055);
                      const opacity = isFront
                        ? 1
                        : isFlippedPast
                        ? 0.16
                        : Math.max(0.38, 1 - offset * 0.16);
                      const zIndex = isFlippedPast ? 40 : 30 - offset * 5;
                      const badge = providerBadge(item.meta.provider);

                      return (
                        <div
                          key={`${item.meta.provider}-${item.meta.identifier}-${idx}`}
                          onPointerDown={(e) => {
                            if (!isFront) return;
                            setSelectedIdx(idx);
                            startRequestPointerDrag(e, item, item);
                          }}
                          onClick={() => setSelectedIdx(idx)}
                          onDoubleClick={() => {
                            const mode: PlaybackMode =
                              item.media_kind === "video" && snapshot.config.global_video_enabled
                                ? "video_stage"
                                : "audio_only";
                            void handleLaunchOnAir(item, mode);
                          }}
                          style={{
                            transform: `translate3d(0, ${translateY}px, ${translateZ}px) rotateX(${rotateX}deg) scale(${scale})`,
                            transformOrigin: isFlippedPast ? "bottom center" : "center center",
                            opacity,
                            zIndex,
                            pointerEvents: isFlippedPast ? "none" : "auto",
                            transition:
                              "transform 380ms cubic-bezier(0.22, 1, 0.36, 1), opacity 280ms ease",
                          }}
                          className={`group absolute flex w-[254px] cursor-pointer flex-col overflow-hidden rounded-2xl border shadow-[0_26px_64px_rgba(0,0,0,0.48)] sm:w-[276px] ${
                            isFront
                              ? "border-[var(--canto-accent)] bg-[var(--canto-bg-elevated)]"
                              : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)]"
                          }`}
                        >
                          {/* Top Crate Catalog Index Tab (Visible on every sleeve stacked behind!) */}
                          <div className="flex h-7 items-center justify-between border-b border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="canto-mono text-[10px] font-bold text-[var(--canto-accent)]">
                                #{String(idx + 1).padStart(2, "0")}
                              </span>
                              <span className="max-w-[140px] truncate text-[10px] font-medium text-[var(--canto-ink-secondary)]">
                                {item.title}
                              </span>
                            </div>
                            <span
                              className={`canto-mono shrink-0 rounded border px-1 py-0 text-[8px] ${badge.color}`}
                            >
                              {badge.label}
                            </span>
                          </div>

                          {/* Upright Full-Bleed Square Album Jacket */}
                          <div
                            className="relative aspect-square w-full overflow-hidden"
                            style={{ background: derivePosterGradient(item.title + idx) }}
                          >
                            <CoverImage
                              src={item.cover.url}
                              alt={item.title}
                              serverPort={snapshot.config.server_port}
                              className="h-full w-full object-cover"
                              fallback={
                                <div className="flex h-full w-full items-center justify-center text-white/60">
                                  <Music2 className="h-12 w-12" />
                                </div>
                              }
                            />
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/85 via-black/45 to-transparent"
                            />
                            <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3.5 text-white">
                              <div className="min-w-0">
                                <div className="canto-serif truncate text-sm font-semibold">
                                  {item.title}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/75">
                                  <span className="truncate">{item.artist || "未知歌手"}</span>
                                  {item.duration_secs ? (
                                    <span className="canto-mono text-[10px] opacity-80">
                                      · {formatTime(item.duration_secs)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              {isFront && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const mode: PlaybackMode =
                                      item.media_kind === "video" &&
                                      snapshot.config.global_video_enabled
                                        ? "video_stage"
                                        : "audio_only";
                                    void handleLaunchOnAir(item, mode);
                                  }}
                                  title="立即插播"
                                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-black shadow-lg transition-transform hover:scale-110"
                                >
                                  <Play className="ml-0.5 h-4 w-4 fill-current" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Crate Stepper Controls */}
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={safeIdx <= 0}
                      onClick={() => setSelectedIdx((c) => Math.max(0, c - 1))}
                      className="canto-capsule flex h-8 w-8 items-center justify-center rounded-full text-[var(--canto-ink)] disabled:opacity-30"
                    >
                      <ChevronUp className="h-4 w-4" />
                    </button>
                    <span className="canto-mono text-[11px] text-[var(--canto-ink-secondary)]">
                      {String(safeIdx + 1).padStart(2, "0")} /{" "}
                      {String(results.length).padStart(2, "0")}
                    </span>
                    <button
                      type="button"
                      disabled={safeIdx >= results.length - 1}
                      onClick={() => setSelectedIdx((c) => Math.min(results.length - 1, c + 1))}
                      className="canto-capsule flex h-8 w-8 items-center justify-center rounded-full text-[var(--canto-ink)] disabled:opacity-30"
                    >
                      <ChevronDown className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* RIGHT WING (~44%): LIVE OKLAB AUDITION PLATTER & 3-KEY BROADCAST LAUNCHER */}
            <aside className="min-h-0 lg:col-span-5">
              <AuditionPlatterDeck
                media={selectedMedia}
                index={safeIdx}
                total={results.length}
                serverPort={snapshot.config.server_port}
                queueLength={snapshot.queue.length}
                globalVideoEnabled={snapshot.config.global_video_enabled}
                playlists={snapshot.saved_playlists}
                archivePlaylistId={archivePlaylistId}
                onChangeArchivePlaylistId={setArchivePlaylistId}
                draggingMedia={activeRequestDrag?.payload ?? null}
                hoverDropZone={
                  (activeRequestDrag?.hoverTargetId as "play" | "queue" | "archive" | null) ?? null
                }
                lastActionNotice={lastActionNotice}
                onLaunchOnAir={handleLaunchOnAir}
                onInsertQueue={handleInsertQueue}
                onArchiveToFolio={handleArchiveToFolio}
                onNavigateStage={onNavigateStage}
              />
            </aside>
          </div>
        </div>
      )}

      {/* Expandable Magnetic Tape-Deck Importer Sheet */}
      <TapeImporterSheet
        open={tapeOpen}
        uri={playlistUri}
        targetPlaylistId={targetPlaylistId}
        playlists={snapshot.saved_playlists}
        importing={importing}
        importMsg={importMsg}
        onChangeUri={setPlaylistUri}
        onChangeTarget={setTargetPlaylistId}
        onImport={() => void doImportUri(playlistUri, false)}
        onClose={() => setTapeOpen(false)}
        onOpenPlaylists={onOpenPlaylists}
      />

      {requestDragGhost}
    </div>
  );
};
