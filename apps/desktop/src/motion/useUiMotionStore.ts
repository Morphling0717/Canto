import { createMicroStore } from "../utils/microStore";

export type UiMotionLevel = "full" | "reduced" | "off";

const MOTION_LEVEL_KEY = "canto_ui_motion_level_v1";
const FOLLOW_SYS_KEY = "canto_ui_motion_follow_sys_v1";

function readStoredLevel(): UiMotionLevel {
  if (typeof window === "undefined") return "full";
  try {
    const raw = window.localStorage.getItem(MOTION_LEVEL_KEY);
    if (raw === "reduced" || raw === "off") return raw;
  } catch {
    // ignore
  }
  return "full";
}

function readFollowSystem(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(FOLLOW_SYS_KEY) === "1";
  } catch {
    return false;
  }
}

function readSystemReduced(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface UiMotionState {
  level: UiMotionLevel;
  followSystem: boolean;
  systemPrefersReduced: boolean;
  setLevel: (level: UiMotionLevel) => void;
  cycleLevel: () => void;
  setFollowSystem: (enabled: boolean) => void;
  setSystemPrefersReduced: (matches: boolean) => void;
}

export function resolveEffectiveMotionLevel(
  state: Pick<UiMotionState, "level" | "followSystem" | "systemPrefersReduced">,
): UiMotionLevel {
  if (state.level === "off") return "off";
  if (state.followSystem && state.systemPrefersReduced) return "reduced";
  return state.level;
}

function syncMotionAttr(state: UiMotionState): void {
  if (typeof document === "undefined") return;
  const eff = resolveEffectiveMotionLevel(state);
  document.documentElement.setAttribute("data-canto-motion", eff);
}

const uiMotionMicroStore = createMicroStore<UiMotionState>({
  level: readStoredLevel(),
  followSystem: readFollowSystem(),
  systemPrefersReduced: readSystemReduced(),
  setLevel: (level) => {
    uiMotionMicroStore.setState({ level });
    try {
      window.localStorage.setItem(MOTION_LEVEL_KEY, level);
    } catch {
      // ignore
    }
  },
  cycleLevel: () => {
    const cur = uiMotionMicroStore.getState().level;
    const next: UiMotionLevel =
      cur === "full" ? "reduced" : cur === "reduced" ? "off" : "full";
    uiMotionMicroStore.setState({ level: next });
    try {
      window.localStorage.setItem(MOTION_LEVEL_KEY, next);
    } catch {
      // ignore
    }
  },
  setFollowSystem: (followSystem) => {
    uiMotionMicroStore.setState({ followSystem });
    try {
      window.localStorage.setItem(FOLLOW_SYS_KEY, followSystem ? "1" : "0");
    } catch {
      // ignore
    }
  },
  setSystemPrefersReduced: (systemPrefersReduced) =>
    uiMotionMicroStore.setState({ systemPrefersReduced }),
});

export function useUiMotionStore<S>(selector: (s: UiMotionState) => S): S {
  return uiMotionMicroStore.useStore(selector);
}
useUiMotionStore.getState = uiMotionMicroStore.getState;
useUiMotionStore.subscribe = uiMotionMicroStore.subscribe;

export function getEffectiveMotionLevel(): UiMotionLevel {
  return resolveEffectiveMotionLevel(useUiMotionStore.getState());
}

if (typeof window !== "undefined") {
  syncMotionAttr(useUiMotionStore.getState());
  useUiMotionStore.subscribe(syncMotionAttr);
  if (typeof window.matchMedia === "function") {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    mq.addEventListener("change", (ev) => {
      useUiMotionStore.getState().setSystemPrefersReduced(ev.matches);
    });
  }
}
