import React, { useEffect, useMemo, useState } from "react";
import { Check, Disc3, FolderInput, Layers, Loader2, Plus, X } from "lucide-react";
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
  onCreate: (sourcePlaylistIds: string[]) => Promise<boolean>;
  onClose: () => void;
}

/**
 * Dual-Mode Anodized Collector's Intake Modal:
 * - Tab 1: Import playlist URL / Bilibili favlist / local directory
 * - Tab 2: Create blank OR multi-box seeded pure-local Vinyl Box-Set Folio (auto-deduped)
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
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) {
      setSelectedSourceIds([]);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const nonEmptyPlaylists = useMemo(
    () => playlists.filter((p) => p.items.length > 0),
    [playlists],
  );

  // Estimate deduplicated track count across currently checked source boxes
  const selectedUniqueTrackCount = useMemo(() => {
    if (selectedSourceIds.length === 0) return 0;
    const keys = new Set<string>();
    for (const sid of selectedSourceIds) {
      const pl = playlists.find((p) => p.id === sid);
      if (!pl) continue;
      for (const it of pl.items) {
        const ident = (it.media.meta.identifier || "").trim();
        const prov = (it.media.meta.provider || "").trim().toLowerCase();
        const k = ident
          ? `${prov}:${ident}`
          : `${prov}:${it.media.title.trim().toLowerCase()}|${it.media.artist.trim().toLowerCase()}`;
        keys.add(k);
      }
    }
    return keys.size;
  }, [playlists, selectedSourceIds]);

  const toggleSourceId = (id: string) => {
    setSelectedSourceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="新建或导入歌单"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[92] flex items-center justify-center bg-black/55 p-4 backdrop-blur-md"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-rack-chassis animate-toast-in w-full max-w-xl overflow-hidden rounded-2xl p-5 text-[var(--canto-ink)]"
      >
        {/* Modal Header + Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-4 py-3 text-[var(--canto-ink)]">
          <div className="flex items-center gap-2.5">
            <Disc3
              className={`h-4 w-4 text-[var(--canto-accent)] ${
                importing || creating ? "animate-spin" : ""
              }`}
            />
            <div className="text-sm font-semibold text-[var(--canto-ink)]">
              新建 / 导入歌单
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
                导入歌单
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
                新建歌单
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
              <label className="mb-1.5 block text-xs font-medium text-[var(--canto-ink-secondary)]">
                导入到
              </label>
              <select
                value={importTarget}
                onChange={(e) => onChangeImportTarget(e.target.value)}
                className="h-10 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              >
                <option value="__new__">新建同名歌单</option>
                {playlists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    添加到：{pl.name}（{pl.items.length} 首）
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--canto-ink-secondary)]">
                歌单链接或本地文件夹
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
                placeholder="粘贴网易云、QQ、酷狗、酷我、咪咕歌单链接、B站收藏夹或本地文件夹路径..."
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
                <span>导入</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[var(--canto-ink-secondary)]">
                歌单名称
              </label>
              <input
                autoFocus
                value={newPlaylistName}
                onChange={(e) => onChangeNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newPlaylistName.trim()) {
                    void onCreate(selectedSourceIds).then((ok) => {
                      if (ok) onClose();
                    });
                  }
                }}
                placeholder="输入新歌单名称..."
                className="h-11 w-full rounded-xl border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3.5 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] outline-none focus:border-[var(--canto-accent)]"
              />
            </div>

            {nonEmptyPlaylists.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--canto-ink)]">
                    <Layers className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                    <span>从已有歌单复制歌曲（可选）</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSourceIds(nonEmptyPlaylists.map((p) => p.id))
                      }
                      className="rounded-md border border-[var(--canto-hairline)] px-2 py-0.5 text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
                    >
                      全选
                    </button>
                    {selectedSourceIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedSourceIds([])}
                        className="rounded-md border border-[var(--canto-hairline)] px-2 py-0.5 text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      >
                        清空
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid max-h-[168px] grid-cols-1 gap-1.5 overflow-y-auto pr-0.5 sm:grid-cols-2 [scrollbar-width:thin]">
                  {nonEmptyPlaylists.map((pl) => {
                    const checked = selectedSourceIds.includes(pl.id);
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => toggleSourceId(pl.id)}
                        data-seed-source-id={pl.id}
                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-all ${
                          checked
                            ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                            : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                        }`}
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            checked
                              ? "border-[var(--canto-accent)] bg-[var(--canto-accent)] text-black"
                              : "border-[var(--canto-hairline-strong)] bg-transparent"
                          }`}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">
                          {pl.name}
                        </span>
                        <span className="canto-mono shrink-0 text-[10px] text-[var(--canto-ink-muted)]">
                          {pl.items.length} 首
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedSourceIds.length > 0 && (
                  <div className="text-[10.5px] text-[var(--canto-ink-secondary)]">
                    已选 <strong className="text-[var(--canto-accent)]">{selectedSourceIds.length}</strong> 个歌单，共复制{" "}
                    <strong className="text-[var(--canto-accent)]">{selectedUniqueTrackCount}</strong> 首歌曲
                  </div>
                )}
              </div>
            )}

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
                  void onCreate(selectedSourceIds).then((ok) => {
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
                <span>
                  {selectedSourceIds.length > 0
                    ? `新建并复制 ${selectedUniqueTrackCount} 首`
                    : "新建歌单"}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
