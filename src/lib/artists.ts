import type { Library } from './types';

/** Artistes triés par nombre de titres (ordre d'enrichissement : les plus utiles d'abord). */
export function artistsByImportance(lib: Library): string[] {
  const counts = new Map<string, number>();
  for (const t of Object.values(lib.tracks)) {
    t.artists.forEach((a, i) => counts.set(a.id, (counts.get(a.id) ?? 0) + (i === 0 ? 1 : 0.3)));
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
