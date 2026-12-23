// Tâches exécutées par le serveur. Elles réutilisent tel quel le code métier de l'app (src/lib) :
// mêmes règles de génération, mêmes recommandations, même radar que dans l'interface.
import fs from 'node:fs';
import path from 'node:path';
import { withDefaults, emptyAutoState, type AutoPlaylist, type Automations, type AutoState, type RunnableJob } from '../src/lib/automations';
import { applyRefresh, describeRefresh, migrateWeeklyDiscoveries, refreshDiscovery } from '../src/lib/discovery';
import { fetchArtistTags, fetchAudioFeatures } from '../src/lib/enrich';
import { describeExport, mergeDoc, parseFullExport, type ExportDoc } from '../src/lib/fullExport';
import { livingRefresh } from '../src/lib/generator';
import { emptyHistory, mergePlays, playsFromApi, type HistoryStore, type RawPlay } from '../src/lib/history';
import { mostPlayedIds, rankedUris, timeMachine, topTracksWhere } from '../src/lib/historyStats';
import { HttpError } from '../src/lib/http';
import { artistsByImportance, buildIndex } from '../src/lib/indexer';
import { fetchScrobbles, lastScrobble, playsFromScrobbles } from '../src/lib/lastfm';
import { reapplyLibraryOp, type LibraryOp } from '../src/lib/libraryOps';
import { buildRecap, monthPeriod, recapText, yearPeriod } from '../src/lib/recap';
import { authorizationExpiry, daysBeforeExpiry, EXPIRY_WARNING_DAYS } from '../src/lib/scopes';
import { radarArtists, radarTracks, releaseRadar } from '../src/lib/radar';
import { encode } from '../src/lib/serialize';
import { blendAll } from '../src/lib/social';
import * as sp from '../src/lib/spotify';
import { syncLibrary } from '../src/lib/sync';
import { addBackup, backupOf, snapshot } from '../src/lib/tools';
import type { FeatureStore, Library, PlaylistBackup, SavedPlaylist, Settings, TagStore } from '../src/lib/types';
import { sharedCards, tasteCard } from './cards';
import { config } from './config';
import { ALL_DOCS, db, docRevs, getDoc, getDocRaw, getUser, putDoc, updateDoc } from './db';
import { notify } from './notify';

export interface TaskContext {
  userId: string;
  target?: string;
  progress: (label: string, done: number, total?: number) => void;
  signal: AbortSignal;
}

/** Résultat affiché dans le journal des tâches. */
type TaskResult = string;

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const automations = (userId: string) => withDefaults(getDoc<Partial<Automations>>(userId, 'automations'));
const autoState = (userId: string) => ({ ...emptyAutoState(), ...getDoc<Partial<AutoState>>(userId, 'autostate') });

function requireLibrary(userId: string): Library {
  const lib = getDoc<Library>(userId, 'library');
  if (!lib) throw new Error('Bibliothèque pas encore chargée');
  return lib;
}

function loadIndex(userId: string) {
  const library = requireLibrary(userId);
  const history = getDoc<HistoryStore>(userId, 'history') ?? null;
  const index = buildIndex(library, getDoc<TagStore>(userId, 'tags') ?? {}, getDoc<FeatureStore>(userId, 'features') ?? {}, history);
  return { library, history, index };
}

/** Playlists gérées automatiquement : exclues de la synchro pour ne pas polluer l'analyse. */
function managedPlaylistIds(userId: string): Set<string> {
  const a = automations(userId);
  const ids = (getDoc<SavedPlaylist[]>(userId, 'saved') ?? []).map((s) => s.spotifyId);
  for (const p of [a.radar, a.timeMachine, a.monthlyTop, a.shared]) if (p.playlistId) ids.push(p.playlistId);
  return new Set(ids);
}

/** Ajoute une sauvegarde en respectant la rétention choisie. */
function saveBackup(userId: string, b: PlaylistBackup) {
  const keep = automations(userId).backups.keep;
  updateDoc<PlaylistBackup[]>(userId, 'backups', (list) => addBackup(list ?? [], b, keep));
}

/** Sauvegarde le contenu réel d'une playlist Sillon avant de le remplacer. Une lecture impossible arrête tout. */
async function backupBeforeRefresh(userId: string, id: string, name: string, signal: AbortSignal) {
  const entries = await sp.getPlaylistEntries(id, signal);
  if (entries.length) saveBackup(userId, backupOf(id, name, entries.map((e) => e.uri), `avant actualisation de « ${name} »`, true));
}

/** Écoutes → historique, dans une seule écriture synchrone (pas de perte si une autre tâche écrit). */
export function mergeHistory(userId: string, plays: RawPlay[], files: string[] = []): { added: number; total: number } {
  let added = 0;
  const next = updateDoc<HistoryStore>(userId, 'history', (h) => {
    const base = h ?? emptyHistory();
    const merged = mergePlays(base, plays, files);
    added = merged.ts.length - base.ts.length;
    return merged;
  });
  return { added, total: next.ts.length };
}

/**
 * Récupère (ou recrée si elle a été supprimée) la playlist Spotify d'une playlist automatique,
 * et mémorise son id dans la configuration.
 */
async function ensureAutoPlaylist(userId: string, key: 'radar' | 'timeMachine' | 'monthlyTop' | 'shared', description: string): Promise<string> {
  const conf = automations(userId)[key] as AutoPlaylist;
  if (conf.playlistId) {
    try {
      const meta = await sp.getPlaylistMeta(conf.playlistId);
      await sp.updatePlaylistDetails(conf.playlistId, meta.name, description);
      return conf.playlistId;
    } catch (e) {
      if (!(e instanceof HttpError) || (e.status !== 404 && e.status !== 403)) throw e;
    }
  }
  const settings = getDoc<Settings>(userId, 'settings');
  const created = await sp.createPlaylist(`${settings?.playlistPrefix ?? ''}${conf.name}`.slice(0, 100), description, false);
  updateDoc<Partial<Automations>>(userId, 'automations', (a) => {
    const full = withDefaults(a);
    return { ...full, [key]: { ...full[key], playlistId: created.id } };
  });
  return created.id;
}

// ---------- Tâches ----------

/** Dernière relève fusionnée par compte : rien de neuf et historique inchangé → pas besoin de le relire. */
const lastRecord = new Map<string, { rev: number; signature: string }>();

async function record({ userId, signal }: TaskContext): Promise<TaskResult> {
  const rows = await sp.getRecentlyPlayed(signal);
  const signature = rows.map((r) => r.played_at).join();
  const last = lastRecord.get(userId);
  if (last && last.signature === signature && last.rev === (docRevs(userId).history ?? 0)) return 'Aucune nouvelle écoute';
  const { added, total } = mergeHistory(userId, playsFromApi(rows));
  lastRecord.set(userId, { signature, rev: docRevs(userId).history ?? 0 });
  updateDoc<Partial<AutoState>>(userId, 'autostate', (s) => ({ ...emptyAutoState(), ...s, historyCursor: Date.now() }));
  return added ? `${added} nouvelle(s) écoute(s) · ${total.toLocaleString('fr-FR')} au total` : 'Aucune nouvelle écoute';
}

/** Likes et ajouts faits dans l'interface pendant une synchro : réappliqués à la fin, pour ne pas être écrasés. */
export const opsDuringSync = new Map<string, LibraryOp[]>();

async function sync(ctx: TaskContext): Promise<TaskResult> {
  opsDuringSync.set(ctx.userId, []);
  try {
    return await runSync(ctx);
  } finally {
    opsDuringSync.delete(ctx.userId);
  }
}

async function runSync(ctx: TaskContext): Promise<TaskResult> {
  const { userId, signal } = ctx;
  const previous = getDoc<Library>(userId, 'library');
  let lib = await syncLibrary({ excludePlaylistIds: managedPlaylistIds(userId), previous }, (p) => ctx.progress(p.label, p.done, p.total), signal);
  for (const op of opsDuringSync.get(userId) ?? []) lib = reapplyLibraryOp(lib, op);
  opsDuringSync.delete(userId);
  putDoc(userId, 'library', lib);
  // Sauvegarde des playlists si quelque chose a changé depuis la dernière.
  saveBackup(userId, snapshot(lib));
  mergeHistory(userId, playsFromApi(await sp.getRecentlyPlayed(signal)));
  let msg = `${Object.keys(lib.tracks).length.toLocaleString('fr-FR')} titres, ${lib.playlists.length} playlists`;
  // Titres de découvertes rangés dans une playlist depuis la dernière synchro : remplacés.
  if ((getDoc<SavedPlaylist[]>(userId, 'saved') ?? []).some((s) => s.discovery)) {
    try {
      msg += ` · découvertes : ${await discoveryCheck({ ...ctx, target: undefined })}`;
    } catch (e) {
      if (signal.aborted) throw e;
      msg += ` · découvertes : échec (${e instanceof Error ? e.message : e})`;
    }
  }
  if (automations(userId).librarySync.enrich) msg += ` · ${await enrich(ctx)}`;
  return msg;
}

async function enrich(ctx: TaskContext): Promise<TaskResult> {
  const { userId, signal } = ctx;
  const lib = requireLibrary(userId);
  const history = getDoc<HistoryStore>(userId, 'history');
  const settings = getDoc<Settings>(userId, 'settings');
  const features: FeatureStore = getDoc<FeatureStore>(userId, 'features') ?? {};
  const tags: TagStore = getDoc<TagStore>(userId, 'tags') ?? {};
  // On ne compte que les réussites (ReccoBeats ne connaît pas tous les titres, MusicBrainz pas tous les artistes).
  const known = () => ({ f: Object.values(features).filter(Boolean).length, t: Object.values(tags).filter((x) => x.tags.length).length });
  const before = known();
  let lastFlush = Date.now();
  // Écritures périodiques : l'enrichissement peut durer longtemps et reprend où il s'est arrêté.
  const flush = (force = false) => {
    if (!force && Date.now() - lastFlush < 30_000) return;
    lastFlush = Date.now();
    putDoc(userId, 'features', features);
    putDoc(userId, 'tags', tags);
  };
  try {
    const ids = [...new Set([...Object.keys(lib.tracks), ...(history ? mostPlayedIds(history, 3000) : [])])];
    await fetchAudioFeatures(ids, features, (patch, p) => {
      Object.assign(features, patch);
      ctx.progress(p.label, p.done, p.total);
      flush();
    }, signal);
    flush(true);
    const artists = artistsByImportance(lib).map((id) => lib.artists[id]).filter(Boolean);
    await fetchArtistTags(artists, tags, { lastfmKey: settings?.lastfmKey || config.lastfmKey || undefined }, (id, value, p) => {
      tags[id] = value;
      ctx.progress(p.label, p.done, p.total);
      flush();
    }, signal);
  } finally {
    flush(true);
  }
  const after = known();
  return `+${after.f - before.f} titres analysés, +${after.t - before.t} artistes avec genres`;
}

/** Écrit le résultat d'une mise à jour de découvertes, sans écraser une modification faite entre-temps. */
function saveDiscovery(userId: string, id: string, r: NonNullable<Awaited<ReturnType<typeof refreshDiscovery>>>) {
  updateDoc<SavedPlaylist[]>(userId, 'saved', (list) =>
    (list ?? []).map((s) => (s.spotifyId === id ? applyRefresh(s, r) : s)),
  );
}

/** Garde une copie de la playlist juste avant qu'une mise à jour de découvertes ne la réécrive. */
const discoveryBackup = (userId: string, s: SavedPlaylist) => (uris: string[]) => {
  if (uris.length) saveBackup(userId, backupOf(s.spotifyId, s.name, uris, `avant mise à jour de « ${s.name} »`, true));
};

function discoveryCtx(ctx: TaskContext) {
  const { library, history, index } = loadIndex(ctx.userId);
  const settings = getDoc<Settings>(ctx.userId, 'settings');
  return {
    library,
    history,
    index,
    lastfmKey: settings?.lastfmKey || config.lastfmKey || undefined,
    managed: managedPlaylistIds(ctx.userId),
    onProgress: (label: string, done: number, total: number) => ctx.progress(label, done, total),
    signal: ctx.signal,
  };
}

async function living(ctx: TaskContext): Promise<TaskResult> {
  const { userId, target } = ctx;
  const saved = (getDoc<SavedPlaylist[]>(userId, 'saved') ?? []).find((s) => s.spotifyId === target);
  if (!saved) throw new Error('Playlist introuvable (supprimée ou plus gérée par Sillon ?)');
  if (saved.discovery) {
    const r = (await refreshDiscovery(saved, { ...discoveryCtx(ctx), beforeWrite: discoveryBackup(userId, saved) }, 'renew'))!;
    saveDiscovery(userId, saved.spotifyId, r);
    await notify(userId, 'playlist', `« ${saved.name} » renouvelée`, `${r.added} nouvelles découvertes`, sp.playlistUrl(saved.spotifyId));
    return `« ${saved.name} » : ${describeRefresh(r)}`;
  }
  const { index } = loadIndex(userId);
  // Lève une erreur si plus rien ne correspond : la playlist garde alors son contenu.
  const { rule, uris } = livingRefresh(index, saved);
  await backupBeforeRefresh(userId, saved.spotifyId, saved.name, ctx.signal);
  await sp.setPlaylistItems(saved.spotifyId, uris);
  updateDoc<SavedPlaylist[]>(userId, 'saved', (list) =>
    (list ?? []).map((s) => (s.spotifyId === saved.spotifyId ? { ...s, rule, trackCount: uris.length, updatedAt: new Date().toISOString() } : s)),
  );
  await notify(userId, 'playlist', `« ${saved.name} » actualisée`, `${uris.length} titres`, sp.playlistUrl(saved.spotifyId));
  return `« ${saved.name} » : ${uris.length} titres`;
}

/**
 * Playlists de découvertes : remplace les titres likés (vérifiés directement auprès de Spotify) ou rangés
 * dans une playlist. Sans cible : toutes, et seulement s'il y a quelque chose à retirer ; avec cible
 * (« Actualiser » dans l'interface) : retire et complète jusqu'à la taille voulue.
 */
async function discoveryCheck(ctx: TaskContext): Promise<TaskResult> {
  const { userId, target, signal } = ctx;
  const list = (getDoc<SavedPlaylist[]>(userId, 'saved') ?? []).filter((s) => s.discovery && (!target || s.spotifyId === target));
  if (!list.length) return target ? 'Playlist introuvable' : 'Aucune playlist de découvertes';
  const base = discoveryCtx(ctx);
  const parts: string[] = [];
  for (const s of list) {
    const current = s.discovery!.current.map((c) => c.id);
    let liked: Set<string> | undefined;
    try {
      const flags = await sp.libraryContains(current.map((id) => `spotify:track:${id}`), signal);
      liked = new Set(current.filter((_, i) => flags[i]));
    } catch (e) {
      // Vérification directe indisponible : on se contente de la bibliothèque synchronisée.
      if (signal.aborted || !(e instanceof HttpError) || e.status >= 500) throw e;
    }
    const r = await refreshDiscovery(s, { ...base, liked, beforeWrite: discoveryBackup(userId, s) }, target ? 'refresh' : 'auto');
    if (!r) continue;
    saveDiscovery(userId, s.spotifyId, r);
    parts.push(`« ${s.name} » : ${describeRefresh(r)}`);
  }
  return parts.length ? parts.join(' · ') : 'Rien à remplacer';
}

/** Migrations de données au démarrage (idempotentes). */
export function migrateUser(userId: string) {
  const stored = getDoc<Partial<Automations>>(userId, 'automations');
  if (!stored) return;
  const m = migrateWeeklyDiscoveries(withDefaults(stored), autoState(userId), getDoc<SavedPlaylist[]>(userId, 'saved') ?? [], getDoc<Settings>(userId, 'settings')?.playlistPrefix ?? '');
  if (!m) return;
  putDoc(userId, 'saved', m.saved);
  putDoc(userId, 'automations', m.automations);
  console.log(`[sillon] ${userId} : « Découvertes de la semaine » déplacée dans Mes playlists`);
}

async function radar(ctx: TaskContext): Promise<TaskResult> {
  const { userId, signal } = ctx;
  const conf = automations(userId).radar;
  const { library, index } = loadIndex(userId);
  // Une semaine sans sortie n'est pas une erreur, et vider le radar est alors le bon résultat.
  const releases = await releaseRadar(radarArtists(library, index), conf.days, (d, t) => ctx.progress('Sorties de tes artistes', d, t), signal);
  const uris = await radarTracks(releases, conf.albumTracks, signal);
  const date = new Date().toLocaleDateString('fr-FR', { timeZone: config.timezone });
  const id = await ensureAutoPlaylist(userId, 'radar', `${releases.length} sorties des ${conf.days} derniers jours de tes artistes — Sillon, ${date}`);
  await sp.setPlaylistItems(id, uris);
  // Notification uniquement pour les sorties jamais signalées.
  const state = autoState(userId);
  const seen = new Set(state.radarSeen);
  const fresh = releases.filter((r) => !seen.has(r.album.id));
  updateDoc<Partial<AutoState>>(userId, 'autostate', (s) => {
    const st = { ...emptyAutoState(), ...s };
    return { ...st, radarSeen: [...fresh.map((r) => r.album.id), ...st.radarSeen].slice(0, 3000) };
  });
  if (fresh.length) {
    const lines = fresh.slice(0, 8).map((r) => `• ${r.album.artists.map((a) => a.name).join(', ')} — ${r.album.name}${r.album.album_type === 'album' ? ' (album)' : ''}`);
    await notify(userId, 'releases', `${fresh.length} nouvelle(s) sortie(s)`, lines.join('\n') + (fresh.length > 8 ? `\n… et ${fresh.length - 8} autres` : ''), sp.playlistUrl(id));
  }
  return `${releases.length} sorties (${fresh.length} nouvelles), ${uris.length} titres`;
}

async function timeMachineTask({ userId }: TaskContext): Promise<TaskResult> {
  const history = getDoc<HistoryStore>(userId, 'history');
  if (!history?.ts.length) throw new Error('Il faut un historique d’écoute (import ou relève continue)');
  const now = new Date();
  const years = timeMachine(history, now);
  const pick = years.find((y) => y.year === now.getFullYear() - 1) ?? years[0];
  if (!pick) throw new Error('Pas encore d’historique sur les années passées');
  const uris = rankedUris(history, pick.tracks);
  if (!uris.length) throw new Error('Aucun titre reconnu par Spotify à cette époque');
  const label = `${MONTHS[now.getMonth()]} ${pick.year}`;
  const id = await ensureAutoPlaylist(userId, 'timeMachine', `Ce que tu écoutais en ${label} — Sillon`);
  await sp.setPlaylistItems(id, uris);
  await notify(userId, 'playlist', `Il y a un an : ${label}`, `${uris.length} titres`, sp.playlistUrl(id));
  return `${label} : ${uris.length} titres`;
}

async function monthlyTop({ userId }: TaskContext): Promise<TaskResult> {
  const conf = automations(userId).monthlyTop;
  const history = getDoc<HistoryStore>(userId, 'history');
  if (!history?.ts.length) throw new Error('Il faut un historique d’écoute (import ou relève continue)');
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const to = new Date(now.getFullYear(), now.getMonth(), 1);
  const rows = topTracksWhere(history, { from: from.getTime(), to: to.getTime() }, undefined, conf.size);
  const uris = rankedUris(history, rows);
  if (!uris.length) throw new Error('Aucune écoute le mois dernier');
  const label = `${MONTHS[from.getMonth()]} ${from.getFullYear()}`;
  const id = await ensureAutoPlaylist(userId, 'monthlyTop', `Mes titres les plus écoutés en ${label} — Sillon`);
  await sp.setPlaylistItems(id, uris);
  await notify(userId, 'playlist', `Ton top de ${label}`, `${uris.length} titres`, sp.playlistUrl(id));
  return `${label} : ${uris.length} titres`;
}

/** Playlist commune : les goûts de plusieurs comptes, renouvelés à chaque passage. Qui ne partage plus sa carte n'y est plus. */
async function shared({ userId }: TaskContext): Promise<TaskResult> {
  const conf = automations(userId).shared;
  requireLibrary(userId);
  const mine = tasteCard(userId)!;
  const others = sharedCards(userId).filter((o) => conf.members.includes(o.id));
  if (!others.length) throw new Error('Choisis au moins une personne qui partage sa carte (Stats › Amis)');
  const { tracks, common } = blendAll([mine, ...others.map((o) => o.card)], conf.size, new Set(autoState(userId).sharedLast));
  if (!tracks.length) throw new Error('Vos cartes ne contiennent encore aucun titre');
  const uris = tracks.map((t) => t.uri);
  const names = [mine, ...others.map((o) => o.card)].map((c) => c.name);
  const who = `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
  const id = await ensureAutoPlaylist(userId, 'shared', `Les goûts de ${who}, mélangés — Sillon, ${new Date().toLocaleDateString('fr-FR', { timeZone: config.timezone })}`);
  await sp.setPlaylistItems(id, uris);
  updateDoc<Partial<AutoState>>(userId, 'autostate', (s) => ({ ...emptyAutoState(), ...s, sharedLast: uris }));
  const summary = `${uris.length} titres${common ? `, dont ${common} que vous êtes plusieurs à aimer` : ''}`;
  for (const u of [userId, ...others.map((o) => o.id)]) await notify(u, 'playlist', `« ${conf.name} » est prête`, `${who} : ${summary}`, sp.playlistUrl(id));
  return `${who} : ${summary}`;
}

/** Sauvegarde : instantané des playlists + export JSON complet sur disque (avec rétention). */
async function backup({ userId }: TaskContext): Promise<TaskResult> {
  const keep = automations(userId).backups.keep;
  const lib = getDoc<Library>(userId, 'library');
  if (lib) saveBackup(userId, snapshot(lib));
  const dir = path.join(config.dataDir, 'exports', userId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `sillon-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(file, exportUser(userId));
  const files = fs.readdirSync(dir).filter((f) => f.startsWith('sillon-') && f.endsWith('.json')).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(dir, f));
  const size = (fs.statSync(file).size / 1_048_576).toFixed(1);
  return `Export ${path.basename(file)} (${size} Mo), ${Math.min(files.length, keep)} gardé(s)`;
}

/** Bilan du mois écoulé, et de l'année entière en janvier. */
async function recap({ userId }: TaskContext): Promise<TaskResult> {
  const history = getDoc<HistoryStore>(userId, 'history');
  if (!history?.ts.length) return 'Pas encore d’historique d’écoute';
  const now = new Date();
  const month = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const periods = [monthPeriod(month.getFullYear(), month.getMonth()), ...(now.getMonth() === 0 ? [yearPeriod(now.getFullYear() - 1)] : [])];
  const done: string[] = [];
  for (const p of periods) {
    const r = buildRecap(history, p);
    if (!r) continue;
    await notify(userId, 'recap', `Ta rétro : ${r.label}`, recapText(r), `${config.baseUrl}/#/stats/ecoutes`);
    done.push(`${r.label} : ${recapText(r).split('\n')[0]}`);
  }
  return done.join(' · ') || 'Aucune écoute le mois dernier';
}

/** Scrobbles Last.fm → historique. Un nouvel import reprend au dernier scrobble connu. */
async function lastfm(ctx: TaskContext): Promise<TaskResult> {
  const { userId, signal } = ctx;
  const settings = getDoc<Settings>(userId, 'settings');
  const key = settings?.lastfmKey || config.lastfmKey;
  const user = settings?.lastfmUser?.trim();
  if (!user) throw new Error('Indique ton pseudo Last.fm dans Réglages');
  if (!key) throw new Error('Il faut une clé API Last.fm (Réglages, ou LASTFM_API_KEY)');
  const since = lastScrobble(getDoc<HistoryStore>(userId, 'history') ?? null);
  const scrobbles = await fetchScrobbles({ user, key, since }, ctx.progress, signal);
  // Relu après le téléchargement : la relève continue a pu ajouter des écoutes entre-temps.
  const plays = playsFromScrobbles(scrobbles, getDoc<HistoryStore>(userId, 'history') ?? null, getDoc<Library>(userId, 'library') ?? null);
  const { added } = mergeHistory(userId, plays);
  return `${added.toLocaleString('fr-FR')} écoute(s) ajoutée(s) sur ${scrobbles.length.toLocaleString('fr-FR')} scrobbles (le reste était déjà connu)`;
}

/** Prévient deux semaines, puis trois jours avant l'expiration de la connexion Spotify. Une seule fois par étape. */
export async function checkSession(userId: string, now = Date.now()): Promise<boolean> {
  const u = getUser(userId);
  if (!u?.authorized_at || u.needs_reauth) return false;
  const days = daysBeforeExpiry(u.authorized_at, now);
  if (days > EXPIRY_WARNING_DAYS) return false;
  const notice = `${u.authorized_at}:${days <= 3 ? 'bientot' : 'avant'}`;
  if (autoState(userId).sessionNotice === notice) return false;
  const date = authorizationExpiry(u.authorized_at).toLocaleDateString('fr-FR', { timeZone: config.timezone, day: 'numeric', month: 'long' });
  await notify(
    userId,
    'session',
    'Sillon : ta connexion Spotify expire bientôt',
    `Elle s’arrête le ${date} (Spotify la limite à six mois). Reconnecte-toi avant : c’est un clic dans Sillon, et tes données ne bougent pas.`,
  );
  updateDoc<Partial<AutoState>>(userId, 'autostate', (s) => ({ ...emptyAutoState(), ...s, sessionNotice: notice }));
  return true;
}

/** Restaure un export complet, après avoir exporté l'état actuel sur le disque. */
export function restoreExport(userId: string, json: unknown, force: boolean): { restored: string; backup: string } | { otherUser: string } {
  const data = parseFullExport(json);
  if (data.user && data.user !== userId && !force) return { otherUser: data.user };
  const dir = path.join(config.dataDir, 'exports', userId);
  fs.mkdirSync(dir, { recursive: true });
  // Nom hors de la rétention des exports quotidiens : ce filet n'est jamais supprimé automatiquement.
  const file = `avant-restauration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(path.join(dir, file), exportUser(userId));
  // Tout est calculé avant la première écriture : une donnée illisible ne laisse pas un état à moitié restauré.
  const merged = (Object.entries(data.docs) as [ExportDoc, unknown][]).map(([key, value]) => [key, mergeDoc(key, getDoc(userId, key), value)] as const);
  db.exec('BEGIN');
  try {
    for (const [key, value] of merged) putDoc(userId, key, value);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { restored: describeExport(data), backup: file };
}

/** Tous les documents de l'utilisateur, dans un seul fichier JSON (réimportable). */
export function exportUser(userId: string): string {
  const docs: Record<string, unknown> = {};
  for (const key of ALL_DOCS) {
    const raw = getDocRaw(userId, key);
    if (raw) docs[key] = JSON.parse(raw.value);
  }
  return encode({ app: 'sillon', format: 1, exportedAt: new Date().toISOString(), user: userId, docs });
}

export const TASKS: Record<RunnableJob, (ctx: TaskContext) => Promise<TaskResult>> = {
  record,
  sync,
  enrich,
  living,
  discoveryCheck,
  radar,
  timeMachine: timeMachineTask,
  monthlyTop,
  shared,
  recap,
  lastfm,
  backup,
};
