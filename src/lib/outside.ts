// Playlists des autres : lues à la demande, jamais mêlées à la bibliothèque ni aux stats.
// Les titres y sont présentés comme une petite bibliothèque à part, pour réutiliser l'index et les découvertes.
import { songKey } from './dedupe';
import type { DiscoveryContext } from './discovery';
import { normalizeName } from './enrich';
import { buildIndex, type LibraryIndex } from './indexer';
import { featureCentroid, knownSets } from './recommend';
import type { AudioFeatures, FeatureStore, Library, TagStore, Track } from './types';

/** Id d'une playlist à partir d'un lien, d'une URI ou de l'id seul ; null si ce n'en est pas un. */
export function parsePlaylistId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/playlist[/:]([A-Za-z0-9]{16,40})/) ?? s.match(/^([A-Za-z0-9]{22})$/);
  return m?.[1] ?? null;
}

/** Bibliothèque temporaire qui ne contient que cette playlist. */
export function outsideLibrary(id: string, name: string, tracks: Track[]): Library {
  const lib: Library = { user: { id: '', name }, tracks: {}, artists: {}, playlists: [], playlistItems: { [id]: tracks.map((t) => t.id) }, syncedAt: '' };
  for (const t of tracks) {
    lib.tracks[t.id] = { ...t, playlists: [id], topRanks: {}, likedAt: undefined };
    for (const a of t.artists) lib.artists[a.id] ??= { id: a.id, name: a.name, topRanks: {}, followed: false };
  }
  return lib;
}

export interface Comparison {
  total: number;
  /** Titres que tu as déjà (likés, en playlist ou déjà écoutés), même sous une autre version. */
  known: number;
  unknown: Track[];
  /** Part des titres dont tu connais l'artiste, de 0 à 1. */
  familiar: number;
  sharedArtists: string[];
  newArtists: string[];
  families: string[];
  /** Proximité sonore avec tes titres, de 0 à 1 ; absente si trop peu de titres sont analysés. */
  sound?: number;
}

export function compareToMe(theirs: Library, theirIndex: LibraryIndex, ctx: Pick<DiscoveryContext, 'library' | 'history' | 'index'>): Comparison {
  const me = knownSets(ctx.library, ctx.history);
  const tracks = Object.values(theirs.tracks);
  const artistOf = (t: Track) => t.artists[0]?.name ?? '';
  const unknown = tracks.filter((t) => !me.ids.has(t.id) && !me.tracks.has(songKey(t.name, artistOf(t))));

  const counts = new Map<string, number>();
  for (const t of tracks) if (artistOf(t)) counts.set(artistOf(t), (counts.get(artistOf(t)) ?? 0) + 1);
  const artists = [...counts].sort((a, b) => b[1] - a[1]);
  const mine = (name: string) => me.artists.has(normalizeName(name));

  const families = new Map<string, number>();
  for (const t of theirIndex.tracks) if (t.families[0]) families.set(t.families[0], (families.get(t.families[0]) ?? 0) + 1);

  const feats = (i: LibraryIndex) => i.tracks.map((t) => t.features).filter((f): f is AudioFeatures => !!f);
  const theirFeats = feats(theirIndex);
  const a = featureCentroid(theirFeats);
  const b = featureCentroid(feats(ctx.index));
  const dims = a ? (Object.keys(a) as (keyof typeof a)[]) : [];
  const gap = a && b ? dims.reduce((s, d) => s + Math.abs(a[d] - b[d]), 0) / dims.length : undefined;

  return {
    total: tracks.length,
    known: tracks.length - unknown.length,
    unknown,
    familiar: tracks.length ? tracks.filter((t) => mine(artistOf(t))).length / tracks.length : 0,
    sharedArtists: artists.filter(([n]) => mine(n)).map(([n]) => n),
    newArtists: artists.filter(([n]) => !mine(n)).map(([n]) => n),
    families: [...families].sort((x, y) => y[1] - x[1]).map(([f]) => f),
    sound: gap !== undefined && theirFeats.length >= Math.min(5, tracks.length) ? Math.max(0, 1 - gap * 3) : undefined,
  };
}

/**
 * Contexte de recherche pour prolonger la playlist : ses titres servent de point de départ et sont écartés des résultats,
 * mais seuls tes artistes à toi comptent comme déjà connus.
 */
export function extendContext(theirs: Library, ctx: DiscoveryContext, tags: TagStore, features: FeatureStore): DiscoveryContext {
  const library: Library = {
    ...ctx.library,
    tracks: { ...theirs.tracks, ...ctx.library.tracks },
    playlistItems: { ...ctx.library.playlistItems, ...theirs.playlistItems },
  };
  return { ...ctx, library, index: buildIndex(library, tags, features, ctx.history) };
}
