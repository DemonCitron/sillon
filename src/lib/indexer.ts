// Construit une vue « enrichie » de chaque titre, sur laquelle travaillent
// l'analyse, le générateur et les suggestions.
import { profileFromTags, type ArtistProfile } from './genres';
import { FLAG_NO_DURATION, FLAG_SKIPPED, nameKey, type HistoryStore } from './history';
import { moodsFromFeatures, moodScores } from './moods';
import type { AudioFeatures, FeatureStore, Library, Mood, Source, TagStore, Track } from './types';

export interface EnrichedTrack {
  track: Track;
  year?: number;
  families: string[];
  genres: string[];
  moods: Mood[];
  moodScores?: Record<Mood, number>;
  moodSource: 'audio' | 'tags' | 'none';
  features?: AudioFeatures;
  sources: Source[];
  /** Score d'attachement : tops, écoutes récentes, présence dans plusieurs playlists. */
  affinity: number;
  /** Titre présent dans un top ou écouté récemment. */
  heavyRotation: boolean;
  /** Statistiques d'écoute tirées de l'historique importé. */
  listen?: TrackListening;
}

export interface TrackListening {
  /** Écoutes de plus de 30 s. */
  plays: number;
  /** Taux de skip, quand au moins 3 écoutes portent l'information. */
  skipRate?: number;
  first: number;
  last: number;
}

/** Écoutes par titre de l'historique. Ne dépend que de lui : inutile de tout relire quand un like ou un genre change. */
interface PlayCounts {
  plays: Uint32Array;
  withInfo: Uint32Array;
  skips: Uint32Array;
  first: Float64Array;
  last: Float64Array;
  names: string[];
}
const playCounts = new WeakMap<HistoryStore, PlayCounts>();

function playCountsOf(h: HistoryStore): PlayCounts {
  let c = playCounts.get(h);
  if (c) return c;
  const n = h.tracks.length;
  c = {
    plays: new Uint32Array(n),
    withInfo: new Uint32Array(n),
    skips: new Uint32Array(n),
    first: new Float64Array(n),
    last: new Float64Array(n),
    names: h.tracks.map((t) => nameKey(t.artist, t.name)),
  };
  for (let i = 0; i < h.ts.length; i++) {
    const t = h.track[i];
    const noInfo = (h.flags[i] & FLAG_NO_DURATION) !== 0;
    if (noInfo || h.ms[i] >= 30_000) c.plays[t]++;
    if (!noInfo) {
      c.withInfo[t]++;
      if (h.flags[i] & FLAG_SKIPPED) c.skips[t]++;
    }
    // Les écoutes sont triées par date.
    if (!c.first[t]) c.first[t] = h.ts[i];
    c.last[t] = h.ts[i];
  }
  playCounts.set(h, c);
  return c;
}

/** Le nom normalisé d'un titre ne change pas : gardé tant que le titre existe. */
const trackNames = new WeakMap<Track, string>();
const trackName = (t: Track) => {
  let k = trackNames.get(t);
  if (k === undefined) trackNames.set(t, (k = nameKey(t.artists[0]?.name ?? '', t.name)));
  return k;
};

/** Agrège l'historique par titre de la bibliothèque (rattachement par id, sinon par artiste + titre). */
export function listeningByTrack(lib: Library, h: HistoryStore): Map<string, TrackListening> {
  const c = playCountsOf(h);
  const byName = new Map<string, string>();
  for (const t of Object.values(lib.tracks)) byName.set(trackName(t), t.id);
  const acc = new Map<string, { plays: number; withInfo: number; skips: number; first: number; last: number }>();
  h.tracks.forEach((t, i) => {
    if (!c.last[i]) return;
    const id = !t.key.startsWith('n:') && lib.tracks[t.key] ? t.key : byName.get(c.names[i]);
    if (!id) return;
    const e = acc.get(id);
    if (!e) return void acc.set(id, { plays: c.plays[i], withInfo: c.withInfo[i], skips: c.skips[i], first: c.first[i], last: c.last[i] });
    e.plays += c.plays[i];
    e.withInfo += c.withInfo[i];
    e.skips += c.skips[i];
    e.first = Math.min(e.first, c.first[i]);
    e.last = Math.max(e.last, c.last[i]);
  });
  return new Map([...acc].map(([id, e]) => [id, { plays: e.plays, first: e.first, last: e.last, skipRate: e.withInfo >= 3 ? e.skips / e.withInfo : undefined }]));
}

/** Ambiances d'un titre : elles ne dépendent que de son analyse sonore. */
const moodCache = new WeakMap<AudioFeatures, { moods: Mood[]; scores: Record<Mood, number> }>();
function moodsOf(f: AudioFeatures) {
  let m = moodCache.get(f);
  if (!m) moodCache.set(f, (m = { moods: moodsFromFeatures(f), scores: moodScores(f) }));
  return m;
}

const profileCache = new WeakMap<string[], ArtistProfile>();
function profileOf(tags: string[]) {
  let p = profileCache.get(tags);
  if (!p) profileCache.set(tags, (p = profileFromTags(tags)));
  return p;
}
const NO_TAGS: string[] = [];

export interface LibraryIndex {
  tracks: EnrichedTrack[];
  byId: Map<string, EnrichedTrack>;
  artistProfiles: Map<string, ArtistProfile>;
  /** Nombre de titres par artiste. */
  artistCounts: Map<string, number>;
  coverage: { features: number; tags: number; artistsTagged: number; artistsTotal: number };
  /** Un historique d'écoute a été rattaché aux titres. */
  hasHistory: boolean;
}

const RANK_WEIGHT = { short_term: 1, medium_term: 1.5, long_term: 2 } as const;

export function buildIndex(lib: Library, tags: TagStore, features: FeatureStore, history?: HistoryStore | null): LibraryIndex {
  const listening = history?.ts.length ? listeningByTrack(lib, history) : null;
  const artistProfiles = new Map<string, ArtistProfile>();
  let artistsTagged = 0;
  for (const a of Object.values(lib.artists)) {
    const raw = tags[a.id]?.tags ?? a.spotifyGenres ?? NO_TAGS;
    const profile = profileOf(raw);
    if (profile.genres.length) artistsTagged++;
    artistProfiles.set(a.id, profile);
  }

  const artistCounts = new Map<string, number>();
  const out: EnrichedTrack[] = [];
  let withFeatures = 0;
  let withTags = 0;

  for (const track of Object.values(lib.tracks)) {
    for (const a of track.artists) artistCounts.set(a.id, (artistCounts.get(a.id) ?? 0) + 1);

    // L'artiste principal pèse le plus ; les featurings complètent.
    const families: string[] = [];
    const genres: string[] = [];
    const moodHints = new Set<Mood>();
    track.artists.forEach((a, i) => {
      const p = artistProfiles.get(a.id);
      if (!p) return;
      for (const f of i === 0 ? p.families : p.families.slice(0, 1)) if (!families.includes(f)) families.push(f);
      for (const g of i === 0 ? p.genres : p.genres.slice(0, 2)) if (!genres.includes(g)) genres.push(g);
      if (i === 0) p.moodHints.forEach((m) => moodHints.add(m));
    });
    if (genres.length) withTags++;

    const f = features[track.id] ?? undefined;
    let moods: Mood[] = [];
    let moodSource: EnrichedTrack['moodSource'] = 'none';
    if (f) {
      withFeatures++;
      moods = moodsOf(f).moods;
      moodSource = 'audio';
    } else if (moodHints.size) {
      moods = [...moodHints];
      moodSource = 'tags';
    }

    const sources: Source[] = [];
    if (track.likedAt) sources.push('liked');
    if (track.playlists.length) sources.push('playlists');
    if (Object.keys(track.topRanks).length) sources.push('top');
    if (track.lastPlayedAt) sources.push('recent');

    let affinity = track.likedAt ? 1 : 0;
    affinity += Math.min(track.playlists.length, 5) * 0.5;
    for (const [range, rank] of Object.entries(track.topRanks)) {
      affinity += RANK_WEIGHT[range as keyof typeof RANK_WEIGHT] * (1 + (50 - rank!) / 25);
    }
    if (track.lastPlayedAt) affinity += 1;
    const listen = listening?.get(track.id);
    // L'historique complet est le meilleur signal d'attachement quand il existe.
    if (listen) affinity += Math.log1p(listen.plays) * 0.8;

    const year = parseInt(track.album.releaseDate.slice(0, 4), 10);
    out.push({
      track,
      year: Number.isFinite(year) && year > 1900 ? year : undefined,
      families,
      genres,
      moods,
      moodScores: f ? moodsOf(f).scores : undefined,
      moodSource,
      features: f,
      sources,
      affinity,
      heavyRotation: Object.keys(track.topRanks).length > 0 || !!track.lastPlayedAt,
      listen,
    });
  }

  return {
    tracks: out,
    byId: new Map(out.map((t) => [t.track.id, t])),
    artistProfiles,
    artistCounts,
    coverage: {
      features: out.length ? withFeatures / out.length : 0,
      tags: out.length ? withTags / out.length : 0,
      artistsTagged,
      artistsTotal: Object.keys(lib.artists).length,
    },
    hasHistory: !!listening,
  };
}

export { artistsByImportance } from './artists';
