import { dedupeSongs, SongSet, trackRef } from './dedupe';
import { FAMILY_BY_ID } from './genres';
import type { EnrichedTrack, LibraryIndex } from './indexer';
import { MOOD_BY_ID } from './moods';
import { priorityOrder, SELECTING_SORTS, sortTracks, SORT_LABELS } from './ordering';
import type { AudioFeatures, Range, Rule, SavedPlaylist, Stage } from './types';

export const defaultRule = (): Rule => ({
  families: [],
  genres: [],
  moods: [],
  artistsInclude: [],
  artistsExclude: [],
  sources: [],
  explicit: 'any',
  maxTracks: 50,
  maxPerArtist: 0,
  sort: 'shuffle',
  seed: Math.floor(Math.random() * 1e9),
});

/** Une playlist Spotify ne peut pas contenir plus de titres. */
export const SPOTIFY_MAX_TRACKS = 10_000;
/** Nombre de titres demandé, 0 voulant dire « illimité ». */
const limitOf = (rule: Rule) => Math.min(rule.maxTracks || SPOTIFY_MAX_TRACKS, SPOTIFY_MAX_TRACKS);

const DAY = 86_400_000;
const FEATURE_KEYS = ['energy', 'valence', 'danceability', 'acousticness', 'instrumentalness', 'tempo'] as const;

export function usesFeatures(rule: Rule): boolean {
  return FEATURE_KEYS.some((k) => rule[k]) || rule.sort === 'harmonic' || rule.sort === 'energy_arc' || !!rule.stages?.length;
}

const inRange = (v: number, r?: Range) => !r || (v >= r[0] && v <= r[1]);

export function usesHistory(rule: Rule): boolean {
  return !!(rule.minPlays || rule.notPlayedForDays || rule.playedWithinDays || rule.maxSkipRate !== undefined || rule.discoveredWithinDays);
}

export interface FilterReport {
  matched: EnrichedTrack[];
  /** Titres écartés uniquement parce qu'il leur manque des audio-features. */
  missingFeatures: number;
}

/** Titres qui correspondent aux critères (les exclusions manuelles `rule.excluded` sont appliquées par `generate`). */
export function filterTracks(index: LibraryIndex, rule: Rule, pool?: Set<string>, now = Date.now()): FilterReport {
  const ranges = FEATURE_KEYS.filter((k) => rule[k]);
  const include = new Set(rule.artistsInclude);
  const exclude = new Set(rule.artistsExclude);
  const historyFilter = usesHistory(rule);
  const inPlaylists = new Set(rule.playlistsInclude);
  // Un morceau de la playlist à éviter l'est sous toutes ses versions (single, album, remaster…).
  const outPlaylists = new Set(rule.playlistsExclude);
  const avoided = new SongSet();
  if (outPlaylists.size) for (const t of index.tracks) if (t.track.playlists.some((p) => outPlaylists.has(p))) avoided.add(trackRef(t.track));
  let missingFeatures = 0;

  const matched = index.tracks.filter((t) => {
    const tr = t.track;
    if (pool && !pool.has(tr.id)) return false;
    if (rule.sources.length && !rule.sources.some((s) => t.sources.includes(s))) return false;
    if (include.size && !tr.artists.some((a) => include.has(a.id))) return false;
    if (exclude.size && tr.artists.some((a) => exclude.has(a.id))) return false;
    if (rule.families.length && !rule.families.some((f) => t.families.includes(f))) return false;
    if (rule.genres.length && !rule.genres.some((g) => t.genres.includes(g))) return false;
    if (rule.moods.length && !rule.moods.some((m) => t.moods.includes(m))) return false;
    if (rule.familiesExclude?.some((f) => t.families.includes(f))) return false;
    if (rule.genresExclude?.some((g) => t.genres.includes(g))) return false;
    if (rule.moodsExclude?.some((m) => t.moods.includes(m))) return false;
    if (inPlaylists.size && !tr.playlists.some((p) => inPlaylists.has(p))) return false;
    if (outPlaylists.size && avoided.has(trackRef(tr))) return false;
    if (rule.yearMin && (!t.year || t.year < rule.yearMin)) return false;
    if (rule.yearMax && (!t.year || t.year > rule.yearMax)) return false;
    if (rule.addedWithinDays || rule.addedBeforeDays) {
      if (!tr.likedAt) return false;
      const age = (now - Date.parse(tr.likedAt)) / DAY;
      if (rule.addedWithinDays && age > rule.addedWithinDays) return false;
      if (rule.addedBeforeDays && age < rule.addedBeforeDays) return false;
    }
    if (rule.excludeHeavyRotation && t.heavyRotation) return false;
    if (rule.maxDurationMin && tr.durationMs > rule.maxDurationMin * 60_000) return false;
    if (rule.explicit === 'exclude' && tr.explicit) return false;
    if (rule.explicit === 'only' && !tr.explicit) return false;
    if (historyFilter) {
      const l = t.listen;
      const daysSince = (ts: number) => (now - ts) / DAY;
      if (rule.minPlays && (l?.plays ?? 0) < rule.minPlays) return false;
      if (rule.notPlayedForDays && l && daysSince(l.last) < rule.notPlayedForDays) return false;
      if (rule.playedWithinDays && (!l || daysSince(l.last) > rule.playedWithinDays)) return false;
      if (rule.maxSkipRate !== undefined && l?.skipRate !== undefined && l.skipRate > rule.maxSkipRate) return false;
      if (rule.discoveredWithinDays && (!l || daysSince(l.first) > rule.discoveredWithinDays)) return false;
    }
    if (ranges.length) {
      if (!t.features) {
        missingFeatures++;
        return false;
      }
      for (const k of ranges) if (!inRange(t.features[k as keyof AudioFeatures], rule[k])) return false;
    }
    return true;
  });
  return { matched, missingFeatures };
}

/**
 * Applique le plafond par artiste en respectant l'ordre de priorité donné, jusqu'à `limit` titres
 * et `maxMs` de durée cumulée.
 */
export function capPerArtist(tracks: EnrichedTrack[], max: number, limit: number, maxMs = Infinity): EnrichedTrack[] {
  const counts = new Map<string, number>();
  const out: EnrichedTrack[] = [];
  let total = 0;
  for (const t of tracks) {
    if (out.length >= limit || maxMs - total < 90_000) break;
    const a = t.track.artists[0]?.id ?? '';
    const c = counts.get(a) ?? 0;
    if (max > 0 && c >= max) continue;
    // Titre trop long pour le temps restant : on cherche plus court.
    if (total + t.track.durationMs > maxMs) continue;
    counts.set(a, c + 1);
    out.push(t);
    total += t.track.durationMs;
  }
  return out;
}

/**
 * Ajuste une sélection pour tomber sur une durée précise : un titre de plus, ou l'échange d'un titre contre un
 * autre plus long ou plus court. Quelques essais suffisent à finir à quelques secondes près.
 */
export function fitDuration(picked: EnrichedTrack[], candidates: EnrichedTrack[], targetMs: number, maxPerArtist = 0, locked = new Set<EnrichedTrack>()): EnrichedTrack[] {
  const out = [...picked];
  const artist = (t: EnrichedTrack) => t.track.artists[0]?.id ?? '';
  const spare = candidates.slice(0, 600);
  for (let step = 0; step < 4; step++) {
    const gap = targetMs - out.reduce((s, t) => s + t.track.durationMs, 0);
    if (Math.abs(gap) <= 5000) break;
    const used = new Set(out);
    const counts = new Map<string, number>();
    for (const t of out) counts.set(artist(t), (counts.get(artist(t)) ?? 0) + 1);
    const fits = (t: EnrichedTrack, instead?: EnrichedTrack) => !maxPerArtist || (counts.get(artist(t)) ?? 0) - (instead && artist(instead) === artist(t) ? 1 : 0) < maxPerArtist;
    let best = { left: Math.abs(gap), at: -1, track: null as EnrichedTrack | null };
    for (const t of spare) {
      if (used.has(t)) continue;
      const added = Math.abs(gap - t.track.durationMs);
      if (added < best.left && fits(t)) best = { left: added, at: out.length, track: t };
      for (let i = 0; i < out.length; i++) {
        if (locked.has(out[i])) continue;
        const swapped = Math.abs(gap - (t.track.durationMs - out[i].track.durationMs));
        if (swapped < best.left && fits(t, out[i])) best = { left: swapped, at: i, track: t };
      }
    }
    if (!best.track) break;
    out[best.at] = best.track;
  }
  return out;
}

/** Fin de trajet : on garde pour le dernier morceau un titre aimé, plutôt posé, au lieu de couper n'importe où. */
function softLanding(tracks: EnrichedTrack[]): EnrichedTrack[] {
  if (tracks.length < 3) return tracks;
  const energy = (t: EnrichedTrack) => t.features?.energy ?? 0.5;
  const median = tracks.map(energy).sort((a, b) => a - b)[Math.floor(tracks.length / 2)];
  const last = tracks.filter((t) => energy(t) <= median).reduce((best, t) => (t.affinity > best.affinity ? t : best));
  return [...tracks.filter((t) => t !== last), last];
}

/** Version préférée d'un morceau : likée, la plus écoutée / appréciée, avec audio-features. */
const preference = (t: EnrichedTrack) => (t.track.likedAt ? 100 : 0) + t.affinity + (t.features ? 0.5 : 0);

export interface GeneratedPlaylist {
  tracks: EnrichedTrack[];
  matchedCount: number;
  missingFeatures: number;
  /** Autres versions d'un morceau déjà présent, écartées. */
  duplicatesRemoved: number;
  /** Playlist en étapes : ce que chacune contient vraiment. */
  stages?: { label: string; count: number; minutes: number; wanted: number }[];
}

// ---------- Playlists en étapes ----------

export const STAGE_PRESETS: { label: string; stages: Stage[] }[] = [
  {
    label: '🏋️ Séance de sport',
    stages: [
      { label: 'Échauffement', minutes: 10, energy: [0.4, 0.75], flow: 'up' },
      { label: 'Effort', minutes: 35, energy: [0.75, 1], flow: 'mix' },
      { label: 'Retour au calme', minutes: 10, energy: [0, 0.5], flow: 'down' },
    ],
  },
  {
    label: '⏱️ Fractionné',
    stages: [
      { label: 'Échauffement', minutes: 10, energy: [0.4, 0.75], flow: 'up' },
      { label: 'Vite 1', minutes: 8, energy: [0.8, 1], tempo: [140, 200], flow: 'mix' },
      { label: 'Récupération', minutes: 4, energy: [0.2, 0.55], flow: 'mix' },
      { label: 'Vite 2', minutes: 8, energy: [0.8, 1], tempo: [140, 200], flow: 'mix' },
      { label: 'Retour au calme', minutes: 8, energy: [0, 0.5], flow: 'down' },
    ],
  },
  {
    label: '🥂 Soirée',
    stages: [
      { label: 'Apéro', minutes: 60, energy: [0.3, 0.65], flow: 'up' },
      { label: 'On danse', minutes: 120, energy: [0.7, 1], flow: 'mix' },
      { label: 'Fin de soirée', minutes: 30, energy: [0.1, 0.5], flow: 'down' },
    ],
  },
];

const fitsStage = (t: EnrichedTrack, s: Stage) => !!t.features && inRange(t.features.energy, s.energy) && inRange(t.features.tempo, s.tempo);

/** Remplit chaque étape à sa durée, sans reprendre un titre d'une étape à l'autre. */
function fillStages(stages: Stage[], pinned: EnrichedTrack[], candidates: EnrichedTrack[], rule: Rule) {
  const used = new Set<EnrichedTrack>();
  const perArtist = new Map<string, number>();
  const artist = (t: EnrichedTrack) => t.track.artists[0]?.id ?? '';
  // Un titre épinglé va dans la première étape qui lui ressemble, à défaut dans la plus longue.
  const longest = stages.reduce((best, s, i) => (s.minutes > stages[best].minutes ? i : best), 0);
  const pinnedByStage = stages.map((): EnrichedTrack[] => []);
  for (const t of pinned) {
    const i = stages.findIndex((s) => fitsStage(t, s));
    pinnedByStage[i === -1 ? longest : i].push(t);
    perArtist.set(artist(t), (perArtist.get(artist(t)) ?? 0) + 1);
  }
  const tracks: EnrichedTrack[] = [];
  const report: NonNullable<GeneratedPlaylist['stages']> = [];
  for (const [i, s] of stages.entries()) {
    const picked = [...pinnedByStage[i]];
    let left = s.minutes * 60_000 - picked.reduce((sum, t) => sum + t.track.durationMs, 0);
    for (const t of candidates) {
      if (left < 90_000) break;
      if (used.has(t) || !fitsStage(t, s) || t.track.durationMs > left + 60_000) continue;
      const n = perArtist.get(artist(t)) ?? 0;
      if (rule.maxPerArtist > 0 && n >= rule.maxPerArtist) continue;
      used.add(t);
      perArtist.set(artist(t), n + 1);
      picked.push(t);
      left -= t.track.durationMs;
    }
    const seed = rule.seed + i;
    tracks.push(...sortTracks(picked, s.flow === 'up' ? 'energy_asc' : s.flow === 'down' ? 'energy_desc' : 'shuffle', seed));
    report.push({ label: s.label, count: picked.length, minutes: Math.round(picked.reduce((sum, t) => sum + t.track.durationMs, 0) / 60_000), wanted: s.minutes });
  }
  return { tracks, report };
}

/** `pool` restreint la génération à un sous-ensemble de titres (ex. une ambiance détectée). */
export function generate(index: LibraryIndex, rule: Rule, pool?: Set<string>): GeneratedPlaylist {
  const banned = new Set(rule.excluded ?? []);
  // Les titres épinglés à la main passent avant tout, quels que soient les critères.
  const pinnedIds = new Set<string>();
  const pinned = (rule.pinned ?? [])
    .filter((id) => !banned.has(id) && !pinnedIds.has(id) && pinnedIds.add(id))
    .map((id) => index.byId.get(id))
    .filter((t): t is EnrichedTrack => !!t);
  const filtered = filterTracks(index, rule, pool);
  let matched = filtered.matched.filter((t) => !pinnedIds.has(t.track.id));

  // Une seule version par morceau : celle qu'on préfère, quel que soit le tirage.
  let duplicatesRemoved = 0;
  if (!rule.keepVersions) {
    const seen = new SongSet();
    pinned.forEach((t) => seen.add(trackRef(t.track)));
    const byPreference = [...matched].sort((a, b) => preference(b) - preference(a) || a.track.id.localeCompare(b.track.id));
    const { kept, removed } = dedupeSongs(byPreference, (t) => trackRef(t.track), seen);
    duplicatesRemoved = removed.length;
    const keep = new Set(kept);
    matched = matched.filter((t) => keep.has(t));
  }

  if (rule.stages?.length) {
    const candidates = priorityOrder(matched, rule.sort === 'affinity', rule.seed).filter((t) => !banned.has(t.track.id));
    const { tracks, report } = fillStages(rule.stages, pinned, candidates, rule);
    const withoutFeatures = candidates.filter((t) => !t.features).length;
    return {
      tracks,
      matchedCount: candidates.length - withoutFeatures + pinned.length,
      missingFeatures: filtered.missingFeatures + withoutFeatures,
      duplicatesRemoved,
      stages: report,
    };
  }

  // Sélection d'abord (aléatoire ou par affinité), mise en ordre ensuite :
  // sinon « énergie croissante » + limite 50 ne garderait que les 50 titres les plus calmes.
  // Les exclusions sont retirées après le tirage : retirer un titre de l'aperçu ne rebat pas les autres.
  const room = Math.max(0, limitOf(rule) - pinned.length);
  const budget = rule.maxMinutes ? rule.maxMinutes * 60_000 - pinned.reduce((s, t) => s + t.track.durationMs, 0) : Infinity;
  // Pour les tris chronologiques ou par écoutes, on veut les plus récents/anciens/écoutés de tout le filtre.
  const order = SELECTING_SORTS.includes(rule.sort) ? sortTracks(matched, rule.sort, rule.seed) : priorityOrder(matched, rule.sort === 'affinity', rule.seed);
  const candidates = order.filter((t) => !banned.has(t.track.id));
  const picked = capPerArtist(candidates, rule.maxPerArtist, room, budget);
  if (rule.maxMinutes && rule.exactMinutes) {
    const fitted = fitDuration([...pinned, ...picked], candidates, rule.maxMinutes * 60_000, rule.maxPerArtist, new Set(pinned));
    const sorted = sortTracks(fitted, rule.sort, rule.seed);
    return {
      tracks: rule.sort === 'shuffle' || rule.sort === 'affinity' ? softLanding(sorted) : sorted,
      matchedCount: candidates.length + pinned.length,
      missingFeatures: filtered.missingFeatures,
      duplicatesRemoved,
    };
  }
  const tracks = sortTracks([...pinned, ...picked], rule.sort, rule.seed);
  return { tracks, matchedCount: candidates.length + pinned.length, missingFeatures: filtered.missingFeatures, duplicatesRemoved };
}

/** La recette ne trouve plus rien : la playlist Spotify ne doit surtout pas être vidée. */
export class EmptyResultError extends Error {
  constructor(name: string) {
    super(`« ${name} » : aucun titre ne correspond plus à la recette. La playlist est laissée telle quelle.`);
  }
}

/**
 * Nouveau tirage d'une playlist vivante : génère selon la recette (nouvelle graine), en gardant
 * les titres épinglés absents de la bibliothèque (ajoutés depuis la recherche Spotify).
 * Lève EmptyResultError si rien ne correspond.
 */
export function livingRefresh(index: LibraryIndex, saved: SavedPlaylist, seed = Math.floor(Math.random() * 1e9)): { rule: Rule; uris: string[] } {
  const rule = { ...saved.rule, seed };
  const { tracks } = generate(index, rule, saved.pool ? new Set(saved.pool) : undefined);
  const banned = new Set(rule.excluded ?? []);
  const extra = (rule.pinned ?? []).filter((id) => !index.byId.has(id) && !banned.has(id)).map((id) => `spotify:track:${id}`);
  const uris = [...tracks.map((t) => t.track.uri), ...extra].slice(0, SPOTIFY_MAX_TRACKS);
  // Il ne resterait que les épinglés (ou rien) : la recette ne trouve plus rien.
  const pinned = new Set(rule.pinned ?? []);
  if (!uris.length || (tracks.every((t) => pinned.has(t.track.id)) && uris.length < Math.min(limitOf(rule), saved.trackCount))) throw new EmptyResultError(saved.name);
  return { rule, uris };
}

// ---------- Nom et description automatiques ----------

export const formatMinutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}` : `${m} min`);

export function describeRule(rule: Rule, artistName: (id: string) => string, playlistName?: (id: string) => string | undefined): { name: string; description: string } {
  const parts: string[] = [];
  const names = (ids: string[]) => ids.map((id) => playlistName?.(id)).filter(Boolean).slice(0, 2).map((n) => `« ${n} »`).join(', ');
  if (rule.stages?.length) parts.push(rule.stages.map((s) => s.label.toLowerCase()).join(' → '));
  const from = names(rule.playlistsInclude ?? []);
  if (from) parts.push(`depuis ${from}`);
  if (rule.moods.length) parts.push(rule.moods.map((m) => MOOD_BY_ID[m].label).join(' / '));
  if (rule.families.length) parts.push(rule.families.map((f) => FAMILY_BY_ID[f]?.label ?? f).join(' / '));
  if (rule.genres.length) parts.push(rule.genres.slice(0, 3).join(', '));
  if (rule.artistsInclude.length) parts.push(rule.artistsInclude.slice(0, 3).map(artistName).join(', '));
  if (rule.yearMin || rule.yearMax) {
    if (rule.yearMin && rule.yearMax && Math.floor(rule.yearMin / 10) === Math.floor(rule.yearMax / 10) && rule.yearMax - rule.yearMin === 9) {
      parts.push(`Années ${String(rule.yearMin).slice(2)}`);
    } else parts.push(`${rule.yearMin ?? '…'}–${rule.yearMax ?? '…'}`);
  }
  if (rule.addedWithinDays) parts.push(`ajouts des ${rule.addedWithinDays} derniers jours`);
  if (rule.excludeHeavyRotation) parts.push('pépites oubliées');
  if (rule.tempo) parts.push(`${rule.tempo[0]}–${rule.tempo[1]} BPM`);
  const pct = (r: Range) => `${Math.round(r[0] * 100)}–${Math.round(r[1] * 100)}%`;
  if (rule.energy) parts.push(`énergie ${pct(rule.energy)}`);
  if (rule.valence) parts.push(`positivité ${pct(rule.valence)}`);
  if (rule.minPlays) parts.push(`écoutés ${rule.minPlays}+ fois`);
  if (rule.notPlayedForDays) parts.push(`pas écoutés depuis ${rule.notPlayedForDays} j`);
  if (rule.playedWithinDays) parts.push(`écoutés ces ${rule.playedWithinDays} j`);
  if (rule.discoveredWithinDays) parts.push(`découverts ces ${rule.discoveredWithinDays} j`);
  if (rule.instrumentalness) parts.push(rule.instrumentalness[0] >= 0.5 ? 'instrumental' : `instrumental ${pct(rule.instrumentalness)}`);
  const without = [
    ...(rule.familiesExclude ?? []).map((f) => FAMILY_BY_ID[f]?.label ?? f),
    ...(rule.genresExclude ?? []),
    ...(rule.moodsExclude ?? []).map((m) => MOOD_BY_ID[m].label),
  ];
  if (without.length) parts.push(`sans ${without.slice(0, 3).join(', ')}`);
  const avoid = names(rule.playlistsExclude ?? []);
  if (avoid) parts.push(`sauf ${avoid}`);
  if (rule.maxMinutes && !rule.stages?.length) parts.push(`${formatMinutes(rule.maxMinutes)}${rule.exactMinutes ? '' : ' max'}`);
  const name = parts.length ? parts.slice(0, 3).join(' · ') : 'Mix de ma bibliothèque';
  const description = `${[...parts, ...(rule.stages?.length ? [] : [SORT_LABELS[rule.sort].toLowerCase()])].join(' · ')} — généré par Sillon le ${new Date().toLocaleDateString('fr-FR')}`;
  return { name, description: description.slice(0, 300) };
}
