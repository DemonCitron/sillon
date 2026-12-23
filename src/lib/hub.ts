// Partage de données qui ne redessine que ce qui en a besoin. Chaque composant lit un « reflet » des données :
// on retient ce qu'il a lu, et il n'est prévenu que si l'une de ces valeurs-là change. Avant, chaque pas de
// l'analyse ou de la lecture redessinait tout ce qui était affiché.
import { useState, useSyncExternalStore } from 'react';

export interface Hub<T extends object> {
  get: () => T;
  set: (next: T) => void;
  subscribe: (listener: () => void) => () => void;
  /** Une action, toujours la même fonction, qui appelle la version la plus récente. */
  action: (key: keyof T) => unknown;
}

export function createHub<T extends object>(initial: T): Hub<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  const actions = new Map<keyof T, unknown>();
  return {
    get: () => value,
    set: (next) => {
      value = next;
      for (const l of [...listeners]) l();
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    action: (key) => {
      let a = actions.get(key);
      if (!a) actions.set(key, (a = (...args: unknown[]) => (value[key] as (...x: unknown[]) => unknown)(...args)));
      return a;
    },
  };
}

/** Reflet d'un composant : les valeurs qu'il a lues, et un numéro qui avance quand l'une d'elles change. */
export function createView<T extends object>(hub: Hub<T>, asValue: ReadonlySet<keyof T>) {
  const read = new Map<keyof T, unknown>();
  let version = 0;
  const view = new Proxy({} as T, {
    get: (_, k) => {
      const key = k as keyof T;
      const v = hub.get()[key];
      if (typeof v === 'function' && !asValue.has(key)) return hub.action(key);
      if (!read.has(key)) read.set(key, v);
      return v;
    },
    has: (_, k) => k in hub.get(),
  });
  const snapshot = () => {
    const now = hub.get();
    let changed = false;
    for (const [k, v] of read) {
      if (Object.is(v, now[k])) continue;
      read.set(k, now[k]);
      changed = true;
    }
    if (changed) version++;
    return version;
  };
  return { view, snapshot };
}

export function useHub<T extends object>(hub: Hub<T>, asValue: ReadonlySet<keyof T>): T {
  const [{ view, snapshot }] = useState(() => createView(hub, asValue));
  useSyncExternalStore(hub.subscribe, snapshot, snapshot);
  return view;
}
