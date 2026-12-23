// @vitest-environment happy-dom
// Menu d'actions, lecteur, « Plus comme ça », trajet et pile de découvertes.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import Deck from './components/Deck';
import type { Recommendation } from './lib/recommend';
import { StoreProvider } from './store';
import { click, demo, find, goTo, main, prepare, settle, text, type } from './testkit';

prepare();

const player = () => document.querySelector('.playerbar')!;
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe('menu d’un titre', () => {
  it('aime, range et mène à « Plus comme ça », au clavier aussi', async () => {
    await demo();
    await goTo('#/stats/ecoutes');
    const more = () => main().querySelector<HTMLElement>('.more')!;
    await act(async () => more().click());
    const menu = () => document.querySelector('.popover');
    expect(menu()!.textContent).toMatch(/Écouter.*Ajouter à la file.*Plus comme ça/);
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(document.activeElement!.textContent).toContain('Ajouter à la file');
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more());

    await act(async () => more().click());
    await click('Ajouter à une playlist');
    await act(async () => menu()!.querySelector<HTMLElement>('.popover-list button')!.click());
    await settle();
    expect(text()).toMatch(/ajouté à «|est déjà dans «/);
    expect(menu()).toBeNull();

    await act(async () => more().click());
    await click('Plus comme ça');
    expect(location.hash).toMatch(/^#\/comme\/demoTrack/);
    expect(main().querySelector('h1')!.textContent).toMatch(/^Comme « .+ »$/);
    expect(main().querySelectorAll('.tracklist li').length).toBeGreaterThan(8);
    await click('À découvrir');
    expect(text()).toContain('Avec ton vrai compte');
  });
});

describe('créer sur une page', () => {
  it('phrase, trajet pile à l’heure, idées dessous, réglages à un clic', async () => {
    await demo();
    await goTo('#/creer');
    expect(text()).toContain('Une playlist');
    expect(text()).toContain('Ou pars d’une idée');
    expect(main().querySelectorAll('.card').length).toBeGreaterThan(5);
    await click('d’une heure');
    await type(main().querySelector<HTMLInputElement>('.trip input')!, '75');
    await act(async () => main().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    expect(main().querySelector('.phrase-text')!.textContent).toContain('de 1 h 15 pile');
    expect(main().querySelector('.preview-head')!.textContent).toMatch(/1 h 1[45]/);
    // Les titres remplacés s'effacent en fondu, puis quittent vraiment la page.
    const rows = () => main().querySelectorAll('.phrase .tracklist li[data-row]').length;
    expect(rows()).toBe(8);
    await wait(400);
    expect(main().querySelectorAll('.ghost-row').length).toBe(0);
    await click('Voir les');
    expect(rows()).toBeGreaterThan(8);
    await click('Plus de réglages');
    expect(location.hash).toBe('#/creer/sur-mesure');
    expect([...main().querySelectorAll<HTMLInputElement>('.rules input[type=checkbox]')].some((c) => c.checked && c.parentElement!.textContent!.includes('Tomber pile'))).toBe(true);
    await click('Revenir à la phrase');
    expect(main().querySelector('.phrase-text')!.textContent).toContain('de 1 h 15 pile');
  });
});

it('nombre de titres illimité : un mot de la phrase, ou une case dans les réglages', async () => {
  await demo();
  await goTo('#/creer');
  const count = () => Number(main().querySelector('.preview-head h3')!.textContent!.match(/^\d+/)![0]);
  const matched = () => Number(main().querySelector('.preview-head p')!.textContent!.match(/^\d+/)![0]);
  // La phrase du test précédent est gardée : on vise le mot par sa place.
  await act(async () => main().querySelectorAll<HTMLElement>('.slot')[1].click());
  await click('sans limite de durée');
  expect(main().querySelector('.phrase-text')!.textContent).toContain('Une playlist variée sans limite de durée');
  expect(count()).toBeGreaterThan(200);
  expect(count()).toBe(matched());
  await click('Plus de réglages');
  const box = () => [...main().querySelectorAll('label')].find((l) => l.textContent!.includes('Nombre de titres illimité'))!.querySelector('input')!;
  const number = () => [...main().querySelectorAll('label')].find((l) => l.textContent!.trim() === 'Nombre de titres')!.querySelector('input')!;
  expect(box().checked).toBe(true);
  expect(number().value).toBe('');
  await type(number(), '12');
  expect(box().checked).toBe(false);
  expect(count()).toBe(12);
  // Vider le champ veut dire « illimité », comme pour le nombre par artiste.
  await type(number(), '');
  expect(count()).toBe(matched());
  await act(async () => box().click());
  await settle();
  expect(count()).toBe(50);
});

describe('lecteur', () => {
  it('se déplace dans le titre, change le volume et l’appareil', async () => {
    await demo();
    await goTo('#/creer');
    await click('▶ Écouter');
    await wait(700);
    await settle();
    expect(player().textContent).toContain('Enceinte de la démo');
    await click('Agrandir le lecteur');
    const full = () => document.querySelector('.now-playing')!;
    const slide = async (label: string, value: string) => {
      await type(full().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!, value);
      await wait(300);
      await settle();
    };
    await slide('Position dans le titre', '90000');
    expect(full().querySelector('.np-time')!.textContent).toMatch(/^1:3\d/);
    await slide('Volume', '25');
    await wait(700);
    expect(full().querySelector<HTMLInputElement>('input[aria-label="Volume"]')!.value).toBe('25');
    await click('Appareil');
    await click('Téléphone de la démo');
    await wait(700);
    await settle();
    expect(player().textContent).toContain('Téléphone de la démo');
    await act(async () => full().querySelector<HTMLElement>('[aria-label="Lecture aléatoire"]')!.click());
    expect(full().querySelector('[aria-label="Lecture aléatoire"]')!.getAttribute('aria-pressed')).toBe('true');
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.querySelector('.now-playing')).toBeNull();
  });
});

it('découvertes une par une : liker, passer, puis une playlist de ce qu’on a gardé', async () => {
  const { buildDemo } = await import('./lib/demo');
  const { setApiHandler } = await import('./lib/spotify');
  const data = buildDemo();
  setApiHandler(data.api);
  const recos = ['Un', 'Deux', 'Trois'].map((title, i): Recommendation => ({ title, artist: 'X', album: 'Y', because: ['Z'], score: 1, spotify: { id: `demoTrack000${i}`, uri: `spotify:track:demoTrack000${i}`, durationMs: 1 } }));
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () => root.render(<StoreProvider demo={data} onLogout={() => undefined}><Deck recos={recos} /></StoreProvider>));
  await settle();
  const title = () => box.querySelector('.sorter-title')?.textContent;
  expect(title()).toBe('Un');
  await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })));
  await settle();
  expect(title()).toBe('Deux');
  await click('Passer');
  expect(title()).toBe('Trois');
  await click('Liker');
  await settle();
  expect(box.textContent).toContain('2 titres gardés sur 3');
  expect(find('En faire une playlist')).toBeTruthy();
  await act(async () => root.unmount());
  box.remove();
});
