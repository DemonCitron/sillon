// Ce que l'accueil met en avant : le moment préféré de la semaine, quelques playlists prêtes et ce qui mérite un coup d'œil.
import type { HistoryStore } from './history';
import { computeHistoryStats, topTracksWhere, type Ranked } from './historyStats';
import type { LibraryIndex } from './indexer';
import { buildSuggestions, type Suggestion, type SuggestionKind } from './suggestions';

const DAY = 86_400_000;
export const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const SLOTS = [
  { id: 'nuit', from: 0, to: 6 },
  { id: 'matin', from: 6, to: 12 },
  { id: 'après-midi', from: 12, to: 18 },
  { id: 'soir', from: 18, to: 24 },
];
/** En dessous, une « habitude » ne serait que du hasard. */
const MIN_PLAYS = 80;

export interface Moment {
  /** « vendredi soir ». */
  label: string;
  minutes: number;
  /** Combien de fois plus que sur un créneau moyen. */
  ratio: number;
  tracks: Ranked<number>[];
}

export interface HomeWeek {
  /** Minutes par jour (lundi = 0) et par heure. */
  heatmap: number[][];
  plays: number;
  moment: Moment | null;
}

/** Les 90 derniers jours d'écoute, vus comme une semaine type. */
export function homeWeek(h: HistoryStore | null): HomeWeek | null {
  if (!h?.ts.length) return null;
  const period = { from: h.ts[h.ts.length - 1] - 90 * DAY, to: Infinity };
  const s = computeHistoryStats(h, period);
  let moment: Moment | null = null;
  if (s.streams >= MIN_PLAYS) {
    let best = { day: 0, slot: SLOTS[0], minutes: 0 };
    s.heatmap.forEach((row, day) => {
      for (const slot of SLOTS) {
        const minutes = row.slice(slot.from, slot.to).reduce((a, b) => a + b, 0);
        if (minutes > best.minutes) best = { day, slot, minutes };
      }
    });
    const average = s.heatmap.flat().reduce((a, b) => a + b, 0) / (7 * SLOTS.length);
    const jsDay = (best.day + 1) % 7;
    moment = {
      label: `${WEEKDAYS[best.day]} ${best.slot.id}`,
      minutes: Math.round(best.minutes),
      ratio: average ? best.minutes / average : 1,
      tracks: topTracksWhere(h, period, (d) => d.getDay() === jsDay && d.getHours() >= best.slot.from && d.getHours() < best.slot.to, 60),
    };
  }
  return { heatmap: s.heatmap, plays: s.streams, moment };
}

// Les suggestions regroupent toute la bibliothèque : calculées une fois par version de l'index, et partagées entre les écrans.
const cache = new WeakMap<LibraryIndex, Map<number, Suggestion[]>>();
export function suggestionsFor(index: LibraryIndex, artistName: (id: string) => string, seed = 42): Suggestion[] {
  const bySeed = cache.get(index) ?? new Map<number, Suggestion[]>();
  cache.set(index, bySeed);
  let list = bySeed.get(seed);
  if (!list) bySeed.set(seed, (list = buildSuggestions(index, artistName, seed)));
  return list;
}

const ORDER: SuggestionKind[] = ['ambiance', 'rediscover', 'mood', 'genre', 'era', 'artist'];

/** Quelques playlists variées, différentes chaque jour : une de chaque sorte, puis on recommence. */
export function dailyPicks(suggestions: Suggestion[], n = 6, day = Math.floor(Date.now() / DAY)): Suggestion[] {
  const groups = ORDER.map((k) => suggestions.filter((s) => s.kind === k)).filter((g) => g.length);
  const out: Suggestion[] = [];
  for (let round = 0; out.length < Math.min(n, suggestions.length); round++) {
    for (const g of groups) if (round < g.length && out.length < n) out.push(g[(day + round) % g.length]);
  }
  return out;
}
