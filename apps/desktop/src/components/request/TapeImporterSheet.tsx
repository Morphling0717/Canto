import React, { useEffect } from "react";
import { ArrowUpRight, Disc3, FolderInput, Loader2, Plus, X } from "lucide-react";
import type { SavedPlaylist } from "../../types";

interface TapeImporterSheetProps {
  open: boolean;
  uri: string;
  targetPlaylistId: string;
  playlists: SavedPlaylist[];
  importing: boolean;
  importMsg: string | null;
  onChangeUri: (next: string) => void;
  onChangeTarget: (next: string) => void;
  onImport: () => void;
  onClose: () => void;
  onOpenPlaylists?: () => void;
}

/**
 * Expandable Magnetic Tape-Deck Importer Sheet:
 * - Keeps the main Audition Booth clean and distraction-free
 * - Supports click-outside & Esc dismissal
 */
export const TapeImporterSheet: React.FC<TapeImporterSheetProps> = ({
  open,
  uri,
  targetPlaylistId,
  playlists,
  importing,
  importMsg,
  onChangeUri,
  onChangeTarget,
  onImport,
  onClose,
  onOpenPlaylists,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="磁带直通歌单灌录舱"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[92] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-rack-chassis animate-toast-in w-full max-w-xl overflow-hidden rounded-2xl p-5 text-[var(--canto-ink)]"
      >
        {/* Dual-Lighting Cassette Header */}
        <div className="flex items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3 text-[var(--canto-ink)]">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]">
              <Disc3 className={`h-4 w-4 text-[var(--canto-accent)] ${importing ? "animate-spin" : ""}`} />
            </div>
            <div>
              <div className="canto-mono flex items-center gap-2 text-[9px] tracking-[0.2em] text-[var(--canto-accent)]">
                <span className="canto-led-active h-1.5 w-1.5 rounded-full" />
                <span>TAPE LOADER // 磁带直通灌录舱</span>
              </div>
              <div className="mt-0.5 text-xs text-[var(--canto-ink-secondary)]">
                支持网易云 / QQ / 酷狗 / 酷我 / 咪咕歌单、B站收藏夹合集或本地文件夹
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div>
            <label className="canto-mono mb-1.5 block text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
              DESTINATION FOLIO · 归档目标歌单
            </label>
            <select
              value={targetPlaylistId}
              onChange={(e) => onChangeTarget(e.target.value)}
              className="h-10 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
            >
              <option value="__new__">自动新建独立同名歌单（推荐）</option>
              {playlists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  合并灌录到：{pl.name}（{pl.items.length} 首）
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="canto-mono mb-1.5 block text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
              SOURCE URI OR LOCAL PATH · 粘贴歌单链接或目录
            </label>
            <input
              autoFocus
              value={uri}
              onChange={(e) => onChangeUri(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onImport()}
              placeholder="例如 https://music.163.com/#/playlist?id=... 或 D:\Music\BGM"
              className="h-11 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3.5 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
            />
          </div>

          {importMsg && (
            <div className="rounded-xl border-l-2 border-[var(--canto-accent)] bg-[var(--canto-surface)] px-3.5 py-2 text-xs text-[var(--canto-ink)]">
              {importMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {onOpenPlaylists ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPlaylists();
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--canto-hairline)] px-3 py-1.5 text-[11px] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
              >
                <FolderInput className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span>管理全部曲目册</span>
                <ArrowUpRight className="h-3 w-3" />
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[var(--canto-hairline)] px-4 py-2 text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              >
                关闭
              </button>
              <button
                type="button"
                onClick={onImport}
                disabled={importing || !uri.trim()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-5 py-2 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-md transition-opacity hover:opacity-90 disabled:opacity-45"
              >
                {importing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                <span>开始灌录</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
