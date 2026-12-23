// Petites modifications de la bibliothèque (like, ajout à une playlist…), décrites par des données :
// l'interface les applique tout de suite, et n'envoie au serveur que l'opération, pas la bibliothèque entière.
// Chaque fonction renvoie une nouvelle bibliothèque et ne copie que ce qui change.
import type { Library, PlaylistMeta, Track } from './types';

export type LibraryOp =
  | { op: 'like'; ids: string[]; at: string; tracks?: Track[] }
  | { op: 'unlike'; ids: string[] }
  | { op: 'follow'; ids: string[] }
  | { op: 'unfollow'; ids: string[] }
  /** Nouveau contenu complet d'une playlist (URIs, dans l'ordre). */
  | { op: 'playlistContent'; id: string; uris: string[]; name?: string }
  | { op: 'playlistAdd'; id: string; ids: string[]; tracks?: Track[] }
  | { op: 'playlistDelete'; id: string }
  /** Annule une suppression : la playlist revient avec son contenu (absent si elle n'était pas synchronisée). */
  | { op: 'playlistRestore'; id: string; meta: PlaylistMeta; uris?: string[] };

export const trackIdOf = (uri: string) => uri.match(/^spotify:track:(.+)$/)?.[1];

/** Ajoute des titres encore inconnus de la bibliothèque (likés depuis le lecteur, par exemple). */
function withTracks(lib: Library, extra: Track[] | undefined): Library {
  const fresh = (extra ?? []).filter((t) => !lib.tracks[t.id]);
  if (!fresh.length) return lib;
  const tracks = { ...lib.tracks };
  const artists = { ...lib.artists };
  for (const t of fresh) {
    tracks[t.id] = { ...t, playlists: [], topRanks: {} };
    for (const a of t.artists) artists[a.id] ??= { id: a.id, name: a.name, topRanks: {}, followed: false };
  }
  return { ...lib, tracks, artists };
}

function patchTracks(lib: Library, ids: Iterable<string>, fn: (t: Track) => Track): Library {
  const tracks = { ...lib.tracks };
  for (const id of ids) if (tracks[id]) tracks[id] = fn(tracks[id]);
  return { ...lib, tracks };
}

function setContent(lib: Library, id: string, uris: string[], name?: string): Library {
  const meta = lib.playlists.find((p) => p.id === id);
  // `snapshotId` retiré : la prochaine synchro relira cette playlist.
  const patchMeta = (p: PlaylistMeta): PlaylistMeta => ({ ...p, name: name ?? p.name, trackCount: uris.length, snapshotId: undefined });
  const playlists = meta ? lib.playlists.map((p) => (p.id === id ? patchMeta(p) : p)) : lib.playlists;
  // Playlist hors synchro (créée par Sillon) : son contenu ne doit pas entrer dans l'analyse.
  if (!lib.playlistItems?.[id]) return { ...lib, playlists };
  const ids = uris.map(trackIdOf).filter((x): x is string => !!x);
  const before = new Set(lib.playlistItems[id]);
  const after = new Set(ids);
  const playlistUris = { ...lib.playlistUris };
  if (ids.length === uris.length) delete playlistUris[id];
  else playlistUris[id] = uris;
  let next: Library = { ...lib, playlists, playlistItems: { ...lib.playlistItems, [id]: ids }, playlistUris };
  next = patchTracks(next, [...before].filter((t) => !after.has(t)), (t) => ({ ...t, playlists: t.playlists.filter((p) => p !== id) }));
  return patchTracks(next, [...after].filter((t) => !before.has(t)), (t) => (t.playlists.includes(id) ? t : { ...t, playlists: [...t.playlists, id] }));
}

export function applyLibraryOp(lib: Library, o: LibraryOp): Library {
  switch (o.op) {
    case 'like':
      return patchTracks(withTracks(lib, o.tracks), o.ids, (t) => (t.likedAt ? t : { ...t, likedAt: o.at }));
    case 'unlike':
      return patchTracks(lib, o.ids, ({ likedAt: _, ...t }) => t);
    case 'follow':
    case 'unfollow': {
      const artists = { ...lib.artists };
      for (const id of o.ids) if (artists[id]) artists[id] = { ...artists[id], followed: o.op === 'follow' };
      return { ...lib, artists };
    }
    case 'playlistContent':
      return setContent(lib, o.id, o.uris, o.name);
    case 'playlistAdd': {
      const next = withTracks(lib, o.tracks);
      const current = playlistContent(next, o.id);
      if (current) return setContent(next, o.id, [...current, ...o.ids.map((id) => `spotify:track:${id}`)]);
      return { ...next, playlists: next.playlists.map((p) => (p.id === o.id ? { ...p, trackCount: p.trackCount + o.ids.length, snapshotId: undefined } : p)) };
    }
    case 'playlistRestore': {
      if (lib.playlists.some((p) => p.id === o.id)) return lib;
      const next = { ...lib, playlists: [...lib.playlists, { ...o.meta, id: o.id, snapshotId: undefined }] };
      return o.uris ? setContent({ ...next, playlistItems: { ...next.playlistItems, [o.id]: [] } }, o.id, o.uris) : next;
    }
    case 'playlistDelete': {
      const next = setContent(lib, o.id, []);
      const { [o.id]: _items, ...playlistItems } = next.playlistItems ?? {};
      const { [o.id]: _uris, ...playlistUris } = next.playlistUris ?? {};
      return { ...next, playlists: next.playlists.filter((p) => p.id !== o.id), playlistItems, playlistUris };
    }
  }
}

/** Réapplique une opération sur une bibliothèque qui en tient peut-être déjà compte (synchro terminée entre-temps). */
export function reapplyLibraryOp(lib: Library, o: LibraryOp): Library {
  if (o.op !== 'playlistAdd') return applyLibraryOp(lib, o);
  const present = new Set(lib.playlistItems?.[o.id] ?? []);
  const ids = o.ids.filter((id) => !present.has(id));
  return ids.length ? applyLibraryOp(lib, { ...o, ids }) : lib;
}

/** Contenu connu d'une playlist, épisodes et fichiers locaux compris ; undefined si elle n'est pas synchronisée. */
export function playlistContent(lib: Library, id: string): string[] | undefined {
  return lib.playlistUris?.[id] ?? lib.playlistItems?.[id]?.map((t) => `spotify:track:${t}`);
}
