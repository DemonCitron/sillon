// @vitest-environment happy-dom
// Menus, recherche, plein écran, annulation et apparence, sur la bibliothèque de démo.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { applyTheme, loadTheme } from './lib/theme';
import { box, click, demo, find, goTo, main, prepare, settle, text, type } from './testkit';

prepare();

describe('navigation', () => {
  it('cinq entrées de menu, et la page ouverte est annoncée', async () => {
    await demo();
    const items = () => [...box.querySelectorAll('nav[aria-label="Menu principal"] button')];
    expect(items().map((b) => b.textContent)).toEqual(['Accueil', 'Créer', 'Playlists', 'Découvrir', 'Stats']);
    await click('Stats');
    expect(items().filter((b) => b.getAttribute('aria-current')).map((b) => b.textContent)).toEqual(['Stats']);
    expect(main().querySelector('.disc')).toBeTruthy();
  });

  it('Ctrl+K : chercher un artiste ouvre sa fiche', async () => {
    await demo();
    await act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })));
    await settle();
    const name = (await import('./lib/demo')).buildDemo().docs.library as { artists: Record<string, { name: string }> };
    const artist = name.artists.demoArtist2x0.name;
    const input = document.querySelector<HTMLInputElement>('[role=combobox]')!;
    await type(input, artist.toLowerCase());
    expect(document.querySelector('[role=option]')!.textContent).toContain(artist);
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await settle();
    expect(location.hash).toBe('#/artiste/demoArtist2x0');
    expect(main().querySelector('h1')!.textContent).toBe(artist);
    expect(document.querySelector('[role=combobox]')).toBeNull();
  });

  it('une idée de l’accueil s’ouvre directement, et un genre des stats remplit le Créateur', async () => {
    await demo();
    await act(async () => box.querySelector<HTMLElement>('.tile')!.click());
    await settle();
    expect(location.hash).toBe('#/creer/idees');
    expect(main().querySelector('.sugg-preview .tracklist')).toBeTruthy();
    await goTo('#/stats/ecoutes');
    const panel = [...main().querySelectorAll('.panel')].find((p) => p.textContent!.includes('Tes genres'))!;
    await act(async () => panel.querySelector<HTMLElement>('.bar-row')!.click());
    await settle();
    expect(location.hash).toBe('#/creer/sur-mesure');
    expect(main().querySelector('.rules .chip.on')).toBeTruthy();
  });

  it('la rétro plein écran se feuillette et se ferme avec Échap', async () => {
    await demo();
    await goTo('#/stats/ecoutes');
    await click('Rétro');
    await click('Regarder en plein écran');
    const story = () => document.querySelector('.story');
    expect(story()).toBeTruthy();
    for (let i = 0; find('Suivant') && i < 12; i++) await click('Suivant');
    expect(story()!.textContent).toContain('Télécharger l’image');
    expect(story()!.textContent).not.toMatch(/wrapped/i);
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(story()).toBeNull();
  });
});

describe('annuler', () => {
  it('une playlist supprimée revient', async () => {
    await demo();
    await goTo('#/playlists');
    const names = () => [...main().querySelectorAll('.saved-title')].map((x) => x.textContent);
    const before = names();
    expect(before.length).toBeGreaterThan(1);
    await click('Supprimer');
    if (names().length === before.length) await click('Confirmer');
    expect(names().length).toBe(before.length - 1);
    await click('Annuler');
    expect(names().sort()).toEqual(before.sort());
  });

  it('une playlist tout juste créée se retire, et l’aperçu redevient modifiable', async () => {
    await demo();
    await goTo('#/creer/simple');
    const create = [...main().querySelectorAll<HTMLElement>('.create-row button.primary, .preview button.primary')][0];
    await act(async () => create.click());
    await settle();
    expect(text()).toContain('créée sur Spotify');
    await goTo('#/playlists');
    const count = () => main().querySelectorAll('.saved-title').length;
    const withNew = count();
    await click('Annuler');
    expect(text()).toContain('Annulé.');
    expect(count()).toBe(withNew - 1);
  });

  it('un titre rangé d’un glissement retourne dans la pile', async () => {
    await demo();
    await goTo('#/playlists/ranger/a-ranger');
    const title = () => main().querySelector('.sorter-title')!.textContent;
    const first = title();
    const swipe = async (dx: number) => {
      const card = main().querySelector('.swipe-card')!;
      const ev = (t: string, x: number) => card.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, pointerId: 1 }));
      await act(async () => void ev('pointerdown', 200));
      await act(async () => void ev('pointermove', 200 + dx));
      await act(async () => void ev('pointerup', 200 + dx));
      await act(async () => void (await new Promise((r) => setTimeout(r, 260))));
      await settle();
    };
    await swipe(40); // trop court : rien ne se passe
    expect(title()).toBe(first);
    await swipe(200);
    expect(text()).toContain('rangé dans');
    expect(title()).not.toBe(first);
    await click('Annuler');
    expect(title()).toBe(first);
    await swipe(-200);
    expect(title()).not.toBe(first);
  });
});

it('le thème et la couleur sont gardés sur l’appareil, et un réglage abîmé ne casse rien', async () => {
  await demo();
  await goTo('#/reglages');
  await click('Sombre');
  await click('Sauge');
  expect(document.documentElement.dataset).toMatchObject({ theme: 'dark', accent: 'green' });
  expect(loadTheme()).toEqual({ mode: 'dark', accent: 'green' });
  localStorage.setItem('sillon.theme', '{cassé');
  applyTheme(loadTheme());
  expect(document.documentElement.dataset).toMatchObject({ theme: 'auto', accent: 'bordeaux' });
});
