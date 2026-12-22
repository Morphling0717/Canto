import React, { useRef, useState } from "react";
import { ArrowUpCircle, Download, FileText, FolderOpen, Upload } from "lucide-react";
import { fireflyApi } from "../../api/bridge";
import type { AppConfig, FireflyBackupBundle } from "../../types";
import type { UpdateCfgFn } from "./RulesShared";

interface SystemBackupSectionProps {
  cfg: AppConfig;
  updateCfg: UpdateCfgFn;
  onCheckUpdate?: () => void;
  checkingUpdate?: boolean;
}

export const SystemBackupSection: React.FC<SystemBackupSectionProps> = ({
  cfg,
  updateCfg,
  onCheckUpdate,
  checkingUpdate = false,
}) => {
  const [backupNotice, setBackupNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const handleExportBackup = async () => {
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const bundle = await fireflyApi.exportBackup();
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const dateTag = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `Canto-backup-${dateTag}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setBackupNotice({
        ok: true,
        msg: `已导出备份（${bundle.saved_playlists.length} 个歌单，${bundle.blacklist.length} 条黑名单，不含账号 Cookie）`,
      });
    } catch (e) {
      setBackupNotice({ ok: false, msg: `导出失败：${String(e)}` });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as FireflyBackupBundle;
      if (!parsed || typeof parsed !== "object" || !parsed.config) {
        throw new Error("无效的歌匣备份 JSON 文件");
      }
      const msg = await fireflyApi.importBackup(parsed);
      setBackupNotice({ ok: true, msg });
    } catch (err) {
      setBackupNotice({ ok: false, msg: `恢复失败：${String(err)}` });
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <div className="glass-panel flex min-w-0 flex-col justify-between space-y-4 rounded-3xl p-6 xl:col-span-2 2xl:col-span-3">
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <ArrowUpCircle className="h-4 w-4 canto-ink-amber" />
          <h3 className="text-sm font-bold text-[var(--canto-ink)]">桌面生态与更新</h3>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-xs text-[var(--canto-ink)]">
          <div>
            <div className="font-medium">点右上角 X 最小化到托盘</div>
            <div className="text-[11px] text-[var(--canto-ink-secondary)]">关闭窗口时缩小到右下角托盘继续运行</div>
          </div>
          <input
            type="checkbox"
            checked={cfg.close_to_tray ?? true}
            onChange={(e) =>
              updateCfg((latest) => ({ ...latest, close_to_tray: e.target.checked }))
            }
            className="accent-amber-400"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-xs text-[var(--canto-ink)]">
          <div>
            <div className="font-medium">退出后保留未播放队列</div>
            <div className="text-[11px] text-[var(--canto-ink-secondary)]">下次启动自动恢复未播的点歌与视频队列</div>
          </div>
          <input
            type="checkbox"
            checked={cfg.preserve_queue_on_exit ?? true}
            onChange={(e) =>
              updateCfg((latest) => ({ ...latest, preserve_queue_on_exit: e.target.checked }))
            }
            className="accent-amber-400"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-xs text-[var(--canto-ink)]">
          <div>
            <div className="font-medium">Windows SMTC 媒体控制</div>
            <div className="text-[11px] text-[var(--canto-ink-secondary)]">支持键盘多媒体键与系统音控弹窗</div>
          </div>
          <input
            type="checkbox"
            checked={cfg.smtc_enabled}
            onChange={(e) =>
              updateCfg((latest) => ({ ...latest, smtc_enabled: e.target.checked }))
            }
            className="accent-amber-400"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-2.5 text-xs text-[var(--canto-ink)]">
          <div>
            <div className="font-medium">启动自动检查更新</div>
            <div className="text-[11px] text-[var(--canto-ink-secondary)]">优先中国高速镜像（Ed25519 验签），不可达自动回退 GitHub</div>
          </div>
          <input
            type="checkbox"
            checked={cfg.auto_check_updates}
            onChange={(e) =>
              updateCfg((latest) => ({ ...latest, auto_check_updates: e.target.checked }))
            }
            className="accent-amber-400"
          />
        </label>
      </div>

      <div className="space-y-2 border-t border-[var(--canto-hairline)] pt-3">
        <div className="text-[11px] font-medium text-[var(--canto-ink-secondary)]">备份恢复与本地日志</div>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => void handleExportBackup()}
            disabled={backupBusy}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-medium canto-ink-sky hover:bg-sky-500/25 disabled:opacity-50"
            title="导出全部配置、OBS样式、歌单与黑名单（不含账号 Cookie）"
          >
            <Download className="h-3.5 w-3.5" /> 导出备份
          </button>
          <button
            onClick={() => restoreInputRef.current?.click()}
            disabled={backupBusy}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium canto-ink-emerald hover:bg-emerald-500/25 disabled:opacity-50"
            title="从之前导出的 JSON 备份文件一键还原配置、歌单与黑名单"
          >
            <Upload className="h-3.5 w-3.5" /> 导入恢复
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleRestoreFile(e)}
            className="hidden"
          />
          <button
            onClick={() => fireflyApi.openLogsDir().catch(() => {})}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[11px] text-[var(--canto-ink)] hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)]"
            title="打开按天滚动保存的本地运行日志目录（保留最近 7 天）"
          >
            <FileText className="h-3.5 w-3.5" /> 日志目录
          </button>
          <button
            onClick={() => fireflyApi.openDataDir().catch(() => {})}
            className="inline-flex items-center justify-center gap-1 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1.5 text-[11px] text-[var(--canto-ink)] hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)]"
            title="打开本地数据库与缓存数据目录"
          >
            <FolderOpen className="h-3.5 w-3.5" /> 数据目录
          </button>
        </div>
        {backupNotice && (
          <div
            className={`rounded-xl border px-2.5 py-1.5 text-[11px] ${
              backupNotice.ok ? "canto-tone-emerald" : "canto-tone-rose"
            }`}
          >
            {backupNotice.msg}
          </div>
        )}
      </div>

      <button
        onClick={onCheckUpdate}
        disabled={checkingUpdate || !onCheckUpdate}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300/35 bg-amber-400/15 py-2 text-xs font-medium canto-ink-amber hover:bg-amber-400/25 disabled:opacity-60"
      >
        <ArrowUpCircle className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
        {checkingUpdate ? "正在检查新版本..." : "立即检查新版本"}
      </button>
    </div>
  );
};
