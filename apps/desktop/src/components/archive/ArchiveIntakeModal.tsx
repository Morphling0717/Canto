import React, { useEffect, useState } from "react";
import { Disc3, FolderInput, Loader2, Plus, X } from "lucide-react";
import type { SavedPlaylist } from "../../types";

interface ArchiveIntakeModalProps {
  open: boolean;
  playlists: SavedPlaylist[];
  importUri: string;
  importTarget: string;
  importing: boolean;
  newPlaylistName: string;
  creating: boolean;
  onChangeImportUri: (v: string) => void;
  onChangeImportTarget: (v: string) => void;
  onImport: () => Promise<boolean>;
  onChangeNewName: (v: string) => void;
  onCreate: () => Promise<boolean>;
  onClose: () => void;
}

/**
 * Dual-Mode Anodized Collector's Intake Modal:
 * - Tab 1: Import playlist URL / Bilibili favlist / local directory
 * - Tab 2: Create blank custom Vinyl Box-Set Folio
 * - Supports click-outside and Esc dismissal
 */
export const ArchiveIntakeModal: React.FC<ArchiveIntakeModalProps> = ({
  open,
  playlists,
  importUri,
  importTarget,
  importing,
  newPlaylistName,
  creating,
  onChangeImportUri,
  onChangeImportTarget,
  onImport,
  onChangeNewName,
  onCreate,
  onClose,
}) => {
  const [mode, setMode] = useState<"import" | "create">("import");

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
      aria-label="装入新黑胶盒匣"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[92] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-rack-chassis animate-toast-in w-full max-w-xl overflow-hidden rounded-2xl p-5 text-[var(--canto-ink)]"
      >
        {/* Dual-Lighting Studio Header + Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3 text-[var(--canto-ink)]">
          <div className="flex items-center gap-2.5">
            <Disc3
              className={`h-4 w-4 text-[var(--canto-accent)] ${
                importing || creating ? "animate-spin" : ""
              }`}
            />
            <div>
              <div className="canto-mono text-[9px] tracking-[0.2em] text-[var(--canto-accent)]">
                ARCHIVE INTAKE // 装入新黑胶盒匣
              </div>
              <div className="text-[11px] text-[var(--canto-ink-secondary)]">
                导入歌单将永久保存来源链接至本机数据库，随时一键刷新
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setMode("import")}
                className={`rounded-md px-2.5 py-1 font-medium transition-all ${
                  mode === "import"
                    ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                链接灌录
              </button>
              <button
                type="button"
                onClick={() => setMode("create")}
                className={`rounded-md px-2.5 py-1 font-medium transition-all ${
                  mode === "create"
                    ? "bg-[var(--canto-cta-bg)] text-[var(--canto-cta-ink)]"
                    : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                新建空册
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {mode === "import" ? (
          <div className="mt-4 space-y-3">
            <div>
              <label className="canto-mono mb-1.5 block text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                TARGET BOX-SET · 归档方式
              </label>
              <select
                value={importTarget}
                onChange={(e) => onChangeImportTarget(e.target.value)}
                className="h-10 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              >
                <option value="__new__">自动新建独立黑胶盒匣（推荐）</option>
                {playlists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    合并装入：{pl.name}（{pl.items.length} 首）
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="canto-mono mb-1.5 block text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                PLAYLIST LINK / SHARE TEXT / LOCAL FOLDER
              </label>
              <input
                autoFocus
                value={importUri}
                onChange={(e) => onChangeImportUri(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && importUri.trim()) {
                    void onImport().then((ok) => {
                      if (ok) onClose();
                    });
                  }
                }}
                placeholder="支持网易云/日推、QQ音乐网页与短链、酷狗、酷我、咪咕、B站收藏夹合集或本地目录..."
                className="h-11 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3.5 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[var(--canto-hairline)] px-4 py-2 text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={importing || !importUri.trim()}
                onClick={() =>
                  void onImport().then((ok) => {
                    if (ok) onClose();
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-5 py-2 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-md hover:opacity-90 disabled:opacity-45"
              >
                {importing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderInput className="h-3.5 w-3.5" />
                )}
                <span>灌录并归档</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div>
              <label className="canto-mono mb-1.5 block text-[10px] tracking-[0.14em] text-[var(--canto-ink-muted)]">
                NEW FOLIO TITLE · 新盒匣名称
              </label>
              <input
                autoFocus
                value={newPlaylistName}
                onChange={(e) => onChangeNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newPlaylistName.trim()) {
                    void onCreate().then((ok) => {
                      if (ok) onClose();
                    });
                  }
                }}
                placeholder="例如：深夜吉他垫场 / 燃系开场曲..."
                className="h-11 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3.5 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
              />
            </div>

            <p className="text-[11px] text-[var(--canto-ink-secondary)]">
              创建后可直接把其他歌单里的曲目拖入该盒匣，或在「02 点播」右翼一键收藏归档。
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-[var(--canto-hairline)] px-4 py-2 text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={creating || !newPlaylistName.trim()}
                onClick={() =>
                  void onCreate().then((ok) => {
                    if (ok) onClose();
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-5 py-2 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-md hover:opacity-90 disabled:opacity-45"
              >
                {creating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                <span>新建盒匣</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
