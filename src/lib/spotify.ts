// Client Web API Spotify, aligné sur les règles « Development Mode » de 2026 :
// - pas d'endpoints batch (GET /artists?ids=…), pas d'audio-features, pas de popularité ;
// - playlists : /me/playlists (création) et /playlists/{id}/items (contenu) ;
// - le contenu des playlists créées par d'autres utilisateurs est de nouveau lisible (décembre 2026),
//   sauf celles de Spotify.
import { chunk, fetchWithRetry, HttpError, throttledEach } from './http';
import type { TimeRange } from './types';

const BASE = 'https://api.spotify.com/v1';

/** Fournit un jeton d'accès valide ; `force` demande un rafraîchissement (après un 401). */
export type TokenSource = (force?: boolean) => Promise<string>;

let tokenSource: TokenSource = async () => {
  throw new Error('Aucune source de jeton Spotify configurée');
};

/** Navigateur : jeton PKCE local ou fourni par le serveur. Serveur : jeton de l'utilisateur de la tâche en cours. */
export function setTokenSource(source: TokenSource) {
  tokenSource = source;
}

/** « dans 12 min », « dans 3 h » ; vide si Spotify ne dit rien. */
function retryDelay(res: Response): string {
  const s = Number(res.headers.get('Retry-After'));
  if (!(s > 0)) return 'plus tard';
  if (s < 90) return `dans ${Math.ceil(s)} s`;
  return s < 5400 ? `dans ${Math.ceil(s / 60)} min` : `dans ${Math.ceil(s / 3600)} h`;
}

async function authHeaders(force = false): Promise<Record<string, string>> {
  return {
    Authorization: `Bearer ${await tokenSource(force)}`,
    'Content-Type': 'application/json',
  };
}

/** Compte absent de « User Management » de l'app Spotify utilisée. */
export const NOT_INVITED = 'Ton compte Spotify n’est pas encore invité sur cette app.';

/** Mode démo : répond à la place de Spotify, sans aucun appel réseau. */
export type ApiHandler = (path: string, init: RequestInit) => unknown;
let handler: ApiHandler | null = null;
export function setApiHandler(h: ApiHandler | null) {
  handler = h;
}

export async function api<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
  if (handler) return (await handler(path, init)) as T;
  const url = path.startsWith('http') ? path : BASE + path;
  const res = await fetchWithRetry(
    url,
    { ...init, signal, headers: { ...(await authHeaders()), ...init.headers } },
    { onUnauthorized: async () => ({ ...init, signal, headers: { ...(await authHeaders(true)), ...init.headers } }) },
  );
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    const raw = await res.text().catch(() => '');
    try {
      message = JSON.parse(raw)?.error?.message || message;
    } catch {
      /* corps vide ou pas en JSON */
    }
    if (res.status === 429) {
      message = raw.includes('QUOTA_EXCEEDED')
        ? `le quota de ton app développeur est épuisé (il est partagé par toutes tes apps Spotify). Rien à corriger : réessaie ${retryDelay(res)}.`
        : `trop de requêtes, réessaie ${retryDelay(res)}.`;
    }
    if (res.status === 403 && /registered/i.test(`${message} ${raw}`)) throw new HttpError(403, NOT_INVITED);
    if (res.status === 403 && /premium/i.test(message)) message = 'Cette action nécessite Spotify Premium.';
    else if (res.status === 403) message += ' — ce compte a-t-il bien été invité sur l’app Spotify utilisée par Sillon ?';
    if (res.status === 404 && url.includes('/me/player')) message = 'Aucun appareil Spotify actif : ouvre Spotify sur ton téléphone ou ordinateur.';
    throw new HttpError(res.status, `Spotify : ${message}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

interface Page<T> {
  items: T[];
  next: string | null;
  total?: number;
}

/** Parcourt toutes les pages d'un endpoint paginé. */
export async function paginate<T>(
  path: string,
  onPage?: (loaded: number, total?: number) => void,
  signal?: AbortSignal,
  unwrap?: (json: any) => Page<T>,
): Promise<T[]> {
  const all: T[] = [];
  let url: string | null = path;
  while (url) {
    const json: any = await api<any>(url, {}, signal);
    const page: Page<T> = unwrap ? unwrap(json) : json;
    all.push(...(page.items ?? []));
    onPage?.(all.length, page.total);
    url = page.next;
  }
  return all;
}

/**
 * Endpoint paginé par offset : la première page donne le total, les suivantes partent en parallèle
 * (débit borné, ordre conservé). Bien plus rapide que de suivre `next` page par page sur une grosse bibliothèque.
 */
export async function paginateParallel<T>(
  path: string,
  pageSize: number,
  onPage?: (loaded: number, total?: number) => void,
  signal?: AbortSignal,
): Promise<T[]> {
  const sep = path.includes('?') ? '&' : '?';
  const pageUrl = (offset: number) => `${path}${sep}limit=${pageSize}&offset=${offset}`;
  const first = await api<Page<T>>(pageUrl(0), {}, signal);
  const pages: T[][] = [first.items ?? []];
  let loaded = pages[0].length;
  onPage?.(loaded, first.total);
  if (!first.next) return pages[0];
  // Total inconnu : on suit les liens `next` comme avant.
  if (first.total === undefined) return [...pages[0], ...(await paginate<T>(first.next, (n, t) => onPage?.(loaded + n, t), signal))];
  const offsets: number[] = [];
  for (let o = pageSize; o < first.total; o += pageSize) offsets.push(o);
  await throttledEach(
    offsets,
    async (offset, i) => {
      const page = await api<Page<T>>(pageUrl(offset), {}, signal);
      pages[i + 1] = page.items ?? [];
      loaded += pages[i + 1].length;
      onPage?.(loaded, first.total);
    },
    { concurrency: 4, minIntervalMs: 60, signal },
  );
  return pages.flat();
}

// ---- Objets bruts (sous-ensemble utile) ----

export interface RawArtist {
  id: string;
  name: string;
  genres?: string[] | null;
}

export interface RawTrack {
  id: string | null;
  uri: string;
  name: string;
  type?: string;
  is_local?: boolean;
  duration_ms: number;
  explicit: boolean;
  external_ids?: { isrc?: string };
  artists: { id: string | null; name: string }[];
  album: { id: string; name: string; release_date: string; total_tracks?: number; images?: { url: string; width?: number }[] };
}

export interface RawPlaylist {
  id: string;
  name: string;
  collaborative: boolean;
  owner: { id: string; display_name?: string | null };
  snapshot_id?: string;
  images?: { url: string }[] | null;
  items?: { total: number };
  /** Ancien nom du champ, gardé pour les apps en Extended Quota. */
  tracks?: { total: number };
}

// ---- Endpoints ----

export const getMe = (signal?: AbortSignal) =>
  api<{ id: string; display_name: string | null; images?: { url: string }[] }>('/me', {}, signal);

export const getSavedTracks = (onPage?: (n: number, t?: number) => void, signal?: AbortSignal) =>
  paginateParallel<{ added_at: string; track: RawTrack }>('/me/tracks', 50, onPage, signal);

export const getMyPlaylists = (signal?: AbortSignal) =>
  paginate<RawPlaylist | null>('/me/playlists?limit=50', undefined, signal);

/** Titres likés à partir de `since` (inclus), et leur nombre total. null = trop de nouveautés, mieux vaut tout relire. */
export async function getSavedTracksSince(since: string, signal?: AbortSignal, maxPages = 6) {
  const rows: { added_at: string; track: RawTrack }[] = [];
  for (let page = 0; page < maxPages; page++) {
    const json = await api<Page<{ added_at: string; track: RawTrack }>>(`/me/tracks?limit=50&offset=${page * 50}`, {}, signal);
    const items = json.items ?? [];
    const fresh = items.filter((r) => r.added_at >= since);
    rows.push(...fresh);
    if (fresh.length < items.length || !json.next) return { rows, total: json.total };
  }
  return null;
}

/** Contenu brut d'une playlist : titres, mais aussi épisodes et fichiers locaux. */
export async function getPlaylistTracks(id: string, signal?: AbortSignal): Promise<RawTrack[]> {
  const rows = await paginate<{ item?: RawTrack | null; track?: RawTrack | null }>(
    `/playlists/${id}/items?limit=50&additional_types=track,episode`,
    undefined,
    signal,
  );
  return rows.map((r) => r.item ?? r.track).filter((t): t is RawTrack => !!t);
}

/** Métadonnées d'une playlist (nom, description, version). */
export async function getPlaylistMeta(id: string) {
  return api<{ id: string; name: string; description: string | null; snapshot_id: string; public: boolean | null; collaborative: boolean; owner: { id: string } }>(
    `/playlists/${id}?fields=id,name,description,snapshot_id,public,collaborative,owner(id)`,
  );
}

export interface PlaylistEntry {
  uri: string;
  id?: string;
  name: string;
  artists: string;
  /** Artiste principal et ISRC : reconnaître les autres versions d'un morceau absent de la bibliothèque. */
  mainArtist?: string;
  isrc?: string;
  image?: string;
  durationMs: number;
  kind: 'track' | 'episode' | 'local';
}

/** Contenu complet d'une playlist, épisodes et fichiers locaux compris (pour l'éditeur). */
export async function getPlaylistEntries(id: string, signal?: AbortSignal): Promise<PlaylistEntry[]> {
  type Raw = RawTrack & { show?: { name: string }; images?: { url: string }[] };
  const rows = await paginate<{ item?: Raw | null; track?: Raw | null; is_local?: boolean }>(`/playlists/${id}/items?limit=50&additional_types=track,episode`, undefined, signal);
  return rows
    .map((r) => r.item ?? r.track)
    .filter((t): t is Raw => !!t)
    .map((t) => {
      const kind: PlaylistEntry['kind'] = t.is_local || t.uri.startsWith('spotify:local:') ? 'local' : t.type === 'episode' ? 'episode' : 'track';
      const images = t.album?.images ?? t.images ?? [];
      return {
        uri: t.uri,
        id: kind === 'local' ? undefined : (t.id ?? undefined),
        name: t.name,
        artists: kind === 'episode' ? (t.show?.name ?? 'Podcast') : (t.artists ?? []).map((a) => a.name).join(', '),
        mainArtist: kind === 'track' ? t.artists?.[0]?.name : undefined,
        isrc: kind === 'track' ? t.external_ids?.isrc : undefined,
        image: [...images].sort((a, b) => ((a as { width?: number }).width ?? 0) - ((b as { width?: number }).width ?? 0))[0]?.url,
        durationMs: t.duration_ms,
        kind,
      };
    });
}

export async function getTop<T extends 'tracks' | 'artists'>(
  type: T,
  range: TimeRange,
  signal?: AbortSignal,
): Promise<T extends 'tracks' ? RawTrack[] : RawArtist[]> {
  // Le top est plafonné à 50 éléments par période en mode dev ; une page suffit.
  const page = await api<Page<any>>(`/me/top/${type}?limit=50&time_range=${range}`, {}, signal);
  return page.items;
}

export async function getRecentlyPlayed(signal?: AbortSignal) {
  const page = await api<Page<{ played_at: string; track: RawTrack }>>(
    '/me/player/recently-played?limit=50',
    {},
    signal,
  );
  return page.items;
}

export const getFollowedArtists = (signal?: AbortSignal) =>
  paginate<RawArtist>('/me/following?type=artist&limit=50', undefined, signal, (json) => json.artists);

export async function createPlaylist(name: string, description: string, isPublic: boolean) {
  return api<{ id: string; external_urls: { spotify: string } }>('/me/playlists', {
    method: 'POST',
    body: JSON.stringify({ name, description, public: isPublic }),
  });
}

export async function updatePlaylistDetails(id: string, name: string, description: string, isPublic?: boolean) {
  await api(`/playlists/${id}`, { method: 'PUT', body: JSON.stringify({ name, description, ...(isPublic === undefined ? {} : { public: isPublic }) }) });
}

/** Remplace tout le contenu d'une playlist (PUT limité à 100 URIs, le reste en POST). */
export async function setPlaylistItems(id: string, uris: string[]) {
  const [first = [], ...rest] = chunk(uris, 100);
  await api(`/playlists/${id}/items`, { method: 'PUT', body: JSON.stringify({ uris: first }) });
  for (const part of rest) {
    await api(`/playlists/${id}/items`, { method: 'POST', body: JSON.stringify({ uris: part }) });
  }
}

export async function addPlaylistItems(id: string, uris: string[]) {
  for (const part of chunk(uris, 100)) {
    await api(`/playlists/${id}/items`, { method: 'POST', body: JSON.stringify({ uris: part }) });
  }
}

// ---- Bibliothèque (endpoints génériques de 2026, URIs en query, 40 max) ----

/** Like des titres / suit des artistes : `spotify:track:…`, `spotify:artist:…`. */
export async function saveToLibrary(uris: string[]) {
  for (const part of chunk(uris, 40)) {
    await api(`/me/library?uris=${part.map(encodeURIComponent).join(',')}`, { method: 'PUT' });
  }
}

/** Retire des titres des likés, ou ne suit plus des artistes. */
export async function removeFromLibrary(uris: string[]) {
  for (const part of chunk(uris, 40)) {
    await api(`/me/library?uris=${part.map(encodeURIComponent).join(',')}`, { method: 'DELETE' });
  }
}

/** Remplace la pochette d'une playlist (JPEG en base64, 256 Ko maximum). */
export const uploadPlaylistCover = (id: string, jpegBase64: string) =>
  api(`/playlists/${id}/images`, { method: 'PUT', body: jpegBase64, headers: { 'Content-Type': 'image/jpeg' } });

/** Lesquelles de ces URIs sont dans la bibliothèque (titres likés, artistes suivis…), dans l'ordre. */
export async function libraryContains(uris: string[], signal?: AbortSignal): Promise<boolean[]> {
  const out: boolean[] = [];
  for (const part of chunk(uris, 40)) {
    out.push(...(await api<boolean[]>(`/me/library/contains?uris=${part.map(encodeURIComponent).join(',')}`, {}, signal)));
  }
  return out;
}

/** « Supprime » une playlist : Spotify ne supprime jamais, on la retire de la bibliothèque (unfollow). */
export async function deletePlaylist(id: string) {
  try {
    await api(`/me/library?uris=${encodeURIComponent(`spotify:playlist:${id}`)}`, { method: 'DELETE' });
  } catch (e) {
    if (!(e instanceof HttpError) || (e.status !== 404 && e.status !== 405)) throw e;
    await api(`/playlists/${id}/followers`, { method: 'DELETE' });
  }
}

/** Remet dans la bibliothèque une playlist qu'on vient de supprimer : son contenu est intact chez Spotify. */
export async function followPlaylist(id: string) {
  try {
    await saveToLibrary([`spotify:playlist:${id}`]);
  } catch (e) {
    if (!(e instanceof HttpError) || (e.status !== 404 && e.status !== 405)) throw e;
    await api(`/playlists/${id}/followers`, { method: 'PUT', body: JSON.stringify({ public: false }) });
  }
}

// ---- Catalogue ----

export interface SimpleAlbum {
  id: string;
  uri: string;
  name: string;
  album_type: 'album' | 'single' | 'compilation';
  release_date: string;
  total_tracks: number;
  images?: { url: string; width?: number }[];
  artists: { id: string; name: string }[];
}

/** Dernières sorties d'un artiste (la limite est de 10 par page en mode dev). */
export async function getArtistReleases(id: string, group: 'album' | 'single', signal?: AbortSignal) {
  const page = await api<Page<SimpleAlbum>>(`/artists/${id}/albums?include_groups=${group}&limit=5`, {}, signal);
  return page.items;
}

export async function getAlbumTracks(id: string, signal?: AbortSignal) {
  const page = await api<Page<{ id: string; uri: string; name: string; artists: { id: string; name: string }[] }>>(`/albums/${id}/tracks?limit=50`, {}, signal);
  return page.items;
}

/** Recherche de titres (10 résultats max en mode dev). */
export async function searchTracks(q: string, limit = 5, signal?: AbortSignal): Promise<RawTrack[]> {
  const json = await api<{ tracks: Page<RawTrack> }>(
    `/search?type=track&limit=${limit}&q=${encodeURIComponent(q)}`,
    {},
    signal,
  );
  return json.tracks?.items ?? [];
}

// ---- Lecteur (Spotify Connect, nécessite Premium) ----

export interface Device {
  id: string | null;
  name: string;
  type: string;
  is_active: boolean;
  volume_percent: number | null;
  supports_volume?: boolean;
}

export interface PlaybackState {
  is_playing: boolean;
  progress_ms: number | null;
  device: Device;
  shuffle_state: boolean;
  item: RawTrack | null;
}

/** undefined quand aucun appareil n'est actif (réponse 204). */
export const getPlayback = () => api<PlaybackState | undefined>('/me/player');
export const getDevices = async () => (await api<{ devices: Device[] }>('/me/player/devices')).devices;

export async function play(opts: { uris?: string[]; contextUri?: string; offset?: number; deviceId?: string }) {
  const q = opts.deviceId ? `?device_id=${opts.deviceId}` : '';
  const body: Record<string, unknown> = {};
  // Au-delà de quelques centaines d'URIs la requête est refusée : on envoie un lot de 200 qui
  // contient le titre de départ (sinon « lire à partir du 250ᵉ » échouerait).
  let offset = opts.offset;
  if (opts.uris) {
    const start = offset !== undefined && offset >= 200 ? offset : 0;
    body.uris = opts.uris.slice(start, start + 200);
    if (offset !== undefined) offset -= start;
  }
  if (opts.contextUri) body.context_uri = opts.contextUri;
  if (offset !== undefined) body.offset = { position: offset };
  await api(`/me/player/play${q}`, { method: 'PUT', body: JSON.stringify(body) });
}
export const pause = () => api('/me/player/pause', { method: 'PUT' });
export const resume = () => api('/me/player/play', { method: 'PUT' });
export const nextTrack = () => api('/me/player/next', { method: 'POST' });
export const previousTrack = () => api('/me/player/previous', { method: 'POST' });
export const queue = (uri: string) => api(`/me/player/queue?uri=${encodeURIComponent(uri)}`, { method: 'POST' });
/** `play` : reprend la musique sur le nouvel appareil ; sinon elle garde son état. */
export const transferPlayback = (deviceId: string, play = false) =>
  api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [deviceId], play }) });
export const seek = (ms: number) => api(`/me/player/seek?position_ms=${Math.max(0, Math.round(ms))}`, { method: 'PUT' });
export const setVolume = (percent: number) => api(`/me/player/volume?volume_percent=${Math.max(0, Math.min(100, Math.round(percent)))}`, { method: 'PUT' });
export const setShuffle = (on: boolean) => api(`/me/player/shuffle?state=${on}`, { method: 'PUT' });

export const playlistUrl = (id: string) => `https://open.spotify.com/playlist/${id}`;
export const trackUrl = (id: string) => `https://open.spotify.com/track/${id}`;
export const albumUrl = (id: string) => `https://open.spotify.com/album/${id}`;
export const artistUrl = (id: string) => `https://open.spotify.com/artist/${id}`;
