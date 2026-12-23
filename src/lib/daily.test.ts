import { describe, expect, it } from 'vitest';
import { dominantColor } from './ambient';
import { buildDemo } from './demo';
import { defaultRule, fitDuration, generate, livingRefresh } from './generator';
import type { HistoryStore } from './history';
import { importBodies, importInto, runQuery } from './historyQueries';
import { createHub, createView } from './hub';
import { buildIndex } from './indexer';
import { defaultPhrase, phraseChoices, phraseRule, tripMinutes } from './phrase';
import { likeness, similarTracks } from './similar';
import { forgottenArtists, tasteTimeline } from './timeline';
import type { FeatureStore, Library, TagStore, SavedPlaylist } from './types';

const { docs } = buildDemo();
const lib = docs.library as Library;
const history = docs.history as HistoryStore;
const index = buildIndex(lib, docs.tags as TagStore, docs.features as FeatureStore, history);

describe('partage des données', () => {
  const hub = () => createHub({ a: 1, b: 1, undo: null as null | (() => void), act: (): string => 'v1' });
  it('ne prévient que pour ce qui a été lu', () => {
    const h = hub();
    const { view, snapshot } = createView(h, new Set(['undo'] as const));
    expect(view.a).toBe(1);
    const v = snapshot();
    h.set({ ...h.get(), b: 2 });
    expect(snapshot()).toBe(v);
    h.set({ ...h.get(), a: 2 });
    expect(snapshot()).not.toBe(v);
    expect(snapshot()).toBe(snapshot());
    expect(view.a).toBe(2);
  });
  it('une action garde la même identité et appelle toujours la dernière version', () => {
    const h = hub();
    const { view, snapshot } = createView(h, new Set(['undo'] as const));
    const { act } = view;
    const v = snapshot();
    h.set({ ...h.get(), act: () => 'v2' });
    expect(view.act).toBe(act);
    expect(act()).toBe('v2');
    expect(snapshot()).toBe(v);
    // Une fonction qui apparaît ou disparaît (Annuler) est une donnée : elle doit se voir.
    expect(view.undo).toBeNull();
    h.set({ ...h.get(), undo: () => undefined });
    expect(snapshot()).not.toBe(v);
    expect(typeof view.undo).toBe('function');
  });
});

describe('trajet', () => {
  it('tombe sur la durée demandée à quelques secondes près', () => {
    for (const minutes of [12, 35, 50, 95]) {
      const { tracks } = generate(index, { ...defaultRule(), maxTracks: 200, maxPerArtist: 4, maxMinutes: minutes, exactMinutes: true, seed: minutes });
      const total = tracks.reduce((s, t) => s + t.track.durationMs, 0);
      expect(Math.abs(total - minutes * 60_000), `${minutes} min`).toBeLessThan(15_000);
      expect(new Set(tracks.map((t) => t.track.id)).size).toBe(tracks.length);
    }
  });
  it('garde les titres épinglés et le plafond par artiste', () => {
    const [a, b] = index.tracks;
    const out = fitDuration([a, b], index.tracks, 30 * 60_000, 1, new Set([a, b]));
    expect(out.slice(0, 2)).toEqual([a, b]);
    const { tracks } = generate(index, { ...defaultRule(), maxPerArtist: 2, maxMinutes: 40, exactMinutes: true, seed: 3 });
    const counts = new Map<string, number>();
    for (const t of tracks) counts.set(t.track.artists[0].id, (counts.get(t.track.artists[0].id) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
  });
  it('se dit dans la phrase', () => {
    expect(tripMinutes('m:35')).toBe(35);
    expect(tripMinutes('m:99999')).toBe(600);
    expect(tripMinutes('m:x')).toBeNull();
    expect(phraseRule(phraseChoices(index), { ...defaultPhrase(), duration: 'm:35' }, 1)).toMatchObject({ maxMinutes: 35, exactMinutes: true });
  });
});

describe('plus comme ça', () => {
  it('met le titre de départ en tête, puis les plus proches', () => {
    const seed = index.tracks[0];
    const list = similarTracks(index, seed.track.id);
    expect(list[0]).toBe(seed);
    expect(list.length).toBeGreaterThan(8);
    const scores = list.slice(1).map((t) => likeness(seed, t));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const same = list.slice(1, 15).filter((t) => t.families[0] === seed.families[0]).length;
    expect(same).toBeGreaterThan(9);
    expect(similarTracks(index, 'inconnu')).toEqual([]);
  });
});

describe('goûts dans le temps', () => {
  const families = Object.fromEntries(Object.values(lib.artists).map((a) => [a.name.toLowerCase(), index.artistProfiles.get(a.id)?.families[0] ?? '']).filter(([, f]) => f));
  it('frise : des mois sans trou et des parts qui font un tout', () => {
    const t = tasteTimeline(history, families)!;
    expect(t.months.length).toBeGreaterThan(25);
    expect(t.families.length).toBeGreaterThan(2);
    for (const row of t.shares) expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(t.artists.filter(Boolean).length).toBe(t.months.length);
    expect(tasteTimeline(history, {})).toBeNull();
  });
  it('oubli : seulement si l’historique est à jour', () => {
    const last = history.ts[history.ts.length - 1];
    const list = forgottenArtists(history, last);
    for (const a of list) expect(a.months).toBeGreaterThanOrEqual(4);
    // Le même historique, regardé un an plus tard : plus rien à en dire.
    expect(forgottenArtists(history, last + 365 * 86_400_000)).toEqual([]);
  });
  it('les questions posées au fil de calcul répondent comme sur place', () => {
    const period = { from: 0, to: Infinity };
    expect(runQuery('stats', history, [period]).streams).toBeGreaterThan(100);
    expect(runQuery('contexts', history, [period])).toHaveLength(5);
  });
});

it('import : fichiers illisibles signalés, réimport sans effet, envoi au serveur par lots', async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ ts: new Date(1.6e12 + i * 3e5).toISOString(), ms_played: 200_000, master_metadata_track_name: `T${i}`, master_metadata_album_artist_name: 'A', master_metadata_album_album_name: 'B', spotify_track_uri: `spotify:track:${String(i).padStart(22, 'x')}` }));
  const good = new File([JSON.stringify(rows)], 'Streaming_History_Audio_0.json');
  const files = [good, new File(['pas du json'], 'casse.json')];
  const empty: HistoryStore = { tracks: [], ts: new Float64Array(0), ms: new Uint32Array(0), track: new Uint32Array(0), flags: new Uint8Array(0), importedFiles: [], updatedAt: '' };
  const first = await importInto(empty, files);
  expect(first).toMatchObject({ added: 25, skipped: ['casse.json'] });
  expect(await importInto(first.store!, [good])).toMatchObject({ added: 0, store: null });
  const { bodies } = await importBodies([good], 10);
  expect(bodies.map((b) => JSON.parse(b)).map((b) => [b.plays.length, b.files.length])).toEqual([[10, 0], [10, 0], [5, 1]]);
});

it('couleur d’ambiance : la teinte vive l’emporte, une pochette grise n’en a pas', () => {
  const px = (list: number[][]) => list.flatMap((c) => [...c, 255]);
  const [r, g, b] = dominantColor(px([...Array(60).fill([10, 10, 10]), ...Array(30).fill([220, 40, 30]), ...Array(5).fill([30, 60, 200])]))!;
  expect(r).toBeGreaterThan(g + b);
  expect(dominantColor(px(Array(100).fill([128, 128, 128])))).toBeNull();
});


describe('nombre de titres illimité', () => {
  it('prend tout ce qui correspond, et suit la bibliothèque aux actualisations', () => {
    for (const sort of ['shuffle', 'harmonic', 'added_desc'] as const) {
      const all = generate(index, { ...defaultRule(), maxTracks: 0, sort });
      expect(all.tracks.length).toBe(all.matchedCount);
      expect(all.tracks.length).toBeGreaterThan(200);
    }
    const rule = { ...defaultRule(), maxTracks: 0 };
    const saved = { spotifyId: 'x', name: 'Tout', rule, trackCount: 3, createdAt: '', updatedAt: '' } as unknown as SavedPlaylist;
    expect(livingRefresh(index, saved).uris.length).toBe(generate(index, rule).tracks.length);
    // Les autres limites tiennent toujours.
    const hour = generate(index, { ...rule, maxMinutes: 60 }).tracks;
    expect(hour.reduce((s, t) => s + t.track.durationMs, 0)).toBeLessThanOrEqual(3_600_000);
    // Plus rien ne correspond, sauf un titre épinglé : la playlist n'est pas vidée.
    const pinned = index.tracks[0].track.id;
    expect(() => livingRefresh(index, { ...saved, trackCount: 80, rule: { ...rule, genres: ['introuvable'], pinned: [pinned] } })).toThrow('aucun titre ne correspond');
  });
});
