import React, { useEffect, useRef, useState } from "react";
import type { AppConfig, CaptureRouterConfig } from "../../types";

export type RulesBankId =
  | "all"
  | "requests"
  | "sources"
  | "audio"
  | "capture"
  | "shortcuts"
  | "danmaku";

export type PatchConfigFn = (next: AppConfig) => void;
export type UpdateCfgFn = (mutate: (latest: AppConfig) => AppConfig) => void;
export type PatchCaptureFn = (patch: Partial<CaptureRouterConfig>) => void;
export type ScheduleSliderFn = (
  key: string,
  val: number,
  commit: (latest: AppConfig, v: number) => void,
) => void;
export type ClearSliderFn = (key: string) => void;

/** Local-draft text input that commits on blur/Enter without interrupting Chinese IME composition. */
export const DraftTextInput: React.FC<{
  value: string;
  onCommit: (next: string) => void;
  placeholder?: string;
  className?: string;
}> = ({ value, onCommit, placeholder, className }) => {
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);
  const composingRef = useRef(false);
  const flushedOnEnterRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value);
    }
  }, [value]);

  const flush = () => {
    const cur = draftRef.current;
    if (cur !== value) {
      onCommit(cur);
    }
  };

  return (
    <input
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
        flushedOnEnterRef.current = false;
      }}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        setDraft(e.currentTarget.value);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        if (flushedOnEnterRef.current) {
          flushedOnEnterRef.current = false;
          return;
        }
        flush();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !composingRef.current) {
          flushedOnEnterRef.current = true;
          flush();
          e.currentTarget.blur();
        }
      }}
      placeholder={placeholder}
      className={className}
    />
  );
};

/** Local-draft integer input that allows clearing/backspacing freely and clamps on blur/Enter. */
export const DraftIntInput: React.FC<{
  value: number;
  min?: number;
  max?: number;
  onCommit: (next: number) => void;
  className?: string;
}> = ({ value, min = 0, max, onCommit, className }) => {
  const [draft, setDraft] = useState(String(value));
  const focusedRef = useRef(false);
  const flushedOnEnterRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(String(value));
    }
  }, [value]);

  const flush = () => {
    const raw = draftRef.current.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    let clamped = Math.max(min, Math.round(parsed));
    if (max !== undefined) clamped = Math.min(max, clamped);
    setDraft(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
        flushedOnEnterRef.current = false;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        if (flushedOnEnterRef.current) {
          flushedOnEnterRef.current = false;
          return;
        }
        flush();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          flushedOnEnterRef.current = true;
          flush();
          e.currentTarget.blur();
        }
      }}
      className={className}
    />
  );
};
