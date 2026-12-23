// Accès au fil de calcul depuis l'écran. Sans lui (vieux navigateur, tests), le calcul se fait sur place.
import { useEffect, useState } from 'react';
import type { HistoryStore } from './history';
import { importBodies, importInto, runQuery, type QueryArgs, type QueryName, type QueryResult } from './historyQueries';

export interface Ask {
  id: number;
  job: QueryName | 'import' | 'bodies';
  args: unknown[];
  /** Joint seulement si le fil de calcul ne l'a pas encore. */
  history?: HistoryStore;
}

type Waiting = { done: (v: unknown) => void; fail: (e: Error) => void; onSite: () => unknown };

let worker: Worker | null | undefined;
let sent: HistoryStore | null = null;
let counter = 0;
const waiting = new Map<number, Waiting>();

const available = () => worker !== null && typeof Worker !== 'undefined' && !import.meta.env.VITEST;

function start(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; value?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.error !== undefined) w?.fail(new Error(e.data.error));
      else w?.done(e.data.value);
    };
    // Le fil n'a pas pu démarrer (fichier absent hors ligne…) : ce qui attendait se calcule sur place.
    worker.onerror = () => {
      worker?.terminate();
      worker = null;
      for (const [id, w] of [...waiting]) {
        waiting.delete(id);
        void (async () => w.onSite())().then(w.done, w.fail);
      }
    };
  } catch {
    worker = null;
  }
  return worker ?? null;
}

function ask<T>(job: Ask['job'], h: HistoryStore | null, args: unknown[], onSite: () => T | Promise<T>): Promise<T> {
  const w = available() ? start() : null;
  if (!w) return Promise.resolve().then(onSite);
  const id = ++counter;
  const msg: Ask = { id, job, args };
  if (h && sent !== h) {
    msg.history = h;
    sent = h;
  }
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { done: resolve as (v: unknown) => void, fail: reject, onSite });
    w.postMessage(msg);
  });
}

export const importInBackground = (base: HistoryStore, files: File[]) => ask('import', base, [files], () => importInto(base, files));
export const bodiesInBackground = (files: File[]) => ask('bodies', null, [files], () => importBodies(files));

// Un écran déjà ouvert se rouvre avec ses chiffres, sans rien recalculer.
const results = new WeakMap<HistoryStore, Map<string, unknown>>();
const cacheOf = (h: HistoryStore) => {
  let m = results.get(h);
  if (!m) results.set(h, (m = new Map()));
  return m;
};

/**
 * Résultat d'un calcul sur l'historique. `undefined` tant que rien n'est prêt ; ensuite, l'ancien résultat reste
 * affiché pendant que le nouveau se calcule. `key` nomme les arguments quand ils sont trop gros pour servir de clé.
 */
export function useHistoryQuery<K extends QueryName>(name: K, h: HistoryStore | null, args: QueryArgs<K>, key = JSON.stringify(args)): QueryResult<K> | undefined {
  const id = `${name}:${key}`;
  const [shown, setShown] = useState<{ h: HistoryStore; value: QueryResult<K> } | null>(null);
  let hit = h ? (cacheOf(h).get(id) as QueryResult<K> | undefined) : undefined;
  if (h && hit === undefined && !available()) {
    hit = runQuery(name, h, args);
    cacheOf(h).set(id, hit);
  }
  useEffect(() => {
    if (!h) return setShown(null);
    const known = cacheOf(h).get(id) as QueryResult<K> | undefined;
    if (known !== undefined) return setShown({ h, value: known });
    let current = true;
    ask(name, h, args, () => runQuery(name, h, args)).then(
      (value) => {
        cacheOf(h).set(id, value);
        if (current) setShown({ h, value });
      },
      (e) => console.error('[sillon] calcul impossible', name, e),
    );
    return () => {
      current = false;
    };
  }, [h, id]);
  return hit ?? (h ? shown?.value : undefined);
}
