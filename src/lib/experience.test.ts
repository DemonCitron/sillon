import { describe, expect, it } from 'vitest';
import { artistSheet } from './artist';
import { buildConstellation } from './constellation';
import { buildDemo } from './demo';
import { pendingAnalysis } from './enrich';
import { generate } from './generator';
import type { HistoryStore } from './history';
import { dailyPicks, homeWeek } from './home';
import { buildSuggestions } from './suggestions';
import { buildIndex } from './indexer';
import { applyLibraryOp } from './libraryOps';
import { chosen, defaultPhrase, phraseChoices, phraseRule } from './phrase';
import { search, searchIndex } from './search';
import type { FeatureStore, Library, SavedPlaylist, TagStore } from './types';

const { docs } = buildDemo();
const lib = docs.library as Library;
const tags = docs.tags as TagStore;
const features = docs.features as FeatureStore;
const history = docs.history as HistoryStore;
const index = buildIndex(lib, tags, features, history);
const name = (id: string) => lib.artists[id].name;

it('phrase : chaque choix proposé donne une playlist, et le genre choisi est respecté', () => {
  const choices = phraseChoices(index);
  for (const slot of ['mood', 'genre', 'duration'] as const) {
    for (const c of choices[slot]) expect(generate(index, phraseRule(choices, { ...defaultPhrase(), [slot]: c.id }, 1)).tracks.length, `${slot} ${c.id}`).toBeGreaterThan(0);
  }
  const genre = choices.genre[1].id;
  const rule = phraseRule(choices, { ...defaultPhrase(), genre, duration: '30' }, 1);
  const { tracks } = generate(index, rule);
  expect(tracks.every((t) => t.families.includes(genre))).toBe(true);
  expect(tracks.reduce((s, t) => s + t.track.durationMs, 0)).toBeLessThanOrEqual(33 * 60_000);
  // Genre disparu de la bibliothèque : retour au choix neutre.
  expect(chosen(choices, { ...defaultPhrase(), genre: 'disparu' }, 'genre').id).toBe('any');
});

it('recherche : accents ignorés, le plus proche d’abord', () => {
  const saved = docs.saved as SavedPlaylist[];
  const entries = searchIndex(lib, index, saved, [{ kind: 'page', id: '/reglages', label: 'Réglages', words: 'thème couleur', weight: 0 }]);
  expect(search(entries, 'reglages')[0].items[0].id).toBe('/reglages');
  expect(search(entries, 'THEME')[0].items[0].id).toBe('/reglages');
  const artist = name('demoArtist1x0');
  expect(search(entries, artist)[0].items[0]).toMatchObject({ kind: 'artist', id: 'demoArtist1x0' });
  expect(search(entries, 'zzzzzz')).toEqual([]);
});

it('carte des goûts : aucun point n’en recouvre un autre, tout tient dans le cadre, et le résultat est stable', () => {
  const map = buildConstellation(index);
  expect(map.stars.length).toBeGreaterThan(20);
  map.stars.forEach((a, i) => {
    expect(Math.hypot(a.x, a.y) + a.r).toBeLessThanOrEqual(map.size / 2 + 1);
    for (const b of map.stars.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
  });
  expect(buildConstellation(index)).toEqual(map);
});

describe('accueil', () => {
  it('trouve un moment fort, et n’invente rien sans historique', () => {
    const week = homeWeek(history)!;
    expect(week.moment!.label).toMatch(/^\S+di |^dimanche /);
    expect(week.moment!.ratio).toBeGreaterThan(1);
    expect(homeWeek(null)).toBeNull();
  });
  it('propose des idées variées, sans doublon, différentes d’un jour à l’autre', () => {
    const all = buildSuggestions(index, name);
    const today = dailyPicks(all, 6, 100);
    expect(new Set(today.map((s) => s.id)).size).toBe(6);
    expect(new Set(today.map((s) => s.kind)).size).toBeGreaterThan(2);
    expect(dailyPicks(all, 6, 101).map((s) => s.id)).not.toEqual(today.map((s) => s.id));
    expect(dailyPicks([], 6)).toEqual([]);
  });
});

it('fiche d’artiste : ses titres, ses écoutes, et une année sans écoute reste visible', () => {
  const sheet = artistSheet(index, history, 'demoArtist0x0', name('demoArtist0x0'));
  expect(sheet.tracks.length).toBeGreaterThan(10);
  expect(sheet.liked).toBeLessThanOrEqual(sheet.tracks.length);
  const years = sheet.listening!.perYear.map((y) => y.year);
  expect(years).toEqual(Array.from({ length: years.length }, (_, i) => years[0] + i));
  expect(artistSheet(index, null, 'demoArtist0x0', name('demoArtist0x0')).listening).toBeUndefined();
});

it('annuler une suppression remet la playlist et son contenu, une seule fois', () => {
  const p = lib.playlists.find((x) => x.owned && lib.playlistItems![x.id]?.length)!;
  const uris = lib.playlistItems![p.id].map((id) => lib.tracks[id].uri);
  const gone = applyLibraryOp(lib, { op: 'playlistDelete', id: p.id });
  expect(gone.playlists.some((x) => x.id === p.id)).toBe(false);
  const op = { op: 'playlistRestore' as const, id: p.id, meta: p, uris };
  const back = applyLibraryOp(gone, op);
  expect(back.playlistItems![p.id]).toEqual(lib.playlistItems![p.id]);
  expect(back.tracks[lib.playlistItems![p.id][0]].playlists).toContain(p.id);
  expect(applyLibraryOp(back, op).playlists.filter((x) => x.id === p.id)).toHaveLength(1);
});

it('analyse restante : ce qui a déjà été cherché sans résultat n’est pas redemandé', () => {
  expect(pendingAnalysis(lib, features, tags)).toEqual({ tracks: 0, artists: 0 });
  const id = Object.keys(lib.artists)[0];
  const empty = (source: 'musicbrainz' | 'lastfm') => ({ ...tags, [id]: { tags: [], source, fetchedAt: '' } });
  expect(pendingAnalysis(lib, {}, empty('musicbrainz')).artists).toBe(0);
  expect(pendingAnalysis(lib, features, empty('musicbrainz'), 'cle').artists).toBe(1);
  expect(pendingAnalysis(lib, features, empty('lastfm'), 'cle').artists).toBe(0);
});
