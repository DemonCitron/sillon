// @vitest-environment happy-dom
// Chaque écran s'affiche avec des données réalistes, et les parcours principaux aboutissent.
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import { kvClear, kvSet } from './lib/db';
import { defaultRule } from './lib/generator';
import { emptyHistory, mergePlays } from './lib/history';
import { SCOPES } from './lib/scopes';
import * as sp from './lib/spotify';
import type { Library, Track } from './lib/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OTHER = 'abcdefghijklmnopqrstuv';
const raw = (id: string, artist: string) => ({
  id, uri: `spotify:track:${id}`, name: `Titre ${id}`, type: 'track', duration_ms: 200_000, explicit: false,
  artists: [{ id: `ar-${artist}`, name: artist }], album: { id: `al-${id}`, name: 'Album', release_date: '2019-01-01', images: [] },
});
const calls: string[] = [];

function seed(): Library {
  const tracks: Record<string, Track> = {};
  const artists: Library['artists'] = {};
  for (let i = 0; i < 60; i++) {
    const a = `Artiste ${i % 6}`;
    artists[`ar-${a}`] = { id: `ar-${a}`, name: a, topRanks: { short_term: (i % 6) + 1 }, followed: false };
    tracks[`t${i}`] = {
      id: `t${i}`, uri: `spotify:track:t${i}`, name: `Chanson ${i}`, artists: [{ id: `ar-${a}`, name: a }],
      album: { id: `al${i % 9}`, name: `Album ${i % 9}`, releaseDate: `${1980 + (i % 40)}-01-01`, totalTracks: 12 },
      durationMs: 200_000, explicit: false, playlists: i < 20 ? ['P'] : [], topRanks: {}, likedAt: i % 4 ? '2025-01-01T00:00:00Z' : undefined,
    };
  }
  return {
    user: { id: 'me', name: 'Moi' }, tracks, artists, syncedAt: new Date().toISOString(),
    playlists: [
      { id: 'P', name: 'Ma liste', owned: true, collaborative: false, trackCount: 20, synced: true },
      { id: OTHER, name: 'Liste de Zoé', owned: false, collaborative: false, ownerName: 'Zoé', trackCount: 3, synced: false },
    ],
    playlistItems: { P: Array.from({ length: 20 }, (_, i) => `t${i}`) },
  };
}

let root: Root;
let box: HTMLElement;
const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
const button = (text: string) => {
  const b = [...box.querySelectorAll('button')].find((x) => x.textContent!.trim().startsWith(text));
  if (!b) throw new Error(`Bouton « ${text} » introuvable`);
  return b;
};
const click = async (text: string) => {
  await act(async () => button(text).click());
  await settle();
};
const choose = async (select: HTMLSelectElement, value: string) => {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
};
const goTo = async (hash: string) => {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new Event('hashchange'));
  });
  await settle();
};
const text = () => box.textContent!;

vi.setConfig({ testTimeout: 30_000 });
// Les écrans se chargent à la demande : on les met en cache une fois, pour ne pas mesurer leur chargement.
beforeAll(() => Promise.all(Object.values(import.meta.glob('./components/*.tsx')).map((load) => load())), 30_000);

beforeEach(async () => {
  await kvClear();
  localStorage.clear();
  localStorage.setItem('sillon.tokens', JSON.stringify({ accessToken: 'x', refreshToken: 'y', expiresAt: Date.now() + 9e6, scope: SCOPES.join(' '), authorizedAt: Date.now() - 175 * 86_400_000 }));
  sp.setTokenSource(async () => 'x');
  // happy-dom ne dessine pas : un contexte 2D qui accepte tout suffit.
  const ctx: unknown = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : () => ctx), set: () => true });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const m = init?.method ?? 'GET';
    if (m !== 'GET') calls.push(`${m} ${url.pathname}`);
    const ok = (j: unknown) => new Response(JSON.stringify(j));
    if (url.pathname === `/v1/playlists/${OTHER}`) return ok({ id: OTHER, name: 'Liste de Zoé', owner: { id: 'zoe' } });
    if (url.pathname === `/v1/playlists/${OTHER}/items`) return ok({ items: [raw('t1', 'Artiste 1'), raw('n1', 'Artiste 1'), raw('n2', 'Inconnu')].map((item) => ({ item })), next: null });
    if (url.pathname.endsWith('/images') && m === 'PUT') return new Response(null, { status: 202 });
    return new Response('{}', { status: 404 });
  }));
  await kvSet('library', seed());
  const start = Date.now() - 200 * 86_400_000;
  await kvSet('history', mergePlays(emptyHistory(), Array.from({ length: 400 }, (_, i) => ({ ts: start + i * 12 * 3_600_000 - (i % 5) * 60_000, ms: 180_000, id: `t${i % 60}`, name: `Chanson ${i % 60}`, artist: `Artiste ${i % 6}`, album: 'A', flags: 0 }))));
  const base = { description: '', createdAt: '2026-01-01', updatedAt: '2026-01-01', trackCount: 3, isPublic: false };
  await kvSet('saved', [
    { ...base, spotifyId: 'S1', name: 'Recette', rule: { ...defaultRule(), playlistsInclude: ['P'] } },
    { ...base, spotifyId: 'S2', name: 'Trouvailles', rule: defaultRule(), discovery: { source: 'recent', unknownArtistsOnly: true, size: 3, current: [], proposed: [], proposedNames: [], kept: 0, feedback: { 'artiste 1': 2, 'artiste 2': -2 } } },
  ]);
  location.hash = '';
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<App server={null} />));
  await settle(12);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

it('tous les écrans s’affichent', async () => {
  const seen: Record<string, string> = {};
  for (const hash of ['#/accueil', '#/stats/bibliotheque', '#/stats/ecoutes', '#/stats/carte', '#/stats/amis', '#/creer/simple', '#/creer/idees', '#/creer/sur-mesure', '#/playlists', '#/decouvrir', '#/decouvrir/sorties', '#/decouvrir/a-creuser', '#/ranger', '#/playlists/ranger/sante', '#/playlists/ranger/sauvegardes', '#/reglages']) {
    await goTo(hash);
    seen[hash] = box.querySelector('main')?.textContent ?? '';
    expect(seen[hash].length, hash).toBeGreaterThan(80);
  }
  // Des adresses mal orthographiées retomberaient toutes sur le même écran.
  expect(new Set(Object.values(seen)).size).toBe(Object.keys(seen).length);
});

it('rétro : bilan affiché, sans jamais l’appeler « Wrapped »', async () => {
  await goTo('#/stats/ecoutes');
  await click('Rétro');
  expect(text()).toContain('Ta rétro');
  expect(text()).toContain('titres différents');
  expect(text()).not.toMatch(/wrapped/i);
});

it('créateur : une recette par étapes montre ce que contient chaque étape', async () => {
  await goTo('#/creer/sur-mesure');
  const select = [...box.querySelectorAll('select')].find((s) => s.textContent!.includes('Séance de sport'))!;
  await choose(select, [...select.options].find((o) => o.text.includes('Séance de sport'))!.value);
  expect(box.querySelectorAll('.stage')).toHaveLength(3);
  await click('+ Étape');
  expect(box.querySelectorAll('.stage')).toHaveLength(4);
});

it('mes playlists : apprentissage affiché, pochette envoyée', async () => {
  await goTo('#/playlists');
  expect(text()).toContain('Plus de : artiste 1');
  expect(text()).toContain('Moins de : artiste 2');
  await click('Changer la pochette');
  expect(box.querySelectorAll('.cover').length).toBeGreaterThan(1);
  await click('Envoyer sur Spotify');
  expect(calls).toEqual([expect.stringMatching(/^PUT \/v1\/playlists\/S[12]\/images$/)]);
});

it('playlist de quelqu’un d’autre : ce que je connais, et le reste', async () => {
  await goTo('#/decouvrir');
  await click('Playlists des autres');
  const select = [...box.querySelectorAll('select')].find((s) => s.textContent!.includes('Liste de Zoé'))!;
  await choose(select, OTHER);
  await settle(20);
  expect(text()).toContain('1/3');
  expect(text()).toContain('Nouveaux pour toi : Inconnu');
  expect(text()).toContain('Ajouter les 2 que je ne connais pas');
  expect(calls.filter((c) => c.includes('spotify') || c.includes('/v1/playlists'))).toEqual([]);
});

it('réglages : connexion, export et bandeau d’expiration', async () => {
  await goTo('#/reglages');
  expect(text()).toContain('Export complet');
  expect(text()).toMatch(/valable encore \d+ jour/);
  expect(button('Télécharger un export complet')).toBeTruthy();
});
