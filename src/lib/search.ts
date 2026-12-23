// Recherche unique : artistes, genres, playlists, titres et pages de l'app, sans accents ni majuscules.
import { FAMILY_BY_ID } from './genres';
import type { LibraryIndex } from './indexer';
import type { Library, SavedPlaylist } from './types';

export type SearchKind = 'page' | 'artist' | 'genre' | 'playlist' | 'track';
export interface SearchItem {
  kind: SearchKind;
  id: string;
  label: string;
  detail?: string;
  /** Mots qui mènent aussi à ce résultat. */
  words?: string;
  /** Départage les résultats aussi proches l'un que l'autre. */
  weight: number;
}
export const SEARCH_LABELS: Record<SearchKind, string> = { page: 'Aller à', artist: 'Artistes', genre: 'Genres', playlist: 'Playlists', track: 'Titres' };
const KINDS: SearchKind[] = ['page', 'artist', 'genre', 'playlist', 'track'];

export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ');

type Entry = SearchItem & { text: string; extra: string };

export function searchIndex(lib: Library | null, index: LibraryIndex | null, saved: SavedPlaylist[], pages: SearchItem[]): Entry[] {
  const items: SearchItem[] = [...pages];
  if (lib && index) {
    for (const [id, n] of index.artistCounts) items.push({ kind: 'artist', id, label: lib.artists[id]?.name ?? id, detail: `${n} titre${n > 1 ? 's' : ''}`, weight: n });
    const families = new Map<string, number>();
    const genres = new Map<string, number>();
    for (const t of index.tracks) {
      t.families.forEach((f) => families.set(f, (families.get(f) ?? 0) + 1));
      t.genres.forEach((g) => genres.set(g, (genres.get(g) ?? 0) + 1));
    }
    for (const [f, n] of families) items.push({ kind: 'genre', id: `f:${f}`, label: FAMILY_BY_ID[f]?.label ?? f, detail: `créer une playlist · ${n} titres`, weight: n + 1000 });
    for (const [g, n] of genres) items.push({ kind: 'genre', id: `g:${g}`, label: g, detail: `créer une playlist · ${n} titres`, weight: n });
    const ours = new Set(saved.map((s) => s.spotifyId));
    for (const p of lib.playlists) if (!ours.has(p.id)) items.push({ kind: 'playlist', id: p.id, label: p.name, detail: p.owned || p.collaborative ? `${p.trackCount} titres` : `de ${p.ownerName ?? 'quelqu’un d’autre'}`, weight: p.trackCount });
    for (const t of index.tracks) items.push({ kind: 'track', id: t.track.id, label: t.track.name, detail: t.track.artists.map((a) => a.name).join(', '), weight: t.affinity });
  }
  for (const s of saved) items.push({ kind: 'playlist', id: s.spotifyId, label: s.name, detail: `créée par Sillon · ${s.trackCount} titres`, weight: 1000 });
  return items.map((i) => ({ ...i, text: fold(i.label), extra: fold(i.words ?? '') }));
}

function score(e: Entry, q: string): number {
  if (e.text === q) return 5;
  if (e.text.startsWith(q)) return 4;
  if (e.text.includes(` ${q}`)) return 3;
  if (e.extra && ` ${e.extra}`.includes(` ${q}`)) return 2;
  return q.length >= 3 && e.text.includes(q) ? 1 : 0;
}

/** Meilleurs résultats, groupés par sorte : la sorte du résultat le plus proche passe en premier. */
export function search(entries: Entry[], query: string, perKind = 5): { kind: SearchKind; items: SearchItem[] }[] {
  const q = fold(query.trim());
  if (!q) return [{ kind: 'page', items: entries.filter((e) => e.kind === 'page').slice(0, 8) }];
  const hits = entries.map((e) => ({ e, s: score(e, q) })).filter((h) => h.s > 0);
  return KINDS.map((kind) => {
    const list = hits.filter((h) => h.e.kind === kind).sort((a, b) => b.s - a.s || b.e.weight - a.e.weight);
    return { kind, best: list[0]?.s ?? 0, items: list.slice(0, perKind).map((h) => h.e as SearchItem) };
  })
    .filter((g) => g.items.length)
    .sort((a, b) => b.best - a.best);
}
