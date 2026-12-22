// Import des scrobbles Last.fm : l'historique d'avant Spotify, ou d'autres apps.
// Last.fm ne donne ni la durée d'écoute ni les skips : on prend la durée du titre quand on la connaît.
import { songKey } from './dedupe';
import { FLAG_LASTFM, FLAG_NO_DURATION, type HistoryStore, type RawPlay } from './history';
import { fetchWithRetry, serverHeaders, sleep } from './http';
import type { Library } from './types';

const API = 'https://ws.audioscrobbler.com/2.0/';
const PAGE = 200;
/** Durée retenue pour un titre inconnu (3 min 30). */
const DEFAULT_MS = 210_000;

interface RawScrobble {
  name: string;
  artist: { '#text'?: string; name?: string };
  album?: { '#text'?: string };
  date?: { uts: string };
  '@attr'?: { nowplaying?: string };
}

export interface Scrobble {
  ts: number;
  name: string;
  artist: string;
  album: string;
}

async function page(user: string, key: string, n: number, from: number, to: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ method: 'user.getrecenttracks', user, api_key: key, format: 'json', limit: String(PAGE), page: String(n), to: String(to) });
  if (from) params.set('from', String(from));
  const res = await fetchWithRetry(`${API}?${params}`, { signal, headers: serverHeaders() });
  const json = await res.json().catch(() => ({}));
  if (json.error || !res.ok) {
    if (json.error === 6) throw new Error(`Last.fm : le compte « ${user} » n’existe pas.`);
    if (json.error === 17) throw new Error('Last.fm : cet historique est privé. Décoche « Hide recent listening information » dans tes réglages Last.fm.');
    if (json.error === 10) throw new Error('Last.fm : clé API invalide.');
    throw new Error(`Last.fm : ${json.message ?? res.status}`);
  }
  const raw = json.recenttracks?.track ?? [];
  const list: RawScrobble[] = Array.isArray(raw) ? raw : [raw];
  return { list, pages: Number(json.recenttracks?.['@attr']?.totalPages ?? 1) };
}

/** Tous les scrobbles depuis `since` (ms). La borne haute est figée au départ : les pages ne glissent pas pendant l'import. */
export async function fetchScrobbles(
  opts: { user: string; key: string; since?: number },
  onProgress?: (label: string, done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Scrobble[]> {
  const from = opts.since ? Math.floor(opts.since / 1000) + 1 : 0;
  const to = Math.floor(Date.now() / 1000);
  const out: Scrobble[] = [];
  let pages = 1;
  for (let n = 1; n <= pages; n++) {
    if (n > 1) await sleep(220, signal); // limite de courtoisie : 5 requêtes par seconde
    const r = await page(opts.user, opts.key, n, from, to, signal);
    pages = r.pages;
    for (const t of r.list) {
      // Le titre en cours d'écoute n'a pas encore de date.
      if (!t.date?.uts || t['@attr']?.nowplaying) continue;
      out.push({ ts: Number(t.date.uts) * 1000, name: t.name, artist: t.artist['#text'] ?? t.artist.name ?? '', album: t.album?.['#text'] ?? '' });
    }
    onProgress?.('Scrobbles Last.fm', n, pages);
  }
  return out;
}

/** Dernier scrobble déjà importé : un nouvel import repart de là. */
export function lastScrobble(h: HistoryStore | null): number {
  if (h) for (let i = h.ts.length - 1; i >= 0; i--) if (h.flags[i] & FLAG_LASTFM) return h.ts[i];
  return 0;
}

/** Écart toléré entre l'heure d'un scrobble et celle de la même écoute côté Spotify. */
const TOLERANCE = 10 * 60_000;

/**
 * Scrobbles → écoutes, sans ceux déjà connus par Spotify (même morceau au même moment) : beaucoup de comptes
 * Last.fm sont alimentés par Spotify, tout compterait double.
 */
export function playsFromScrobbles(scrobbles: Scrobble[], h: HistoryStore | null, lib: Library | null): RawPlay[] {
  const durations = new Map<string, number>();
  for (const t of Object.values(lib?.tracks ?? {})) durations.set(songKey(t.name, t.artists[0]?.name ?? ''), t.durationMs);
  const known = new Map<string, number[]>();
  if (h) {
    const keys = h.tracks.map((t) => songKey(t.name, t.artist));
    for (let i = 0; i < h.ts.length; i++) {
      const k = keys[h.track[i]];
      const list = known.get(k);
      if (list) list.push(h.ts[i]);
      else known.set(k, [h.ts[i]]);
    }
  }
  const covered = (times: number[] | undefined, from: number, to: number) => {
    if (!times) return false;
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < times.length && times[lo] <= to;
  };
  const out: RawPlay[] = [];
  for (const s of scrobbles) {
    if (!s.name || !s.artist) continue;
    const key = songKey(s.name, s.artist);
    const ms = durations.get(key) ?? DEFAULT_MS;
    if (covered(known.get(key), s.ts - 60_000, s.ts + ms + TOLERANCE)) continue;
    out.push({ ts: s.ts, ms, name: s.name, artist: s.artist, album: s.album, flags: FLAG_NO_DURATION | FLAG_LASTFM });
  }
  return out;
}
