import React, { Suspense, useEffect, useRef, useState } from "react";
import { desktopConfigWriter, patchDesktopConfig } from "../api/configWriter";
import { reportActionError } from "../utils/actionErrors";
import {
  resolveCaptureConfig,
  type AppConfig,
  type CaptureRouterConfig,
  type GlobalHotkeyStatusSnapshot,
  type ShortcutsConfig,
  type StageSnapshot,
} from "../types";
import type { RulesBankId } from "./rules/RulesShared";
import { RequestsRulesSection } from "./rules/RequestsRulesSection";
import { SourcesRulesSection } from "./rules/SourcesRulesSection";
import { AudioRulesSection } from "./rules/AudioRulesSection";
import { SystemBackupSection } from "./rules/SystemBackupSection";
import { CaptureRulesSection } from "./rules/CaptureRulesSection";

const ShortcutsSettingsPanel = React.lazy(() =>
  import("./settings/ShortcutsSettingsPanel").then((m) => ({
    default: m.ShortcutsSettingsPanel,
  })),
);
const DanmakuRulesSection = React.lazy(() =>
  import("./rules/DanmakuRulesSection").then((m) => ({
    default: m.DanmakuRulesSection,
  })),
);

export type { RulesBankId };

interface RulesPanelProps {
  snapshot: StageSnapshot;
  hotkeyStatus?: GlobalHotkeyStatusSnapshot;
  onToggleHotkeyLock?: () => void;
  focusBankRequest?: { bank: RulesBankId; seq: number } | null;
  onCheckUpdate?: () => void;
  checkingUpdate?: boolean;
}

const RULE_BANKS: ReadonlyArray<{ id: RulesBankId; code: string; label: string }> = [
  { id: "all", code: "ALL", label: "全部控制台" },
  { id: "requests", code: "01", label: "点歌规则与黑名单" },
  { id: "sources", code: "02", label: "9 音源指令与插件" },
  { id: "audio", code: "03", label: "音频内核 · 响度 · 备份" },
  { id: "capture", code: "04", label: "唱见融合与 PlayerCap" },
  { id: "shortcuts", code: "05", label: "快捷键与全局热键" },
  { id: "danmaku", code: "06", label: "弹幕姬 · TTS · 屏蔽" },
];

export const RulesPanel: React.FC<RulesPanelProps> = ({
  snapshot,
  hotkeyStatus,
  onToggleHotkeyLock,
  focusBankRequest,
  onCheckUpdate,
  checkingUpdate = false,
}) => {
  const [sliderDrafts, setSliderDrafts] = useState<Record<string, number>>({});
  const sliderTimersRef = useRef<Record<string, number>>({});
  const sliderPendingRef = useRef<Record<string, () => void>>({});
  const [ruleBank, setRuleBank] = useState<RulesBankId>(() => focusBankRequest?.bank ?? "all");

  useEffect(() => {
    if (focusBankRequest?.bank) {
      setRuleBank(focusBankRequest.bank);
    }
  }, [focusBankRequest?.seq, focusBankRequest?.bank]);

  const cfg = snapshot.config;
  const capCfg = resolveCaptureConfig(cfg);
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  useEffect(() => {
    return () => {
      Object.entries(sliderTimersRef.current).forEach(([k, id]) => {
        window.clearTimeout(id);
        delete sliderTimersRef.current[k];
        const fn = sliderPendingRef.current[k];
        delete sliderPendingRef.current[k];
        if (fn) fn();
      });
    };
  }, []);

  const patchConfig = (next: AppConfig) => {
    cfgRef.current = next;
    // Compute changed top-level keys against latest authoritative config so unrelated
    // concurrent edits (e.g. volume / overlay sliders) are never clobbered.
    const base = desktopConfigWriter.getEffectiveConfig(snapshot.config) ?? snapshot.config;
    const baseRec = base as unknown as Record<string, unknown>;
    const nextRec = next as unknown as Record<string, unknown>;
    const diff: Record<string, unknown> = {};
    for (const k of Object.keys(nextRec)) {
      if (!Object.is(baseRec[k], nextRec[k])) {
        diff[k] = nextRec[k];
      }
    }
    if (Object.keys(diff).length === 0) return;
    patchDesktopConfig(diff as Partial<AppConfig>, { debounceMs: 0 }, base).catch((err) =>
      reportActionError("保存规则配置", err),
    );
  };

  const updateCfg = (mutate: (latest: AppConfig) => AppConfig) => {
    const base = desktopConfigWriter.getEffectiveConfig(cfgRef.current) ?? cfgRef.current;
    patchConfig(mutate(base));
  };

  const patchCapture = (patch: Partial<CaptureRouterConfig>) => {
    updateCfg((latest) => ({
      ...latest,
      capture: {
        ...resolveCaptureConfig(latest),
        ...patch,
      },
    }));
  };

  const scheduleSlider = (
    key: string,
    val: number,
    commit: (latest: AppConfig, v: number) => void,
  ) => {
    setSliderDrafts((prev) => ({ ...prev, [key]: val }));
    if (sliderTimersRef.current[key]) {
      window.clearTimeout(sliderTimersRef.current[key]);
    }
    const runCommit = () => {
      delete sliderTimersRef.current[key];
      delete sliderPendingRef.current[key];
      commit(cfgRef.current, val);
    };
    sliderPendingRef.current[key] = runCommit;
    sliderTimersRef.current[key] = window.setTimeout(() => {
      runCommit();
      setSliderDrafts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 120);
  };

  const clearSlider = (key: string) => {
    if (sliderTimersRef.current[key]) {
      window.clearTimeout(sliderTimersRef.current[key]);
      delete sliderTimersRef.current[key];
    }
    delete sliderPendingRef.current[key];
    setSliderDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const showRequests = ruleBank === "all" || ruleBank === "requests";
  const showSources = ruleBank === "all" || ruleBank === "sources";
  const showAudio = ruleBank === "all" || ruleBank === "audio";
  const showCapture = ruleBank === "all" || ruleBank === "capture";
  const showShortcuts = ruleBank === "all" || ruleBank === "shortcuts";
  const showDanmaku = ruleBank === "all" || ruleBank === "danmaku";

  const fallbackHotkeyStatus: GlobalHotkeyStatusSnapshot = hotkeyStatus ?? {
    supported: false,
    global_enabled: cfg.shortcuts?.global_enabled ?? true,
    suspended: false,
    manual_locked: false,
    auto_locked_app: null,
    auto_lock_bypassed: false,
    effective_locked: false,
    registered_count: 0,
    conflict_count: 0,
    entries: [],
  };

  const handleUpdateShortcuts = (nextShortcuts: ShortcutsConfig) => {
    updateCfg((latest) => ({ ...latest, shortcuts: nextShortcuts }));
  };

  return (
    <div className="canto-deck h-full w-full overflow-y-auto pl-[64px] pr-5 pt-12 pb-[92px] sm:pl-[74px] sm:pr-8">
      <div className="mx-auto flex max-w-[1380px] flex-col gap-5">
        {/* Editorial Masthead + 5-Bank Hardware Engine Switcher */}
        <header className="flex flex-col gap-4 border-b border-[var(--canto-hairline)] pb-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="canto-mono flex items-center gap-2 text-[10px] tracking-[0.22em] text-[var(--canto-ink-muted)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--canto-accent)]" />
                <span>06 // ENGINE CONTROL DECK</span>
                <span className="opacity-40">·</span>
                <span>点歌策略 · 多音源优先级 · 声卡响度与外源采集</span>
              </div>
              <h1 className="canto-serif mt-2 text-3xl font-semibold tracking-tight text-[var(--canto-ink)] sm:text-[34px]">
                规则与系统引擎
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1 text-[10px] text-[var(--canto-ink-secondary)]">
                BACKEND · {snapshot.active_audio_backend === "mpv_ipc" ? "MPV IPC" : "RUST RODIO"}
              </span>
              <span className="canto-mono rounded-full border border-[var(--canto-hairline)] bg-[var(--canto-surface)] px-3 py-1 text-[10px] text-[var(--canto-ink-secondary)]">
                QUEUE MAX {cfg.diange.queue_max} · BLACKLIST {snapshot.blacklist.length}
              </span>
            </div>
          </div>

          {/* Mechanical Sub-Bank Selector Rail */}
          <div className="flex flex-wrap items-center gap-1.5">
            {RULE_BANKS.map((bank) => {
              const active = ruleBank === bank.id;
              return (
                <button
                  key={bank.id}
                  type="button"
                  onClick={() => setRuleBank(bank.id)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs transition-all ${
                    active
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] bg-[var(--canto-surface)] text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active ? "canto-led-active" : "bg-[var(--canto-hairline-strong)]"
                    }`}
                  />
                  <span className="canto-mono text-[10px] opacity-65">{bank.code}</span>
                  <span>{bank.label}</span>
                </button>
              );
            })}
          </div>
        </header>

        {showRequests && (
          <RequestsRulesSection snapshot={snapshot} cfg={cfg} updateCfg={updateCfg} />
        )}

        {showSources && <SourcesRulesSection cfg={cfg} updateCfg={updateCfg} />}

        {showAudio && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2 2xl:grid-cols-12">
            <AudioRulesSection
              snapshot={snapshot}
              cfg={cfg}
              sliderDrafts={sliderDrafts}
              updateCfg={updateCfg}
              patchConfig={patchConfig}
              scheduleSlider={scheduleSlider}
              clearSlider={clearSlider}
            />
            <SystemBackupSection
              cfg={cfg}
              updateCfg={updateCfg}
              onCheckUpdate={onCheckUpdate}
              checkingUpdate={checkingUpdate}
            />
          </div>
        )}

        {showCapture && (
          <CaptureRulesSection
            cfg={cfg}
            capCfg={capCfg}
            sliderDrafts={sliderDrafts}
            patchConfig={patchConfig}
            patchCapture={patchCapture}
            scheduleSlider={scheduleSlider}
          />
        )}

        {showShortcuts && (
          <Suspense fallback={null}>
            <ShortcutsSettingsPanel
              config={cfg}
              hotkeyStatus={fallbackHotkeyStatus}
              onUpdateShortcuts={handleUpdateShortcuts}
              onToggleHotkeyLock={onToggleHotkeyLock ?? (() => {})}
            />
          </Suspense>
        )}

        {showDanmaku && (
          <Suspense fallback={null}>
            <DanmakuRulesSection snapshot={snapshot} cfg={cfg} updateCfg={updateCfg} />
          </Suspense>
        )}
      </div>
    </div>
  );
};
