// La « Rétro » : bilan d'une année ou d'un mois d'écoute, à regarder ou à partager en image.
import { FLAG_LASTFM, FLAG_NO_DURATION, type HistoryStore } from './history';
import { artistFirstPlays, computeHistoryStats, isStream, rangeOf, topTracksWhere, type Ranked } from './historyStats';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const DAY = 86_400_000;

export interface RecapPeriod {
  id: string;
  label: string;
  from: number;
  to: number;
  previous: { from: number; to: number; label: string };
}

export function yearPeriod(year: number): RecapPeriod {
  const at = (y: number) => new Date(y, 0, 1).getTime();
  return { id: `y${year}`, label: String(year), from: at(year), to: at(year + 1), previous: { from: at(year - 1), to: at(year), label: String(year - 1) } };
}

/** `month` : 0 = janvier. */
export function monthPeriod(year: number, month: number): RecapPeriod {
  const at = (m: number) => new Date(year, m, 1).getTime();
  const prev = new Date(year, month - 1, 1);
  return {
    id: `m${year}-${month + 1}`,
    label: `${MONTHS[month]} ${year}`,
    from: at(month),
    to: at(month + 1),
    previous: { from: at(month - 1), to: at(month), label: `${MONTHS[prev.getMonth()]} ${prev.getFullYear()}` },
  };
}

/** Périodes proposées : les années, puis les mois qui contiennent des écoutes (les plus récents d'abord). */
export function recapPeriods(h: HistoryStore, months = 24): { years: RecapPeriod[]; months: RecapPeriod[] } {
  if (!h.ts.length) return { years: [], months: [] };
  const has = (p: RecapPeriod) => {
    const [a, b] = rangeOf(h, p);
    return b > a;
  };
  const first = new Date(h.ts[0]).getFullYear();
  const last = new Date(h.ts[h.ts.length - 1]);
  const years: RecapPeriod[] = [];
  for (let y = last.getFullYear(); y >= first; y--) years.push(yearPeriod(y));
  const list: RecapPeriod[] = [];
  for (let i = 0; i < months; i++) {
    const d = new Date(last.getFullYear(), last.getMonth() - i, 1);
    list.push(monthPeriod(d.getFullYear(), d.getMonth()));
  }
  return { years: years.filter(has), months: list.filter(has) };
}

export interface Recap {
  label: string;
  minutes: number;
  /** Durée en partie estimée (API, Last.fm : on compte la durée entière du titre). */
  estimated: boolean;
  streams: number;
  tracks: number;
  artists: number;
  /** Évolution du temps d'écoute par rapport à la période précédente (0,2 = +20 %), si elle est comparable. */
  change?: number;
  previousLabel: string;
  topArtists: { name: string; minutes: number }[];
  topTracks: { key: string; name: string; artist: string; streams: number }[];
  /** Classement complet, pour en faire une playlist. */
  ranking: Ranked<number>[];
  newArtists: number;
  /** Nouvel artiste le plus écouté. */
  discovery?: { name: string; streams: number };
  /** Jour le plus chargé. */
  biggestDay?: { at: number; minutes: number };
  streak: number;
  /** Moment préféré : jour de la semaine et heure. */
  peak?: { weekday: string; hour: number };
  obsession?: { name: string; artist: string; count: number };
}

export function buildRecap(h: HistoryStore, p: RecapPeriod): Recap | null {
  const [start, end] = rangeOf(h, p);
  if (end <= start) return null;
  const s = computeHistoryStats(h, p);
  if (!s.streams) return null;

  const perDay = new Map<string, { ms: number; at: number }>();
  let estimated = 0;
  for (let i = start; i < end; i++) {
    if (h.flags[i] & (FLAG_NO_DURATION | FLAG_LASTFM)) estimated++;
    const d = new Date(h.ts[i]);
    const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const e = perDay.get(k) ?? { ms: 0, at: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() };
    e.ms += h.ms[i];
    perDay.set(k, e);
  }
  const biggest = [...perDay.values()].sort((a, b) => b.ms - a.ms)[0];

  // Comparaison honnête : seulement si l'historique couvre bien toute la période précédente,
  // et sur la même durée si la période est en cours.
  const now = Date.now();
  const elapsed = Math.min(p.to, now) - p.from;
  const prev = { from: p.previous.from, to: Math.min(p.previous.from + elapsed, p.previous.to) };
  let change: number | undefined;
  if (h.ts[0] <= p.previous.from + 2 * DAY && elapsed > 2 * DAY) {
    const [a, b] = rangeOf(h, prev);
    let before = 0;
    for (let i = a; i < b; i++) before += h.ms[i];
    if (before > 0) change = s.totalMs / before - 1;
  }

  // Nouveaux artistes : première écoute de tout l'historique dans la période (sans objet si l'historique commence là).
  const known = h.ts[0] < p.from;
  const streamsByArtist = new Map<string, number>();
  if (known) {
    const fresh = new Set([...artistFirstPlays(h)].filter(([, ts]) => ts >= p.from && ts < p.to).map(([a]) => a));
    for (let i = start; i < end; i++) {
      const a = h.tracks[h.track[i]].artist;
      if (fresh.has(a) && isStream(h, i)) streamsByArtist.set(a, (streamsByArtist.get(a) ?? 0) + 1);
    }
  }
  const discovery = [...streamsByArtist.entries()].sort((a, b) => b[1] - a[1])[0];

  let peak: Recap['peak'];
  let max = 0;
  s.heatmap.forEach((row, d) =>
    row.forEach((v, hour) => {
      if (v > max) {
        max = v;
        peak = { weekday: WEEKDAYS[d], hour };
      }
    }),
  );
  const ranking = topTracksWhere(h, p, undefined, 100);
  const top = s.obsessions[0] && [...s.obsessions].sort((a, b) => b.count - a.count)[0];

  return {
    label: p.label,
    minutes: Math.round(s.totalMs / 60_000),
    estimated: estimated > (end - start) / 2,
    streams: s.streams,
    tracks: s.uniqueTracks,
    artists: s.uniqueArtists,
    change,
    previousLabel: p.previous.label,
    topArtists: s.topArtists.slice(0, 5).map((a) => ({ name: a.key, minutes: Math.round(a.ms / 60_000) })),
    topTracks: ranking.slice(0, 5).map((r) => ({ key: h.tracks[r.key].key, name: h.tracks[r.key].name, artist: h.tracks[r.key].artist, streams: r.streams })),
    ranking,
    newArtists: streamsByArtist.size,
    discovery: discovery && { name: discovery[0], streams: discovery[1] },
    biggestDay: biggest && { at: biggest.at, minutes: Math.round(biggest.ms / 60_000) },
    streak: s.longestStreak.days,
    peak,
    obsession: top && { name: h.tracks[top.track].name, artist: h.tracks[top.track].artist, count: top.count },
  };
}

export const formatDuration = (minutes: number) => (minutes >= 60 ? `${Math.round(minutes / 60).toLocaleString('fr-FR')} h` : `${minutes} min`);

/** Résumé en quelques lignes, pour une notification. */
export function recapText(r: Recap): string {
  const lines = [`${formatDuration(r.minutes)} d’écoute, ${r.streams.toLocaleString('fr-FR')} titres joués, ${r.artists.toLocaleString('fr-FR')} artistes`];
  if (r.change !== undefined) lines[0] += ` (${r.change >= 0 ? '+' : '−'}${Math.abs(Math.round(r.change * 100))} % par rapport à ${r.previousLabel})`;
  if (r.topArtists.length) lines.push(`Artistes : ${r.topArtists.slice(0, 3).map((a) => a.name).join(', ')}`);
  if (r.topTracks[0]) lines.push(`Titre n° 1 : ${r.topTracks[0].name} — ${r.topTracks[0].artist} (${r.topTracks[0].streams}×)`);
  if (r.discovery) lines.push(`Découverte : ${r.discovery.name}`);
  return lines.join('\n');
}
