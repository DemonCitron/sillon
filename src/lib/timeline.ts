// Les goûts dans le temps : genres mois par mois, et artistes qu'on n'écoute plus.
import { normalizeName } from './enrich';
import type { HistoryStore } from './history';
import { calendarOf, isStream, monthLabel } from './historyStats';

const DAY = 86_400_000;

export interface TasteTimeline {
  /** « 2024-03 », sans trou : un mois sans écoute est là, à zéro. */
  months: string[];
  /** Genres montrés, du plus écouté au moins écouté. */
  families: string[];
  /** Part de chaque genre (0 à 1), par mois puis par genre. Le reste va dans la dernière part, « autres ». */
  shares: number[][];
  /** Heures d'écoute du mois. */
  hours: number[];
  /** Artiste le plus écouté du mois. */
  artists: (string | null)[];
}

/**
 * Part des genres, mois par mois. `familyOf` : genre d'un artiste, par nom normalisé. Chaque mois est adouci
 * avec ses deux voisins : un seul disque écouté en boucle ne doit pas faire croire à un changement de goût.
 */
export function tasteTimeline(h: HistoryStore, familyOf: Record<string, string>, maxFamilies = 6): TasteTimeline | null {
  if (!h.ts.length) return null;
  const cal = calendarOf(h);
  const first = cal.month[0];
  const span = cal.month[h.ts.length - 1] - first + 1;
  const names = h.tracks.map((t) => familyOf[normalizeName(t.artist)]);
  const total = new Map<string, number>();
  const perMonth = Array.from({ length: span }, () => new Map<string, number>());
  const artists = Array.from({ length: span }, () => new Map<string, number>());
  const ms = new Float64Array(span);
  for (let i = 0; i < h.ts.length; i++) {
    const m = cal.month[i] - first;
    ms[m] += h.ms[i];
    const artist = h.tracks[h.track[i]].artist;
    artists[m].set(artist, (artists[m].get(artist) ?? 0) + h.ms[i]);
    const f = names[h.track[i]];
    if (!f) continue;
    total.set(f, (total.get(f) ?? 0) + h.ms[i]);
    perMonth[m].set(f, (perMonth[m].get(f) ?? 0) + h.ms[i]);
  }
  const families = [...total].sort((a, b) => b[1] - a[1]).slice(0, maxFamilies).map(([f]) => f);
  if (span < 3 || families.length < 2) return null;
  const smooth = (m: number, f: string) => [m - 1, m, m, m + 1].reduce((s, x) => s + (perMonth[x]?.get(f) ?? 0), 0);
  const known = (m: number) => [m - 1, m, m, m + 1].reduce((s, x) => s + [...(perMonth[x]?.values() ?? [])].reduce((a, b) => a + b, 0), 0);
  return {
    months: Array.from({ length: span }, (_, i) => monthLabel(first + i)),
    families,
    shares: Array.from({ length: span }, (_, m) => {
      const all = known(m);
      const row = families.map((f) => (all ? smooth(m, f) / all : 0));
      return [...row, all ? Math.max(0, 1 - row.reduce((a, b) => a + b, 0)) : 0];
    }),
    hours: [...ms].map((x) => Math.round(x / 3_600_000)),
    artists: artists.map((m) => [...m].reduce<[string, number] | null>((best, e) => (!best || e[1] > best[1] ? e : best), null)?.[0] ?? null),
  };
}

export interface ForgottenArtist {
  name: string;
  streams: number;
  /** Mois écoulés depuis la dernière écoute. */
  months: number;
}

/**
 * Artistes beaucoup écoutés, puis plus du tout depuis des mois. Rien si l'historique s'arrête lui-même il y a
 * longtemps : on ne peut pas dire de quelqu'un qu'il n'écoute plus un artiste quand on ne voit plus ses écoutes.
 */
export function forgottenArtists(h: HistoryStore, now: number, minStreams = 25, minDays = 150): ForgottenArtist[] {
  if (!h.ts.length || now - h.ts[h.ts.length - 1] > 30 * DAY) return [];
  const m = new Map<string, { streams: number; last: number }>();
  for (let i = 0; i < h.ts.length; i++) {
    if (!isStream(h, i)) continue;
    const a = h.tracks[h.track[i]].artist;
    const e = m.get(a);
    if (e) {
      e.streams++;
      e.last = h.ts[i];
    } else m.set(a, { streams: 1, last: h.ts[i] });
  }
  return [...m]
    .filter(([, e]) => e.streams >= minStreams && now - e.last >= minDays * DAY)
    .map(([name, e]) => ({ name, streams: e.streams, months: Math.floor((now - e.last) / (30.4 * DAY)) }))
    .sort((a, b) => b.streams - a.streams)
    .slice(0, 12);
}
