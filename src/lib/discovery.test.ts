import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultAutomations, emptyAutoState } from './automations';
import { discoveryName, genreCandidates, migrateWeeklyDiscoveries, newDiscoveryRecipe, planDiscoveryUpdate } from './discovery';
import { defaultRule } from './generator';
import { buildIndex } from './indexer';
import type { Recommendation } from './recommend';
import type { Library, SavedPlaylist } from './types';

const reco = (id: string, title = `Titre ${id}`, artist = 'Artiste'): Recommendation => ({
  title,
  artist,
  album: 'A',
  because: [],
  score: 1,
  spotify: { id, uri: `spotify:track:${id}`, durationMs: 1000 },
});

function discoveryPlaylist(ids: string[], rule: Partial<SavedPlaylist['rule']> = {}): SavedPlaylist {
  return {
    spotifyId: 'p',
    name: 'Découvertes · K-pop',
    description: '',
    rule: { ...defaultRule(), ...rule },
    createdAt: '',
    updatedAt: '',
    trackCount: ids.length,
    isPublic: false,
    discovery: newDiscoveryRecipe({ source: 'genre', genres: ['k-pop'], unknownArtistsOnly: true }, 4, ids.map((id) => reco(id))),
  };
}

describe('playlists de découvertes', () => {
  it('purge : retire les titres gardés et les exclus, garde les épinglés, complète le reste', () => {
    const s = discoveryPlaylist(['a', 'b', 'c', 'd'], { pinned: ['b'], excluded: ['c'] });
    const plan = planDiscoveryUpdate(s, (id) => id === 'a' || id === 'b', 'purge');
    // « b » est liké mais épinglé : il reste, en tête.
    expect(plan.keep.map((c) => c.id)).toEqual(['b', 'd']);
    expect(plan.removed.sort()).toEqual(['a', 'c']);
    expect(plan.kept).toBe(1);
    expect(plan.missing).toBe(2);
  });

  it('renouvellement : tout part sauf les épinglés', () => {
    const plan = planDiscoveryUpdate(discoveryPlaylist(['a', 'b', 'c'], { pinned: ['c'] }), () => false, 'renew');
    expect(plan.keep.map((c) => c.id)).toEqual(['c']);
    expect(plan.removed).toEqual(['a', 'b']);
    expect(plan.missing).toBe(3);
  });

  it('mémorise tout ce qui a été proposé', () => {
    const d = newDiscoveryRecipe({ source: 'recent', unknownArtistsOnly: true }, 2, [reco('x', 'Song (Remastered)', 'Band')]);
    expect(d.proposed).toEqual(['x']);
    expect(d.proposedNames[0]).toBeTruthy();
    expect(d.current).toEqual([{ id: 'x', key: d.proposedNames[0] }]);
  });

  it('nomme la playlist selon la recette', () => {
    expect(discoveryName({ source: 'genre', genres: ['k-pop', 'city pop'], unknownArtistsOnly: true })).toBe('Découvertes · K-pop · City pop');
    expect(discoveryName({ source: 'recent', unknownArtistsOnly: true })).toBe('Découvertes du moment');
  });
});

describe('migration de « Découvertes de la semaine »', () => {
  it('crée la playlist de découvertes une seule fois et désactive l’automatisation', () => {
    const a = defaultAutomations();
    a.discoveries = { ...a.discoveries, enabled: true, playlistId: 'disc', size: 2 };
    const state = { ...emptyAutoState(), recommended: ['n1', 'n2', 'o1'], recommendedNames: ['k1', 'k2', 'k3'] };
    const m = migrateWeeklyDiscoveries(a, state, [], '🎧 ')!;
    expect(m.automations.discoveries).toMatchObject({ enabled: false, playlistId: undefined });
    expect(m.saved).toHaveLength(1);
    expect(m.saved[0]).toMatchObject({
      spotifyId: 'disc',
      name: '🎧 Découvertes de la semaine',
      schedule: a.discoveries.schedule,
      discovery: { source: 'recent', current: [{ id: 'n1', key: 'k1' }, { id: 'n2', key: 'k2' }], proposed: ['n1', 'n2', 'o1'] },
    });
    expect(migrateWeeklyDiscoveries(m.automations, state, m.saved)).toBeNull();
  });

  it('sans playlist créée : désactive simplement', () => {
    const a = defaultAutomations();
    a.discoveries.enabled = true;
    const m = migrateWeeklyDiscoveries(a, emptyAutoState(), [])!;
    expect(m.saved).toEqual([]);
    expect(m.automations.discoveries.enabled).toBe(false);
    expect(migrateWeeklyDiscoveries(defaultAutomations(), emptyAutoState(), [])).toBeNull();
  });
});

describe('artistes d’un genre', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fusionne Last.fm et les playlists Deezer, sans les artistes déjà connus', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        const json = (v: unknown) => new Response(JSON.stringify(v));
        if (url.hostname === 'ws.audioscrobbler.com') return json({ topartists: { artist: [{ name: 'BTS' }, { name: 'Connu' }, { name: 'NewJeans' }] } });
        if (url.pathname === '/search/playlist') return json({ data: [{ id: 7, title: 'K-pop hits' }] });
        if (url.pathname === '/playlist/7/tracks') {
          const t = (artist: string, id: number) => ({ id, title: 'x', duration: 1, preview: '', artist: { id, name: artist }, album: { id: 1, title: 'A' } });
          return json({ data: [t('NewJeans', 3), t('NewJeans', 3), t('aespa', 4)] });
        }
        return new Response('{}', { status: 404 });
      }),
    );
    const lib = { user: { id: 'u', name: 'U' }, tracks: {}, artists: {}, playlists: [], playlistItems: {}, syncedAt: '' } as unknown as Library;
    const ctx = { library: lib, history: null, index: buildIndex(lib, {}, {}, null), lastfmKey: 'key' };
    const out = await genreCandidates(['k-pop'], ctx, new Set(['connu']), true);
    const names = out.sort((a, b) => b.score - a.score).map((c) => c.name);
    expect(names).not.toContain('Connu');
    // Présent sur les deux sources : en tête, avec son id Deezer.
    expect(names[0]).toBe('NewJeans');
    expect(out.find((c) => c.name === 'NewJeans')!.dzId).toBe(3);
    expect(names).toEqual(expect.arrayContaining(['BTS', 'aespa']));
  });
});
