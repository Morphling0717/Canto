import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  Disc3,
  Film,
  FolderInput,
  Loader2,
  Music,
  Plus,
  Search,
  Sparkles,
  Volume2,
  X,
  Zap,
} from "lucide-react";
import type { MediaInfo, PlaybackMode, StageSnapshot } from "../../types";
import { formatTime, providerBadge } from "../../types";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";
import { hapticCommit, hapticTick } from "../../remote/remotePhysics";
import { RemoteShortwaveDial } from "./RemoteShortwaveDial";

interface RemoteSearchTabProps {
  snapshot: StageSnapshot;
  ecoMode: boolean;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  refreshSnapshot: (force?: boolean) => Promise<void>;
  onLaunchFlight: (
    originEl: HTMLElement | null,
    coverUrl: string | null,
    title: string,
    kind: "queue" | "play",
  ) => void;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

const QUICK_INSPIRATIONS = ["夜曲", "晴天", "稻香", "打上花火", "周杰伦"];

function detectPlaylistPlatformLabel(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("music.163.com") && (s.includes("playlist") || s.includes("discover/recommend/taste"))) {
    return "网易云歌单";
  }
  if (s.includes("y.qq.com") && (s.includes("/playlist/") || s.includes("details.html"))) {
    return "QQ 音乐歌单";
  }
  if (s.includes("kugou.com") && s.includes("playlist")) return "酷狗歌单";
  if (s.includes("kuwo.cn") && s.includes("playlist")) return "酷我歌单";
  if (s.includes("music.migu.cn") && s.includes("playlist")) return "咪咕歌单";
  if (s.includes("bilibili.com") && (s.includes("favlist") || s.includes("collectiondetail") || s.includes("/lists/"))) {
    return "B 站收藏夹/合集";
  }
  return null;
}

function isPlaylistImportUri(raw: string): boolean {
  return detectPlaylistPlatformLabel(raw) !== null;
}

export const RemoteSearchTab: React.FC<RemoteSearchTabProps> = React.memo(({
  snapshot,
  ecoMode,
  remoteFetch,
  onLaunchFlight,
  onToast,
}) => {
  const [provider, setProvider] = useState<string>("all");
  const [query, setQuery] = useState<string>("");
  const [results, setResults] = useState<MediaInfo[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  const [archiveTargetId, setArchiveTargetId] = useState<string>(
    snapshot.active_playlist_id || snapshot.saved_playlists[0]?.id || "default",
  );
  const [importerOpen, setImporterOpen] = useState(false);
  const [importUri, setImportUri] = useState("");
  const [importTargetId, setImportTargetId] = useState<string>("__new__");
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!snapshot.saved_playlists.some((p) => p.id === archiveTargetId)) {
      setArchiveTargetId(snapshot.active_playlist_id || snapshot.saved_playlists[0]?.id || "default");
    }
    if (importTargetId !== "__new__" && !snapshot.saved_playlists.some((p) => p.id === importTargetId)) {
      setImportTargetId("__new__");
    }
  }, [snapshot.saved_playlists, snapshot.active_playlist_id, archiveTargetId, importTargetId]);

  const detectedPlatformLabel = useMemo(() => detectPlaylistPlatformLabel(query), [query]);
  const playlistLinkDetected = detectedPlatformLabel !== null;

  const doImportPlaylist = async (uriRaw: string, clearMainQuery: boolean) => {
    const uri = uriRaw.trim();
    if (!uri) return;
    setImporting(true);
    setErrorMsg(null);
    try {
      const res = await remoteFetch<{ count?: number }>("/api/playlists/import", {
        method: "POST",
        body: JSON.stringify({
          playlist_id: importTargetId === "__new__" ? null : importTargetId,
          uri,
        }),
      });
      const count = res?.count ?? 0;
      onToast("success", `已灌录归档 ${count} 首曲目至曲目册`);
      if (clearMainQuery) {
        setQuery("");
      } else {
        setImportUri("");
        setImporterOpen(false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onToast("error", "歌单灌录失败", msg);
    } finally {
      setImporting(false);
    }
  };

  const runSearch = async (
    e?: React.FormEvent,
    overrideProvider?: string,
    overrideQuery?: string,
  ) => {
    e?.preventDefault();
    const q = (overrideQuery ?? query).trim();
    if (!q) return;
    if (overrideQuery !== undefined) setQuery(overrideQuery);
    if (overrideQuery === undefined && isPlaylistImportUri(q)) {
      await doImportPlaylist(q, true);
      return;
    }

    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    const mySeq = ++searchSeqRef.current;

    const activeProvider = overrideProvider ?? provider;
    setSearching(true);
    setErrorMsg(null);
    setSearchedOnce(true);
    try {
      const data = await remoteFetch<{ items: MediaInfo[] }>(
        `/api/search?provider=${encodeURIComponent(activeProvider)}&q=${encodeURIComponent(q)}&page=1&size=20`,
        { signal: ctrl.signal },
      );
      if (mySeq !== searchSeqRef.current) return;
      setResults(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      if (ctrl.signal.aborted || mySeq !== searchSeqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setResults([]);
    } finally {
      if (mySeq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  };

  const enqueueItem = async (
    media: MediaInfo,
    playNow: boolean,
    explicitMode?: PlaybackMode,
    originEl?: HTMLElement | null,
  ) => {
    const key = `${media.meta.provider}:${media.meta.identifier}:${playNow ? "now" : "q"}:${explicitMode ?? "auto"}`;
    setBusyKey(key);
    hapticCommit();
    onLaunchFlight(
      originEl ?? null,
      resolveRemoteCoverUrl(media.cover.url, 200) || null,
      media.title,
      playNow ? "play" : "queue",
    );
    try {
      const mode: PlaybackMode =
        explicitMode ??
        (media.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only");
      await remoteFetch("/api/queue/enqueue", {
        method: "POST",
        body: JSON.stringify({
          media,
          mode,
          play_now: playNow,
        }),
      });
      onToast(
        "success",
        playNow
          ? mode === "video_stage"
            ? "已推送视频银幕"
            : "已闪电插播"
          : "已加入待播队列",
        `${media.title}${media.artist ? ` — ${media.artist}` : ""}`,
      );
    } catch (err) {
      onToast("error", "点歌失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const archiveItem = async (media: MediaInfo) => {
    const key = `arch:${media.meta.provider}:${media.meta.identifier}`;
    setBusyKey(key);
    try {
      await remoteFetch("/api/playlists/add_media", {
        method: "POST",
        body: JSON.stringify({
          playlist_id: archiveTargetId,
          media,
        }),
      });
      const targetName =
        snapshot.saved_playlists.find((p) => p.id === archiveTargetId)?.name || "曲目册";
      onToast("success", `已收藏至「${targetName}」`, media.title);
    } catch (err) {
      onToast("error", "收藏失败", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
      {/* Search / Smart-Paste Input Form */}
      <form onSubmit={(e) => void runSearch(e)} className="flex items-center gap-2">
        <div className="relative flex flex-1 items-center">
          <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--canto-ink-muted)]" />
          <input
            type="text"
            enterKeyHint="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜歌名、歌手、BV号，或粘贴歌单链接..."
            className="h-11 w-full rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] pl-10 pr-10 text-[16px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清除搜索词"
              className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-full text-[var(--canto-ink-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={searching || importing || !query.trim()}
          className="flex h-11 shrink-0 items-center justify-center gap-1 rounded-2xl bg-[var(--canto-accent)] px-4 text-[13px] font-semibold text-[var(--canto-text-on-accent)] transition active:scale-95 disabled:opacity-45"
        >
          {searching || importing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : playlistLinkDetected ? (
            <>
              <Disc3 className={`h-4 w-4 ${ecoMode ? "" : "canto-turntable-spin"}`} />
              <span>灌录</span>
            </>
          ) : (
            "检索"
          )}
        </button>
      </form>

      {/* Detected Playlist Link Tape-Reel Radar Bar */}
      {playlistLinkDetected && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/12 px-3 py-2 text-[11px] backdrop-blur-md">
          <div className="flex shrink-0 items-center gap-1.5 font-semibold text-[var(--canto-accent)]">
            <span className="inline-flex items-center gap-0.5">
              <Disc3 className={`h-3.5 w-3.5 ${ecoMode ? "" : "canto-turntable-spin"}`} />
              <Disc3 className={`h-3.5 w-3.5 ${ecoMode ? "" : "canto-turntable-spin"}`} />
            </span>
            <span>{detectedPlatformLabel}</span>
          </div>
          <select
            value={importTargetId}
            onChange={(e) => setImportTargetId(e.target.value)}
            className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-2 text-[16px] text-[var(--canto-ink-primary)] outline-none"
          >
            <option value="__new__">+ 自动新建盒匣</option>
            {snapshot.saved_playlists.map((pl) => (
              <option key={pl.id} value={pl.id}>
                导入到：{pl.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Pocket Shortwave Radio Frequency Dial (10 Channels) */}
      <RemoteShortwaveDial
        value={provider}
        ecoMode={ecoMode}
        onChange={(nextId) => {
          setProvider(nextId);
          if (query.trim() && searchedOnce && !isPlaylistImportUri(query)) {
            void runSearch(undefined, nextId);
          }
        }}
      />

      {/* Toolbar: Archive Target + Tape Importer Toggle */}
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-3 py-2 text-[11px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <BookmarkPlus className="h-3.5 w-3.5 shrink-0 text-[var(--canto-accent)]" />
          <span className="shrink-0 text-[var(--canto-ink-muted)]">收藏至</span>
          <select
            value={archiveTargetId}
            onChange={(e) => setArchiveTargetId(e.target.value)}
            className="h-10 min-w-0 flex-1 truncate rounded-lg bg-[var(--canto-surface-2)] px-2 text-[16px] text-[var(--canto-ink-primary)] outline-none"
          >
            {snapshot.saved_playlists.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.name} ({pl.items.length})
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => setImporterOpen((v) => !v)}
          className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition ${
            importerOpen
              ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
              : "border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] text-[var(--canto-ink-secondary)]"
          }`}
        >
          <FolderInput className="h-3.5 w-3.5" />
          <span>歌单灌录</span>
        </button>
      </div>

      {/* Collapsible Playlist URL Importer Drawer */}
      {importerOpen && (
        <div className="flex flex-col gap-2 rounded-2xl border border-[var(--canto-accent)]/35 bg-[var(--canto-surface-1)] p-3">
          <p className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">
            粘贴网易云 / QQ / 酷狗 / 酷我 / 咪咕 / B站收藏夹链接一键导入
          </p>
          <input
            type="text"
            value={importUri}
            onChange={(e) => setImportUri(e.target.value)}
            placeholder="粘贴网易云 / QQ / 酷狗 / 酷我 / B站分享文案或链接..."
            className="h-10 w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-3 text-[16px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <select
              value={importTargetId}
              onChange={(e) => setImportTargetId(e.target.value)}
              className="h-10 min-w-0 flex-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 text-[16px] text-[var(--canto-ink-primary)] outline-none"
            >
              <option value="__new__">+ 自动新建盒匣</option>
              {snapshot.saved_playlists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  导入到：{pl.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={importing || !importUri.trim()}
              onClick={() => void doImportPlaylist(importUri, false)}
              className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl bg-[var(--canto-accent)] px-3.5 text-[12px] font-semibold text-[var(--canto-text-on-accent)] disabled:opacity-45"
            >
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "开始灌录"}
            </button>
          </div>
        </div>
      )}

      {/* Error State */}
      {errorMsg && (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/12 px-3.5 py-2.5 text-[12px] text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Results List */}
      {searching ? (
        <div className="flex flex-col items-center justify-center py-16 text-[var(--canto-ink-muted)]">
          <Loader2 className="mb-2 h-6 w-6 animate-spin text-[var(--canto-accent)]" />
          <span className="text-[12px]">正在调谐音源检索...</span>
        </div>
      ) : results.length > 0 ? (
        <div className="flex flex-col gap-2">
          {results.map((media, idx) => {
            const pBadge = providerBadge(media.meta.provider);
            const cover = resolveRemoteCoverUrl(media.cover.url, 200);
            const baseKey = `${media.meta.provider}:${media.meta.identifier}`;
            const isVideo = media.media_kind === "video" || media.meta.provider === "bilibili-video";
            return (
              <div
                key={`${baseKey}-${idx}`}
                className={`flex flex-col gap-2 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/90 p-2.5 backdrop-blur-md ${
                  !ecoMode && idx < 10 ? "canto-stagger-row" : ""
                }`}
                style={!ecoMode && idx < 10 ? ({ "--canto-delay": `${idx * 24}ms` } as React.CSSProperties) : undefined}
              >
                <div className="flex items-center gap-3">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-[var(--canto-hairline)]/60 bg-[var(--canto-surface-2)]">
                    {cover ? (
                      <img
                        src={cover}
                        alt=""
                        crossOrigin="anonymous"
                        loading="lazy"
                        fetchPriority="low"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[var(--canto-ink-muted)]">
                        <Music className="h-5 w-5" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-[var(--canto-ink-primary)]">
                      {media.title}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-secondary)]">
                      {media.artist || "未知歌手"}
                      {media.album ? ` · ${media.album}` : ""}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span className={`rounded border px-1 py-0 text-[9px] ${pBadge.color}`}>
                        {pBadge.label}
                      </span>
                      {media.duration_secs ? (
                        <span className="canto-mono text-[10px] text-[var(--canto-ink-muted)]">
                          {formatTime(media.duration_secs)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1.5 border-t border-[var(--canto-hairline)]/60 pt-2">
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => {
                      hapticTick();
                      void archiveItem(media);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 text-[11px] text-[var(--canto-ink-secondary)] transition active:scale-95 disabled:opacity-50"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    <span>收藏</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={(e) => void enqueueItem(media, false, undefined, e.currentTarget)}
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 text-[11px] font-medium text-[var(--canto-ink-primary)] transition active:scale-95 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>队列</span>
                    </button>
                    {isVideo ? (
                      <>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={(e) => void enqueueItem(media, true, "audio_only", e.currentTarget)}
                          className="inline-flex h-8 items-center gap-1 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent)]/15 px-2.5 text-[11px] font-semibold text-[var(--canto-accent)] transition active:scale-95 disabled:opacity-50"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>音播</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={(e) => void enqueueItem(media, true, "video_stage", e.currentTarget)}
                          className="inline-flex h-8 items-center gap-1 rounded-xl bg-sky-400 px-2.5 text-[11px] font-semibold text-[#090b0e] transition active:scale-95 disabled:opacity-50"
                        >
                          <Film className="h-3.5 w-3.5" />
                          <span>影播</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={(e) => void enqueueItem(media, true, "audio_only", e.currentTarget)}
                        className="inline-flex h-8 items-center gap-1 rounded-xl bg-[var(--canto-accent)] px-3 text-[11px] font-semibold text-[var(--canto-text-on-accent)] transition active:scale-95 disabled:opacity-50"
                      >
                        <Zap className="h-3.5 w-3.5 fill-current" />
                        <span>插播</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 px-4 py-12 text-center">
          <Sparkles className="mb-2 h-7 w-7 text-[var(--canto-accent)]" />
          <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">
            {searchedOnce ? "没有找到匹配曲目" : "全网 10 路音源 · 搜歌 / 收藏 / 歌单直灌"}
          </p>
          {!searchedOnce && (
            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              {QUICK_INSPIRATIONS.map((word) => (
                <button
                  key={word}
                  type="button"
                  onClick={() => void runSearch(undefined, undefined, word)}
                  className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] px-3 py-1 text-[11px] text-[var(--canto-ink-secondary)] active:scale-95"
                >
                  {word}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
RemoteSearchTab.displayName = "RemoteSearchTab";
