import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import type { EffectModInfo, FoliumModVisualizerDescriptor } from "../types";
import { ConfirmActionButton } from "./ui/ConfirmActionButton";

interface EffectModsManagerCardProps {
  mods: EffectModInfo[];
  descriptors: FoliumModVisualizerDescriptor[];
  runtimeErrors: Record<string, string>;
  activeMode: string;
  importing: boolean;
  actionMsg: { tone: "ok" | "err"; text: string } | null;
  onImportZip: (file: File) => void;
  onToggleMod: (id: string, enabled: boolean, expectedSha256?: string | null) => void;
  onDeleteMod: (id: string) => void;
  onSelectMode: (mode: string) => void;
  onRefresh: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortHash(sha256?: string | null): string {
  const s = (sha256 || "").trim();
  if (!s) return "未计算";
  return s.length > 16 ? `${s.slice(0, 16)}…` : s;
}

export const EffectModsManagerCard: React.FC<EffectModsManagerCardProps> = ({
  mods,
  descriptors,
  runtimeErrors,
  activeMode,
  importing,
  actionMsg,
  onImportZip,
  onToggleMod,
  onDeleteMod,
  onSelectMode,
  onRefresh,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCardRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pendingApprovalMod, setPendingApprovalMod] = useState<EffectModInfo | null>(null);

  useEffect(() => {
    if (!pendingApprovalMod) return;
    pendingCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [pendingApprovalMod?.id]);

  const handleFile = (file: File | null | undefined) => {
    if (!file) return;
    onImportZip(file);
  };

  const handleRequestToggle = (mod: EffectModInfo, nextEnabled: boolean) => {
    if (!nextEnabled) {
      if (pendingApprovalMod?.id === mod.id) {
        setPendingApprovalMod(null);
      }
      onToggleMod(mod.id, false);
      return;
    }
    const alreadyApproved =
      Boolean(mod.content_sha256) &&
      mod.approved_sha256 === mod.content_sha256 &&
      !mod.needs_reapproval;
    if (alreadyApproved) {
      onToggleMod(mod.id, true, mod.content_sha256);
    } else {
      setPendingApprovalMod(mod);
    }
  };

  const confirmTrustAndEnable = () => {
    if (!pendingApprovalMod) return;
    const target = pendingApprovalMod;
    setPendingApprovalMod(null);
    onToggleMod(target.id, true, target.content_sha256 || null);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer?.files?.[0];
        handleFile(file);
      }}
      className={`space-y-3 rounded-2xl border p-3.5 text-xs transition-colors ${
        dragging
          ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)]"
          : "border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2">
          <Package className="mt-0.5 h-4 w-4 shrink-0 text-[var(--canto-accent)]" />
          <div>
            <div className="font-bold text-[var(--canto-ink)]">第三方特效模组（兼容 Folium ZIP）</div>
            <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--canto-ink-secondary)]">
              拖入或导入纯前端视觉特效 ZIP（如 52Hz），自动拦截含 Node 系统脚本的包。
              <span className="font-medium text-amber-300">
                {" "}
                特效模组以浏览器 JavaScript 运行，并非安全沙箱
              </span>
              ，新导入或内容变更后默认停用，请仅启用可信来源的模组。
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRefresh}
            title="刷新模组列表并复核完整性"
            className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1.5 text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              handleFile(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] px-3 py-1.5 text-[11px] font-medium text-[var(--canto-ink)] hover:border-[var(--canto-accent)] disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
            {importing ? "导入校验中..." : "导入模组 (.zip)"}
          </button>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`rounded-xl border px-3 py-2 text-[11px] font-medium ${
            actionMsg.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/12 text-rose-200"
          }`}
        >
          {actionMsg.text}
        </div>
      )}

      {mods.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3 py-4 text-center text-[11px] text-[var(--canto-ink-muted)]">
          暂未安装第三方特效模组——可直接将 Folium 视觉特效模组 `.zip` 文件拖放到此处导入
        </div>
      ) : (
        <div className="space-y-2">
          {mods.map((mod) => {
            const modVis = descriptors.filter((d) => d.modId === mod.id);
            const errText = mod.error || runtimeErrors[mod.id];
            const isApproved =
              Boolean(mod.content_sha256) &&
              mod.approved_sha256 === mod.content_sha256 &&
              !mod.needs_reapproval;
            return (
              <div
                key={mod.id}
                className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-[var(--canto-ink)]">{mod.name}</span>
                      <span className="rounded bg-[var(--canto-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--canto-ink-secondary)]">
                        v{mod.version}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--canto-ink-muted)]">
                        {mod.id}
                      </span>
                      {mod.needs_reapproval ? (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-300">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          内容变更·需重审
                        </span>
                      ) : mod.enabled && isApproved ? (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-300">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          已信任启用
                        </span>
                      ) : (
                        <span className="rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)]">
                          待授权 / 未启用
                        </span>
                      )}
                    </div>
                    {mod.description && (
                      <div className="mt-0.5 text-[11px] text-[var(--canto-ink-secondary)]">
                        {mod.description}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                      {mod.author && <span>作者：{mod.author}</span>}
                      <span>入口：{mod.client}</span>
                      <span>{mod.file_count} 个文件</span>
                      <span>{formatBytes(mod.total_bytes)}</span>
                      {mod.content_sha256 && (
                        <span className="font-mono" title={mod.content_sha256}>
                          sha256:{shortHash(mod.content_sha256)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1 text-[11px] text-[var(--canto-ink-secondary)]">
                      <input
                        type="checkbox"
                        checked={mod.enabled}
                        onChange={(e) => handleRequestToggle(mod, e.target.checked)}
                        className="accent-[var(--canto-accent)]"
                      />
                      启用
                    </label>
                    <ConfirmActionButton
                      onConfirm={() => {
                        if (pendingApprovalMod?.id === mod.id) setPendingApprovalMod(null);
                        onDeleteMod(mod.id);
                      }}
                      confirmLabel="确认卸载"
                      title="卸载删除该模组"
                      ariaLabel={`卸载模组 ${mod.name}`}
                      className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-1 text-[10px] text-[var(--canto-ink-muted)] hover:border-rose-400/45 hover:text-rose-400 whitespace-nowrap"
                      armedClassName="canto-tone-rose border px-2 py-0.5 font-semibold"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </ConfirmActionButton>
                  </div>
                </div>

                {errText && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 text-[10px] text-amber-200">
                    提示：{errText}
                  </div>
                )}

                {pendingApprovalMod?.id === mod.id && (
                  <div
                    ref={pendingCardRef}
                    className="space-y-2.5 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-[11px]"
                  >
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      <div className="min-w-0 space-y-1">
                        <div className="font-semibold text-[var(--canto-ink)]">
                          {mod.needs_reapproval
                            ? "模组内容已变化，请重新确认信任"
                            : "首次启用第三方特效模组 · 信任确认"}
                        </div>
                        <p className="leading-relaxed text-[var(--canto-ink-secondary)]">
                          该模组代码将以浏览器端 JavaScript 运行在{" "}
                          <code className="rounded bg-[var(--canto-surface)] px-1 py-0.5 font-mono text-[10px]">
                            /effect.html
                          </code>{" "}
                          中，<strong>不是安全沙箱</strong>。请核对以下信息并确认来源可信后再启用：
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-2.5 text-[10.5px]">
                      <div className="text-[var(--canto-ink-muted)]">
                        名称：<span className="font-medium text-[var(--canto-ink)]">{mod.name}</span>
                      </div>
                      <div className="text-[var(--canto-ink-muted)]">
                        模组 ID：<span className="font-mono text-[var(--canto-ink)]">{mod.id}</span>
                      </div>
                      <div className="text-[var(--canto-ink-muted)]">
                        版本：<span className="font-mono text-[var(--canto-ink)]">v{mod.version}</span>
                      </div>
                      <div className="text-[var(--canto-ink-muted)]">
                        作者：
                        <span className="text-[var(--canto-ink)]">{mod.author || "未署名"}</span>
                      </div>
                      <div className="text-[var(--canto-ink-muted)]">
                        入口脚本：
                        <span className="font-mono text-[var(--canto-ink)]">{mod.client}</span>
                      </div>
                      <div className="text-[var(--canto-ink-muted)]">
                        规模：
                        <span className="text-[var(--canto-ink)]">
                          {mod.file_count} 文件 · {formatBytes(mod.total_bytes)}
                        </span>
                      </div>
                      <div className="col-span-2 break-all text-[var(--canto-ink-muted)]">
                        内容 SHA-256：
                        <span className="font-mono text-[10px] text-[var(--canto-ink)]">
                          {mod.content_sha256 || "未计算"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingApprovalMod(null)}
                        className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-3 py-1.5 text-[11px] font-medium text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={confirmTrustAndEnable}
                        className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        我信任此模组，确认启用
                      </button>
                    </div>
                  </div>
                )}

                {mod.enabled && modVis.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[10px] text-[var(--canto-ink-muted)]">已注册特效：</span>
                    {modVis.map((v) => {
                      const isCurrent = activeMode === v.mode;
                      return (
                        <button
                          key={v.mode}
                          type="button"
                          onClick={() => onSelectMode(v.mode)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all ${
                            isCurrent
                              ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
                              : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-accent)]/60 hover:text-[var(--canto-ink)]"
                          }`}
                        >
                          <Sparkles className="h-3 w-3 text-[var(--canto-accent)]" />
                          {v.label}
                          {isCurrent && (
                            <span className="text-[9px] text-[var(--canto-accent)]">· 使用中</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
