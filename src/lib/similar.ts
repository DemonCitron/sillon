// « Plus comme ça » : les titres de la bibliothèque qui ressemblent le plus à un titre donné.
import type { EnrichedTrack, LibraryIndex } from './indexer';
import type { AudioFeatures } from './types';

/** Ce qui fait qu'un titre « sonne pareil » : l'intensité et l'humeur d'abord, le tempo ensuite. */
const WEIGHTS: [keyof AudioFeatures, number, number][] = [
  ['energy', 1.2, 1],
  ['valence', 1, 1],
  ['danceability', 0.8, 1],
  ['acousticness', 0.8, 1],
  ['instrumentalness', 0.7, 1],
  ['speechiness', 0.6, 0.5],
  ['tempo', 0.6, 80],
];
const TOTAL = WEIGHTS.reduce((s, [, w]) => s + w, 0);

function soundDistance(a: AudioFeatures, b: AudioFeatures): number {
  let s = 0;
  for (const [k, w, scale] of WEIGHTS) s += w * Math.min(1, Math.abs((a[k] as number) - (b[k] as number)) / scale) ** 2;
  return Math.sqrt(s / TOTAL);
}

function shared(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  return a.filter((x) => b.includes(x)).length / Math.min(a.length, b.length);
}

/** 0 = rien en commun, 1 = jumeaux. Le son compte pour moitié quand il est connu, le reste vient du genre et de l'époque. */
export function likeness(a: EnrichedTrack, b: EnrichedTrack): number {
  const genre = Math.max(shared(a.genres, b.genres), a.families[0] && a.families[0] === b.families[0] ? 0.55 : shared(a.families, b.families) * 0.4);
  const era = a.year && b.year ? Math.max(0, 1 - Math.abs(a.year - b.year) / 25) : 0.4;
  if (!a.features || !b.features) return genre * 0.75 + era * 0.25;
  const sound = Math.max(0, 1 - soundDistance(a.features, b.features) * 2);
  return sound * 0.5 + genre * 0.37 + era * 0.13;
}

/** Les plus proches d'abord, le titre de départ en tête. Sans rien pour comparer, la liste reste courte plutôt que fausse. */
export function similarTracks(index: LibraryIndex, id: string, n = 60, min = 0.5): EnrichedTrack[] {
  const seed = index.byId.get(id);
  if (!seed) return [];
  const close = index.tracks
    .filter((t) => t !== seed)
    .map((t) => ({ t, s: likeness(seed, t) }))
    .filter((x) => x.s >= min)
    .sort((a, b) => b.s - a.s)
    .slice(0, n);
  return [seed, ...close.map((x) => x.t)];
}
