// Fiche d'un artiste : ce que tu as de lui, ce que tu écoutes, et ce que tu as laissé de côté.
import { normalizeName } from './enrich';
import type { HistoryStore } from './history';
import { isStream } from './historyStats';
import type { EnrichedTrack, LibraryIndex } from './indexer';

const DAY = 86_400_000;

export interface ArtistSheet {
  tracks: EnrichedTrack[];
  liked: number;
  /** Écoute, si l'historique connaît cet artiste. */
  listening?: { minutes: number; streams: number; first: number; last: number; perYear: { year: number; minutes: number }[] };
  favorites: EnrichedTrack[];
  forgotten: EnrichedTrack[];
}

export function artistSheet(index: LibraryIndex, h: HistoryStore | null, id: string, name: string, now = Date.now()): ArtistSheet {
  const tracks = index.tracks.filter((t) => t.track.artists.some((a) => a.id === id));
  const plays = (t: EnrichedTrack) => t.listen?.plays ?? 0;
  const favorites = [...tracks].sort((a, b) => plays(b) - plays(a) || b.affinity - a.affinity).slice(0, 10);

  // Oublié : aimé (liké ou écouté plusieurs fois), mais plus écouté depuis six mois.
  const forgotten = tracks
    .filter((t) => {
      if (t.heavyRotation) return false;
      if (t.listen) return (t.listen.plays >= 3 || !!t.track.likedAt) && now - t.listen.last > 180 * DAY;
      return !!t.track.likedAt && now - Date.parse(t.track.likedAt) > 365 * DAY;
    })
    .sort((a, b) => plays(b) - plays(a) || b.affinity - a.affinity)
    .slice(0, 15);

  let listening: ArtistSheet['listening'];
  if (h?.ts.length) {
    const target = normalizeName(name);
    const mine = h.tracks.map((t) => normalizeName(t.artist) === target);
    const perYear = new Map<number, number>();
    let ms = 0;
    let streams = 0;
    let first = 0;
    let last = 0;
    for (let i = 0; i < h.ts.length; i++) {
      if (!mine[h.track[i]]) continue;
      ms += h.ms[i];
      if (isStream(h, i)) streams++;
      first ||= h.ts[i];
      last = h.ts[i];
      const y = new Date(h.ts[i]).getFullYear();
      perYear.set(y, (perYear.get(y) ?? 0) + h.ms[i]);
    }
    if (streams) {
      const years = [...perYear.keys()];
      const from = Math.min(...years);
      // Les années sans une écoute comptent aussi : le trou fait partie de l'histoire.
      const span = Array.from({ length: Math.max(...years) - from + 1 }, (_, i) => from + i);
      listening = { minutes: Math.round(ms / 60_000), streams, first, last, perYear: span.map((year) => ({ year, minutes: Math.round((perYear.get(year) ?? 0) / 60_000) })) };
    }
  }
  return { tracks, liked: tracks.filter((t) => t.track.likedAt).length, listening, favorites, forgotten };
}
