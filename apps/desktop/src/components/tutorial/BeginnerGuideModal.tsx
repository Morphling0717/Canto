import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  Sparkles,
  X,
} from "lucide-react";
import {
  TUTORIAL_CHAPTERS,
  TUTORIAL_GROUPS,
  TUTORIAL_STORAGE_DONE_KEY,
  TUTORIAL_STORAGE_SEEN_KEY,
  type TutorialAudience,
  type TutorialDeepLinkAction,
} from "../../data/tutorialChapters";
import { TutorialMediaPlayer } from "./TutorialMediaPlayer";

interface BeginnerGuideModalProps {
  open: boolean;
  initialChapterId?: string | null;
  onClose: () => void;
  onExecuteDeepLink: (action: TutorialDeepLinkAction) => void;
}

type AudienceFilter = "all" | TutorialAudience;

const AUDIENCE_FILTERS: Array<{ id: AudienceFilter; label: string }> = [
  { id: "all", label: "全部 10 课" },
  { id: "vtuber", label: "虚拟主播" },
  { id: "singer", label: "唱见 / 歌回" },
  { id: "obs", label: "OBS / 直播姬" },
];

function readCompletedSet(): Set<string> {
  try {
    const raw = window.localStorage.getItem(TUTORIAL_STORAGE_DONE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveCompletedSet(set: Set<string>): void {
  try {
    window.localStorage.setItem(TUTORIAL_STORAGE_DONE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * 歌匣 · Canto 内置「新手上手指南 · Beginner Guide」
 * - 10 课全「说人话」保姆级图文动图教程，适配暗夜剧场与宣纸明场双主题
 * - 左侧分组目录 + 人群筛选 + 学习勾选进度；右侧高清动图舞台 + 步骤卡 + 避坑提示 + 一键「带我去这里」
 */
export const BeginnerGuideModal: React.FC<BeginnerGuideModalProps> = ({
  open,
  initialChapterId = null,
  onClose,
  onExecuteDeepLink,
}) => {
  const [filter, setFilter] = useState<AudienceFilter>("all");
  const [activeId, setActiveId] = useState<string>(
    initialChapterId || TUTORIAL_CHAPTERS[0].id,
  );
  const [completed, setCompleted] = useState<Set<string>>(() => readCompletedSet());
  const contentScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    try {
      window.localStorage.setItem(TUTORIAL_STORAGE_SEEN_KEY, "1");
    } catch {
      // ignore
    }
    if (initialChapterId && TUTORIAL_CHAPTERS.some((c) => c.id === initialChapterId)) {
      setFilter("all");
      setActiveId(initialChapterId);
    }
  }, [open, initialChapterId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const visibleChapters = useMemo(() => {
    if (filter === "all") return TUTORIAL_CHAPTERS;
    return TUTORIAL_CHAPTERS.filter((c) => c.audiences.includes(filter));
  }, [filter]);

  // Keep active chapter valid when switching role filter
  useEffect(() => {
    if (visibleChapters.length === 0) return;
    if (!visibleChapters.some((c) => c.id === activeId)) {
      setActiveId(visibleChapters[0].id);
    }
  }, [visibleChapters, activeId]);

  // Reset right scroll to top smoothly when switching chapter
  useEffect(() => {
    contentScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [activeId]);

  if (!open) return null;

  const activeIndex = Math.max(
    0,
    visibleChapters.findIndex((c) => c.id === activeId),
  );
  const chapter = visibleChapters[activeIndex] ?? TUTORIAL_CHAPTERS[0];
  const prevChapter = activeIndex > 0 ? visibleChapters[activeIndex - 1] : null;
  const nextChapter =
    activeIndex < visibleChapters.length - 1 ? visibleChapters[activeIndex + 1] : null;
  const isDone = completed.has(chapter.id);
  const doneCount = completed.size;
  const totalCount = TUTORIAL_CHAPTERS.length;

  const toggleDone = (id: string, forceDone?: boolean) => {
    setCompleted((prev) => {
      const next = new Set(prev);
      const wantDone = forceDone !== undefined ? forceDone : !next.has(id);
      if (wantDone) next.add(id);
      else next.delete(id);
      saveCompletedSet(next);
      return next;
    });
  };

  const handleMarkAndNext = () => {
    toggleDone(chapter.id, true);
    if (nextChapter) {
      setActiveId(nextChapter.id);
    }
  };

  const handleDeepLink = (action: TutorialDeepLinkAction) => {
    onClose();
    onExecuteDeepLink(action);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="歌匣新手上手指南"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[88] flex items-center justify-center bg-black/58 p-3.5 backdrop-blur-xl select-none sm:p-5"
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="canto-glass-sheet canto-deck animate-toast-in flex h-[min(89vh,770px)] w-full max-w-[1060px] flex-col overflow-hidden rounded-2xl text-[var(--canto-ink)]"
      >
        {/* TOP HEADER */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--canto-hairline)] px-5 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--canto-accent)]/45 bg-[var(--canto-accent-soft)] text-[var(--canto-accent)]">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="canto-serif text-[17px] font-semibold tracking-tight text-[var(--canto-ink)]">
                  歌匣 · 新手上手指南
                </h2>
                <span className="canto-mono rounded-full border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)]">
                  已学 {doneCount}/{totalCount}
                </span>
              </div>
              <p className="mt-0.5 truncate text-xs text-[var(--canto-ink-secondary)]">
                全篇说人话 · 高清自动缩放动图演示 · 每课底部点一下直接带你去配置
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Role Route Filter */}
            <div className="inline-flex rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] p-0.5 text-[11px]">
              {AUDIENCE_FILTERS.map((f) => {
                const active = filter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-full px-2.5 py-1 transition-all ${
                      active
                        ? "bg-[var(--canto-cta-bg)] font-semibold text-[var(--canto-cta-ink)] shadow-sm"
                        : "text-[var(--canto-ink-secondary)] hover:text-[var(--canto-ink)]"
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭新手上手指南"
              title="关闭 (Esc)"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 2-COLUMN BODY */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[264px_minmax(0,1fr)]">
          {/* LEFT CHAPTER SIDEBAR */}
          <aside className="hidden min-h-0 flex-col border-r border-[var(--canto-hairline)] bg-[var(--canto-surface)]/45 md:flex">
            {/* Progress Track */}
            <div className="border-b border-[var(--canto-hairline)] px-4 py-3">
              <div className="flex items-center justify-between text-[11px] text-[var(--canto-ink-secondary)]">
                <span>上手进度</span>
                <span className="canto-mono font-semibold text-[var(--canto-accent)]">
                  {Math.round((doneCount / totalCount) * 100)}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--canto-hairline)]">
                <div
                  className="h-full rounded-full bg-[var(--canto-accent)] transition-all duration-300"
                  style={{ width: `${(doneCount / totalCount) * 100}%` }}
                />
              </div>
            </div>

            <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 [scrollbar-width:thin]">
              {TUTORIAL_GROUPS.map((grp) => {
                const items = visibleChapters.filter((c) => c.group === grp.id);
                if (items.length === 0) return null;
                return (
                  <div key={grp.id}>
                    <div className="mb-1.5 px-2">
                      <div className="text-[11px] font-semibold text-[var(--canto-ink-secondary)]">
                        {grp.label}
                      </div>
                      <div className="text-[10px] text-[var(--canto-ink-muted)]">{grp.desc}</div>
                    </div>
                    <div className="space-y-1">
                      {items.map((item) => {
                        const isActive = item.id === chapter.id;
                        const itemDone = completed.has(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setActiveId(item.id)}
                            className={`group flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-all ${
                              isActive
                                ? "border-[var(--canto-accent)]/60 bg-[var(--canto-accent-soft)] text-[var(--canto-ink)] shadow-sm"
                                : "border-transparent text-[var(--canto-ink-secondary)] hover:border-[var(--canto-hairline)] hover:bg-[var(--canto-surface-hover)] hover:text-[var(--canto-ink)]"
                            }`}
                          >
                            <span
                              className={`canto-mono flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10px] font-bold ${
                                itemDone
                                  ? "bg-emerald-500/20 text-emerald-400"
                                  : isActive
                                  ? "bg-[var(--canto-accent)] text-[var(--canto-text-on-accent)]"
                                  : "bg-[var(--canto-bg-elevated)] text-[var(--canto-ink-muted)]"
                              }`}
                            >
                              {itemDone ? <Check className="h-3 w-3" /> : item.num}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[12px] font-medium">
                              {item.shortTitle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </nav>
          </aside>

          {/* RIGHT LESSON VIEWPORT */}
          <div className="flex min-h-0 flex-col overflow-hidden">
            {/* Compact Mobile Chapter Strip */}
            <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-[var(--canto-hairline)] px-4 py-2 md:hidden">
              {visibleChapters.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveId(item.id)}
                  className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] ${
                    item.id === chapter.id
                      ? "border-[var(--canto-accent)] bg-[var(--canto-accent-soft)] font-semibold text-[var(--canto-ink)]"
                      : "border-[var(--canto-hairline)] text-[var(--canto-ink-secondary)]"
                  }`}
                >
                  {item.num} {item.shortTitle}
                </button>
              ))}
            </div>

            <div
              ref={contentScrollRef}
              className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-7 [scrollbar-width:thin]"
            >
              {/* Chapter Headline */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="canto-mono rounded-md border border-[var(--canto-accent)]/40 bg-[var(--canto-accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--canto-accent)]">
                      第 {chapter.num} 课
                    </span>
                    <button
                      type="button"
                      onClick={() => toggleDone(chapter.id)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                        isDone
                          ? "border-emerald-500/45 bg-emerald-500/12 text-emerald-400"
                          : "border-[var(--canto-hairline)] text-[var(--canto-ink-muted)] hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)]"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {isDone ? "已学会" : "标为已学会"}
                    </button>
                  </div>
                  <h3 className="canto-serif mt-2 text-xl font-semibold tracking-tight text-[var(--canto-ink)] sm:text-[22px]">
                    {chapter.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--canto-ink-secondary)] sm:text-[13px]">
                    {chapter.summary}
                  </p>
                </div>
              </div>

              {/* Animated High-DPI Screen-Studio Walkthrough Stage */}
              <TutorialMediaPlayer
                mediaFile={chapter.mediaFile}
                title={chapter.title}
                extraDiagramFile={chapter.extraDiagramFile}
                extraDiagramLabel={chapter.extraDiagramLabel}
                fallbackSteps={chapter.steps}
              />

              {/* Plain-Chinese Step Cards */}
              <section className="space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--canto-ink)]">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--canto-accent)]" />
                  <span>跟着点这几步就行</span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {chapter.steps.map((step, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-3 rounded-xl border border-[var(--canto-hairline)] bg-[var(--canto-surface)] p-3.5"
                    >
                      <span className="canto-mono mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--canto-accent-soft)] text-[11px] font-bold text-[var(--canto-accent)]">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12.5px] font-semibold text-[var(--canto-ink)]">
                            {step.title}
                          </span>
                          {step.shortcut && (
                            <kbd className="canto-mono rounded border border-[var(--canto-accent)]/40 bg-[var(--canto-bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--canto-accent)]">
                              {step.shortcut}
                            </kbd>
                          )}
                        </div>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--canto-ink-secondary)]">
                          {step.detail}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Pitfall / Pro Tips Callout */}
              {chapter.tips.length > 0 && (
                <section className="rounded-xl border border-[var(--canto-accent)]/35 bg-[var(--canto-accent-soft)]/55 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--canto-accent)]">
                    <Lightbulb className="h-3.5 w-3.5" />
                    <span>常见避坑 & 顺手技巧</span>
                  </div>
                  <ul className="mt-2 space-y-1.5 text-[11.5px] leading-relaxed text-[var(--canto-ink)]/90">
                    {chapter.tips.map((tip, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[var(--canto-accent)]" />
                        <span>{tip}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>

            {/* STICKY FOOTER: Prev / Deep-Link CTA / Mark & Next */}
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-[var(--canto-hairline)] bg-[var(--canto-surface)]/60 px-5 py-3 sm:px-6">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!prevChapter}
                  onClick={() => prevChapter && setActiveId(prevChapter.id)}
                  className="inline-flex h-9 items-center gap-1 rounded-full border border-[var(--canto-hairline)] px-3 text-xs text-[var(--canto-ink-secondary)] transition-colors hover:border-[var(--canto-hairline-strong)] hover:text-[var(--canto-ink)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  上一课
                </button>
                <button
                  type="button"
                  onClick={handleMarkAndNext}
                  className="inline-flex h-9 items-center gap-1 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-bg-elevated)] px-3.5 text-xs font-medium text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
                >
                  {nextChapter ? (
                    <>
                      已学会，下一课
                      <ChevronRight className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      全部学完！
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {chapter.secondaryLink && (
                  <button
                    type="button"
                    onClick={() => handleDeepLink(chapter.secondaryLink!.action)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--canto-hairline-strong)] bg-[var(--canto-surface)] px-3.5 text-xs font-medium text-[var(--canto-ink)] transition-colors hover:border-[var(--canto-accent)]"
                  >
                    {chapter.secondaryLink.label}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDeepLink(chapter.deepLink.action)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--canto-cta-bg)] px-4 text-xs font-semibold text-[var(--canto-cta-ink)] shadow-md transition-transform hover:scale-[1.03]"
                >
                  <span>{chapter.deepLink.label}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
};
