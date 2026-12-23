// Stockage SQLite (module natif node:sqlite, aucune dépendance compilée).
// Les données de chaque utilisateur sont des « documents » (bibliothèque, historique, playlists
// vivantes…), les mêmes que ceux que le navigateur gardait dans IndexedDB, versionnés par `rev`.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { JobKind, JobRun } from '../src/lib/automations';
import { decode, encode } from '../src/lib/serialize';
import { config } from './config';

function openDatabase(): DatabaseSync {
  const file = path.join(config.dataDir, 'sillon.db');
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.accessSync(config.dataDir, fs.constants.W_OK);
    return new DatabaseSync(file);
  } catch (e) {
    const uid = process.getuid?.() ?? '?';
    const gid = process.getgid?.() ?? '?';
    console.error(
      `[sillon] Impossible d'ouvrir ${file} en écriture (processus ${uid}:${gid}) : ${e instanceof Error ? e.message : e}\n` +
        `[sillon] Le dossier monté sur ${config.dataDir} n'est pas accessible en écriture. Solutions :\n` +
        `[sillon]   • sur l'hôte : sudo chown -R ${uid}:${gid} <dossier monté>\n` +
        `[sillon]   • ou définir PUID / PGID sur le propriétaire du dossier (ex. PUID=99 PGID=100 sur Unraid)\n` +
        `[sillon]   • ou utiliser un volume Docker nommé (voir docker-compose.yml)`,
    );
    process.exit(1);
  }
}

export const db = openDatabase();

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    image TEXT,
    refresh_token TEXT NOT NULL,
    access_token TEXT,
    expires_at INTEGER NOT NULL DEFAULT 0,
    scope TEXT,
    needs_reauth INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_seen_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS docs (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    rev INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  CREATE TABLE IF NOT EXISTS job_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    target TEXT,
    status TEXT NOT NULL,
    trigger TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    message TEXT,
    progress TEXT
  );
  CREATE INDEX IF NOT EXISTS job_runs_user ON job_runs(user_id, id DESC);
  CREATE TABLE IF NOT EXISTS push_devices (
    endpoint TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS access_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// Date de la dernière connexion : l'autorisation Spotify expire six mois plus tard.
if (!(db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).some((c) => c.name === 'authorized_at')) {
  db.exec(`
    ALTER TABLE users ADD COLUMN authorized_at TEXT;
    UPDATE users SET authorized_at = COALESCE((SELECT MAX(created_at) FROM sessions WHERE user_id = users.id), created_at);
  `);
}

// Une exécution interrompue par un redémarrage ne doit pas rester « en cours ».
db.prepare(`UPDATE job_runs SET status = 'error', message = 'Interrompue (redémarrage du serveur)', finished_at = ? WHERE status = 'running'`).run(
  new Date().toISOString(),
);

// ---------- Méta ----------

export function getMeta(key: string): string | undefined {
  return (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}
export function setMeta(key: string, value: string) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export const deleteMeta = (key: string) => db.prepare('DELETE FROM meta WHERE key = ?').run(key);

// ---------- Utilisateurs ----------

export interface UserRow {
  id: string;
  name: string;
  image: string | null;
  refresh_token: string;
  access_token: string | null;
  expires_at: number;
  scope: string | null;
  needs_reauth: number;
  created_at: string;
  last_seen_at: string | null;
  authorized_at: string | null;
}

export const getUser = (id: string) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
export const listUsers = () => db.prepare('SELECT * FROM users ORDER BY created_at').all() as unknown as UserRow[];

export function upsertUser(u: { id: string; name: string; image?: string; refreshToken: string; accessToken: string; expiresAt: number; scope?: string }) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, name, image, refresh_token, access_token, expires_at, scope, needs_reauth, created_at, last_seen_at, authorized_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, image = excluded.image, refresh_token = excluded.refresh_token,
       access_token = excluded.access_token, expires_at = excluded.expires_at, scope = excluded.scope, needs_reauth = 0,
       last_seen_at = excluded.last_seen_at, authorized_at = excluded.authorized_at`,
  ).run(u.id, u.name, u.image ?? null, u.refreshToken, u.accessToken, u.expiresAt, u.scope ?? null, now, now, now);
}

export function saveTokens(id: string, t: { accessToken: string; expiresAt: number; refreshToken?: string; scope?: string }) {
  db.prepare(
    `UPDATE users SET access_token = ?, expires_at = ?, refresh_token = COALESCE(?, refresh_token), scope = COALESCE(?, scope), needs_reauth = 0 WHERE id = ?`,
  ).run(t.accessToken, t.expiresAt, t.refreshToken ?? null, t.scope ?? null, id);
}

export const markNeedsReauth = (id: string) => db.prepare('UPDATE users SET needs_reauth = 1 WHERE id = ?').run(id);
export const touchUser = (id: string) => db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), id);

// ---------- Sessions ----------

const SESSION_DAYS = 180;

export function createSession(id: string, userId: string) {
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    id,
    userId,
    new Date().toISOString(),
    Date.now() + SESSION_DAYS * 86_400_000,
  );
}
export function sessionUser(id: string): string | undefined {
  const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE id = ?').get(id) as { user_id: string; expires_at: number } | undefined;
  if (!row || row.expires_at < Date.now()) return undefined;
  return row.user_id;
}
export const deleteSession = (id: string) => db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
export const purgeSessions = () => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

// ---------- Appareils à notifier ----------

export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const MAX_DEVICES = 10;

/** Un appareil n'appartient qu'à un compte : le dernier qui s'y est abonné. Au-delà de dix, le plus ancien est oublié. */
export function addPushDevice(userId: string, d: PushDevice) {
  db.prepare(
    `INSERT INTO push_devices (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`,
  ).run(d.endpoint, userId, d.p256dh, d.auth, new Date().toISOString());
  db.prepare(
    'DELETE FROM push_devices WHERE user_id = ? AND endpoint NOT IN (SELECT endpoint FROM push_devices WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)',
  ).run(userId, userId, MAX_DEVICES);
}
export const listPushDevices = (userId: string) => db.prepare('SELECT endpoint, p256dh, auth FROM push_devices WHERE user_id = ?').all(userId) as unknown as PushDevice[];
export const removePushDevice = (userId: string, endpoint: string) => db.prepare('DELETE FROM push_devices WHERE user_id = ? AND endpoint = ?').run(userId, endpoint);

// ---------- Demandes d'accès ----------

export interface AccessRequest {
  id: number;
  email: string;
  name: string;
  createdAt: string;
}

export const addAccessRequest = (email: string, name: string) =>
  db.prepare('INSERT INTO access_requests (email, name, created_at) VALUES (?, ?, ?)').run(email, name, new Date().toISOString());
export const findAccessRequest = (email: string) => !!db.prepare('SELECT 1 FROM access_requests WHERE email = ?').get(email);
export const countAccessRequests = () => (db.prepare('SELECT COUNT(*) AS n FROM access_requests').get() as { n: number }).n;
export const listAccessRequests = () => db.prepare('SELECT id, email, name, created_at AS createdAt FROM access_requests ORDER BY id').all() as unknown as AccessRequest[];
export const deleteAccessRequest = (id: number) => db.prepare('DELETE FROM access_requests WHERE id = ?').run(id);
export const purgeAccessRequests = (before: string) => db.prepare('DELETE FROM access_requests WHERE created_at < ?').run(before);

// ---------- Documents ----------

/** Documents que le navigateur peut écrire ; les autres sont gérés uniquement par le serveur. */
export const CLIENT_WRITABLE = new Set(['library', 'tags', 'features', 'saved', 'backups', 'friends', 'settings', 'automations']);
export const ALL_DOCS = [...CLIENT_WRITABLE, 'history', 'autostate'];

type Listener = (userId: string, key: string) => void;
const listeners: Listener[] = [];
/** Prévient le planificateur quand un document qui le concerne change. */
export const onDocChange = (l: Listener) => listeners.push(l);

export function getDocRaw(userId: string, key: string): { value: string; rev: number } | undefined {
  return db.prepare('SELECT value, rev FROM docs WHERE user_id = ? AND key = ?').get(userId, key) as { value: string; rev: number } | undefined;
}

export function getDoc<T>(userId: string, key: string): T | undefined {
  const row = getDocRaw(userId, key);
  return row ? decode<T>(row.value) : undefined;
}

export function docRevs(userId: string): Record<string, number> {
  const rows = db.prepare('SELECT key, rev FROM docs WHERE user_id = ?').all(userId) as { key: string; rev: number }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.rev]));
}

/**
 * Écrit un document déjà encodé. Avec `expectedRev`, refuse si le document a changé depuis
 * (écriture concurrente d'un autre appareil ou d'une tâche) et renvoie la révision actuelle.
 */
export function putDocRaw(userId: string, key: string, value: string, expectedRev?: number): { ok: true; rev: number } | { ok: false; rev: number } {
  const current = db.prepare('SELECT rev FROM docs WHERE user_id = ? AND key = ?').get(userId, key) as { rev: number } | undefined;
  if (expectedRev !== undefined && (current?.rev ?? 0) !== expectedRev) return { ok: false, rev: current?.rev ?? 0 };
  const rev = (current?.rev ?? 0) + 1;
  db.prepare(
    `INSERT INTO docs (user_id, key, value, rev, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, rev = excluded.rev, updated_at = excluded.updated_at`,
  ).run(userId, key, value, rev, new Date().toISOString());
  for (const l of listeners) l(userId, key);
  return { ok: true, rev };
}

export const putDoc = (userId: string, key: string, value: unknown) => putDocRaw(userId, key, encode(value));

/**
 * Lecture-modification-écriture synchrone (atomique : aucune autre tâche ne s'intercale).
 * Si `fn` renvoie la valeur reçue, rien n'est écrit : les autres appareils n'ont rien à recharger.
 */
export function updateDoc<T>(userId: string, key: string, fn: (current: T | undefined) => T): T {
  const current = getDoc<T>(userId, key);
  const next = fn(current);
  if (next !== current) putDoc(userId, key, next);
  return next;
}

export const deleteDoc = (userId: string, key: string) => {
  db.prepare('DELETE FROM docs WHERE user_id = ? AND key = ?').run(userId, key);
  for (const l of listeners) l(userId, key);
};

// ---------- Exécutions de tâches ----------

interface JobRow {
  id: number;
  kind: string;
  target: string | null;
  status: string;
  trigger: string;
  started_at: string;
  finished_at: string | null;
  message: string | null;
  progress: string | null;
}

const toRun = (r: JobRow): JobRun => ({
  id: r.id,
  kind: r.kind as JobKind,
  target: r.target ?? undefined,
  status: r.status as JobRun['status'],
  trigger: r.trigger as JobRun['trigger'],
  startedAt: r.started_at,
  finishedAt: r.finished_at ?? undefined,
  message: r.message ?? undefined,
  progress: r.progress ? JSON.parse(r.progress) : undefined,
});

export function startRun(userId: string, kind: JobKind, trigger: JobRun['trigger'], target?: string): number {
  const res = db
    .prepare(`INSERT INTO job_runs (user_id, kind, target, status, trigger, started_at) VALUES (?, ?, ?, 'running', ?, ?)`)
    .run(userId, kind, target ?? null, trigger, new Date().toISOString());
  return Number(res.lastInsertRowid);
}

export function progressRun(id: number, progress: JobRun['progress']) {
  db.prepare('UPDATE job_runs SET progress = ? WHERE id = ?').run(JSON.stringify(progress), id);
}

export function finishRun(id: number, status: JobRun['status'], message?: string) {
  db.prepare('UPDATE job_runs SET status = ?, message = ?, finished_at = ?, progress = NULL WHERE id = ?').run(status, message ?? null, new Date().toISOString(), id);
}

export function listRuns(userId: string, limit = 60): JobRun[] {
  return (db.prepare('SELECT * FROM job_runs WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit) as unknown as JobRow[]).map(toRun);
}

/** Garde les 500 dernières exécutions par utilisateur. */
export function pruneRuns(userId: string) {
  db.prepare('DELETE FROM job_runs WHERE user_id = ? AND id NOT IN (SELECT id FROM job_runs WHERE user_id = ? ORDER BY id DESC LIMIT 500)').run(userId, userId);
}
