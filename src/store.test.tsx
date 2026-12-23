// @vitest-environment happy-dom
// Le vrai StoreProvider, contre une fausse API Spotify (et un faux serveur Sillon) en mémoire.
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAccessToken } from './lib/auth';
import { kvClear, kvSet } from './lib/db';
import { defaultRule } from './lib/generator';
import { detectServer, ServerUnreachable, serverToken, type ServerConfig } from './lib/remote';
import { SCOPES } from './lib/scopes';
import { decode, encode } from './lib/serialize';
import * as sp from './lib/spotify';
import { dedupeEntries } from './lib/tools';
import { StoreProvider, useStore } from './store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.setConfig({ testTimeout: 20_000 });

type Item = { id: string | null; uri: string; name: string; type: string; is_local?: boolean };
const T = (id: string): Item => ({ id, uri: `spotify:track:${id}`, name: `Titre ${id}`, type: 'track' });
const full = (i: Item) => ({ ...i, duration_ms: 200_000, explicit: false, artists: [{ id: 'ar', name: 'Artiste' }], album: { id: 'al', name: 'Album', release_date: '2019-01-01', images: [] } });

const remote = { playlists: new Map<string, Item[]>(), liked: [] as string[], writes: [] as string[] };
const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });

function spotify(url: URL, m: string, body?: string): Response | undefined {
  const p = url.pathname.replace('/v1', '');
  if (p === '/me') return json({ id: 'me', display_name: 'Moi', images: [] });
  if (p === '/me/tracks') return json({ items: remote.liked.map((id) => ({ added_at: '2024-01-01T00:00:00Z', track: full(T(id)) })), next: null, total: remote.liked.length });
  if (p === '/me/playlists') return json({ items: [...remote.playlists.keys()].map((id) => ({ id, name: `PL ${id}`, collaborative: false, owner: { id: 'me' }, items: { total: 1 } })), next: null });
  if (p.startsWith('/me/top') || p === '/me/player/recently-played') return json({ items: [] });
  if (p === '/me/following') return json({ artists: { items: [], next: null } });
  if (p === '/me/library') {
    remote.writes.push(`${m} library`);
    return new Response(null, { status: 200 });
  }
  const it = p.match(/^\/playlists\/(\w+)\/items$/);
  if (!it) return undefined;
  if (m === 'GET') return json({ items: remote.playlists.get(it[1])!.map((x) => ({ item: full(x) })), next: null });
  const items = (JSON.parse(body ?? '{}').uris as string[]).map((u) => ({ ...T(u.split(':')[2]), uri: u, type: u.split(':')[1] }));
  remote.writes.push(`${m} ${it[1]}`);
  if (m === 'PUT') remote.playlists.set(it[1], items);
  else remote.playlists.get(it[1])!.push(...items);
  return json({ snapshot_id: 's' });
}
const net = (extra?: (url: URL, m: string, body?: string) => Response | undefined) =>
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const m = init?.method ?? 'GET';
    const body = init?.body ? String(init.body) : undefined;
    return extra?.(url, m, body) ?? spotify(url, m, body) ?? json({}, 404);
  }));

let store: ReturnType<typeof useStore>;
let root: Root;
const Probe = () => {
  store = useStore();
  return null;
};
const settle = async (n = 12) => {
  for (let i = 0; i < n; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const run = async (fn: () => unknown) => {
  await act(async () => void (await fn()));
  await settle();
};
async function mount(server: ServerConfig | null = null) {
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<StoreProvider onLogout={() => {}} server={server}><Probe /></StoreProvider>));
  await settle();
}
const content = (id: string) => remote.playlists.get(id)!.map((x) => x.uri.replace('spotify:', ''));

beforeEach(async () => {
  await kvClear();
  localStorage.clear();
  localStorage.setItem('sillon.tokens', JSON.stringify({ accessToken: 'x', refreshToken: 'y', expiresAt: Date.now() + 9e6, scope: SCOPES.join(' ') }));
  sp.setTokenSource(async () => 'x');
  remote.playlists.clear();
  remote.liked = [];
  remote.writes = [];
  net();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  vi.unstubAllGlobals();
});

describe('réécrire une playlist', () => {
  const dedupe = () => store.rewritePlaylist('P', (e) => dedupeEntries(e, store.library), 'dédoublonnée');

  it('garde les titres ajoutés sur le téléphone depuis la synchro, et sauvegarde le contenu réel', async () => {
    remote.playlists.set('P', [T('a'), T('b'), T('a')]);
    await mount();
    await run(() => store.sync());
    remote.playlists.get('P')!.push(T('d'), { id: 'ep', uri: 'spotify:episode:ep', name: 'Podcast', type: 'episode' });
    await run(dedupe);
    expect(content('P')).toEqual(['track:a', 'track:b', 'track:d', 'episode:ep']);
    expect(store.backups[0].playlists[0].uris).toEqual(['a', 'b', 'a', 'd'].map((x) => `spotify:track:${x}`).concat('spotify:episode:ep'));
  });

  it('refuse de toucher une playlist qui contient des fichiers locaux', async () => {
    remote.playlists.set('P', [T('a'), T('a'), { id: null, uri: 'spotify:local:x:y:z:180', name: 'Mon mp3', type: 'track', is_local: true }]);
    await mount();
    await run(() => store.sync());
    await act(async () => void (await expect(dedupe()).rejects.toThrow('fichiers locaux')));
    expect(remote.writes).toEqual([]);
  });
});

it('« Actualiser » une recette sans résultat ne vide pas la playlist', async () => {
  remote.playlists.set('L', [T('a'), T('b')]);
  remote.liked = ['a', 'b'];
  await kvSet('saved', [{ spotifyId: 'L', name: 'Récents', description: '', rule: { ...defaultRule(), sources: ['liked'], addedWithinDays: 30 }, createdAt: '', updatedAt: '', trackCount: 2, isPublic: false }]);
  await mount();
  await run(() => store.sync());
  await run(() => Promise.resolve(store.refreshSaved(store.saved[0])).catch(() => undefined));
  expect(content('L')).toEqual(['track:a', 'track:b']);
  expect(remote.writes).toEqual([]);
});

it('liker puis retirer le like met la bibliothèque à jour sans synchro', async () => {
  remote.liked = ['a'];
  await mount();
  await run(() => store.sync());
  await run(() => store.unlikeTracks(['a']));
  expect(store.library!.tracks.a?.likedAt).toBeUndefined();
  await run(() => store.likeTracks(['a'], [{ ...T('a'), id: 'a', artists: [], album: { id: 'al', name: 'Al', releaseDate: '' }, durationMs: 1, explicit: false, playlists: [], topRanks: {} }]));
  expect(store.library!.tracks.a.likedAt).toBeTruthy();
  expect(remote.writes).toEqual(['DELETE library', 'PUT library']);
});

it('export complet puis restauration sur un navigateur vide', async () => {
  remote.liked = ['a', 'b'];
  await mount();
  await run(() => store.sync());
  const text = await store.exportFull();
  await act(async () => root.unmount());
  await kvClear();
  await mount();
  expect(store.library).toBeNull();
  await run(() => store.restoreFull(text));
  expect(Object.keys(store.library!.tracks)).toEqual(['a', 'b']);
});

it('session expirée : bandeau, et plus d’appel inutile', async () => {
  localStorage.setItem('sillon.clientId', 'cid');
  localStorage.setItem('sillon.tokens', JSON.stringify({ accessToken: 'x', refreshToken: 'perime', expiresAt: 0, scope: SCOPES.join(' ') }));
  sp.setTokenSource(getAccessToken);
  let calls = 0;
  net((url) => {
    if (url.hostname !== 'accounts.spotify.com') return undefined;
    calls++;
    return json({ error: 'invalid_grant' }, 400);
  });
  await mount();
  await run(() => store.sync());
  expect(store.session.expired).toBe(true);
  await run(() => store.sync());
  expect(calls).toBe(1);
});

describe('mode serveur', () => {
  const config: ServerConfig = { mode: 'server', version: '1', timezone: 'Europe/Paris', lastfm: false, baseUrl: '', user: { id: 'me', name: 'Moi', image: null, needsReauth: false } };

  it('garde les 30 sauvegardes demandées et n’envoie qu’une opération pour un like', async () => {
    const docs = new Map<string, { rev: number; body: string }>();
    const put = (k: string, v: unknown) => docs.set(k, { rev: (docs.get(k)?.rev ?? 0) + 1, body: encode(v) });
    const t = (id: string) => ({ id, uri: `spotify:track:${id}`, name: id, artists: [], album: { id: 'al', name: 'Al', releaseDate: '' }, durationMs: 1, explicit: false, playlists: ['P'], topRanks: {} });
    remote.playlists.set('P', [T('a'), T('b'), T('a')]);
    put('library', { user: { id: 'me', name: 'Moi' }, artists: {}, syncedAt: new Date().toISOString(), tracks: { a: t('a'), b: t('b') }, playlists: [{ id: 'P', name: 'P', trackCount: 3, owned: true, collaborative: false, synced: true }], playlistItems: { P: ['a', 'b', 'a'] } });
    put('automations', { backups: { enabled: true, schedule: { freq: 'daily', day: 1, hour: 4 }, keep: 30 } });
    put('backups', Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, createdAt: new Date(Date.now() - (i + 1) * 864e5).toISOString(), playlists: [{ id: 'P', name: 'P', trackIds: [`v${i}`] }] })));
    const libraryPuts: string[] = [];
    const ops: string[] = [];
    net((u, m, body) => {
      const kv = u.pathname.match(/^\/api\/kv\/(\w+)$/);
      if (kv && m === 'GET') {
        const d = docs.get(kv[1]);
        return d ? new Response(d.body, { headers: { 'X-Rev': String(d.rev) } }) : json({}, 404);
      }
      if (kv && m === 'PUT') {
        if (kv[1] === 'library') libraryPuts.push(body!);
        docs.set(kv[1], { rev: (docs.get(kv[1])?.rev ?? 0) + 1, body: body! });
        return json({ rev: docs.get(kv[1])!.rev });
      }
      if (u.pathname === '/api/library/op') {
        ops.push(JSON.parse(body!).op);
        const d = docs.get('library')!;
        d.rev++;
        return json({ before: d.rev - 1, rev: d.rev });
      }
      if (u.pathname === '/api/token') return json({ accessToken: 't', expiresAt: Date.now() + 9e6, scope: SCOPES.join(' ') });
      if (u.pathname === '/api/revs') return json(Object.fromEntries([...docs].map(([k, d]) => [k, d.rev])));
      if (u.pathname === '/api/jobs') return json({ running: [], runs: [], next: [] });
      return undefined;
    });
    sp.setTokenSource(serverToken);
    await mount(config);
    await run(() => store.rewritePlaylist('P', (e) => dedupeEntries(e, store.library), 'dédoublonnée'));
    const backups = decode<{ id: string }[]>(docs.get('backups')!.body);
    expect(backups).toHaveLength(30);
    expect(backups.some((b) => b.id === 's28')).toBe(true);
    await run(() => store.likeTracks(['a']));
    expect(ops).toContain('like');
    expect(libraryPuts).toEqual([]);
  });

  it('un serveur déjà connu qui ne répond plus n’est pas pris pour le mode navigateur', async () => {
    net((u) => (u.pathname === '/api/config' ? json(config) : undefined));
    expect(await detectServer()).toMatchObject({ mode: 'server' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(detectServer()).rejects.toBeInstanceOf(ServerUnreachable);
    localStorage.clear();
    expect(await detectServer()).toBeNull();
  });
});

describe('analyse automatique', () => {
  /** Vraies attentes de l'app : 800 ms avant de se lancer. */
  const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
  const analysis = () => {
    const asked = { recco: 0, genres: 0 };
    net((u) => {
      if (u.hostname === 'api.reccobeats.com') {
        asked.recco++;
        return json({ content: [{ id: 'r', href: 'https://open.spotify.com/track/a', energy: 0.5, valence: 0.5, danceability: 0.5, acousticness: 0.1, instrumentalness: 0, liveness: 0.1, speechiness: 0.1, loudness: -6, tempo: 120, key: 1, mode: 1 }] });
      }
      if (u.hostname === 'musicbrainz.org') {
        asked.genres++;
        return json({ artists: [{ name: 'Artiste', score: 100, tags: [{ name: 'rock', count: 3 }] }] });
      }
      return undefined;
    });
    return asked;
  };

  it('démarre seule après la première lecture, va au bout, puis ne recommence pas', async () => {
    remote.liked = ['a'];
    const asked = analysis();
    await mount();
    await run(() => store.sync());
    expect(store.analysis).toMatchObject({ tracks: 1, artists: 1 });
    await wait(2600);
    expect(store.task).toBeNull();
    expect(store.analysis).toMatchObject({ tracks: 0, artists: 0, failed: null });
    expect(store.index!.byId.get('a')!.families.length).toBeGreaterThan(0);
    const before = { ...asked };
    await wait(1200);
    expect(asked).toEqual(before);
  });

  it('reste en pause quand on la met en pause, même après un rechargement', async () => {
    remote.liked = ['a'];
    const asked = analysis();
    localStorage.setItem('sillon.analysisPaused', '1');
    await mount();
    await run(() => store.sync());
    await wait(1200);
    expect(store.analysis.paused).toBe(true);
    expect(asked).toEqual({ recco: 0, genres: 0 });
  });
});

describe('annuler', () => {
  it('un like, un retrait de like et un ajout à une playlist se défont, sur Spotify aussi', async () => {
    remote.liked = ['a'];
    remote.playlists.set('P', [T('b')]);
    await mount();
    await run(() => store.sync());
    let undo!: () => Promise<unknown>;
    await run(async () => (undo = await store.unlikeTracks(['a'])));
    await run(() => undo());
    expect(store.library!.tracks.a.likedAt).toBeTruthy();
    await run(async () => (undo = (await store.addToPlaylist('P', ['a'])).undo!));
    expect(content('P')).toEqual(['track:b', 'track:a']);
    await run(() => undo());
    expect(content('P')).toEqual(['track:b']);
    expect(store.library!.playlistItems!.P).toEqual(['b']);
  });
});
