// @vitest-environment happy-dom
// Prise en main : connexion et démo, sans un appel réseau.
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { kvGet, kvSet } from './lib/db';
import { box, click, demo, fetched, goTo, main, prepare, root, settle, start, text } from './testkit';

prepare();

describe('connexion', () => {
  it('un seul bouton ; sans app configurée, il montre comment en ajouter une', async () => {
    await start();
    expect(text()).toContain('Se connecter avec Spotify');
    const setup = box.querySelector<HTMLDetailsElement>('.setup')!;
    expect(setup.open).toBe(false);
    await click('Se connecter avec Spotify');
    expect(setup.open).toBe(true);
    expect(setup.textContent).toContain('5 personnes en plus de toi');
    expect(setup.textContent).toContain('jamais le Client Secret');
  });

  it('serveur : une personne pas encore invitée sait quoi faire', async () => {
    history.replaceState(null, '', '/?authError=' + encodeURIComponent('Ton compte Spotify n’est pas encore autorisé sur ce serveur (Spotify : 403).'));
    await start({ mode: 'server', version: '1', timezone: 'Europe/Paris', lastfm: false, baseUrl: 'https://sillon.example', adminContact: 'contact-du-serveur', user: null });
    expect(text()).toContain('Il te manque une invitation');
    expect(text()).toContain('contact-du-serveur');
  });
});

describe('démo', () => {
  it('tous les écrans marchent, sans un appel réseau ni toucher aux vraies données', async () => {
    localStorage.setItem('sillon.tokens', 'mes-jetons');
    localStorage.setItem('sillon.settings', '{"lastfmKey":"ma-cle"}');
    await kvSet('library', 'ma-bibliotheque');
    history.replaceState(null, '', '/?demo');
    await start();
    await settle(20);
    expect(text()).toContain('Tu explores la démo');
    const seen = new Set<string>();
    const pages = ['accueil', 'creer', 'creer/sur-mesure', 'playlists', 'playlists/ranger/a-ranger', 'playlists/ranger/pas-likes', 'playlists/ranger/sante', 'playlists/ranger/artistes', 'playlists/ranger/sauvegardes', 'decouvrir', 'stats/ecoutes', 'stats/bibliotheque', 'stats/carte', 'stats/amis', 'reglages', 'artiste/demoArtist0x0', 'comme/demoTrack0000'];
    for (const p of pages) {
      await goTo(`#/${p}`);
      expect(main().textContent!.length, p).toBeGreaterThan(80);
      expect(main().textContent, p).not.toMatch(/\bNaN\b|undefined|n’a pas pu s’afficher|[Ee]nrichi|audio-features/);
      seen.add(main().textContent!);
    }
    expect(seen.size).toBe(pages.length);
    await goTo('#/reglages');
    await click('Sombre');
    await goTo('#/creer/simple');
    await click('Créer');
    expect(fetched).not.toHaveBeenCalled();
    await click('Quitter la démo');
    expect(await kvGet('library')).toBe('ma-bibliotheque');
    expect(localStorage.getItem('sillon.tokens')).toBe('mes-jetons');
    expect(localStorage.getItem('sillon.settings')).toBe('{"lastfmKey":"ma-cle"}');
  });

  it('survit à un rechargement, et se quitte pour de bon', async () => {
    await demo();
    await act(async () => root.unmount());
    box.remove();
    await start();
    await settle(20);
    expect(text()).toContain('Tu explores la démo');
    await click('Quitter la démo');
    expect(sessionStorage.getItem('sillon.demo')).toBeNull();
    expect(text()).toContain('Se connecter avec Spotify');
  });

  it('ses liens Spotify ne mènent pas à une page d’erreur', async () => {
    await demo();
    await goTo('#/artiste/demoArtist0x0');
    const link = main().querySelector<HTMLAnchorElement>('a[href*="open.spotify.com"]')!;
    const e = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => void link.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(text()).toContain('la musique est inventée');
  });
});
