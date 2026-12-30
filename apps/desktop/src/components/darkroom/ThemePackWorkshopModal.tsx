import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Boxes,
  CheckCircle2,
  Download,
  FileArchive,
  FolderOpen,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "../../api/bridge";
import type { CantoThemeId, ThemePackInfo } from "../../types";
import {
  refreshExternalThemePacks,
  useExternalThemePacks,
} from "../theme/externalThemePacks";

async function fileToZipBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export interface ThemePackWorkshopModalProps {
  activeTheme?: CantoThemeId;
  targetFilter?: "danmaku" | "board" | "lyrics";
  onApplyTheme?: (themeId: CantoThemeId) => void;
  onClose: () => void;
}

const OFFICIAL_REFERENCE_TEMPLATES: readonly {
  id: string;
  name: string;
  tag: string;
  polarity: "dark" | "light";
  accent: string;
  secondary: string;
  desc: string;
}[] = [
  {
    id: "canto-prism-cathedral",
    name: "棱镜花窗（示例）",
    tag: "异形边框",
    polarity: "dark",
    accent: "#818cf8",
    secondary: "#67e8f9",
    desc: "圆形镂空几何花窗边框与低音联动示例",
  },
  {
    id: "canto-ref-nocturne",
    name: "夜曲乐章（示例）",
    tag: "深色",
    polarity: "dark",
    accent: "#d946ef",
    secondary: "#f0abfc",
    desc: "深色丝绒底纹与四角边框装饰示例",
  },
  {
    id: "canto-ref-morpho",
    name: "星蝶浮光（示例）",
    tag: "双样式",
    polarity: "dark",
    accent: "#c084fc",
    secondary: "#67e8f9",
    desc: "有框与无框双样式及蝴蝶装饰示例",
  },
  {
    id: "canto-ref-velvet-lace",
    name: "绒缎蕾丝（示例）",
    tag: "深色",
    polarity: "dark",
    accent: "#fb7185",
    secondary: "#ffe4e6",
    desc: "酒红斜格底纹、蕾丝边框与蝴蝶结装饰示例",
  },
  {
    id: "canto-ref-astral",
    name: "月蚀星图（示例）",
    tag: "深色",
    polarity: "dark",
    accent: "#818cf8",
    secondary: "#e2e8f0",
    desc: "八角切角边框与星象网格底纹示例",
  },
  {
    id: "canto-ref-sakura",
    name: "宣纸花笺（示例）",
    tag: "国风",
    polarity: "dark",
    accent: "#f472b6",
    secondary: "#fde68a",
    desc: "画轴边框、樱花装饰与宣纸底纹示例",
  },
  {
    id: "canto-ref-cyber",
    name: "赛博终端（示例）",
    tag: "深色",
    polarity: "dark",
    accent: "#22d3ee",
    secondary: "#f43f5e",
    desc: "斜切直角卡片、网格底纹与等宽字体示例",
  },
  {
    id: "canto-ref-playbill",
    name: "鎏金暖笺（示例）",
    tag: "浅色",
    polarity: "light",
    accent: "#b8742a",
    secondary: "#8f1d32",
    desc: "浅色高对比底板与金花流苏装饰示例",
  },
  {
    id: "canto-ref-pastel",
    name: "云朵茶会（示例）",
    tag: "浅色",
    polarity: "light",
    accent: "#ec6fa4",
    secondary: "#38bdf8",
    desc: "浅粉蓝双色描边与圆角气泡示例",
  },
];

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtTargetLabel(t: string): string {
  if (t === "board") return "点歌板";
  if (t === "lyrics") return "逐字歌词";
  if (t === "danmaku") return "弹幕";
  return t;
}

/**
 * External Theme Pack Manager (`.canto-theme.zip` & local folder live reload).
 */
export const ThemePackWorkshopModal: React.FC<ThemePackWorkshopModalProps> = ({
  activeTheme,
  targetFilter,
  onApplyTheme,
  onClose,
}) => {
  const packs = useExternalThemePacks();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [inspected, setInspected] = useState<ThemePackInfo | null>(null);
  const [devDirInput, setDevDirInput] = useState("");
  const [showRefCatalog, setShowRefCatalog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const isDesktop = isTauriRuntime();

  useEffect(() => {
    void refreshExternalThemePacks();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleChooseFile = async (file: File | null) => {
    if (!file) return;
    setErrorMsg(null);
    setOkMsg(null);
    setBusy(true);
    try {
      const zipBase64 = await fileToZipBase64(file);
      const report = await invoke<ThemePackInfo>("inspect_theme_pack_zip", { zipBase64 });
      setPendingFile(file);
      setInspected(report);
    } catch (err) {
      setPendingFile(null);
      setInspected(null);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleConfirmInstall = async () => {
    if (!pendingFile) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const zipBase64 = await fileToZipBase64(pendingFile);
      const installed = await invoke<ThemePackInfo>("import_theme_pack_zip", { zipBase64 });
      await refreshExternalThemePacks();
      setPendingFile(null);
      setInspected(null);
      setOkMsg(`已导入主题包「${installed.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleMountDevDir = async () => {
    const trimmed = devDirInput.trim();
    if (!trimmed) return;
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const mounted = await invoke<ThemePackInfo>("import_theme_pack_dir", {
        dirPath: trimmed,
      });
      await refreshExternalThemePacks();
      setDevDirInput("");
      setOkMsg(`已加载本地目录「${mounted.name}」，修改文件后点击「重新加载」即可生效`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleHotReload = async (pack: ThemePackInfo) => {
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const reloaded = await invoke<ThemePackInfo>("reload_dev_theme_pack", { id: pack.id });
      await refreshExternalThemePacks();
      setOkMsg(`已重新加载「${reloaded.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportZip = async (pack: ThemePackInfo) => {
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const outPath = await invoke<string>("export_theme_pack_zip", { id: pack.id });
      setOkMsg(`已导出主题包：${outPath}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDir = async (targetDir?: string | null) => {
    try {
      await invoke<string>("open_theme_workshop_dir", {
        targetDir: targetDir ?? null,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleScaffoldTemplate = async (templateId: string) => {
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      const created = await invoke<ThemePackInfo>("scaffold_reference_theme_pack", {
        templateId,
      });
      await refreshExternalThemePacks();
      setOkMsg(`已生成「${created.name}」源码并启用`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (pack: ThemePackInfo) => {
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await invoke<ThemePackInfo>("toggle_theme_pack", {
        id: pack.id,
        enabled: !pack.enabled,
      });
      await refreshExternalThemePacks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (pack: ThemePackInfo) => {
    setBusy(true);
    setErrorMsg(null);
    setOkMsg(null);
    try {
      await invoke("delete_theme_pack", { id: pack.id });
      await refreshExternalThemePacks();
      setOkMsg(`已删除主题包「${pack.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="外部主题包"
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="canto-glass-sheet flex max-h-[90vh] w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-[var(--canto-hairline-strong)] text-[var(--canto-ink)] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
              <Boxes className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold">外部主题包</span>
          </div>
          <div className="flex items-center gap-1.5">
            {isDesktop && (
              <button
                type="button"
                onClick={() => void handleOpenDir(null)}
                title="打开本地主题目录"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-[10.5px] font-semibold text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-ink)]"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[var(--canto-accent)]" /> 主题目录
              </button>
            )}
            <button
              type="button"
              onClick={() => void refreshExternalThemePacks()}
              title="刷新主题包列表"
              className="rounded-lg p-1.5 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--canto-ink-muted)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 [scrollbar-width:thin]">
          {/* Upload ZIP + Toggle Reference Templates */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>导入或创建主题包</span>
              </div>
              <div className="text-[10.5px] text-[var(--canto-ink-muted)]">
                支持导入 .zip 主题包，或从示例模板生成可编辑的主题文件。
              </div>
            </div>

            {isDesktop ? (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowRefCatalog((s) => !s)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] px-3 py-2 text-xs font-bold text-[var(--canto-accent)] transition-colors hover:bg-[var(--canto-accent)] hover:text-black"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  {showRefCatalog ? "收起示例模板" : "示例模板"}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,.canto-theme.zip"
                  className="hidden"
                  onChange={(e) => void handleChooseFile(e.target.files?.[0] ?? null)}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--canto-cta-bg)] px-3.5 py-2 text-xs font-bold text-[var(--canto-cta-ink)] shadow-sm transition-opacity hover:opacity-95 disabled:opacity-45"
                >
                  <Upload className="h-3.5 w-3.5" /> 导入主题包 (.zip)
                </button>
              </div>
            ) : (
              <span className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-300">
                请在桌面客户端中导入或管理主题包
              </span>
            )}
          </div>

          {/* Local Dev-Folder Direct Mount Bar */}
          {isDesktop && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-3">
              <Zap className="h-4 w-4 shrink-0 text-amber-400" />
              <input
                type="text"
                value={devDirInput}
                onChange={(e) => setDevDirInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleMountDevDir();
                }}
                placeholder="本地主题文件夹路径（需包含 theme.json），按回车加载"
                className="min-w-[220px] flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-xs text-[var(--canto-ink)] outline-none focus:border-[var(--canto-accent)]"
              />
              <button
                type="button"
                disabled={busy || !devDirInput.trim()}
                onClick={() => void handleMountDevDir()}
                className="shrink-0 rounded-lg border border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] px-3 py-1.5 text-xs font-bold text-[var(--canto-accent)] hover:bg-[var(--canto-accent)] hover:text-black disabled:opacity-40"
              >
                加载本地目录
              </button>
            </div>
          )}

          {/* Official Reference Packs Catalog */}
          {isDesktop && showRefCatalog && (
            <div className="space-y-2.5 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-surface)] p-3.5">
              <div className="text-xs font-bold text-[var(--canto-ink)]">
                示例模板
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {OFFICIAL_REFERENCE_TEMPLATES.map((tpl) => {
                  const alreadyInstalled = packs.some((p) => p.id === tpl.id);
                  return (
                    <div
                      key={tpl.id}
                      className="flex items-start justify-between gap-2.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{
                              background: `linear-gradient(135deg, ${tpl.accent}, ${tpl.secondary})`,
                            }}
                          />
                          <span className="truncate text-[11.5px] font-bold">{tpl.name}</span>
                          <span className="shrink-0 rounded bg-[var(--canto-surface)] px-1.5 py-px text-[9px] font-semibold text-[var(--canto-accent)]">
                            {tpl.tag}
                          </span>
                        </div>
                        <div className="mt-1 text-[10px] leading-snug text-[var(--canto-ink-muted)]">
                          {tpl.desc}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleScaffoldTemplate(tpl.id)}
                        className="shrink-0 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[10.5px] font-bold text-[var(--canto-ink)] hover:border-[var(--canto-accent)] hover:text-[var(--canto-accent)] disabled:opacity-40"
                      >
                        {alreadyInstalled ? "重置源码" : "生成源码"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div className="min-w-0 flex-1 break-words">{errorMsg}</div>
            </div>
          )}

          {okMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span className="min-w-0 flex-1 break-words">{okMsg}</span>
            </div>
          )}

          {/* Preflight Security Audit Preview Card */}
          {inspected && pendingFile && (
            <div className="space-y-3 rounded-xl border border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]/40 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-white/25"
                      style={{
                        background: `linear-gradient(135deg, ${inspected.tokens.accent}, ${inspected.tokens.secondary})`,
                      }}
                    />
                    <span className="text-sm font-bold">{inspected.name}</span>
                    <span className="canto-mono rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--canto-accent)]">
                      {inspected.theme_id}
                    </span>
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      校验通过
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--canto-ink-muted)]">
                    {inspected.description || "无描述"} · 作者：{inspected.author || "匿名"} · v
                    {inspected.version}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[10.5px] sm:grid-cols-4">
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                  <div className="text-[var(--canto-ink-muted)]">色调 / 基础模板</div>
                  <div className="mt-0.5 font-semibold">
                    {inspected.polarity === "light" ? "浅色" : "深色"} ·{" "}
                    {inspected.base_suite === "canvas" ? "空白模板" : inspected.base_suite}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                  <div className="text-[var(--canto-ink-muted)]">适用范围</div>
                  <div className="mt-0.5 font-semibold">
                    {inspected.targets.map(fmtTargetLabel).join(" / ")}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                  <div className="text-[var(--canto-ink-muted)]">图层 / 样式 / 大小</div>
                  <div className="mt-0.5 font-semibold">
                    {inspected.layers?.length ?? 0} 层 · {inspected.variants?.length || 1} 套 ·{" "}
                    {fmtBytes(inspected.total_bytes)}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5">
                  <div className="text-[var(--canto-ink-muted)]">图片尺寸</div>
                  <div className="mt-0.5 font-semibold">
                    {(inspected.total_pixels / 1_000_000).toFixed(2)} / 24.00 MP
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPendingFile(null);
                    setInspected(null);
                  }}
                  className="rounded-lg border border-[var(--canto-hairline)] px-3 py-1.5 text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmInstall()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--canto-cta-bg)] px-3.5 py-1.5 text-xs font-bold text-[var(--canto-cta-ink)]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> 确认安装
                </button>
              </div>
            </div>
          )}

          {/* Installed Packs List */}
          <div className="space-y-2">
            <div className="text-xs font-semibold">
              已安装主题包（{packs.length}）
            </div>

            {packs.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] py-8 text-center">
                <FileArchive className="h-7 w-7 text-[var(--canto-ink-muted)] opacity-60" />
                <div className="text-xs font-medium text-[var(--canto-ink-secondary)]">
                  暂未安装外部主题包
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {packs.map((pack) => {
                  const isCurrent = activeTheme === pack.theme_id;
                  const supportsTarget =
                    !targetFilter || pack.targets.includes(targetFilter);
                  return (
                    <div
                      key={pack.id}
                      className={`rounded-xl border p-3 transition-all ${
                        isCurrent
                          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]/35"
                          : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                              style={{
                                background: `linear-gradient(135deg, ${pack.tokens.accent}, ${pack.tokens.secondary})`,
                              }}
                            />
                            <span className="text-xs font-bold">{pack.name}</span>
                            <span className="canto-mono rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-accent)]">
                              {pack.theme_id}
                            </span>
                            <span className="rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)]">
                              v{pack.version} · {pack.polarity === "light" ? "浅色" : "深色"}
                            </span>
                            {pack.has_dev_source && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-300">
                                本地目录
                              </span>
                            )}
                            {!pack.enabled && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300">
                                已停用
                              </span>
                            )}
                          </div>
                          {pack.description && (
                            <div className="mt-1 text-[10.5px] text-[var(--canto-ink-muted)]">
                              {pack.description}
                            </div>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-[var(--canto-ink-muted)]">
                            <span>适用：{pack.targets.map(fmtTargetLabel).join(" / ")}</span>
                            <span>·</span>
                            <span>
                              {pack.layers?.length ?? 0} 图层 / {pack.variants?.length || 1} 样式
                            </span>
                            <span>·</span>
                            <span>{fmtBytes(pack.total_bytes)}</span>
                          </div>
                          {pack.error && (
                            <div className="mt-1.5 text-[10.5px] text-rose-300">{pack.error}</div>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {pack.enabled && !pack.error && onApplyTheme && supportsTarget && (
                            <button
                              type="button"
                              onClick={() => {
                                onApplyTheme(pack.theme_id as CantoThemeId);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[var(--canto-cta-bg)] px-2.5 py-1.5 text-[10.5px] font-bold text-[var(--canto-cta-ink)]"
                            >
                              <Sparkles className="h-3 w-3" /> {isCurrent ? "使用中" : "应用"}
                            </button>
                          )}
                          {isDesktop && (
                            <>
                              {pack.has_dev_source && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleHotReload(pack)}
                                  title="重新加载本地主题目录"
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2 py-1.5 text-[10.5px] font-bold text-amber-300 hover:bg-amber-500/25"
                                >
                                  <Zap className="h-3 w-3" /> 重新加载
                                </button>
                              )}
                              {pack.dev_source_dir && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleOpenDir(pack.dev_source_dir)}
                                  title={`打开文件夹：${pack.dev_source_dir}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-1.5 text-[10.5px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                                >
                                  <FolderOpen className="h-3 w-3" /> 打开目录
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleExportZip(pack)}
                                title="导出 .canto-theme.zip 主题包"
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-1.5 text-[10.5px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                              >
                                <Download className="h-3 w-3" /> 导出 ZIP
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggle(pack)}
                                title={pack.enabled ? "停用该主题包" : "启用该主题包"}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[10.5px] font-medium ${
                                  pack.enabled
                                    ? "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)]"
                                    : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                }`}
                              >
                                <Power className="h-3 w-3" /> {pack.enabled ? "停用" : "启用"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDelete(pack)}
                                title="删除该主题包"
                                className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
