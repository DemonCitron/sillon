// Fil de calcul : tout ce qui relit l'historique entier se fait ici, et l'écran reste fluide pendant ce temps.
import type { HistoryStore } from './lib/history';
import { importBodies, importInto, runQuery, type QueryArgs, type QueryName } from './lib/historyQueries';
import type { Ask } from './lib/background';

const reply = (msg: unknown) => (self as unknown as { postMessage: (m: unknown) => void }).postMessage(msg);

/** Dernier historique reçu : il ne traverse qu'une fois, pas à chaque question. */
let history: HistoryStore | null = null;

self.onmessage = async (e: MessageEvent<Ask>) => {
  const { id, job, args } = e.data;
  if (e.data.history) history = e.data.history;
  try {
    const value =
      job === 'import' ? await importInto(history!, args[0] as File[])
      : job === 'bodies' ? await importBodies(args[0] as File[])
      : runQuery(job, history!, args as QueryArgs<QueryName>);
    reply({ id, value });
  } catch (err) {
    reply({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
