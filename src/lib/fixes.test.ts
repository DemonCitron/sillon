// Recettes par étapes, exclusions, sauvegardes, synchro incrémentale, quota, Last.fm, rétro, export, playlists des autres.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorizationExpiry, requiredMissing, SCOPES } from './scopes';
import { wrapTitle } from './cover';
import { mergeDoc, parseFullExport } from './fullExport';
import { defaultRule, EmptyResultError, generate, livingRefresh } from './generator';
import { emptyHistory, mergePlays, type RawPlay } from './history';
import { fetchWithRetry } from './http';
import { buildIndex } from './indexer';
import { fetchScrobbles, playsFromScrobbles } from './lastfm';
import { compareToMe, extendContext, outsideLibrary, parsePlaylistId } from './outside';
import { buildRecap, monthPeriod, yearPeriod } from './recap';
import { decode, encode } from './serialize';
import * as sp from './spotify';
import { syncLibrary } from './sync';
import { addBackup, backupOf, dedupeEntries, reorderEntries, restorableUris } from './tools';
import type { AudioFeatures, FeatureStore, Library, SavedPlaylist, Track } from './types';

afterEach(() => vi.unstubAllGlobals());

const feat = (p: Partial<AudioFeatures>): AudioFeatures => ({
  acousticness: 0.2, danceability: 0.5, energy: 0.5, instrumentalness: 0, liveness: 0.1, loudness: -8, speechiness: 0.05, tempo: 120, valence: 0.5, key: 0, mode: 1, ...p,
});
const track = (id: string, artist = `Artiste ${id}`, extra: Partial<Track> = {}): Track => ({
  id, uri: `spotify:track:${id}`, name: `Chanson ${id}`, artists: [{ id: `ar-${artist}`, name: artist }],
  album: { id: `al-${id}`, name: 'Album', releaseDate: '2015-01-01' }, durationMs: 200_000, explicit: false, playlists: [], topRanks: {}, likedAt: '2024-01-01T00:00:00Z', ...extra,
});
function library(tracks: Track[], items: Record<string, string[]> = {}): Library {
  const artists: Library['artists'] = {};
  for (const t of tracks) for (const a of t.artists) artists[a.id] ??= { id: a.id, name: a.name, topRanks: {}, followed: false };
  return {
    user: { id: 'me', name: 'Moi' }, tracks: Object.fromEntries(tracks.map((t) => [t.id, t])), artists, playlistItems: items, syncedAt: '',
    playlists: Object.keys(items).map((id) => ({ id, name: id, owned: true, collaborative: false, trackCount: items[id].length, synced: true })),
  };
}

describe('recettes', () => {
  it('par étapes : chaque étape respecte son énergie, sans titre répété', () => {
    const tracks = Array.from({ length: 90 }, (_, i) => track(`t${i}`));
    const features: FeatureStore = Object.fromEntries(tracks.map((t, i) => [t.id, feat({ energy: i / 90 })]));
    const index = buildIndex(library(tracks), {}, features);
    const r = generate(index, {
      ...defaultRule(),
      stages: [
        { label: 'Début', minutes: 15, energy: [0.4, 0.7], flow: 'up' },
        { label: 'Effort', minutes: 30, energy: [0.75, 1], flow: 'mix' },
        { label: 'Fin', minutes: 10, energy: [0, 0.35], flow: 'down' },
      ],
    });
    const energies = r.tracks.map((t) => t.features!.energy);
    const [a, b, c] = r.stages!.map((s) => s.count);
    const first = energies.slice(0, a);
    const end = energies.slice(a + b);
    expect(first).toEqual([...first].sort((x, y) => x - y));
    expect(first.every((e) => e >= 0.4 && e <= 0.7)).toBe(true);
    expect(energies.slice(a, a + b).every((e) => e >= 0.75)).toBe(true);
    expect(end).toEqual([...end].sort((x, y) => y - x));
    expect(end).toHaveLength(c);
    expect(new Set(r.tracks).size).toBe(r.tracks.length);
    for (const s of r.stages!) expect(Math.abs(s.minutes - s.wanted)).toBeLessThanOrEqual(3);
  });

  it('depuis une playlist, sauf ce qui est dans une autre, instrumental seulement', () => {
    const lib = library([track('a', 'A', { playlists: ['P', 'Q'] }), track('b', 'B', { playlists: ['P'] }), track('c', 'C', { playlists: ['P'] }), track('d', 'D')], { P: ['a', 'b', 'c'], Q: ['a'] });
    const index = buildIndex(lib, {}, { b: feat({ instrumentalness: 0.9 }), c: feat({ instrumentalness: 0 }) });
    const ids = (rule: object) => generate(index, { ...defaultRule(), sources: ['liked', 'playlists'], ...rule }).tracks.map((t) => t.track.id).sort();
    expect(ids({ playlistsInclude: ['P'] })).toEqual(['a', 'b', 'c']);
    expect(ids({ playlistsInclude: ['P'], playlistsExclude: ['Q'] })).toEqual(['b', 'c']);
    expect(ids({ instrumentalness: [0.5, 1] })).toEqual(['b']);
  });

  it('une recette sans résultat lève une erreur au lieu de vider la playlist', () => {
    const index = buildIndex(library([track('a')]), {}, {});
    const saved = { name: 'X', rule: { ...defaultRule(), artistsInclude: ['personne'] } } as SavedPlaylist;
    expect(() => livingRefresh(index, saved)).toThrow(EmptyResultError);
  });
});

describe('sauvegardes et réécritures', () => {
  const uris = (...ids: string[]) => ids.map((i) => `spotify:track:${i}`);

  it('garde le nombre choisi ; les automatiques ont leur propre quota', () => {
    let list = Array.from({ length: 30 }, (_, i) => backupOf('P', 'P', uris(`v${i}`), 'x')).reduce((l, b) => addBackup(l, b, 30), [] as ReturnType<typeof addBackup>);
    expect(list).toHaveLength(30);
    for (let i = 0; i < 6; i++) list = addBackup(list, backupOf('L', 'L', uris(`a${i}`), 'auto', true), 30);
    expect(list.filter((b) => b.auto)).toHaveLength(3);
    expect(list.filter((b) => !b.auto)).toHaveLength(30);
    expect(new Set(list.map((b) => b.id)).size).toBe(33);
  });

  it('garde épisodes et fichiers locaux dans la sauvegarde', () => {
    const b = backupOf('P', 'P', ['spotify:track:a', 'spotify:episode:e', 'spotify:local:x'], 'x');
    expect(restorableUris(b.playlists[0])).toEqual({ uris: ['spotify:track:a', 'spotify:episode:e'], locals: 1 });
  });

  it('dédoublonne et réordonne sans perdre les épisodes ni les ajouts récents', () => {
    const e = (id: string, kind: 'track' | 'episode' = 'track'): sp.PlaylistEntry => ({ uri: `spotify:${kind}:${id}`, id, name: id, artists: 'X', mainArtist: 'X', durationMs: 1, kind });
    const list = [e('a'), e('ep', 'episode'), e('b'), e('a'), e('neuf')];
    expect(dedupeEntries(list, null).map((x) => x.id)).toEqual(['a', 'ep', 'b', 'neuf']);
    expect(reorderEntries(list, (ids) => ids.filter((i) => i !== 'neuf').reverse()).map((x) => x.id)).toEqual(['b', 'a', 'ep', 'neuf']);
  });
});

describe('Spotify', () => {
  const raw = (id: string) => ({ id, uri: `spotify:track:${id}`, name: id, type: 'track', duration_ms: 1, explicit: false, artists: [{ id: 'x', name: 'X' }], album: { id: 'al', name: 'Al', release_date: '2020', images: [] } });

  it('synchro suivante : ne relit que les playlists modifiées', async () => {
    const content: Record<string, string[]> = { P: ['a', 'b'], Q: ['c'] };
    const version: Record<string, string> = { P: '1', Q: '1' };
    const read: string[] = [];
    sp.setTokenSource(async () => 'x');
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = new URL(String(input));
      const p = url.pathname.replace('/v1', '');
      const ok = (j: unknown) => new Response(JSON.stringify(j));
      if (p === '/me') return ok({ id: 'me', display_name: 'Moi', images: [] });
      if (p === '/me/playlists') return ok({ items: Object.keys(content).map((id) => ({ id, name: id, collaborative: false, owner: { id: 'me' }, snapshot_id: version[id], items: { total: 1 } })), next: null });
      if (p === '/me/following') return ok({ artists: { items: [], next: null } });
      const m = p.match(/^\/playlists\/(\w)\/items$/);
      if (m) {
        read.push(m[1]);
        return ok({ items: content[m[1]].map((id) => ({ item: raw(id) })), next: null });
      }
      return ok({ items: [], next: null, total: 0 });
    }));
    const opts = { excludePlaylistIds: new Set<string>() };
    const first = await syncLibrary(opts, () => {});
    expect(read.sort()).toEqual(['P', 'Q']);
    read.length = 0;
    content.Q = ['c', 'd'];
    version.Q = '2';
    const second = await syncLibrary({ ...opts, previous: first }, () => {});
    expect(read).toEqual(['Q']);
    expect(second.playlistItems).toEqual({ P: ['a', 'b'], Q: ['c', 'd'] });
    expect(second.tracks.a.playlists).toEqual(['P']);
  });

  it('quota épuisé : un seul essai et un message clair', async () => {
    const f = vi.fn(async (..._: unknown[]) => new Response(JSON.stringify({ error: { status: 429, reason: 'QUOTA_EXCEEDED' } }), { status: 429, headers: { 'Retry-After': '3600' } }));
    vi.stubGlobal('fetch', f);
    sp.setTokenSource(async () => 'x');
    await expect(sp.api('/me')).rejects.toThrow('quota');
    expect(f).toHaveBeenCalledTimes(1);
    expect((await fetchWithRetry('https://x.example')).status).toBe(429);
  });

  it('autorisations : l’envoi de pochettes est facultatif, la connexion dure six mois', () => {
    expect(requiredMissing(SCOPES.filter((s) => s !== 'ugc-image-upload').join(' '))).toEqual([]);
    expect(requiredMissing('').length).toBeGreaterThan(0);
    const days = (authorizationExpiry('2026-07-01T00:00:00Z').getTime() - Date.parse('2026-07-01T00:00:00Z')) / 86_400_000;
    expect(days).toBeGreaterThan(178);
    expect(days).toBeLessThan(186);
  });
});

describe('historique', () => {
  const play = (ts: number, name: string, artist = 'X', ms = 200_000): RawPlay => ({ ts, ms, name, artist, album: '', flags: 0 });

  it('Last.fm : ignore ce que Spotify connaît déjà et le titre en cours', async () => {
    const t0 = Date.UTC(2026, 0, 10, 12);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      recenttracks: {
        '@attr': { totalPages: '1' },
        track: [
          { name: 'En cours', artist: { '#text': 'X' }, '@attr': { nowplaying: 'true' } },
          { name: 'Connue', artist: { '#text': 'X' }, date: { uts: String(t0 / 1000) } },
          { name: 'Ailleurs', artist: { '#text': 'X' }, date: { uts: String(t0 / 1000 + 600) } },
        ],
      },
    }))));
    const scrobbles = await fetchScrobbles({ user: 'u', key: 'k' });
    expect(scrobbles).toHaveLength(2);
    const h = mergePlays(emptyHistory(), [play(t0 + 200_000, 'Connue')]);
    const plays = playsFromScrobbles(scrobbles, h, null);
    expect(plays.map((p) => p.name)).toEqual(['Ailleurs']);
    const merged = mergePlays(h, plays);
    expect(merged.ts).toHaveLength(2);
    expect(mergePlays(merged, plays)).toBe(merged); // rien de neuf : même objet, donc pas d'écriture
  });

  it('rétro : ne compte que la période et la compare à la précédente', () => {
    const at = (y: number, m: number, d: number) => new Date(y, m, d, 12).getTime();
    const h = mergePlays(emptyHistory(), [
      // La comparaison demande un historique qui couvre toute l'année précédente.
      ...Array.from({ length: 10 }, (_, i) => play(at(2024, 0, i + 1), 'Vieux', 'Ancien')),
      ...Array.from({ length: 20 }, (_, i) => play(at(2025, 1, i + 1), 'Neuf', 'Nouveau')),
    ]);
    const r = buildRecap(h, yearPeriod(2025))!;
    expect(r).toMatchObject({ streams: 20, tracks: 1, artists: 1, newArtists: 1 });
    expect(r.topArtists[0].name).toBe('Nouveau');
    expect(r.change).toBeCloseTo(1);
    expect(buildRecap(h, monthPeriod(2025, 6))).toBeNull();
  });
});

describe('export complet', () => {
  it('aller-retour, et réunion avec ce qui s’est ajouté depuis', () => {
    const h = mergePlays(emptyHistory(), [{ ts: 1e12, ms: 1, name: 'a', artist: 'x', album: '', flags: 0 }]);
    const text = encode({ app: 'sillon', format: 1, exportedAt: '', user: 'me', docs: { history: h, saved: [{ spotifyId: '1' }] } });
    const e = parseFullExport(decode(text));
    const newer = mergePlays(emptyHistory(), [{ ts: 2e12, ms: 1, name: 'b', artist: 'x', album: '', flags: 0 }]);
    expect((mergeDoc('history', newer, e.docs.history) as typeof h).ts).toHaveLength(2);
    expect(mergeDoc('saved', [{ spotifyId: '1' }, { spotifyId: '2' }], e.docs.saved)).toEqual([{ spotifyId: '1' }, { spotifyId: '2' }]);
  });

  it('refuse un fichier étranger ou abîmé', () => {
    expect(() => parseFullExport({ hello: 1 })).toThrow('n’est pas un export');
    expect(() => parseFullExport({ app: 'sillon', format: 2, docs: {} })).toThrow('plus récente');
    expect(() => parseFullExport({ app: 'sillon', format: 1, docs: { library: {} } })).toThrow('abîmé');
    expect(() => parseFullExport({ app: 'sillon', format: 1, docs: { history: { tracks: [], ts: [1] } } })).toThrow('abîmé');
  });
});

describe('playlists des autres', () => {
  it('reconnaît les liens de playlist', () => {
    const id = '37i9dQZF1DXcBWIGoYBM5M';
    for (const s of [id, `spotify:playlist:${id}`, `https://open.spotify.com/playlist/${id}?si=abc`, `https://open.spotify.com/intl-fr/playlist/${id}`]) expect(parsePlaylistId(s)).toBe(id);
    expect(parsePlaylistId('https://open.spotify.com/album/37i9dQZF1DXcBWIGoYBM5M')).toBeNull();
    expect(parsePlaylistId('bonjour')).toBeNull();
  });

  it('distingue connu et inconnu, sans toucher à la bibliothèque', () => {
    const mine = library([track('a', 'Commun')]);
    const theirs = outsideLibrary('Z', 'Autre', [track('a', 'Commun'), track('b', 'Commun'), track('c', 'Étranger')]);
    const ctx = { library: mine, history: null, index: buildIndex(mine, {}, {}) };
    const c = compareToMe(theirs, buildIndex(theirs, {}, {}), ctx);
    expect(c).toMatchObject({ total: 3, known: 1, sharedArtists: ['Commun'], newArtists: ['Étranger'] });
    expect(c.unknown.map((t) => t.id)).toEqual(['b', 'c']);
    expect(c.familiar).toBeCloseTo(2 / 3);
    const ext = extendContext(theirs, ctx, {}, {});
    expect(ext.library.playlistItems!.Z).toEqual(['a', 'b', 'c']);
    expect(ext.library.tracks.a.likedAt).toBeTruthy();
    expect(ext.library.artists['ar-Étranger']).toBeUndefined();
    expect(Object.keys(mine.tracks)).toEqual(['a']);
  });
});

it('pochettes : coupe le titre en lignes, ou renonce s’il ne tient pas', () => {
  expect(wrapTitle('Été sans fin', (l) => l.length <= 8, 3)).toEqual(['Été sans', 'fin']);
  expect(wrapTitle('un deux trois quatre', (l) => l.length <= 6, 2)).toBeNull();
});
