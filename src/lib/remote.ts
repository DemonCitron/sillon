// Client de l'API du serveur auto-hébergé (mode serveur). En mode local (GitHub Pages, dev),
// /api/config n'existe pas et l'app continue de tout faire dans le navigateur.
import type { JobKind, JobRun } from './automations';
import type { LibraryOp } from './libraryOps';
import { decode, encode } from './serialize';
import type { TasteCard } from './social';

export interface ServerConfig {
  mode: 'server';
  version: string;
  timezone: string;
  lastfm: boolean;
  baseUrl: string;
  /** Contact de l'administrateur, affiché à un compte pas encore autorisé. */
  adminContact?: string;
  /** Connexion que Spotify vient de refuser : on peut demander un accès, ou c'est déjà fait. */
  access?: 'can' | 'asked';
  user: { id: string; name: string; image: string | null; admin?: boolean; needsReauth: boolean; authorizedAt?: string } | null;
}

let serverConfig: ServerConfig | null = null;
export const isServerMode = () => serverConfig !== null;
export const getServerConfig = () => serverConfig;

/** Cette adresse a déjà répondu en mode serveur, mais ne répond plus. */
export class ServerUnreachable extends Error {}

/**
 * Détecte le mode serveur (réponse JSON de /api/config), avec un délai court.
 * Sans réponse d'un serveur déjà vu ici (l'app installée s'ouvre hors ligne), on ne bascule pas en mode navigateur : il paraîtrait vide.
 */
export async function detectServer(): Promise<ServerConfig | null> {
  const seen = `sillon.server:${import.meta.env.BASE_URL}`;
  serverConfig = null;
  let res: Response;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), localStorage.getItem(seen) ? 10_000 : 3000);
    res = await fetch(`${import.meta.env.BASE_URL}api/config`, { signal: ctrl.signal, credentials: 'same-origin' });
    clearTimeout(t);
  } catch {
    if (localStorage.getItem(seen)) throw new ServerUnreachable();
    return null;
  }
  // Un proxy qui répond 502 à la place du serveur arrêté : même situation.
  if (res.status >= 500 && localStorage.getItem(seen)) throw new ServerUnreachable();
  const json = res.ok && res.headers.get('content-type')?.includes('json') ? ((await res.json().catch(() => null)) as ServerConfig | null) : null;
  if (json?.mode === 'server') {
    serverConfig = json;
    localStorage.setItem(seen, '1');
  } else localStorage.removeItem(seen);
  return serverConfig;
}

export class ServerError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const reauthListeners = new Set<() => void>();
/** Prévient quand le serveur signale que la connexion Spotify a expiré. Renvoie de quoi se désabonner. */
export function onServerReauth(cb: () => void): () => void {
  reauthListeners.add(cb);
  return () => reauthListeners.delete(cb);
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: { 'X-Sillon': '1', ...(init.headers ?? {}) },
  });
  if (res.status === 401) {
    const body = await res.json().catch(() => ({}));
    if (body.needsReauth) reauthListeners.forEach((cb) => cb());
    throw new ServerError(401, body.error ?? 'Session expirée, reconnecte-toi.');
  }
  return res;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await call(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ServerError(res.status, body.error ?? `Serveur : ${res.status}`);
  return body as T;
}

// ---------- Jeton Spotify (le serveur garde le refresh token) ----------

let cached: { token: string; expiresAt: number; scope: string } | null = null;

export async function serverToken(force = false): Promise<string> {
  if (!force && cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const t = await json<{ accessToken: string; expiresAt: number; scope: string }>(`/token${force ? '?force=1' : ''}`);
  cached = { token: t.accessToken, expiresAt: t.expiresAt, scope: t.scope };
  return t.accessToken;
}
export const serverScope = () => cached?.scope ?? null;

export const serverLogin = () => location.assign('/auth/login');
export const serverLogout = () => fetch('/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-Sillon': '1' } }).catch(() => undefined);

// ---------- Documents ----------

export async function kvGet<T>(key: string): Promise<{ value: T; rev: number } | undefined> {
  const res = await call(`/kv/${key}`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new ServerError(res.status, `Lecture de « ${key} » impossible`);
  return { value: decode<T>(await res.text()), rev: Number(res.headers.get('X-Rev') ?? 0) };
}

export type PutResult = { ok: true; rev: number } | { ok: false; rev: number };

export async function kvPut(key: string, value: unknown, rev?: number): Promise<PutResult> {
  const res = await call(`/kv/${key}`, {
    method: 'PUT',
    body: encode(value),
    headers: { 'Content-Type': 'application/json', ...(rev !== undefined ? { 'If-Match': String(rev) } : {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 409) return { ok: false, rev: body.rev };
  if (!res.ok) throw new ServerError(res.status, body.error ?? `Écriture de « ${key} » impossible`);
  return { ok: true, rev: body.rev };
}

/** Applique une petite modification à la bibliothèque côté serveur. `before` : révision juste avant. */
export const libraryOp = (op: LibraryOp) =>
  json<{ before: number; rev: number }>('/library/op', { method: 'POST', body: JSON.stringify(op), headers: { 'Content-Type': 'application/json' } });

/** Restaure un export complet ; `otherUser` si le fichier vient d'un autre compte (à confirmer avec `force`). */
export async function restoreFull(text: string, force = false): Promise<{ restored: string; backup: string } | { otherUser: string }> {
  const res = await call(`/import${force ? '?force=1' : ''}`, { method: 'POST', body: text, headers: { 'Content-Type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (res.ok || body.otherUser) return body;
  throw new ServerError(res.status, body.error ?? `Serveur : ${res.status}`);
}

export const revs = () => json<Record<string, number>>('/revs');

// ---------- Historique ----------

/** Envoie des écoutes déjà découpées en lots (voir `importBodies`). */
export async function importPlays(bodies: string[]) {
  let added = 0;
  for (const body of bodies) added += (await json<{ added: number }>('/history/import', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })).added;
  return { added };
}

export const clearServerHistory = () => json('/history', { method: 'DELETE' });

// ---------- Tâches ----------

export interface JobsState {
  runs: JobRun[];
  running: number[];
  next: { kind: JobKind; target?: string; at: string }[];
}

export const jobs = () => json<JobsState>('/jobs');
export const runJob = (kind: JobKind, target?: string) =>
  json(`/jobs/${kind}/run`, { method: 'POST', body: JSON.stringify({ target }), headers: { 'Content-Type': 'application/json' } });
export const cancelRun = (id: number) => json(`/jobs/${id}/cancel`, { method: 'POST' });
export const testNotification = () => json<{ sent: string[] }>('/notify/test', { method: 'POST' });

const post = <T>(path: string, body: unknown) => json<T>(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

// ---------- Comptes du serveur ----------

export interface ServerFriends {
  people: { id: string; card: TasteCard }[];
  /** Playlists communes d'autres comptes, faites aussi avec tes goûts. */
  shared: { owner: string; name: string; playlistId: string }[];
}
export const serverFriends = () => json<ServerFriends>('/friends');

/** Prénom de la personne qui invite, si le lien est encore bon. */
export const inviteFrom = (code: string) => json<{ from: string }>(`/invite/${encodeURIComponent(code)}`);
export const askAccess = (input: { name: string; email: string; invite?: string }) => post<{ ok: true }>('/access', input);

export interface AccessAdmin {
  invite: { url: string; expiresAt: number } | null;
  requests: { id: number; email: string; name: string; createdAt: string }[];
  accounts: number;
}
export const accessAdmin = () => json<AccessAdmin>('/admin/access');
export const createInvite = () => post<AccessAdmin>('/admin/invite', {});
export const revokeInvite = () => json<AccessAdmin>('/admin/invite', { method: 'DELETE' });
export const closeRequest = (id: number) => json<AccessAdmin>(`/admin/requests/${id}`, { method: 'DELETE' });

// ---------- Notifications de l'app ----------

export const pushInfo = () => json<{ key: string; endpoints: string[] }>('/push');
export const pushAdd = (subscription: PushSubscriptionJSON) => post('/push', subscription);
export const pushRemove = (endpoint: string) => post('/push/remove', { endpoint });
