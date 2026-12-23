// Invitations, notifications de l'app et playlist commune, contre de fausses API.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TasteCard } from '../src/lib/social';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sillon-social-'));
Object.assign(process.env, { SPOTIFY_CLIENT_ID: 'test-client', DATA_DIR: dataDir, BASE_URL: 'https://sillon.example.com', TZ: 'Europe/Paris' });

let db: typeof import('./db');
let app: (typeof import('./index'))['app'];
let push: typeof import('./push');
let sched: typeof import('./scheduler');

beforeAll(async () => {
  db = await import('./db');
  push = await import('./push');
  sched = await import('./scheduler');
  app = (await import('./index')).app;
  for (const [id, name] of [['alice', 'Alice'], ['bob', 'Bob'], ['chloe', 'Chloé']]) {
    db.upsertUser({ id, name, refreshToken: 'rt', accessToken: `at-${id}`, expiresAt: Date.now() + 3_600_000, scope: 'x' });
    db.createSession(`sid-${id}`, id);
  }
  // Le premier compte gère le serveur, même si les trois ont été créés dans la même milliseconde.
  db.db.prepare("UPDATE users SET created_at = '2020-01-01' WHERE id = 'alice'").run();
});
afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));
beforeEach(() => vi.unstubAllGlobals());

const as = (id: string | null, p: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  app.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(id ? { Cookie: `sillon_sid=sid-${id}` } : {}), 'X-Sillon': '1', ...headers } });

function fakeNet(handler: (url: URL, init?: RequestInit) => { status?: number; json?: unknown } | undefined) {
  const calls: { method: string; url: URL; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ method: init?.method ?? 'GET', url, init });
    const r = handler(url, init) ?? { status: 404, json: {} };
    return new Response(r.json === undefined ? '' : JSON.stringify(r.json), { status: r.status ?? 200 });
  });
  return calls;
}

/** Un faux téléphone : ses clés, et de quoi lire ce qu'il reçoit. */
function phone(endpoint: string) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const pub = ecdh.getPublicKey();
  return {
    subscription: { endpoint, keys: { p256dh: pub.toString('base64url'), auth: auth.toString('base64url') } },
    read(body: Uint8Array) {
      const b = Buffer.from(body);
      const salt = b.subarray(0, 16);
      const theirs = b.subarray(21, 21 + b[20]);
      const hkdf = (k: Buffer, s: Buffer, i: Buffer, n: number) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, n));
      const ikm = hkdf(ecdh.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), pub, theirs]), 32);
      const d = crypto.createDecipheriv('aes-128-gcm', hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
      d.setAuthTag(b.subarray(-16));
      const clear = Buffer.concat([d.update(b.subarray(21 + b[20], -16)), d.final()]);
      return JSON.parse(clear.subarray(0, -1).toString()) as { title: string; body: string; url: string };
    },
  };
}

describe('notifications de l’app', () => {
  it('chiffre comme l’exemple de la RFC 8291', () => {
    const raw = (s: string) => Buffer.from(s, 'base64url');
    const out = push.encryptPush(
      Buffer.from('When I grow up, I want to be a watermelon'),
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      { salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
    );
    expect(out.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('envoie un message signé, lisible par le seul appareil, et oublie un appareil désabonné', async () => {
    const mine = phone('https://push.example.net/a');
    const gone = phone('https://push.example.net/b');
    expect((await as('alice', '/api/push', 'POST', mine.subscription)).status).toBe(200);
    expect((await as('alice', '/api/push', 'POST', gone.subscription)).status).toBe(200);
    const calls = fakeNet((url) => ({ status: url.pathname === '/b' ? 410 : 201 }));
    expect(await (await as('alice', '/api/notify/test', 'POST')).json()).toEqual({ sent: ['l’app'] });
    const got = calls.find((c) => c.url.pathname === '/a')!;
    expect(mine.read(got.init!.body as Uint8Array)).toMatchObject({ title: 'Sillon', url: 'https://sillon.example.com' });

    const { key, endpoints } = await (await as('alice', '/api/push')).json();
    expect(endpoints).toEqual(['https://push.example.net/a']);
    const [, jwt, k] = (got.init!.headers as Record<string, string>).Authorization.match(/^vapid t=(.+), k=(.+)$/)!;
    expect(k).toBe(key);
    const [head, claims, signature] = jwt.split('.');
    const point = Buffer.from(key, 'base64url');
    const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({ aud: 'https://push.example.net', sub: 'https://sillon.example.com' });
  });

  it('refuse une adresse interne, et ne laisse pas retirer l’appareil d’un autre', async () => {
    const { keys } = phone('x').subscription;
    for (const endpoint of ['http://push.example.net/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://localhost/a', 'https://push.example.net:8443/a', 'nimporte'])
      expect((await as('alice', '/api/push', 'POST', { endpoint, keys })).status, endpoint).toBe(400);
    expect((await as('alice', '/api/push', 'POST', { endpoint: 'https://push.example.net/c', keys: { p256dh: 'AA', auth: 'AA' } })).status).toBe(400);
    await as('bob', '/api/push/remove', 'POST', { endpoint: 'https://push.example.net/a' });
    expect(db.listPushDevices('alice')).toHaveLength(1);
    expect((await as(null, '/api/push')).status).toBe(401);
  });
});

describe('invitations', () => {
  const sent: { title: string; body: string }[] = [];
  const device = phone('https://push.example.net/admin');
  beforeAll(() => as('alice', '/api/push', 'POST', device.subscription));
  const listen = () => {
    sent.length = 0;
    return fakeNet((url, init) => {
      if (url.pathname === '/admin') sent.push(device.read(init!.body as Uint8Array));
      if (url.pathname === '/api/token') return { json: { access_token: 'x', refresh_token: 'r', expires_in: 3600 } };
      if (url.pathname === '/v1/me') return { status: 403, json: {} };
      return { status: 201 };
    });
  };

  it('sans invitation ni connexion refusée, personne ne peut rien envoyer', async () => {
    listen();
    const ask = { name: 'Zoé', email: 'zoe@example.org' };
    expect((await as(null, '/api/access', 'POST', ask)).status).toBe(403);
    expect((await as(null, '/api/access', 'POST', { ...ask, invite: 'devine' })).status).toBe(403);
    expect((await as(null, '/api/access', 'POST', null)).status).toBe(403);
    expect((await as(null, '/api/invite/devine')).status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it('le lien n’est géré que par la personne qui gère le serveur', async () => {
    for (const [p, m] of [['/api/admin/access', 'GET'], ['/api/admin/invite', 'POST'], ['/api/admin/invite', 'DELETE'], ['/api/admin/requests/1', 'DELETE']]) {
      expect((await as('bob', p, m)).status).toBe(403);
      expect((await as(null, p, m)).status).toBe(401);
    }
    expect((await (await as('alice', '/api/config')).json()).user.admin).toBe(true);
    expect((await (await as('bob', '/api/config')).json()).user.admin).toBe(false);
  });

  it('un lien, une demande, une notification sans l’adresse, puis plus rien n’est gardé', async () => {
    listen();
    const { invite } = await (await as('alice', '/api/admin/invite', 'POST')).json();
    const code = new URL(invite.url).searchParams.get('invite')!;
    expect(await (await as(null, `/api/invite/${code}`)).json()).toEqual({ from: 'Alice' });
    const ask = (body: object) => as(null, '/api/access', 'POST', { invite: code, name: 'Zoé', email: 'Zoe@Example.org ', ...body });
    expect((await ask({ email: 'zoe' })).status).toBe(400);
    expect((await ask({ name: ' ' })).status).toBe(400);
    expect((await as(null, '/api/access', 'POST', { invite: code, name: 'Zoé', email: 'z@e.fr' }, { 'X-Sillon': '0' })).status).toBe(403);
    expect((await ask({})).status).toBe(200);
    expect((await ask({})).status).toBe(200); // même réponse, sans deuxième notification
    expect(sent.map((s) => s.title)).toEqual(['Zoé demande un accès à Sillon']);
    expect(JSON.stringify(sent)).not.toMatch(/example\.org/i);
    const { requests } = await (await as('alice', '/api/admin/access')).json();
    expect(requests).toMatchObject([{ name: 'Zoé', email: 'zoe@example.org' }]);
    expect((await (await as('alice', `/api/admin/requests/${requests[0].id}`, 'DELETE')).json()).requests).toEqual([]);
    await as('alice', '/api/admin/invite', 'DELETE');
    expect((await ask({ email: 'autre@example.org' })).status).toBe(403);
  });

  it('après un refus de Spotify, la demande se fait sur place, une seule fois', async () => {
    listen();
    const login = await app.request('/auth/login');
    const state = new URL(login.headers.get('Location')!).searchParams.get('state')!;
    const back = await app.request(`/auth/callback?code=c&state=${state}`);
    const cookie = back.headers.get('Set-Cookie')!;
    expect(cookie).toMatch(/^sillon_ask=.+HttpOnly/);
    const headers = { Cookie: cookie.split(';')[0] };
    const state1 = async () => (await (await as(null, '/api/config', 'GET', undefined, headers)).json()).access;
    expect(await state1()).toBe('can');
    expect((await as(null, '/api/access', 'POST', { name: 'Sam', email: 'sam@example.org' }, headers)).status).toBe(200);
    expect(await state1()).toBe('asked');
    expect((await as(null, '/api/access', 'POST', { name: 'Sam', email: 'sam2@example.org' }, headers)).status).toBe(403);
    expect(sent).toHaveLength(1);
  });

  it('n’accumule ni les demandes ni les adresses', async () => {
    listen();
    const { createInvite, purgeRequests, requestAccess, revokeInvite } = await import('./access');
    let refused = 0;
    for (let i = 0; i < 30; i++) {
      await requestAccess({ name: 'N', email: `n${i}@example.org`, invite: createInvite().code }, undefined).catch(() => refused++);
    }
    expect(db.countAccessRequests()).toBe(20);
    expect(refused).toBeGreaterThan(0);
    db.db.prepare("UPDATE access_requests SET created_at = '2020-01-01'").run();
    purgeRequests();
    expect(db.countAccessRequests()).toBe(0);
    revokeInvite();
  });
});

const card = (name: string, tracks: [string, string, number][]): TasteCard => ({
  app: 'sillon', v: 1, name, createdAt: '', families: {}, decades: {}, genres: [], artists: [], stats: { tracks: 1, artists: 1 },
  tracks: tracks.map(([t, artist, w]) => ({ uri: `spotify:track:${name}-${t}`, name: t, artist, w })),
});

describe('playlist commune', () => {
  it('mélange : titres communs, tour de rôle, deux titres par artiste, et d’autres titres la fois suivante', async () => {
    const { blendAll } = await import('../src/lib/social');
    const own = (n: string) => Array.from({ length: 60 }, (_, i): [string, string, number] => [`${n}${i}`, `Artiste ${n}${i % 40}`, 1 - i / 100]);
    const common: [string, string, number][] = Array.from({ length: 12 }, (_, i) => [`Commun ${i}`, `Star ${i % 4}`, 0.5]);
    const cards = [card('A', [...own('a'), ...common]), card('B', [...own('b'), ...common]), card('C', own('c'))];
    const { tracks, common: n } = blendAll(cards, 30);
    expect(tracks).toHaveLength(30);
    expect(n).toBe(8); // quatre artistes communs, deux titres chacun
    expect(tracks[0].from).toEqual(['A', 'B']);
    const count = (who: string) => tracks.filter((t) => t.from.length === 1 && t.from[0] === who).length;
    expect([count('A'), count('B'), count('C')].every((x) => x === 7 || x === 8)).toBe(true);
    expect(new Set(tracks.map((t) => `${t.name}|${t.artist}`)).size).toBe(30);
    const before = new Set(tracks.map((t) => t.uri));
    const again = blendAll(cards, 30, before).tracks;
    expect(again.filter((t) => t.from.length === 1 && before.has(t.uri))).toHaveLength(0);
    // Trop peu de titres : on reprend ceux d'avant plutôt que de rendre une playlist vide.
    const tiny = [card('A', [['x', 'X', 1]]), card('B', [['y', 'Y', 1]])];
    expect(blendAll(tiny, 30, new Set(['spotify:track:A-x', 'spotify:track:B-y'])).tracks).toHaveLength(2);
    expect(blendAll([card('A', []), card('B', [])], 30).tracks).toEqual([]);
  });

  it('la tâche n’utilise que les cartes partagées, garde la même playlist et prévient chacun', async () => {
    const lib = (id: string) => ({
      user: { id, name: id }, artists: {}, playlists: [], playlistItems: {}, syncedAt: new Date().toISOString(),
      tracks: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${id}${i}`, {
        id: `${id}${i}`, uri: `spotify:track:${id}${i}`, name: `${id} ${i}`, artists: [{ id: `${id}ar${i}`, name: `${id} artiste ${i}` }],
        album: { id: 'al', name: 'Al', releaseDate: '2015-01-01' }, durationMs: 200_000, explicit: false, playlists: [], topRanks: {}, likedAt: '2024-01-01T00:00:00Z',
      }])),
    });
    for (const id of ['alice', 'bob', 'chloe']) db.putDoc(id, 'library', lib(id));
    db.putDoc('bob', 'settings', { shareOnServer: true });
    db.putDoc('bob', 'automations', { notifications: { onPlaylists: true } });
    const bobPhone = phone('https://push.example.net/bob');
    await as('bob', '/api/push', 'POST', bobPhone.subscription);
    db.putDoc('alice', 'automations', { shared: { enabled: true, members: ['bob', 'chloe'] } });
    expect(sched.nextRuns('alice')).toEqual([]); // le planificateur n'est pas démarré dans ce test

    const bodies: string[] = [];
    let created = 0;
    const told: string[] = [];
    fakeNet((url, init) => {
      if (url.pathname === '/bob') told.push(bobPhone.read(init!.body as Uint8Array).title);
      if (url.pathname === '/v1/me/playlists') return { json: { id: `pl${++created}`, name: 'Notre playlist' } };
      if (url.pathname.endsWith('/items') && init?.method === 'PUT') bodies.push(String(init.body));
      if (url.pathname.startsWith('/v1/playlists/')) return { json: { id: 'pl1', name: 'Notre playlist', snapshot_id: 's', items: [], owner: { id: 'alice' } } };
      return { json: {} };
    });
    await sched.runJob('alice', 'shared', 'manual');
    expect(db.listRuns('alice')[0]).toMatchObject({ kind: 'shared', status: 'ok', message: 'alice et bob : 20 titres' });
    expect(bodies.join()).toContain('spotify:track:bob');
    expect(bodies.join()).not.toContain('spotify:track:chloe'); // Chloé ne partage pas sa carte
    expect(told).toEqual(['« Notre playlist » est prête']);
    await sched.runJob('alice', 'shared', 'manual');
    expect(created).toBe(1);

    expect((await (await as('bob', '/api/friends')).json()).shared).toEqual([{ owner: 'Alice', name: 'Notre playlist', playlistId: 'pl1' }]);
    expect((await (await as('chloe', '/api/friends')).json()).people.map((p: { id: string }) => p.id)).toEqual(['bob']);
    db.putDoc('bob', 'settings', { shareOnServer: false });
    await sched.runJob('alice', 'shared', 'manual');
    expect(db.listRuns('alice')[0].message).toContain('Choisis au moins une personne');
  });
});
