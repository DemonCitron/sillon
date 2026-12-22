// Outils de rangement : ce qui traîne dans les playlists sans être liké, les likés orphelins,
// la santé des playlists (doublons, recouvrements), les sauvegardes et leurs différences.
import { dedupeUris, trackRef } from './dedupe';
import type { EnrichedTrack, LibraryIndex } from './indexer';
import { trackIdOf } from './libraryOps';
import type { PlaylistEntry } from './spotify';
import type { BackupPlaylist, Library, PlaylistBackup } from './types';

/** Titres présents dans au moins une de tes playlists mais absents des Titres likés. */
export function inPlaylistsNotLiked(index: LibraryIndex): EnrichedTrack[] {
  return index.tracks
    .filter((t) => t.track.playlists.length > 0 && !t.track.likedAt)
    .sort((a, b) => b.track.playlists.length - a.track.playlists.length || b.affinity - a.affinity);
}

/** Titres likés rangés dans aucune de tes playlists. */
export function likedOrphans(index: LibraryIndex): EnrichedTrack[] {
  return index.tracks
    .filter((t) => t.track.likedAt && t.track.playlists.length === 0)
    .sort((a, b) => (b.track.likedAt ?? '').localeCompare(a.track.likedAt ?? ''));
}

export interface PlaylistHealth {
  id: string;
  name: string;
  size: number;
  /** Nombre d'entrées en trop (un titre présent 3 fois compte pour 2), versions d'un même morceau comprises. */
  duplicates: number;
  /** Dont : autres versions d'un morceau déjà présent (remaster, single / album…). */
  versions: number;
}

/** Contenu d'une playlist sans doublons : même titre, ou autre version d'un morceau déjà présent. */
export function dedupePlaylist(lib: Library, ids: string[]): string[] {
  return dedupeUris(ids, (id) => (lib.tracks[id] ? trackRef(lib.tracks[id]) : undefined));
}

export function playlistHealth(lib: Library): PlaylistHealth[] {
  const items = lib.playlistItems ?? {};
  return lib.playlists
    .filter((p) => p.synced && items[p.id])
    .map((p) => {
      const ids = items[p.id];
      const unique = new Set(ids).size;
      const clean = dedupePlaylist(lib, ids).length;
      return { id: p.id, name: p.name, size: ids.length, duplicates: ids.length - clean, versions: unique - clean };
    });
}

export interface Overlap {
  a: string;
  b: string;
  shared: number;
  /** Part de la plus petite playlist contenue dans l'autre. */
  containment: number;
}

/** Paires de playlists qui se recouvrent fortement (candidates à la fusion). */
export function playlistOverlaps(lib: Library, minContainment = 0.5, minShared = 5): Overlap[] {
  const sets = lib.playlists
    .filter((p) => p.synced && lib.playlistItems?.[p.id]?.length)
    .map((p) => ({ id: p.id, set: new Set(lib.playlistItems![p.id]) }));
  const out: Overlap[] = [];
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const [small, big] = sets[i].set.size <= sets[j].set.size ? [sets[i], sets[j]] : [sets[j], sets[i]];
      let shared = 0;
      for (const id of small.set) if (big.set.has(id)) shared++;
      const containment = shared / small.set.size;
      if (shared >= minShared && containment >= minContainment) {
        out.push({ a: small.id, b: big.id, shared, containment });
      }
    }
  }
  return out.sort((x, y) => y.containment - x.containment);
}

/** Union ordonnée de plusieurs playlists, sans doublons (ni deux versions d'un même morceau). */
export function mergePlaylists(lib: Library, ids: string[]): string[] {
  return dedupePlaylist(lib, ids.flatMap((id) => lib.playlistItems?.[id] ?? []));
}

/** Découpe une liste de titres selon une clé (famille, décennie…) ; les groupes trop petits sont écartés. */
export function splitBy(
  tracks: EnrichedTrack[],
  keyOf: (t: EnrichedTrack) => string | undefined,
  minSize = 5,
): { key: string; tracks: EnrichedTrack[] }[] {
  const groups = new Map<string, EnrichedTrack[]>();
  for (const t of tracks) {
    const k = keyOf(t);
    if (!k) continue;
    const g = groups.get(k) ?? [];
    g.push(t);
    groups.set(k, g);
  }
  return [...groups.entries()]
    .filter(([, g]) => g.length >= minSize)
    .map(([key, g]) => ({ key, tracks: g }))
    .sort((a, b) => b.tracks.length - a.tracks.length);
}

/** Artistes très présents chez toi que tu ne suis pas encore. */
export function followSuggestions(lib: Library, index: LibraryIndex, minTracks = 5): { id: string; name: string; count: number }[] {
  return [...index.artistCounts.entries()]
    .filter(([id, n]) => n >= minTracks && lib.artists[id] && !lib.artists[id].followed)
    .sort((a, b) => b[1] - a[1])
    .map(([id, count]) => ({ id, name: lib.artists[id].name, count }));
}

// ---------- Sauvegardes ----------

export function snapshot(lib: Library): PlaylistBackup {
  return {
    id: `b${Date.now()}`,
    createdAt: new Date().toISOString(),
    playlists: lib.playlists
      .filter((p) => p.owned && lib.playlistItems?.[p.id])
      .map((p) => ({ id: p.id, name: p.name, trackIds: lib.playlistItems![p.id], ...(lib.playlistUris?.[p.id] ? { uris: lib.playlistUris[p.id] } : {}) })),
  };
}

/** Sauvegarde d'une seule playlist, à partir de son contenu réel lu sur Spotify. */
export function backupOf(id: string, name: string, uris: string[], label: string, auto = false): PlaylistBackup {
  const trackIds = uris.map(trackIdOf).filter((x): x is string => !!x);
  return {
    id: `b${Date.now()}`,
    createdAt: new Date().toISOString(),
    label,
    ...(auto ? { auto } : {}),
    playlists: [{ id, name, trackIds, ...(trackIds.length === uris.length ? {} : { uris }) }],
  };
}

/** URIs à remettre pour restaurer une playlist. Les fichiers locaux ne passent pas par l'API : ils sont comptés à part. */
export function restorableUris(p: BackupPlaylist): { uris: string[]; locals: number } {
  const all = p.uris ?? p.trackIds.map((id) => `spotify:track:${id}`);
  const uris = all.filter((u) => !u.startsWith('spotify:local:'));
  return { uris, locals: all.length - uris.length };
}

const contentKey = (p: BackupPlaylist) => (p.uris ?? p.trackIds).join();

/** Versions gardées par playlist avant ses actualisations automatiques. */
const AUTO_KEEP = 3;

/**
 * Ajoute une sauvegarde en tête et applique la rétention. Celles prises avant une actualisation automatique
 * ont leur propre quota (3 par playlist) : elles ne chassent jamais les autres.
 */
export function addBackup(list: PlaylistBackup[], b: PlaylistBackup, keep: number): PlaylistBackup[] {
  if (b.auto) {
    const p = b.playlists[0];
    const last = list.find((x) => x.auto && x.playlists[0]?.id === p.id);
    if (last && contentKey(last.playlists[0]) === contentKey(p)) return list;
  } else if (list[0] && sameSnapshot(list[0], b)) return list;
  // Deux sauvegardes dans la même milliseconde : l'identifiant doit rester unique.
  let id = b.id;
  for (let i = 1; list.some((x) => x.id === id); i++) id = `${b.id}-${i}`;
  let manual = 0;
  const autos = new Map<string, number>();
  return [id === b.id ? b : { ...b, id }, ...list].filter((x) => {
    if (!x.auto) return ++manual <= Math.max(keep, 5);
    const n = (autos.get(x.playlists[0]?.id) ?? 0) + 1;
    autos.set(x.playlists[0]?.id, n);
    return n <= AUTO_KEEP;
  });
}

// ---------- Réécriture sur place, à partir du contenu réel ----------

const isLocal = (e: PlaylistEntry) => e.kind === 'local';
export const hasLocalFiles = (entries: PlaylistEntry[]) => entries.some(isLocal);

/** Retire les doublons (même URI, ou autre version d'un morceau) ; épisodes et ordre conservés. */
export function dedupeEntries(entries: PlaylistEntry[], lib: Library | null): PlaylistEntry[] {
  const byUri = new Map(entries.map((e) => [e.uri, e]));
  const uris = dedupeUris(entries.map((e) => e.uri), (uri) => {
    const e = byUri.get(uri)!;
    if (e.kind !== 'track') return undefined;
    const known = lib?.tracks[e.id ?? ''];
    return known ? trackRef(known) : { name: e.name, artist: e.mainArtist ?? '', isrc: e.isrc };
  });
  return uris.map((u) => byUri.get(u)!);
}

/**
 * Remet une playlist dans l'ordre donné par `sort` ; ce que Sillon ne sait pas trier (titres ajoutés depuis
 * la dernière synchro, épisodes) est gardé, à la fin.
 */
export function reorderEntries(entries: PlaylistEntry[], sort: (ids: string[]) => string[]): PlaylistEntry[] {
  const byId = new Map(entries.filter((e) => e.kind === 'track' && e.id).map((e) => [e.id!, e]));
  const order = sort([...byId.keys()]);
  const sorted = new Set(order);
  const seen = new Set<string>();
  const rest = entries.filter((e) => !(e.id && sorted.has(e.id)) && !seen.has(e.uri) && seen.add(e.uri));
  return [...order.map((id) => byId.get(id)!).filter(Boolean), ...rest];
}

export function sameSnapshot(a: PlaylistBackup, b: PlaylistBackup): boolean {
  if (a.playlists.length !== b.playlists.length) return false;
  const bm = new Map(b.playlists.map((p) => [p.id, p]));
  return a.playlists.every((p) => {
    const q = bm.get(p.id);
    return q && q.name === p.name && contentKey(q) === contentKey(p);
  });
}

export interface PlaylistDiff {
  id: string;
  name: string;
  added: string[];
  removed: string[];
  /** Playlist présente dans la sauvegarde mais plus dans la bibliothèque. */
  deleted: boolean;
  /** Playlist existante mais hors synchro (ex. playlist vivante) : pas de comparaison possible. */
  unsynced?: boolean;
}

/** Différences entre une sauvegarde et l'état actuel. */
export function diffWithBackup(lib: Library, backup: PlaylistBackup, existingElsewhere: Set<string> = new Set()): PlaylistDiff[] {
  const out: PlaylistDiff[] = [];
  for (const p of backup.playlists) {
    const current = lib.playlistItems?.[p.id];
    const exists = lib.playlists.some((x) => x.id === p.id);
    if (!exists && existingElsewhere.has(p.id)) {
      out.push({ id: p.id, name: p.name, added: [], removed: [], deleted: false, unsynced: true });
      continue;
    }
    if (!exists) {
      out.push({ id: p.id, name: p.name, added: [], removed: p.trackIds, deleted: true });
      continue;
    }
    if (!current) continue;
    const before = new Set(p.trackIds);
    const after = new Set(current);
    const added = current.filter((id) => !before.has(id));
    const removed = p.trackIds.filter((id) => !after.has(id));
    if (added.length || removed.length) out.push({ id: p.id, name: p.name, added, removed, deleted: false });
  }
  return out;
}
