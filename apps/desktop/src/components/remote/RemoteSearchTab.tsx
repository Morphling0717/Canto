import React, { useState } from "react";
import { Loader2, Plus, Search, X, Zap, Music } from "lucide-react";
import type { MediaInfo, StageSnapshot } from "../../types";
import { formatTime, providerBadge } from "../../types";
import { REQUEST_SOURCE_CHANNELS } from "../request/ShortwaveSourceTuner";
import { resolveRemoteCoverUrl } from "../../remote/useRemoteSession";

interface RemoteSearchTabProps {
  snapshot: StageSnapshot;
  remoteFetch: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  onToast: (level: "info" | "success" | "warning" | "error", title: string, detail?: string) => void;
}

export const RemoteSearchTab: React.FC<RemoteSearchTabProps> = ({
  snapshot,
  remoteFetch,
  onToast,
}) => {
  const [provider, setProvider] = useState<string>("all");
  const [query, setQuery] = useState<string>("");
  const [results, setResults] = useState<MediaInfo[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [enqueuingKey, setEnqueuingKey] = useState<string | null>(null);

  const runSearch = async (e?: React.FormEvent, overrideProvider?: string) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    const activeProvider = overrideProvider ?? provider;
    setSearching(true);
    setErrorMsg(null);
    setSearchedOnce(true);
    try {
      const data = await remoteFetch<{ items: MediaInfo[] }>(
        `/api/search?provider=${encodeURIComponent(activeProvider)}&q=${encodeURIComponent(q)}&page=1&size=20`,
      );
      setResults(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const enqueueItem = async (media: MediaInfo, playNow: boolean) => {
    const key = `${media.meta.provider}:${media.meta.identifier}:${playNow ? "now" : "q"}`;
    setEnqueuingKey(key);
    try {
      const mode =
        media.media_kind === "video" && snapshot.config.global_video_enabled
          ? "video_stage"
          : "audio_only";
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
        playNow ? "已闪电插播" : "已加入待播队列",
        `${media.title}${media.artist ? ` — ${media.artist}` : ""}`,
      );
    } catch (err) {
      onToast("error", "点歌失败", err instanceof Error ? err.message : String(err));
    } finally {
      setEnqueuingKey(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 px-4 pb-6 pt-3">
      {/* Search Input Form */}
      <form onSubmit={(e) => void runSearch(e)} className="flex items-center gap-2">
        <div className="relative flex flex-1 items-center">
          <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[var(--canto-ink-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索歌名、歌手、BV号或本地曲库..."
            className="h-11 w-full rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] pl-10 pr-9 text-[14px] text-[var(--canto-ink-primary)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="清除搜索词"
              className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded-full text-[var(--canto-ink-muted)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="flex h-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--canto-accent)] px-4 text-[13px] font-semibold text-[#090b0e] transition active:scale-95 disabled:opacity-45"
        >
          {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : "检索"}
        </button>
      </form>

      {/* 10-Channel Shortwave Provider Pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
        {REQUEST_SOURCE_CHANNELS.map((ch) => {
          const active = provider === ch.id;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => {
                setProvider(ch.id);
                if (query.trim() && searchedOnce) {
                  void runSearch(undefined, ch.id);
                }
              }}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                active
                  ? "border-[var(--canto-accent)] bg-[var(--canto-accent)]/15 text-[var(--canto-accent)]"
                  : "border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] text-[var(--canto-ink-secondary)]"
              }`}
            >
              {ch.label}
            </button>
          );
        })}
      </div>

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
            const cover = resolveRemoteCoverUrl(media.cover.url);
            const baseKey = `${media.meta.provider}:${media.meta.identifier}`;
            return (
              <div
                key={`${baseKey}-${idx}`}
                className="flex items-center gap-3 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-1)] p-2.5"
              >
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[var(--canto-surface-2)]">
                  {cover ? (
                    <img src={cover} alt="" className="h-full w-full object-cover" />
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

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={enqueuingKey !== null}
                    onClick={() => void enqueueItem(media, false)}
                    aria-label="加入待播队列"
                    className="flex h-9 items-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface-2)] px-2.5 text-[11px] font-medium text-[var(--canto-ink-primary)] transition active:scale-95 disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>队列</span>
                  </button>
                  <button
                    type="button"
                    disabled={enqueuingKey !== null}
                    onClick={() => void enqueueItem(media, true)}
                    aria-label="闪电插播"
                    className="flex h-9 items-center gap-1 rounded-xl bg-[var(--canto-accent)] px-2.5 text-[11px] font-semibold text-[#090b0e] transition active:scale-95 disabled:opacity-50"
                  >
                    <Zap className="h-3.5 w-3.5 fill-current" />
                    <span>插播</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--canto-hairline)] bg-[var(--canto-surface-1)]/60 py-14 text-center">
          <Search className="mb-2 h-8 w-8 text-[var(--canto-ink-muted)]" />
          <p className="text-[13px] font-medium text-[var(--canto-ink-secondary)]">
            {searchedOnce ? "没有找到匹配曲目" : "移动端快速点歌与插播"}
          </p>
          <p className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
            支持全网 10 路音源、B 站 BV 视频与本机无损曲库
          </p>
        </div>
      )}
    </div>
  );
};
