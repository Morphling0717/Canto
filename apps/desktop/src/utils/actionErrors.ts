type ErrorReporter = (title: string, detail: string) => void;

let activeReporter: ErrorReporter | null = null;
const lastReportByKey = new Map<string, number>();

/** Register the desktop toast dispatcher once from `App.tsx`. */
export function registerActionErrorReporter(reporter: ErrorReporter | null): void {
  activeReporter = reporter;
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/**
 * Surface user-triggered action errors cleanly to the toast stack instead of silently
 * swallowing failures in `.catch(() => {})`. Deduplicates rapid repeats per action label.
 */
export function reportActionError(actionLabel: string, err: unknown): void {
  const detail = formatErrorMessage(err);
  const now = Date.now();
  const prev = lastReportByKey.get(actionLabel) ?? 0;
  if (now - prev < 2000) return;
  lastReportByKey.set(actionLabel, now);

  if (activeReporter) {
    activeReporter(`${actionLabel}失败`, detail);
  } else if (typeof console !== "undefined") {
    console.warn(`[Canto] ${actionLabel} failed:`, err);
  }
}
