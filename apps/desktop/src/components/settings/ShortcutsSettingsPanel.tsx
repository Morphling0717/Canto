import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Gamepad2,
  Globe,
  Keyboard,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { fireflyApi, isTauriRuntime } from "../../api/bridge";
import {
  DEFAULT_AUTO_LOCK_EXEMPT_APPS,
  type AppConfig,
  type GlobalHotkeyEntryStatus,
  type GlobalHotkeyStatusSnapshot,
  type RunningAppCandidate,
  type ShortcutsConfig,
} from "../../types";
import {
  LIVE_GLOBAL_PACK_ACTIONS,
  SHORTCUT_ACTION_MAP,
  SHORTCUT_CATEGORIES,
  applyLiveGlobalPack,
  buildUpdatedShortcutsConfig,
  clearAllGlobalHotkeys,
  eventToCanonicalShortcut,
  formatShortcutParts,
  resetSingleShortcut,
  resolveShortcutsIndex,
  setShortcutRecordingActive,
  validateGlobalHotkeyCombo,
  type ResolvedShortcutEntry,
  type ShortcutActionId,
} from "../../utils/shortcuts";

interface ShortcutsSettingsPanelProps {
  config: AppConfig;
  hotkeyStatus: GlobalHotkeyStatusSnapshot;
  onUpdateShortcuts: (next: ShortcutsConfig) => void;
  onToggleHotkeyLock: () => void;
}

type FilterMode = "all" | "global" | "customized" | "conflicts";

interface RecordingTarget {
  actionId: ShortcutActionId;
  scope: "app" | "global";
}

interface PendingConflict {
  actionId: ShortcutActionId;
  scope: "app" | "global";
  combo: string;
  conflictIds: ShortcutActionId[];
}

const KeycapCluster: React.FC<{
  combo: string;
  tone?: "default" | "accent" | "global" | "danger" | "muted";
}> = ({ combo, tone = "default" }) => {
  const parts = formatShortcutParts(combo);
  if (parts.length === 0) return null;

  const chipStyle =
    tone === "accent"
      ? "border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)]"
      : tone === "global"
      ? "canto-tone-sky"
      : tone === "danger"
      ? "canto-tone-rose"
      : tone === "muted"
      ? "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-muted)]"
      : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)]";

  return (
    <span className="inline-flex flex-nowrap items-center gap-0.5 whitespace-nowrap">
      {parts.map((part, idx) => (
        <React.Fragment key={`${part}-${idx}`}>
          {idx > 0 && <span className="px-0.5 text-[9px] text-[var(--canto-ink-muted)]">+</span>}
          <kbd
            className={`canto-mono inline-flex min-w-[20px] items-center justify-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium leading-none shadow-[0_1px_0_rgba(0,0,0,0.22)] ${chipStyle}`}
          >
            {part}
          </kbd>
        </React.Fragment>
      ))}
    </span>
  );
};

export const ShortcutsSettingsPanel: React.FC<ShortcutsSettingsPanelProps> = ({
  config,
  hotkeyStatus,
  onUpdateShortcuts,
  onToggleHotkeyLock,
}) => {
  const inTauri = isTauriRuntime();
  const [query, setQuery] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [recording, setRecording] = useState<RecordingTarget | null>(null);
  const [recordError, setRecordError] = useState<{
    actionId: ShortcutActionId;
    scope: "app" | "global";
    message: string;
  } | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  // Game auto-lock process pickers
  const [guardListsExpanded, setGuardListsExpanded] = useState(false);
  const [newLockApp, setNewLockApp] = useState("");
  const [newExemptApp, setNewExemptApp] = useState("");
  const [runningPickerFor, setRunningPickerFor] = useState<"lock" | "exempt" | null>(null);
  const [runningApps, setRunningApps] = useState<RunningAppCandidate[]>([]);
  const [loadingRunningApps, setLoadingRunningApps] = useState(false);

  const index = useMemo(() => resolveShortcutsIndex(config), [config]);
  const sc = index.config;
  const scRef = useRef(sc);
  scRef.current = sc;
  const indexRef = useRef(index);
  indexRef.current = index;

  const osEntryByAction = useMemo(() => {
    const map = new Map<string, GlobalHotkeyEntryStatus>();
    for (const item of hotkeyStatus.entries) {
      map.set(item.action_id, item);
    }
    return map;
  }, [hotkeyStatus.entries]);

  const stopRecording = useCallback(() => {
    setRecording(null);
  }, []);

  // Suspend both in-app dispatcher AND Win32 RegisterHotKey while capturing a keybind.
  // Fail-safe cleanup on unmount AND window blur ensures hotkeys never get stuck suspended!
  useEffect(() => {
    if (!recording) return;
    setShortcutRecordingActive(true);
    fireflyApi.setGlobalHotkeysSuspended(true).catch(() => {});

    const onBlur = () => {
      setRecording(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;

      // Esc cancels recording without modifying current binding
      if (
        (e.code === "Escape" || e.key === "Escape") &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.metaKey
      ) {
        setRecordError(null);
        setPendingConflict(null);
        setRecording(null);
        return;
      }

      // Bare Backspace or Delete clears/unbinds the slot
      if (
        (e.code === "Backspace" ||
          e.code === "Delete" ||
          e.key === "Backspace" ||
          e.key === "Delete") &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.shiftKey &&
        !e.metaKey
      ) {
        const next = buildUpdatedShortcutsConfig(
          scRef.current,
          recording.actionId,
          recording.scope,
          "",
        );
        onUpdateShortcuts(next);
        setRecordError(null);
        setPendingConflict(null);
        setRecording(null);
        return;
      }

      const combo = eventToCanonicalShortcut(e);
      if (!combo) return;

      if (recording.scope === "global") {
        const check = validateGlobalHotkeyCombo(combo);
        if (!check.ok) {
          setRecordError({
            actionId: recording.actionId,
            scope: "global",
            message: check.reason,
          });
          return;
        }
      }

      // Detect conflicts against other actions within the same scope
      const conflicts = indexRef.current.entries
        .filter((entry) => {
          if (entry.def.id === recording.actionId) return false;
          const existing = recording.scope === "app" ? entry.app : entry.global;
          return existing === combo;
        })
        .map((entry) => entry.def.id);

      setRecordError(null);
      if (conflicts.length > 0) {
        setPendingConflict({
          actionId: recording.actionId,
          scope: recording.scope,
          combo,
          conflictIds: conflicts,
        });
        setRecording(null);
        return;
      }

      const next = buildUpdatedShortcutsConfig(
        scRef.current,
        recording.actionId,
        recording.scope,
        combo,
      );
      onUpdateShortcuts(next);
      setPendingConflict(null);
      setRecording(null);
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
      setShortcutRecordingActive(false);
      fireflyApi.setGlobalHotkeysSuspended(false).catch(() => {});
    };
  }, [recording, onUpdateShortcuts]);

  const totalConflictRows = useMemo(() => {
    return index.entries.filter((entry) => {
      const osState = osEntryByAction.get(entry.def.id)?.state;
      return (
        entry.appConflictsWith.length > 0 ||
        entry.globalConflictsWith.length > 0 ||
        osState === "conflict" ||
        osState === "invalid"
      );
    }).length;
  }, [index.entries, osEntryByAction]);

  const filteredByCategory = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SHORTCUT_CATEGORIES.map((cat) => {
      const items = index.entries.filter((entry) => {
        if (entry.def.category !== cat.id) return false;
        if (filterMode === "global" && !entry.global) return false;
        if (filterMode === "customized" && !entry.appCustomized && !entry.globalCustomized) {
          return false;
        }
        if (filterMode === "conflicts") {
          const osState = osEntryByAction.get(entry.def.id)?.state;
          const hasConflict =
            entry.appConflictsWith.length > 0 ||
            entry.globalConflictsWith.length > 0 ||
            osState === "conflict" ||
            osState === "invalid";
          if (!hasConflict) return false;
        }
        if (!q) return true;
        const hay = `${entry.def.label} ${entry.def.desc} ${entry.def.keywords} ${entry.app} ${entry.global}`.toLowerCase();
        return hay.includes(q);
      });
      return { cat, items };
    }).filter((g) => g.items.length > 0);
  }, [index.entries, filterMode, query, osEntryByAction]);

  const openRunningPicker = async (target: "lock" | "exempt") => {
    if (runningPickerFor === target) {
      setRunningPickerFor(null);
      return;
    }
    setRunningPickerFor(target);
    setLoadingRunningApps(true);
    try {
      const list = await fireflyApi.listRunningWindowApps();
      setRunningApps(list);
    } catch {
      setRunningApps([]);
    } finally {
      setLoadingRunningApps(false);
    }
  };

  const addProcessToList = (target: "lock" | "exempt", rawName: string) => {
    const cleaned = rawName.trim();
    if (!cleaned) return;
    if (target === "lock") {
      if (sc.auto_lock_apps.some((p) => p.toLowerCase() === cleaned.toLowerCase())) return;
      onUpdateShortcuts({
        ...sc,
        auto_lock_apps: [...sc.auto_lock_apps, cleaned],
      });
    } else {
      if (sc.auto_lock_exempt_apps.some((p) => p.toLowerCase() === cleaned.toLowerCase())) return;
      onUpdateShortcuts({
        ...sc,
        auto_lock_exempt_apps: [...sc.auto_lock_exempt_apps, cleaned],
      });
    }
  };

  const removeProcessFromList = (target: "lock" | "exempt", procName: string) => {
    if (target === "lock") {
      onUpdateShortcuts({
        ...sc,
        auto_lock_apps: sc.auto_lock_apps.filter((p) => p !== procName),
      });
    } else {
      onUpdateShortcuts({
        ...sc,
        auto_lock_exempt_apps: sc.auto_lock_exempt_apps.filter((p) => p !== procName),
      });
    }
  };

  const renderStatusPill = () => {
    if (!inTauri || !hotkeyStatus.supported) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-muted)]">
          <Keyboard className="h-3.5 w-3.5" />
          仅应用内快捷键（系统全局热键需在桌面客户端运行）
        </span>
      );
    }
    if (hotkeyStatus.suspended) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 canto-tone-amber border px-2.5 py-1 text-[11px] font-medium ">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
          录制按键中 · 全局热键已临时暂挂
        </span>
      );
    }
    if (!sc.global_enabled) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-muted)]">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--canto-ink-muted)]" />
          全局热键总开关已关闭
        </span>
      );
    }
    if (hotkeyStatus.manual_locked) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 canto-tone-amber border px-2.5 py-1 text-[11px] font-medium ">
          <Lock className="h-3.5 w-3.5" />
          手动锁定中 · 普通全局热键已向系统注销（绝不吞游戏键）
        </span>
      );
    }
    if (hotkeyStatus.auto_locked_app && !hotkeyStatus.auto_lock_bypassed) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/45 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium canto-ink-sky">
          <Gamepad2 className="h-3.5 w-3.5" />
          已自动避让「{hotkeyStatus.auto_locked_app}」· 普通热键已归还
        </span>
      );
    }
    if (index.globalCount === 0) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)]">
          <Globe className="h-3.5 w-3.5 opacity-60" />
          尚未配置全局热键（当前零占用其他软件键位）
        </span>
      );
    }
    if (hotkeyStatus.conflict_count > 0) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/45 canto-tone-rose border px-2.5 py-1 text-[11px] font-medium ">
          <AlertTriangle className="h-3.5 w-3.5" />
          已注册 {hotkeyStatus.registered_count} 个 · {hotkeyStatus.conflict_count} 个被其他软件占用
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-medium canto-ink-emerald">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
        全局热键运行中 · 已注册 {hotkeyStatus.registered_count} 个（后台 / 最小化生效）
      </span>
    );
  };

  const renderRecorderCell = (entry: ResolvedShortcutEntry, scope: "app" | "global") => {
    const actionId = entry.def.id;
    const value = scope === "app" ? entry.app : entry.global;
    const isRec = recording?.actionId === actionId && recording?.scope === scope;
    const hasLocalConflict =
      scope === "app" ? entry.appConflictsWith.length > 0 : entry.globalConflictsWith.length > 0;
    const osStatus = scope === "global" ? osEntryByAction.get(actionId) : undefined;
    const isOsConflict = osStatus?.state === "conflict" || osStatus?.state === "invalid";
    const isOsLocked = osStatus?.state === "locked";
    const isOsOk = osStatus?.state === "ok";
    const isDisabledGlobal = scope === "global" && (!inTauri || !hotkeyStatus.supported);

    const tone =
      hasLocalConflict || isOsConflict
        ? "danger"
        : isOsLocked
        ? "muted"
        : scope === "global"
        ? "global"
        : entry.appCustomized
        ? "accent"
        : "default";

    return (
      <div className="flex flex-col gap-1">
        <div className="group/rec flex items-center gap-1.5">
          <button
            type="button"
            disabled={isDisabledGlobal}
            onClick={() => {
              setRecordError(null);
              setPendingConflict(null);
              if (isRec) {
                stopRecording();
              } else {
                setRecording({ actionId, scope });
              }
            }}
            title={
              isDisabledGlobal
                ? "系统全局热键仅在桌面客户端中可用"
                : isRec
                ? "请按下想要的组合键（Esc 取消，Backspace 清除）"
                : value
                ? "点击重新录制按键"
                : scope === "global"
                ? "点击录制全局热键（需含 Ctrl/Alt/Win 或 F1–F11/媒体键）"
                : "点击录制应用内快捷键"
            }
            className={`relative flex min-h-[30px] min-w-[126px] flex-1 items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-left text-[11px] transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
              isRec
                ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)] ring-2 ring-[var(--canto-accent)]/35"
                : hasLocalConflict || isOsConflict
                ? "border-rose-400/55 bg-rose-500/8 hover:border-rose-400"
                : value
                ? "border-[var(--canto-hairline)] bg-[var(--canto-surface)] hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)]"
                : "border-dashed border-[var(--canto-hairline)] bg-transparent text-[var(--canto-ink-muted)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink-secondary)]"
            }`}
          >
            {isRec ? (
              <span className="animate-pulse truncate text-[10.5px] font-medium text-[var(--canto-accent)]">
                按下组合键… Esc 取消
              </span>
            ) : value ? (
              <KeycapCluster combo={value} tone={tone} />
            ) : (
              <span className="text-[10.5px] opacity-70">
                {scope === "app" && entry.def.globalFocused
                  ? "仅全局热键"
                  : scope === "global"
                  ? "未开启"
                  : "未绑定"}
              </span>
            )}

            {/* Live Win32 registration status indicator dot */}
            {!isRec && scope === "global" && value && inTauri && (
              <span
                title={
                  osStatus?.message ||
                  (isOsOk
                    ? "已在 Windows 注册成功，后台实时生效"
                    : "正在同步系统注册状态")
                }
                className={`h-2 w-2 shrink-0 rounded-full ${
                  isOsConflict
                    ? "bg-rose-400 shadow-[0_0_8px_#fb7185]"
                    : isOsLocked
                    ? "bg-amber-400"
                    : isOsOk
                    ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                    : "bg-[var(--canto-ink-muted)]/50"
                }`}
              />
            )}
          </button>

          {value && !isRec && !isDisabledGlobal && (
            <button
              type="button"
              onClick={() => {
                setRecordError(null);
                setPendingConflict(null);
                onUpdateShortcuts(buildUpdatedShortcutsConfig(sc, actionId, scope, ""));
              }}
              title="清空此按键"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--canto-ink-muted)] opacity-0 transition-all hover:bg-[var(--canto-surface-hover)] hover:text-rose-400 group-hover/rec:opacity-100 focus:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Inline Win32 conflict / locked message */}
        {scope === "global" && osStatus && (isOsConflict || isOsLocked) && osStatus.message && (
          <div
            className={`text-[10px] leading-snug ${
              isOsConflict ? "text-rose-400" : "text-amber-400/90"
            }`}
          >
            {osStatus.message}
          </div>
        )}

        {/* Inline local validation error */}
        {recordError && recordError.actionId === actionId && recordError.scope === scope && (
          <div className="text-[10px] leading-snug text-amber-400">{recordError.message}</div>
        )}
      </div>
    );
  };

  return (
    <section className="space-y-4">
      {/* 1. Hero Control Deck: Global Hotkeys & 3-Layer Game Anti-Mistouch Lock */}
      <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Keyboard className="h-4 w-4 text-[var(--canto-accent)]" />
              <h2 className="text-sm font-semibold text-[var(--canto-ink)]">
                快捷键自定义与系统全局热键
              </h2>
              <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--canto-ink-muted)]">
                {index.entries.length} 项动作
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--canto-ink-secondary)]">
              点任意键帽即可重新录制（Esc 取消、Backspace 清除）。全局热键基于 Windows 原生{" "}
              <span className="canto-mono text-[11px]">RegisterHotKey</span>
              ，零钩子不触发游戏反作弊；上锁或进全屏游戏时真正向系统注销，绝不吞掉游戏按键。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Manual Lock Toggle */}
            <button
              type="button"
              onClick={onToggleHotkeyLock}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
                hotkeyStatus.manual_locked
                  ? "canto-tone-amber hover:bg-amber-500/30"
                  : hotkeyStatus.auto_locked_app && !hotkeyStatus.auto_lock_bypassed
                  ? "canto-tone-sky hover:bg-sky-500/28"
                  : "border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
              }`}
            >
              {hotkeyStatus.effective_locked ? (
                <>
                  <Unlock className="h-3.5 w-3.5" />
                  <span>{hotkeyStatus.manual_locked ? "解除快捷键锁" : "临时放行当前窗口"}</span>
                </>
              ) : (
                <>
                  <Lock className="h-3.5 w-3.5" />
                  <span>锁定快捷键（防误触）</span>
                </>
              )}
            </button>

            {/* 1-Click Streamer Global Pack */}
            {inTauri && hotkeyStatus.supported && (
              <button
                type="button"
                onClick={() => {
                  setPendingConflict(null);
                  setRecordError(null);
                  if (index.globalCount > 0) {
                    onUpdateShortcuts(clearAllGlobalHotkeys(sc));
                  } else {
                    onUpdateShortcuts(applyLiveGlobalPack(sc));
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all ${
                  index.globalCount === 0
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] text-[var(--canto-ink)] hover:brightness-110"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:border-rose-400/50 hover:canto-ink-rose"
                }`}
              >
                {index.globalCount === 0 ? (
                  <>
                    <Sparkles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                    <span>一键启用主播全局热键包（{LIVE_GLOBAL_PACK_ACTIONS.length} 项）</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>清空全部全局热键</span>
                  </>
                )}
              </button>
            )}

            {/* Reset All Defaults (2-step inline confirm) */}
            {!confirmResetAll ? (
              <button
                type="button"
                disabled={index.customizedCount === 0}
                onClick={() => setConfirmResetAll(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>恢复默认</span>
              </button>
            ) : (
              <div className="inline-flex items-center gap-1 rounded-xl border border-amber-400/45 bg-amber-500/12 px-2 py-1 text-[11px]">
                <span className="canto-ink-amber">重置全部自定义按键？</span>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateShortcuts({
                      ...sc,
                      bindings: {},
                    });
                    setPendingConflict(null);
                    setRecordError(null);
                    setConfirmResetAll(false);
                  }}
                  className="rounded-md bg-amber-500 px-2 py-0.5 font-semibold text-black hover:bg-amber-400"
                >
                  确认
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetAll(false)}
                  className="rounded-md px-1.5 py-0.5 text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                >
                  取消
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Live Telemetry Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--canto-hairline)] pt-3">
          {renderStatusPill()}
          {hotkeyStatus.effective_locked && !index.byId.toggle_hotkey_lock.global && (
            <span className="text-[11px] canto-ink-amber">
              提示：当前未设全局解锁热键，可通过右键系统托盘或窗口顶栏小锁随时解锁
            </span>
          )}
        </div>
        {inTauri &&
          hotkeyStatus.supported &&
          hotkeyStatus.global_enabled &&
          hotkeyStatus.is_elevated === false && (
            <div className="mt-2 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/60 px-3 py-1.5 text-[11px] text-[var(--canto-ink-muted)]">
              当前为普通用户权限运行：受 Windows UIPI 隔离限制，当管理员权限的游戏或 OBS 处于前台焦点时系统热键可能不会响应；如遇此场景可在「系统引擎 → 管理员重启」提权（单键冲突仍以各项右侧红点错误码为准）。
            </div>
          )}

        {/* 3-Layer Anti-Mistouch Switches */}
        <div className="mt-3 grid gap-2.5 md:grid-cols-3">
          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3">
            <div>
              <div className="text-xs font-medium text-[var(--canto-ink)]">全局热键总开关</div>
              <div className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                关闭后暂停所有后台热键，不影响歌匣窗口内使用
              </div>
            </div>
            <input
              type="checkbox"
              checked={sc.global_enabled}
              onChange={(e) => onUpdateShortcuts({ ...sc, global_enabled: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-[var(--canto-accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3">
            <div>
              <div className="text-xs font-medium text-[var(--canto-ink)]">全屏前台自动避让</div>
              <div className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                切入全屏/无边框游戏毫秒级归还按键，绝不误锁普通最大化窗口
              </div>
            </div>
            <input
              type="checkbox"
              checked={sc.auto_lock_fullscreen_game}
              onChange={(e) =>
                onUpdateShortcuts({ ...sc, auto_lock_fullscreen_game: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 accent-[var(--canto-accent)]"
            />
          </label>

          <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/70 p-3">
            <div>
              <div className="text-xs font-medium text-[var(--canto-ink)]">上锁时同锁窗口内按键</div>
              <div className="mt-0.5 text-[11px] text-[var(--canto-ink-muted)]">
                手动锁定期间连应用内 Space / M 也一并锁住（保留解锁键与命令面板）
              </div>
            </div>
            <input
              type="checkbox"
              checked={sc.lock_in_app_when_locked}
              onChange={(e) =>
                onUpdateShortcuts({ ...sc, lock_in_app_when_locked: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 accent-[var(--canto-accent)]"
            />
          </label>
        </div>

        {/* Collapsible Windowed Game Avoid List + Companion Exempt Allowlist */}
        {inTauri && hotkeyStatus.supported && (
          <div className="mt-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/55">
            <button
              type="button"
              onClick={() => setGuardListsExpanded((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
            >
              <span className="inline-flex items-center gap-2 font-medium">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                <span>窗口化游戏避让名单（{sc.auto_lock_apps.length}）与全屏免锁白名单（{sc.auto_lock_exempt_apps.length}）</span>
              </span>
              <span className="text-[11px] text-[var(--canto-ink-muted)]">
                {guardListsExpanded ? "收起 ▲" : "展开管理 ▼"}
              </span>
            </button>

            {guardListsExpanded && (
              <div className="grid gap-3 border-t border-[var(--canto-hairline)] p-3 lg:grid-cols-2">
                {/* Windowed game auto-lock blocklist */}
                <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--canto-ink)]">
                        窗口化游戏 / 程序自动避让名单
                      </div>
                      <div className="text-[10.5px] text-[var(--canto-ink-muted)]">
                        习惯窗口化打游戏时加入此处，焦点切入即自动归还按键
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openRunningPicker("lock")}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-1 text-[11px] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                    >
                      <Plus className="h-3 w-3" />
                      <span>从运行窗口选</span>
                    </button>
                  </div>

                  {runningPickerFor === "lock" && (
                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-2">
                      {loadingRunningApps ? (
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--canto-ink-muted)]">
                          <RefreshCw className="h-3 w-3 animate-spin" />
                          <span>正在扫描打开的窗口…</span>
                        </div>
                      ) : runningApps.length === 0 ? (
                        <div className="text-[11px] text-[var(--canto-ink-muted)]">
                          未检测到其他可见桌面窗口
                        </div>
                      ) : (
                        runningApps.map((item) => {
                          const exists = sc.auto_lock_apps.some(
                            (p) => p.toLowerCase() === item.process_name.toLowerCase(),
                          );
                          return (
                            <button
                              key={item.process_name}
                              type="button"
                              disabled={exists}
                              onClick={() => addProcessToList("lock", item.process_name)}
                              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--canto-surface-hover)] disabled:opacity-45"
                            >
                              <span className="min-w-0 truncate">
                                <span className="canto-mono font-medium text-[var(--canto-ink)]">
                                  {item.process_name}
                                </span>
                                <span className="ml-1.5 text-[10px] text-[var(--canto-ink-muted)]">
                                  {item.window_title}
                                </span>
                              </span>
                              {exists ? (
                                <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                              ) : (
                                <Plus className="h-3 w-3 shrink-0 text-[var(--canto-accent)]" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {sc.auto_lock_apps.length === 0 ? (
                      <span className="text-[11px] text-[var(--canto-ink-muted)]">
                        暂未添加（全屏游戏已由上方「全屏前台自动避让」自动覆盖）
                      </span>
                    ) : (
                      sc.auto_lock_apps.map((proc) => (
                        <span
                          key={proc}
                          className="canto-mono inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/12 px-2 py-0.5 text-[10.5px] canto-ink-sky"
                        >
                          {proc}
                          <button
                            type="button"
                            onClick={() => removeProcessFromList("lock", proc)}
                            className="hover:canto-ink-rose"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>

                  <div className="flex gap-1.5">
                    <input
                      value={newLockApp}
                      onChange={(e) => setNewLockApp(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          addProcessToList("lock", newLockApp);
                          setNewLockApp("");
                        }
                      }}
                      placeholder="手动输入进程名，如 YuanShen.exe"
                      className="canto-mono flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addProcessToList("lock", newLockApp);
                        setNewLockApp("");
                      }}
                      className="rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                    >
                      添加
                    </button>
                  </div>
                </div>

                {/* Fullscreen exempt allowlist */}
                <div className="space-y-2 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--canto-ink)]">
                        全屏免锁白名单（直播伴侣）
                      </div>
                      <div className="text-[10.5px] text-[var(--canto-ink-muted)]">
                        名单内程序即使全屏显示，也保持歌匣全局热键可用
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void openRunningPicker("exempt")}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2 py-1 text-[11px] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                      >
                        <Plus className="h-3 w-3" />
                        <span>选取</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateShortcuts({
                            ...sc,
                            auto_lock_exempt_apps: [...DEFAULT_AUTO_LOCK_EXEMPT_APPS],
                          })
                        }
                        title="恢复默认白名单"
                        className="rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-1 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {runningPickerFor === "exempt" && (
                    <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] p-2">
                      {loadingRunningApps ? (
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--canto-ink-muted)]">
                          <RefreshCw className="h-3 w-3 animate-spin" />
                          <span>正在扫描打开的窗口…</span>
                        </div>
                      ) : runningApps.length === 0 ? (
                        <div className="text-[11px] text-[var(--canto-ink-muted)]">
                          未检测到其他可见桌面窗口
                        </div>
                      ) : (
                        runningApps.map((item) => {
                          const exists = sc.auto_lock_exempt_apps.some(
                            (p) => p.toLowerCase() === item.process_name.toLowerCase(),
                          );
                          return (
                            <button
                              key={item.process_name}
                              type="button"
                              disabled={exists}
                              onClick={() => addProcessToList("exempt", item.process_name)}
                              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--canto-surface-hover)] disabled:opacity-45"
                            >
                              <span className="min-w-0 truncate">
                                <span className="canto-mono font-medium text-[var(--canto-ink)]">
                                  {item.process_name}
                                </span>
                                <span className="ml-1.5 text-[10px] text-[var(--canto-ink-muted)]">
                                  {item.window_title}
                                </span>
                              </span>
                              {exists ? (
                                <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                              ) : (
                                <Plus className="h-3 w-3 shrink-0 text-[var(--canto-accent)]" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {sc.auto_lock_exempt_apps.map((proc) => (
                      <span
                        key={proc}
                        className="canto-mono inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] canto-ink-emerald"
                      >
                        {proc}
                        <button
                          type="button"
                          onClick={() => removeProcessFromList("exempt", proc)}
                          className="hover:canto-ink-rose"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>

                  <div className="flex gap-1.5">
                    <input
                      value={newExemptApp}
                      onChange={(e) => setNewExemptApp(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          addProcessToList("exempt", newExemptApp);
                          setNewExemptApp("");
                        }
                      }}
                      placeholder="手动输入免锁进程名，如 chrome.exe"
                      className="canto-mono flex-1 rounded-lg border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        addProcessToList("exempt", newExemptApp);
                        setNewExemptApp("");
                      }}
                      className="rounded-lg border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-2.5 py-1 text-[11px] text-[var(--canto-ink)] hover:border-[var(--canto-accent)]"
                    >
                      添加
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Search & Scope Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3.5 py-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--canto-ink-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜功能名或按键，如「皮套」「降调」「截单」「Alt+P」…"
            className="w-full rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] py-1.5 pl-8 pr-7 text-xs text-[var(--canto-ink)] placeholder:text-[var(--canto-ink-muted)] focus:border-[var(--canto-accent)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--canto-ink-muted)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all" as const, label: `全部 (${index.entries.length})` },
              { id: "global" as const, label: `已设全局 (${index.globalCount})` },
              { id: "customized" as const, label: `已自定义 (${index.customizedCount})` },
              { id: "conflicts" as const, label: `存在冲突 (${totalConflictRows})` },
            ] as const
          ).map((pill) => {
            const active = filterMode === pill.id;
            const warn = pill.id === "conflicts" && totalConflictRows > 0;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilterMode(pill.id)}
                className={`rounded-full border px-2.5 py-1 text-[11px] transition-all ${
                  active
                    ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                    : warn
                    ? "canto-tone-rose hover:border-rose-400"
                    : "border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Conflict Resolution Inline Banner (whenever a recorded combo collides with another action) */}
      {pendingConflict && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/50 bg-amber-500/12 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 canto-ink-amber">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              {pendingConflict.scope === "global" ? "全局热键" : "应用内快捷键"}
            </span>
            <KeycapCluster combo={pendingConflict.combo} tone="accent" />
            <span>
              已分配给「
              {pendingConflict.conflictIds
                .map((id) => SHORTCUT_ACTION_MAP[id]?.label ?? id)
                .join("、")}
              」，是否替换给「{SHORTCUT_ACTION_MAP[pendingConflict.actionId]?.label}」？
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onUpdateShortcuts(
                  buildUpdatedShortcutsConfig(
                    sc,
                    pendingConflict.actionId,
                    pendingConflict.scope,
                    pendingConflict.combo,
                    pendingConflict.conflictIds,
                  ),
                );
                setPendingConflict(null);
              }}
              className="rounded-lg bg-amber-400 px-3 py-1 text-[11px] font-semibold text-black hover:bg-amber-300"
            >
              替换并清空原键
            </button>
            <button
              type="button"
              onClick={() => setPendingConflict(null)}
              className="rounded-lg border border-[var(--canto-hairline-strong)] px-2.5 py-1 text-[11px] text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 4. 6-Category Shortcut Binding Matrix */}
      {filteredByCategory.length === 0 ? (
        <div className="rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-6 py-10 text-center text-xs text-[var(--canto-ink-muted)]">
          没有匹配到对应的快捷键项目，请尝试更换搜索关键词或筛选条件。
        </div>
      ) : (
        <div className="space-y-4">
          {filteredByCategory.map(({ cat, items }) => (
            <div
              key={cat.id}
              className="overflow-hidden rounded-2xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)]"
            >
              {/* Category Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--canto-hairline)] bg-[var(--canto-bg-elevated)]/65 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="canto-mono rounded bg-[var(--canto-accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)]">
                    {cat.code}
                  </span>
                  <span className="text-xs font-semibold text-[var(--canto-ink)]">{cat.label}</span>
                  <span className="hidden text-[11px] text-[var(--canto-ink-muted)] sm:inline">
                    · {cat.desc}
                  </span>
                </div>
                <div className="hidden grid-cols-[168px_222px_28px] gap-2.5 text-[10px] font-medium text-[var(--canto-ink-muted)] md:grid">
                  <span>应用内快捷键</span>
                  <span>全局热键（后台 / 游戏内）</span>
                  <span className="text-center">重置</span>
                </div>
              </div>

              {/* Action Rows */}
              <div className="divide-y divide-[var(--canto-hairline)]/65">
                {items.map((entry) => {
                  const isModified = entry.appCustomized || entry.globalCustomized;
                  return (
                    <div
                      key={entry.def.id}
                      className="grid grid-cols-1 items-center gap-2.5 px-4 py-2.5 transition-colors hover:bg-[var(--canto-surface-hover)]/45 md:grid-cols-[minmax(0,1fr)_168px_222px_28px]"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-[var(--canto-ink)]">
                            {entry.def.label}
                          </span>
                          {entry.def.lockExempt && (
                            <span className="rounded canto-tone-amber border px-1.5 py-0.5 text-[9.5px] font-medium ">
                              锁豁免
                            </span>
                          )}
                          {entry.def.danger && (
                            <span className="rounded canto-tone-rose border px-1.5 py-0.5 text-[9.5px] font-medium ">
                              高危操作
                            </span>
                          )}
                          {!entry.def.backendDirect && entry.global && (
                            <span
                              title="后台全局触发时会自动把歌匣窗口带回前台"
                              className="rounded bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--canto-ink-muted)]"
                            >
                              唤起界面
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--canto-ink-muted)]">
                          {entry.def.desc}
                        </div>
                      </div>

                      <div>{renderRecorderCell(entry, "app")}</div>
                      <div>{renderRecorderCell(entry, "global")}</div>

                      <div className="flex justify-end md:justify-center">
                        <button
                          type="button"
                          disabled={!isModified}
                          onClick={() => {
                            setRecordError(null);
                            setPendingConflict(null);
                            onUpdateShortcuts(resetSingleShortcut(sc, entry.def.id));
                          }}
                          title="恢复此项默认按键"
                          className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--canto-ink-muted)] transition-colors hover:bg-[var(--canto-bg-elevated)] hover:text-[var(--canto-ink)] disabled:opacity-20"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
