// Calculs sur tout l'historique, appelables depuis l'écran ou depuis le fil de calcul (voir background.ts).
import { mergePlays, readExportFiles, type HistoryStore, type RawPlay } from './history';
import { computeHistoryStats, CONTEXTS, loyalArtists, moodByMoment, timeMachine, topTracksWhere, yearsSummary } from './historyStats';
import { homeWeek } from './home';
import { forgottenArtists, tasteTimeline } from './timeline';

export const QUERIES = {
  stats: computeHistoryStats,
  years: yearsSummary,
  loyal: (h: HistoryStore) => loyalArtists(h),
  machine: (h: HistoryStore, now: number) => timeMachine(h, new Date(now)),
  contexts: (h: HistoryStore, period: { from: number; to: number }) => CONTEXTS.map((c) => topTracksWhere(h, period, c.test, 40)),
  mood: moodByMoment,
  week: homeWeek,
  timeline: tasteTimeline,
  forgotten: forgottenArtists,
} satisfies Record<string, (h: HistoryStore, ...args: never[]) => unknown>;

export type QueryName = keyof typeof QUERIES;
type Tail<T extends unknown[]> = T extends [unknown, ...infer R] ? R : [];
export type QueryArgs<K extends QueryName> = Tail<Parameters<(typeof QUERIES)[K]>>;
export type QueryResult<K extends QueryName> = ReturnType<(typeof QUERIES)[K]>;

export const runQuery = <K extends QueryName>(name: K, h: HistoryStore, args: QueryArgs<K>): QueryResult<K> =>
  (QUERIES[name] as unknown as (h: HistoryStore, ...a: unknown[]) => QueryResult<K>)(h, ...args);

/** Lit des fichiers d'export et les fusionne. `store` vaut `null` s'il n'y avait rien de neuf. */
export async function importInto(base: HistoryStore, files: File[]) {
  const { plays, names, skipped } = await readExportFiles(files);
  const next = mergePlays(base, plays, names);
  return { store: next === base ? null : next, added: next.ts.length - base.ts.length, names, skipped };
}

/** Lit des fichiers d'export et prépare leur envoi au serveur, par lots (un historique dépasse souvent 300 000 écoutes). */
export async function importBodies(files: File[], size = 20_000) {
  const { plays, names, skipped } = await readExportFiles(files);
  const bodies: string[] = [];
  for (let i = 0; i < plays.length; i += size) {
    const part: RawPlay[] = plays.slice(i, i + size);
    bodies.push(JSON.stringify({ plays: part, files: i + size >= plays.length ? names : [] }));
  }
  return { bodies, names, skipped };
}
