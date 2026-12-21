import { useRef, useSyncExternalStore } from "react";

/**
 * Shallow equality helper supporting primitives, arrays, and plain objects.
 * Used by `useShallowStore` so object-returning selectors never trigger React 19
 * `useSyncExternalStore` infinite re-render loops.
 */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== "object" ||
    a === null ||
    typeof b !== "object" ||
    b === null
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(recB, k) || !Object.is(recA[k], recB[k])) {
      return false;
    }
  }
  return true;
}

export interface MicroStore<T> {
  getState: () => T;
  setState: (updater: Partial<T> | ((prev: T) => Partial<T>)) => void;
  subscribe: (listener: (state: T) => void) => () => void;
  useStore: <S>(selector: (state: T) => S) => S;
  useShallowStore: <S>(selector: (state: T) => S) => S;
}

/**
 * Tiny zero-dependency external store built directly on React 19's `useSyncExternalStore`.
 * Keeps `index.html` strictly isolated from `zustand` / `@react-three/fiber` Rollup chunks.
 */
export function createMicroStore<T extends object>(initial: T): MicroStore<T> {
  let state = initial;
  const listeners = new Set<(s: T) => void>();

  const getState = () => state;

  const setState = (updater: Partial<T> | ((prev: T) => Partial<T>)) => {
    const patch = typeof updater === "function" ? updater(state) : updater;
    if (!patch || typeof patch !== "object") return;
    let changed = false;
    const prevRec = state as Record<string, unknown>;
    const patchRec = patch as Record<string, unknown>;
    for (const k of Object.keys(patchRec)) {
      if (!Object.is(prevRec[k], patchRec[k])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn(state));
  };

  const subscribe = (listener: (s: T) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const useStore = <S,>(selector: (s: T) => S): S =>
    useSyncExternalStore(
      (onStoreChange) => subscribe(() => onStoreChange()),
      () => selector(state),
      () => selector(state),
    );

  const useShallowStore = <S,>(selector: (s: T) => S): S => {
    const cacheRef = useRef<{ has: boolean; val: S }>({
      has: false,
      val: undefined as unknown as S,
    });
    const getSnapshot = () => {
      const next = selector(state);
      if (cacheRef.current.has && shallowEqual(cacheRef.current.val, next)) {
        return cacheRef.current.val;
      }
      cacheRef.current.has = true;
      cacheRef.current.val = next;
      return next;
    };
    return useSyncExternalStore(
      (onStoreChange) => subscribe(() => onStoreChange()),
      getSnapshot,
      getSnapshot,
    );
  };

  return { getState, setState, subscribe, useStore, useShallowStore };
}
