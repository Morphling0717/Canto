import { useSyncExternalStore } from "react";

export interface MicroStore<T> {
  getState: () => T;
  setState: (updater: Partial<T> | ((prev: T) => Partial<T>)) => void;
  subscribe: (listener: (state: T) => void) => () => void;
  useStore: <S>(selector: (state: T) => S) => S;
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

  return { getState, setState, subscribe, useStore };
}
