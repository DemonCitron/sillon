// @vitest-environment happy-dom
// Mode serveur : invitation, demandes d'accès, playlist commune et notifications de l'app.
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { buildDemo } from './lib/demo';
import type { ServerConfig } from './lib/remote';
import { decode, encode } from './lib/serialize';
import { setApiHandler } from './lib/spotify';
import type { Automations } from './lib/automations';
import { click, find, goTo, main, prepare, root, settle, start, text, type } from './testkit';

prepare();

const config = (patch: Partial<ServerConfig>): ServerConfig => ({ mode: 'server', version: '1', timezone: 'Europe/Paris', lastfm: false, baseUrl: 'https://sillon.example', user: null, ...patch });

type Reply = { status?: number; json?: unknown; body?: string };
const calls: { method: string; path: string; body: string }[] = [];
function serve(handler: (path: string, method: string, body: string) => Reply | undefined) {
  calls.length = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const [path, method, body] = [String(url).replace(/^.*\/api/, ''), init?.method ?? 'GET', String(init?.body ?? '')];
    calls.push({ method, path, body });
    const r = handler(path, method, body) ?? { status: 404 };
    return new Response(r.body ?? JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'X-Rev': '1' } });
  });
}
const inputs = () => [...document.querySelectorAll<HTMLInputElement>('.ask input')];
const submit = async () => {
  await act(async () => document.querySelector('.ask')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle();
};

/** Le compte connecté au serveur, avec la bibliothèque de la démo. */
async function signedIn(admin: boolean, extra: Parameters<typeof serve>[0]) {
  const demo = buildDemo();
  setApiHandler(demo.api);
  serve((path, method, body) => {
    const own = extra(path, method, body);
    if (own) return own;
    if (path === '/revs') return { json: {} };
    if (path === '/jobs') return { json: { runs: [], running: [], next: [] } };
    if (path.startsWith('/token')) return { json: { accessToken: 'x', expiresAt: Date.now() + 3_600_000, scope: '' } };
    if (path.startsWith('/kv/')) {
      if (method === 'PUT') return { json: { rev: 2 } };
      const doc = (demo.docs as Record<string, unknown>)[path.slice(4)];
      return doc === undefined ? undefined : { body: encode(doc) };
    }
    return undefined;
  });
  await start(config({ user: { id: 'me', name: 'Moi', image: null, needsReauth: false, admin } }));
  await settle(20);
}

describe('entrer dans Sillon', () => {
  it('une connexion refusée mène à la demande d’accès', async () => {
    serve((path) => (path === '/access' ? { json: { ok: true } } : undefined));
    await start(config({ access: 'can' }));
    expect(text()).toContain('Il te manque une invitation');
    await type(inputs()[0], 'Zoé');
    await type(inputs()[1], 'zoe@example.org');
    await submit();
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ name: 'Zoé', email: 'zoe@example.org' });
    expect(text()).toContain('Demande envoyée');
    expect(find('Réessayer') ?? find('Se connecter avec Spotify')).toBeTruthy();
  });

  it('un lien d’invitation dit de qui il vient, montre les erreurs et survit à un rechargement', async () => {
    let full = true;
    serve((path) => {
      if (path === '/invite/abc') return { json: { from: 'Alice' } };
      if (path === '/access') return full ? { status: 429, json: { error: 'Trop de demandes en attente.' } } : { json: { ok: true } };
      return undefined;
    });
    history.replaceState(null, '', '/?invite=abc');
    await start(config({}));
    expect(text()).toContain('Alice t’invite sur Sillon');
    expect(location.search).toBe('');
    await type(inputs()[0], 'Zoé');
    await type(inputs()[1], 'zoe@example.org');
    await submit();
    expect(text()).toContain('Trop de demandes en attente.');
    full = false;
    await submit();
    expect(JSON.parse(calls.at(-1)!.body).invite).toBe('abc');
    expect(JSON.parse(localStorage.getItem('sillon.invite')!)).toEqual({ code: 'abc', asked: true });
    await act(async () => root.unmount());
    await start(config({}));
    expect(text()).toContain('Demande envoyée');
  });

  it('un lien périmé laisse l’écran de connexion normal', async () => {
    serve(() => undefined);
    history.replaceState(null, '', '/?invite=vieux');
    await start(config({}));
    expect(text()).not.toContain('t’invite');
    expect(text()).toContain('Se connecter avec Spotify');
  });
});

describe('réglages du serveur', () => {
  it('la personne qui gère le serveur envoie le lien et clôt les demandes', async () => {
    const copied: string[] = [];
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    const requests = [{ id: 7, email: 'zoe@example.org', name: 'Zoé', createdAt: '' }];
    const invite = { url: 'https://sillon.example/?invite=abc', expiresAt: Date.now() + 1e9 };
    await signedIn(true, (path, method) => {
      if (path === '/admin/access') return { json: { invite: null, requests, accounts: 2 } };
      if (path === '/admin/invite') return { json: { invite: method === 'DELETE' ? null : invite, requests, accounts: 2 } };
      if (path === '/admin/requests/7' && method === 'DELETE') return { json: { invite, requests: [], accounts: 2 } };
      return undefined;
    });
    await goTo('#/reglages');
    expect(main().textContent).toContain('zoe@example.org');
    await click('Envoyer une invitation');
    expect(copied[0]).toContain('https://sillon.example/?invite=abc');
    await click('Prévenir');
    expect(copied[1]).toContain('Connecte-toi ici : https://sillon.example');
    await click('C’est fait');
    expect(main().textContent).not.toContain('zoe@example.org');
    // happy-dom n'a pas de service worker : l'écran le dit, sans erreur.
    expect(main().textContent).toContain('Ce navigateur ne sait pas recevoir de notifications.');
  });

  it('les autres comptes ne voient pas les invitations', async () => {
    await signedIn(false, () => undefined);
    await goTo('#/reglages');
    expect(main().textContent).toContain('Notifications');
    expect(main().textContent).not.toContain('Inviter un ami');
    expect(calls.some((c) => c.path.startsWith('/admin'))).toBe(false);
  });

  it('playlist commune : choisir avec qui, l’activer, la lancer', async () => {
    const { buildTasteCard } = await import('./lib/social');
    const { buildIndex } = await import('./lib/indexer');
    const { docs } = buildDemo();
    const lib = docs.library as Parameters<typeof buildTasteCard>[0];
    const card = { ...buildTasteCard(lib, buildIndex(lib, {}, {}, null), null), name: 'Bob' };
    let saved: Automations | undefined;
    await signedIn(false, (path, method, body) => {
      if (path === '/friends') return { json: { people: [{ id: 'bob', card }], shared: [{ owner: 'Chloé', name: 'Nous trois', playlistId: 'plx' }] } };
      if (path === '/kv/automations' && method === 'PUT') saved = decode<Automations>(body);
      if (path === '/jobs/shared/run') return { json: { ok: true } };
      return undefined;
    });
    await goTo('#/stats/amis');
    expect(main().textContent).toContain('Chloé a fait une playlist commune avec toi : Nous trois');
    const box = (label: string) => [...main().querySelectorAll('label')].find((l) => l.textContent!.trim() === label)!.querySelector('input')!;
    expect(box('Playlist commune').disabled).toBe(true);
    await act(async () => box('Bob').click());
    await act(async () => box('Playlist commune').click());
    await settle(20);
    expect(saved!.shared).toMatchObject({ enabled: true, members: ['bob'], schedule: { freq: 'weekly' } });
    await click('Lancer maintenant');
    expect(calls.some((c) => c.path === '/jobs/shared/run' && c.method === 'POST')).toBe(true);
    // Plus personne : elle s'arrête au lieu d'échouer chaque semaine.
    await act(async () => box('Bob').click());
    await settle(20);
    expect(saved!.shared).toMatchObject({ enabled: false, members: [] });
  });
});
