// Mode démo : une bibliothèque entièrement inventée (artistes, titres, écoutes) et un faux Spotify en mémoire.
// Rien ne part sur le réseau, rien n'est enregistré : tout disparaît au rechargement.
import { defaultRule } from './generator';
import { emptyHistory, mergePlays, type RawPlay } from './history';
import { HttpError } from './http';
import { mulberry32 } from './ordering';
import type { ApiHandler, PlaybackState, RawTrack } from './spotify';
import type { AudioFeatures, FeatureStore, Library, SavedPlaylist, TagStore, Track } from './types';

const DAY = 86_400_000;

// [genre (tag), énergie, positivité, danse, acoustique, instrumental, tempo, artistes]
const SCENES: [string, number, number, number, number, number, number, string[]][] = [
  ['rock', 0.76, 0.5, 0.5, 0.12, 0.08, 128, ['Les Phares Cassés', 'Marlow Pines', 'Nord Magnétik', 'Karma Diesel', 'Vera Holtz & les Autres']],
  ['house', 0.8, 0.58, 0.8, 0.05, 0.55, 124, ['Kino Véga', 'Palais Neuf', 'Ondine Kaa', 'Tessel Club']],
  ['jazz', 0.32, 0.48, 0.5, 0.8, 0.62, 104, ['Trio Azurine', 'Mina Solanéo', 'Harlan Reedy', 'Quintette Côte Est']],
  ['hip hop', 0.66, 0.5, 0.78, 0.16, 0.02, 94, ['Bloc Sépia', 'Oslo Tcho', 'Nadir 38', 'La Craie']],
  ['folk', 0.3, 0.42, 0.45, 0.84, 0.08, 98, ['Petite Averse', 'Rowan Tillage', 'Sœurs Bruyère', 'Hiver Doux']],
  ['pop', 0.7, 0.76, 0.72, 0.18, 0.01, 116, ['Lou Tangerine', 'Miroir Mango', 'Clément Soda', 'Satellite Avril']],
  ['ambient', 0.18, 0.24, 0.3, 0.78, 0.88, 78, ['Brume Lente', 'Halo Marin', 'Station Polaire']],
  ['soul', 0.54, 0.7, 0.72, 0.34, 0.03, 102, ['Odessa Grâce', 'Velours 72', 'Ruby Kalimba']],
];
const NOUNS = ['Verre', 'Route', 'Cendres', 'Orbite', 'Marée', 'Quai', 'Pluie', 'Rideau', 'Miroir', 'Phare', 'Sable', 'Néon', 'Lune', 'Gravité', 'Fenêtre', 'Horizon', 'Tunnel', 'Jardin', 'Fièvre', 'Boussole', 'Vertige', 'Été', 'Métro', 'Écho'];
const TAILS = ['brisé', 'du soir', 'sans fin', 'bleu', 'à l’envers', 'numéro 9', 'de minuit', 'en hiver', 'plein ouest', 'au ralenti', 'qui revient', '1987'];

export interface DemoData {
  docs: Record<string, unknown>;
  api: ApiHandler;
}

export function buildDemo(now = Date.now()): DemoData {
  const rand = mulberry32(20261222);
  const near = (v: number, spread = 0.14) => Math.min(0.98, Math.max(0.02, v + (rand() - 0.5) * 2 * spread));
  const tracks: Record<string, Track> = {};
  const artists: Library['artists'] = {};
  const tags: TagStore = {};
  const features: FeatureStore = {};
  const scenes: string[][] = [];
  let n = 0;

  SCENES.forEach(([genre, energy, valence, dance, acoustic, instrumental, tempo, names], scene) => {
    scenes[scene] = [];
    names.forEach((name, rank) => {
      const artistId = `demoArtist${scene}x${rank}`;
      artists[artistId] = { id: artistId, name, topRanks: scene < 4 && rank === 0 ? { short_term: scene + 1, medium_term: scene + 1 } : {}, followed: rank < 2 };
      tags[artistId] = { tags: [genre], source: 'lastfm', fetchedAt: new Date(now).toISOString() };
      const count = 20 - rank * 3 - (scene > 5 ? 4 : 0);
      const start = 1975 + Math.floor(rand() * 40);
      for (let i = 0; i < count; i++) {
        const id = `demoTrack${String(n).padStart(4, '0')}`;
        const album = Math.floor(i / 7);
        const f: AudioFeatures = {
          energy: near(energy), valence: near(valence, 0.22), danceability: near(dance), acousticness: near(acoustic), instrumentalness: near(instrumental, 0.1),
          liveness: 0.12, speechiness: genre === 'hip hop' ? near(0.22, 0.08) : 0.05, loudness: -8, tempo: Math.round(tempo + (rand() - 0.5) * 34), key: Math.floor(rand() * 12), mode: rand() > 0.4 ? 1 : 0,
        };
        features[id] = f;
        const liked = rand() < 0.82;
        tracks[id] = {
          id,
          uri: `spotify:track:${id}`,
          name: `${NOUNS[(n * 7 + scene) % NOUNS.length]} ${TAILS[(n * 5 + rank) % TAILS.length]}`,
          artists: [{ id: artistId, name }],
          album: { id: `demoAlbum${scene}x${rank}x${album}`, name: `${name}, vol. ${album + 1}`, releaseDate: `${Math.min(2026, start + album * 4)}-05-12`, totalTracks: 12 },
          durationMs: 150_000 + Math.floor(rand() * 150_000),
          explicit: genre === 'hip hop' && rand() < 0.4,
          likedAt: liked ? new Date(now - Math.floor(rand() ** 1.6 * 1900) * DAY - 3_600_000).toISOString() : undefined,
          playlists: [],
          topRanks: i === 0 && scene < 6 ? { short_term: scene * 4 + rank + 1, long_term: scene * 3 + rank + 1 } : {},
        };
        scenes[scene].push(id);
        n++;
      }
    });
  });

  const pick = (from: number[], every: number, offset = 0) => from.flatMap((s) => scenes[s]).filter((_, i) => i % every === offset);
  const lists: [string, string[]][] = [
    ['Dimanche au lit', pick([2, 4, 6], 3)],
    ['Sueur', pick([0, 1, 3], 4)],
    ['Apéro sur le balcon', pick([5, 7], 2)],
    ['Bureau, casque vissé', pick([2, 6], 2, 1)],
    ['Vieux démons', pick([0], 3, 2)],
  ];
  const playlistItems: Record<string, string[]> = {};
  const playlists: Library['playlists'] = lists.map(([name, ids], i) => {
    const id = `demoPlaylist${i}`;
    playlistItems[id] = ids;
    ids.forEach((t) => tracks[t].playlists.push(id));
    return { id, name, owned: true, collaborative: false, trackCount: ids.length, synced: true };
  });
  const library: Library = { user: { id: 'demo', name: 'Camille (démo)' }, tracks, artists, playlists, playlistItems, syncedAt: new Date(now).toISOString() };

  // Deux ans et demi d'écoutes, avec des habitudes : trajets la semaine, bureau l'après-midi, grosses soirées le vendredi.
  const plays: RawPlay[] = [];
  const favourites = scenes.map((ids) => ids.filter((_, i) => i % 4 === 0));
  const play = (at: number, sceneIds: number[]) => {
    const s = sceneIds[Math.floor(rand() * sceneIds.length)];
    const pool = rand() < 0.6 ? favourites[s] : scenes[s];
    const t = tracks[pool[Math.floor(rand() ** 1.7 * pool.length)]];
    const skipped = rand() < 0.08;
    plays.push({ ts: at, ms: skipped ? 12_000 : t.durationMs, uri: t.uri, name: t.name, artist: t.artists[0].name, album: t.album.name, flags: skipped ? 1 : 0 });
  };
  const today = new Date(now);
  for (let d = 900; d >= 0; d--) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - d);
    const weekday = (day.getDay() + 6) % 7;
    // Les goûts bougent avec le temps : du rock vers l'électro.
    const main = d > 600 ? 0 : d > 280 ? 5 : 1;
    const session = (hour: number, count: number, sceneIds: number[]) => {
      const at = day.getTime() + hour * 3_600_000;
      for (let i = 0; i < count; i++) if (at + i * 210_000 < now) play(at + i * 210_000, sceneIds);
    };
    if (weekday < 5) {
      session(8, 5 + Math.floor(rand() * 3), [main, 3, 5]);
      if (rand() < 0.7) session(14, 6 + Math.floor(rand() * 6), [2, 6, 4]);
      if (rand() < 0.75) session(18, 5, [main, 0, 3]);
    } else session(10.5, 8, [4, 7, 2]);
    if (weekday === 4) session(20.5, 34, [1, 7, main]);
    else if (weekday === 5 && rand() < 0.6) session(21, 18, [1, 3]);
    else if (rand() < 0.3) session(21, 7, [6, 4]);
  }

  const base = { description: '', createdAt: new Date(now - 60 * DAY).toISOString(), updatedAt: new Date(now - 3 * DAY).toISOString(), isPublic: false };
  const saved: SavedPlaylist[] = [
    { ...base, spotifyId: 'demoSaved0', name: 'Vendredi soir', trackCount: 40, rule: { ...defaultRule(), families: ['electronic', 'rnb'], sort: 'energy_arc', maxTracks: 40, seed: 7 } },
    { ...base, spotifyId: 'demoSaved1', name: 'Pépites oubliées', trackCount: 50, rule: { ...defaultRule(), sources: ['liked'], addedBeforeDays: 365, excludeHeavyRotation: true, seed: 8 } },
  ];

  return {
    docs: { library, tags, features, saved, history: mergePlays(emptyHistory(), plays), backups: [], friends: [] },
    api: demoApi(library, saved),
  };
}

const rawOf = (t: Track): RawTrack => ({
  id: t.id, uri: t.uri, name: t.name, type: 'track', duration_ms: t.durationMs, explicit: t.explicit, artists: t.artists,
  album: { id: t.album.id, name: t.album.name, release_date: t.album.releaseDate, total_tracks: t.album.totalTracks, images: [] },
});

const DEVICES = [
  { id: 'demo', name: 'Enceinte de la démo', type: 'Speaker' },
  { id: 'demo2', name: 'Téléphone de la démo', type: 'Smartphone' },
];

/** Juste ce qu'il faut de l'API Spotify : contenu des playlists, likes et lecteur. */
function demoApi(library: Library, saved: SavedPlaylist[]): ApiHandler {
  const byUri = new Map(Object.values(library.tracks).map((t) => [t.uri, t]));
  const names = new Map([...library.playlists.map((p) => [p.id, p.name] as const), ...saved.map((s) => [s.spotifyId, s.name] as const)]);
  const content = new Map<string, string[]>(Object.entries(library.playlistItems ?? {}).map(([id, ids]) => [id, ids.map((t) => `spotify:track:${t}`)]));
  const all = [...byUri.keys()];
  saved.forEach((s, i) => content.set(s.spotifyId, all.filter((_, j) => j % 9 === i).slice(0, s.trackCount)));
  const library_ = new Set(Object.values(library.tracks).filter((t) => t.likedAt).map((t) => t.uri));
  const versions = new Map<string, number>();
  let created = 0;

  const player = { uris: [] as string[], at: 0, playing: false, position: 0, since: 0, volume: 60, shuffle: false, device: 'demo' };
  const progress = () => player.position + (player.playing ? Date.now() - player.since : 0);
  const start = (at: number) => Object.assign(player, { at, position: 0, since: Date.now(), playing: true });
  const state = (): PlaybackState | undefined => {
    let track = byUri.get(player.uris[player.at]);
    while (track && progress() >= track.durationMs) {
      if (player.at + 1 >= player.uris.length) return undefined;
      start(player.at + 1);
      track = byUri.get(player.uris[player.at]);
    }
    if (!track) return undefined;
    return { is_playing: player.playing, progress_ms: progress(), device: { ...DEVICES.find((d) => d.id === player.device)!, is_active: true, volume_percent: player.volume }, shuffle_state: player.shuffle, item: rawOf(track) };
  };

  return (path, init) => {
    const url = new URL(path, 'https://demo.invalid');
    const p = url.pathname;
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : {};
    const uris = (url.searchParams.get('uris') ?? '').split(',').filter(Boolean);

    if (p === '/me/player' && method === 'GET') return state();
    if (p === '/me/player/devices') return { devices: state() ? DEVICES.map((d) => ({ ...d, is_active: d.id === player.device, volume_percent: player.volume })) : [] };
    if (p === '/me/player/seek') return void Object.assign(player, { position: Number(url.searchParams.get('position_ms')), since: Date.now() });
    if (p === '/me/player/volume') return void (player.volume = Number(url.searchParams.get('volume_percent')));
    if (p === '/me/player/shuffle') return void (player.shuffle = url.searchParams.get('state') === 'true');
    if (p === '/me/player/play') {
      if (body.uris) {
        player.uris = body.uris;
        start(body.offset?.position ?? 0);
      } else Object.assign(player, { playing: true, since: Date.now() });
      return undefined;
    }
    if (p === '/me/player/pause') return void Object.assign(player, { position: progress(), playing: false });
    if (p === '/me/player/next') return void start(Math.min(player.at + 1, Math.max(0, player.uris.length - 1)));
    if (p === '/me/player/previous') return void start(Math.max(0, player.at - 1));
    if (p === '/me/player/queue') return void player.uris.splice(player.at + 1, 0, url.searchParams.get('uri') ?? '');
    if (p === '/me/player') return void (player.device = body.device_ids?.[0] ?? player.device);

    if (p === '/me/library/contains') return uris.map((u) => library_.has(u));
    if (p === '/me/library') {
      uris.forEach((u) => (method === 'PUT' ? library_.add(u) : library_.delete(u)));
      return undefined;
    }
    if (p === '/me/playlists' && method === 'POST') {
      const id = `demoCreated${created++}`;
      names.set(id, body.name);
      content.set(id, []);
      return { id, external_urls: { spotify: '' } };
    }
    if (p === '/search') {
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return { tracks: { items: [...byUri.values()].filter((t) => `${t.name} ${t.artists[0].name}`.toLowerCase().includes(q)).slice(0, 10).map(rawOf), next: null } };
    }
    const m = p.match(/^\/playlists\/(\w+)(?:\/(items|images|followers))?$/);
    if (m && content.has(m[1])) {
      const id = m[1];
      const bump = () => versions.set(id, (versions.get(id) ?? 0) + 1);
      if (m[2] === 'items') {
        if (method === 'GET') return { items: content.get(id)!.map((u) => byUri.get(u)).filter((t): t is Track => !!t).map((t) => ({ item: rawOf(t) })), next: null };
        content.set(id, method === 'PUT' ? body.uris : [...content.get(id)!, ...body.uris]);
        bump();
        return { snapshot_id: `v${versions.get(id)}` };
      }
      if (m[2]) return undefined;
      if (method === 'PUT') {
        if (body.name) names.set(id, body.name);
        return undefined;
      }
      return { id, name: names.get(id), description: '', snapshot_id: `v${versions.get(id) ?? 0}`, public: false, collaborative: false, owner: { id: 'demo' } };
    }
    throw new HttpError(501, 'Cette action a besoin du vrai Spotify : elle n’est pas disponible dans la démo.');
  };
}
