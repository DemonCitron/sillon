// Playlists de découvertes vivantes : une recette (genre, artistes, écoutes, playlist à prolonger)
// et une playlist Spotify qui se renouvelle. Un titre liké ou rangé dans une playlist est remplacé
// par une nouvelle découverte ; rien n'est jamais reproposé. Code partagé navigateur / serveur.
import type { Automations, AutoState } from './automations';
import * as dz from './deezer';
import { songKey } from './dedupe';
import { fetchAudioFeatures, lastfmTagArtists, normalizeName } from './enrich';
import { defaultRule } from './generator';
import type { HistoryStore } from './history';
import { isAbort } from './http';
import type { LibraryIndex } from './indexer';
import { featureCentroid, knownSets, rankBySound, relatedCandidates, seedsFor, tracksFromCandidates, type Candidate, type Recommendation, type Seed } from './recommend';
import * as sp from './spotify';
import type { AudioFeatures, DiscoveryEntry, DiscoveryRecipe, FeatureStore, Library, SavedPlaylist } from './types';
import { FLAG_NO_DURATION, FLAG_SKIPPED } from './history';

/** Ce qu'on cherche (sans l'état de la playlist). */
export type DiscoveryQuery = Pick<DiscoveryRecipe, 'source' | 'genres' | 'artists' | 'playlistId' | 'unknownArtistsOnly' | 'depth'> & { feedback?: DiscoveryRecipe['feedback'] };

export interface DiscoveryContext {
  library: Library;
  history: HistoryStore | null;
  index: LibraryIndex;
  lastfmKey?: string;
  onProgress?: (label: string, done: number, total: number) => void;
  signal?: AbortSignal;
}

const MAX_PROPOSED = 3000;

/** Genres proposés pour sortir de ses habitudes (l'interface masque ceux déjà bien présents dans la bibliothèque). */
export const GENRE_IDEAS: { tag: string; label: string }[] = [
  { tag: 'k-pop', label: 'K-pop' },
  { tag: 'j-pop', label: 'J-pop' },
  { tag: 'city pop', label: 'City pop' },
  { tag: 'afrobeats', label: 'Afrobeats' },
  { tag: 'amapiano', label: 'Amapiano' },
  { tag: 'bossa nova', label: 'Bossa nova' },
  { tag: 'reggaeton', label: 'Reggaeton' },
  { tag: 'shoegaze', label: 'Shoegaze' },
  { tag: 'post-punk', label: 'Post-punk' },
  { tag: 'jazz', label: 'Jazz' },
  { tag: 'soul', label: 'Soul' },
  { tag: 'drum and bass', label: 'Drum & bass' },
  { tag: 'house', label: 'House' },
  { tag: 'ambient', label: 'Ambient' },
  { tag: 'chanson française', label: 'Chanson française' },
  { tag: 'rap français', label: 'Rap français' },
  { tag: 'metal', label: 'Metal' },
  { tag: 'folk', label: 'Folk' },
  { tag: 'classical', label: 'Classique' },
  { tag: 'reggae', label: 'Reggae' },
];

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const genreLabel = (g: string) => GENRE_IDEAS.find((x) => x.tag === g.toLowerCase())?.label ?? capitalize(g);

/** Libellé de la recette : « genre K-pop », « autour de X, Y »… */
export function describeDiscovery(q: DiscoveryQuery, library?: Library | null): string {
  switch (q.source) {
    case 'recent':
      return 'd’après tes écoutes récentes';
    case 'alltime':
      return 'd’après tes favoris de toujours';
    case 'genre':
      return `genre ${(q.genres ?? []).map(genreLabel).join(', ')}`;
    case 'artists':
      return `autour de ${(q.artists ?? []).join(', ')}`;
    case 'playlist':
      return `pour prolonger « ${library?.playlists.find((p) => p.id === q.playlistId)?.name ?? 'une playlist'} »`;
  }
}

/** Nom par défaut de la playlist Spotify. */
export function discoveryName(q: DiscoveryQuery, library?: Library | null): string {
  const what =
    q.source === 'genre'
      ? (q.genres ?? []).map(genreLabel).join(' · ')
      : q.source === 'artists'
        ? `autour de ${(q.artists ?? []).slice(0, 2).join(', ')}`
        : q.source === 'playlist'
          ? `suite de « ${library?.playlists.find((p) => p.id === q.playlistId)?.name ?? 'playlist'} »`
          : q.source === 'recent'
            ? 'du moment'
            : 'de toujours';
  return `Découvertes ${q.source === 'recent' || q.source === 'alltime' ? what : `· ${what}`}`.slice(0, 90);
}

/** Graines pour prolonger une playlist : ses artistes principaux, et son profil sonore. */
export function playlistSeeds(library: Library, index: LibraryIndex, playlistId: string) {
  const ids = library.playlistItems?.[playlistId] ?? [];
  const counts = new Map<string, number>();
  for (const id of ids) {
    const a = library.tracks[id]?.artists[0];
    if (a) counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
  }
  const max = Math.max(...counts.values(), 1);
  const feats = ids.map((id) => index.byId.get(id)?.features).filter((f): f is AudioFeatures => !!f);
  return {
    seeds: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, c]) => ({ name, weight: c / max })) as Seed[],
    centroid: featureCentroid(feats),
  };
}

/**
 * Artistes représentatifs d'un genre : tops Last.fm du tag (si clé), artistes des playlists Deezer
 * du genre, et artistes similaires à ceux de ta bibliothèque déjà classés dans ce genre.
 */
export async function genreCandidates(genres: string[], ctx: DiscoveryContext, knownArtists: Set<string>, unknownOnly: boolean): Promise<Candidate[]> {
  const { signal } = ctx;
  const merged = new Map<string, Candidate>();
  const add = (name: string, dzId: number | undefined, score: number, because?: string) => {
    const k = normalizeName(name);
    if (!k || (unknownOnly && knownArtists.has(k))) return;
    const c = merged.get(k) ?? { name, dzId, score: 0, because: [] };
    c.score += score * (knownArtists.has(k) ? 0.5 : 1);
    c.dzId ??= dzId;
    if (because && !c.because.includes(because)) c.because.push(because);
    merged.set(k, c);
  };
  const soft = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      if (isAbort(e)) throw e;
    }
  };

  for (const [i, g] of genres.entries()) {
    ctx.onProgress?.(`Artistes du genre « ${genreLabel(g)} »`, i, genres.length);
    if (ctx.lastfmKey) {
      await soft(async () => {
        const names = await lastfmTagArtists(g, ctx.lastfmKey!, 80, signal);
        names.forEach((n, rank) => add(n, undefined, 1 - rank / 100));
      });
    }
    await soft(async () => {
      const counts = new Map<number, { name: string; n: number }>();
      for (const p of await dz.searchPlaylists(g, 4, signal)) {
        for (const t of await dz.playlistTracks(p.id, 100, signal)) {
          const e = counts.get(t.artist.id) ?? { name: t.artist.name, n: 0 };
          e.n++;
          counts.set(t.artist.id, e);
        }
      }
      const max = Math.max(...[...counts.values()].map((e) => e.n), 1);
      for (const [id, e] of counts) add(e.name, id, 0.8 * (e.n / max));
    });
    // Artistes de ta bibliothèque déjà classés dans ce genre : leurs voisins comptent aussi.
    const target = normalizeName(g);
    const mine = new Map<string, number>();
    for (const t of ctx.index.tracks) {
      if (!t.genres.some((x) => normalizeName(x) === target)) continue;
      const a = t.track.artists[0]?.name;
      if (a) mine.set(a, (mine.get(a) ?? 0) + 1);
    }
    if (mine.size) {
      const max = Math.max(...mine.values());
      const seeds = [...mine.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, n]) => ({ name, weight: n / max }));
      await soft(async () => {
        for (const c of await relatedCandidates(seeds, { knownArtists, unknownArtistsOnly: unknownOnly, signal })) add(c.name, c.dzId, c.score * 0.5, c.because[0]);
      });
    }
  }
  return [...merged.values()];
}

// ---------- Apprentissage ----------

const LIMIT = 3;
const clampFeedback = (v: number) => Math.max(-LIMIT, Math.min(LIMIT, Math.round(v * 100) / 100));

/** Réaction à un titre proposé : l'artiste compte plein, les artistes de départ qui y ont mené un peu. */
function react(feedback: Record<string, number>, e: DiscoveryEntry, delta: number) {
  const bump = (name: string, by: number) => {
    const k = normalizeName(name);
    if (!k) return;
    const v = clampFeedback((feedback[k] ?? 0) + by);
    if (v) feedback[k] = v;
    else delete feedback[k];
  };
  if (e.artist) bump(e.artist, delta);
  for (const b of e.because ?? []) bump(b, delta * 0.3);
}

/** Écoutes et skips des titres proposés, d'après l'historique. */
function listenedSignal(h: HistoryStore | null, ids: Set<string>): Map<string, number> {
  const acc = new Map<string, { plays: number; info: number; skips: number }>();
  if (h && ids.size) {
    const wanted = h.tracks.map((t) => ids.has(t.key));
    for (let i = 0; i < h.ts.length; i++) {
      if (!wanted[h.track[i]]) continue;
      const id = h.tracks[h.track[i]].key;
      const e = acc.get(id) ?? { plays: 0, info: 0, skips: 0 };
      const noInfo = (h.flags[i] & FLAG_NO_DURATION) !== 0;
      if (noInfo || h.ms[i] >= 30_000) e.plays++;
      if (!noInfo) e.info++;
      if (h.flags[i] & FLAG_SKIPPED) e.skips++;
      acc.set(id, e);
    }
  }
  const out = new Map<string, number>();
  for (const [id, e] of acc) {
    if (e.info >= 2 && e.skips / e.info > 0.5) out.set(id, -0.5);
    else if (e.plays >= 3) out.set(id, 0.5);
  }
  return out;
}

/** Applique ce qu'on a appris : favorise les pistes qui plaisent, écarte les artistes nettement rejetés. */
export function applyFeedback(candidates: Candidate[], feedback: Record<string, number> | undefined): Candidate[] {
  if (!feedback || !Object.keys(feedback).length) return candidates;
  const of = (name: string) => feedback[normalizeName(name)] ?? 0;
  return candidates
    .filter((c) => of(c.name) > -2)
    .map((c) => {
      const seeds = c.because.length ? c.because.reduce((s, b) => s + of(b), 0) / c.because.length : 0;
      return { ...c, score: c.score * Math.max(0.1, 1 + 0.35 * of(c.name) + 0.3 * seeds) };
    });
}

/** Pistes préférées et écartées, pour l'afficher (« plus de…, moins de… »). */
export function feedbackSummary(feedback: Record<string, number> | undefined): { more: string[]; less: string[] } {
  const list = Object.entries(feedback ?? {}).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return { more: list.filter(([, v]) => v >= 0.9).map(([k]) => k), less: list.filter(([, v]) => v <= -0.9).map(([k]) => k) };
}

/** Cherche `size` découvertes pour une recette, en écartant tout ce qui est connu ou déjà proposé. */
export async function findDiscoveries(
  q: DiscoveryQuery,
  ctx: DiscoveryContext,
  size: number,
  exclude?: { ids: Iterable<string>; names: Iterable<string> },
): Promise<Recommendation[]> {
  const { library, history, index, signal } = ctx;
  const known = knownSets(library, history);
  for (const id of exclude?.ids ?? []) known.ids.add(id);
  for (const k of exclude?.names ?? []) if (k) known.tracks.add(k);

  let candidates: Candidate[];
  let centroid: ReturnType<typeof featureCentroid> = null;
  if (q.source === 'genre') {
    if (!q.genres?.length) throw new Error('Choisis au moins un genre.');
    candidates = await genreCandidates(q.genres, ctx, known.artists, q.unknownArtistsOnly);
  } else {
    let seeds: Seed[];
    if (q.source === 'artists') seeds = (q.artists ?? []).slice(0, 8).map((name) => ({ name, weight: 1 }));
    else if (q.source === 'playlist') ({ seeds, centroid } = playlistSeeds(library, index, q.playlistId ?? ''));
    else seeds = seedsFor(library, history, q.source);
    if (!seeds.length) throw new Error('Pas assez de données pour choisir des artistes de départ.');
    candidates = await relatedCandidates(seeds, { knownArtists: known.artists, unknownArtistsOnly: q.unknownArtistsOnly, onProgress: ctx.onProgress, signal });
  }
  candidates = applyFeedback(candidates, q.feedback);
  if (!candidates.length) throw new Error('Aucun artiste trouvé pour ce point de départ.');

  let recos = await tracksFromCandidates(candidates, {
    knownArtists: known.artists,
    knownTracks: known.tracks,
    knownIds: known.ids,
    unknownArtistsOnly: q.unknownArtistsOnly,
    size: centroid ? Math.ceil(size * 1.5) : size,
    perArtist: 2,
    depth: q.depth,
    onProgress: ctx.onProgress,
    signal,
  });
  if (centroid) {
    // Pour prolonger une playlist : on garde les titres qui sonnent comme elle.
    const f: FeatureStore = {};
    await fetchAudioFeatures(recos.map((r) => r.spotify.id), f, (patch, p) => {
      Object.assign(f, patch);
      ctx.onProgress?.('Analyse du son', p.done, p.total);
    }, signal).catch((e) => {
      // Service d'analyse en panne : les découvertes trouvées restent bonnes, juste moins bien triées.
      if (isAbort(e)) throw e;
    });
    recos = rankBySound(recos.map((r) => ({ ...r, features: f[r.spotify.id] ?? undefined })), centroid).slice(0, size);
  }
  return recos;
}

const entryOf = (r: Recommendation): DiscoveryEntry => ({ id: r.spotify.id, key: songKey(r.title, r.artist), artist: r.artist, ...(r.because.length ? { because: r.because } : {}) });

/** Recette initiale d'une playlist de découvertes, à partir des titres trouvés. */
export function newDiscoveryRecipe(q: DiscoveryQuery, size: number, recos: Recommendation[]): DiscoveryRecipe {
  const current = recos.map(entryOf);
  return { ...q, size, current, proposed: current.map((c) => c.id), proposedNames: current.map((c) => c.key), kept: 0 };
}

/**
 * Ce qui reste et ce qui part. `purge` : on retire les titres gardés par l'utilisateur (likés, rangés
 * dans une playlist) et ceux qu'il a retirés à la main ; `renew` : tout part sauf les épinglés.
 */
export function planDiscoveryUpdate(saved: SavedPlaylist, isKept: (id: string) => boolean, mode: 'purge' | 'renew') {
  const d = saved.discovery!;
  const excluded = new Set(saved.rule.excluded ?? []);
  const pinned = (saved.rule.pinned ?? []).filter((id) => !excluded.has(id));
  const pinnedSet = new Set(pinned);
  const keep: DiscoveryEntry[] = pinned.map((id) => d.current.find((c) => c.id === id) ?? { id, key: '' });
  const removed: string[] = [];
  let kept = 0;
  for (const c of d.current) {
    if (pinnedSet.has(c.id)) continue;
    const userKept = !excluded.has(c.id) && isKept(c.id);
    if (userKept) kept++;
    if (mode === 'renew' || userKept || excluded.has(c.id)) removed.push(c.id);
    else keep.push(c);
  }
  return { keep, removed, kept, missing: Math.max(0, d.size - keep.length) };
}

/**
 * Retouches faites directement dans l'app Spotify : un titre disparu devient exclu, un titre ajouté devient épinglé.
 * Si plus de la moitié a changé, c'est autre chose (playlist vidée, écriture interrompue) : on n'en déduit rien.
 */
export function manualChanges(current: DiscoveryEntry[], entries: sp.PlaylistEntry[]): { excluded: string[]; pinned: string[] } {
  const ids = new Set(entries.map((e) => e.id));
  // Spotify peut renvoyer un autre id pour le même morceau (version du pays) : on compare aussi titre et artiste.
  const keys = new Set(entries.filter((e) => e.kind === 'track').map((e) => songKey(e.name, e.mainArtist ?? '')));
  const missing = current.filter((c) => !ids.has(c.id) && !keys.has(c.key));
  if (missing.length > current.length / 2) return { excluded: [], pinned: [] };
  const known = new Set(current.map((c) => c.id));
  const knownKeys = new Set(current.map((c) => c.key));
  return {
    excluded: missing.map((c) => c.id),
    pinned: entries.filter((e) => e.kind === 'track' && e.id && !known.has(e.id) && !knownKeys.has(songKey(e.name, e.mainArtist ?? ''))).map((e) => e.id!),
  };
}

export interface DiscoveryRefresh {
  discovery: DiscoveryRecipe;
  /** Retouches relevées dans l'app Spotify, à ajouter à la recette. */
  manual: { pinned: string[]; excluded: string[] };
  trackCount: number;
  updatedAt: string;
  removed: number;
  added: number;
}

/**
 * Met à jour une playlist de découvertes sur Spotify.
 * - `auto` : ne fait rien tant qu'aucun titre n'est à retirer (vérification fréquente, sans appel réseau inutile) ;
 * - `refresh` : retire ce qui doit l'être et complète jusqu'à la taille voulue ;
 * - `renew` : nouvelle sélection complète (épinglés gardés).
 * `managed` : playlists gérées par Sillon (y être ne compte pas comme « rangé ») ;
 * `liked` : titres dont on sait déjà qu'ils sont likés (vérification directe auprès de Spotify).
 */
export async function refreshDiscovery(
  saved: SavedPlaylist,
  ctx: DiscoveryContext & {
    managed: Set<string>;
    liked?: Set<string>;
    /** Appelé juste avant l'écriture avec le contenu réel de la playlist, pour le sauvegarder. */
    beforeWrite?: (uris: string[]) => unknown;
  },
  mode: 'auto' | 'refresh' | 'renew',
): Promise<DiscoveryRefresh | null> {
  let d = saved.discovery!;
  const lib = ctx.library;
  const isKept = (id: string) => !!ctx.liked?.has(id) || !!lib.tracks[id]?.likedAt || (lib.tracks[id]?.playlists ?? []).some((p) => !ctx.managed.has(p));
  const planMode = mode === 'renew' ? 'renew' : 'purge';
  if (mode === 'auto' && !planDiscoveryUpdate(saved, isKept, planMode).removed.length) return null;

  // Contenu réel : ce qui a été retiré ou ajouté dans l'app Spotify compte autant qu'une retouche dans Sillon.
  const entries = await sp.getPlaylistEntries(saved.spotifyId, ctx.signal);
  const changes = manualChanges(d.current, entries);
  const manual = { pinned: changes.pinned, excluded: changes.excluded.filter((id) => !isKept(id)) };
  const rule = {
    ...saved.rule,
    pinned: [...new Set([...(saved.rule.pinned ?? []), ...manual.pinned])].filter((id) => !manual.excluded.includes(id)),
    excluded: [...new Set([...(saved.rule.excluded ?? []), ...manual.excluded])],
  };
  const plan = planDiscoveryUpdate({ ...saved, rule }, isKept, planMode);

  // Ce qui part a été jugé : liké ou rangé, retiré, réécouté ou skippé.
  const feedback = { ...d.feedback };
  const leaving = new Set(plan.removed);
  const banned = new Set(rule.excluded);
  const heard = listenedSignal(ctx.history, leaving);
  for (const c of d.current) {
    if (!leaving.has(c.id)) continue;
    const delta = banned.has(c.id) ? -1 : isKept(c.id) ? 1 : (heard.get(c.id) ?? 0);
    if (delta) react(feedback, c, delta);
  }
  d = { ...d, feedback };

  let recos: Recommendation[] = [];
  if (plan.missing > 0) {
    try {
      recos = await findDiscoveries(d, ctx, plan.missing, {
        ids: [...d.proposed, ...plan.keep.map((c) => c.id)],
        names: [...d.proposedNames, ...plan.keep.map((c) => c.key)],
      });
    } catch (e) {
      // Sans nouvelles découvertes, on retire quand même les titres gardés (jamais tout, pour un renouvellement).
      if (isAbort(e) || mode === 'renew' || !plan.removed.length) throw e;
    }
    if (mode === 'renew' && !recos.length) throw new Error('Aucune nouvelle découverte trouvée : playlist inchangée.');
  }
  const added = recos.map(entryOf);
  const current = [...plan.keep, ...added];
  if (!current.length) throw new Error('Aucune découverte à mettre à la place : la playlist est laissée telle quelle.');
  await ctx.beforeWrite?.(entries.map((e) => e.uri));
  await sp.setPlaylistItems(saved.spotifyId, current.map((c) => `spotify:track:${c.id}`));
  return {
    discovery: {
      ...d,
      current,
      proposed: [...added.map((c) => c.id), ...d.proposed].slice(0, MAX_PROPOSED),
      proposedNames: [...added.map((c) => c.key), ...d.proposedNames].slice(0, MAX_PROPOSED),
      kept: (d.kept ?? 0) + plan.kept,
    },
    manual,
    trackCount: current.length,
    updatedAt: new Date().toISOString(),
    removed: plan.removed.length,
    added: added.length,
  };
}

/**
 * Reporte une mise à jour sur la playlist enregistrée. La recette (source, taille) a pu être modifiée pendant
 * la recherche : on ne reprend que l'état et les retouches relevées.
 */
export function applyRefresh(s: SavedPlaylist, r: DiscoveryRefresh): SavedPlaylist {
  if (!s.discovery) return s;
  const { current, proposed, proposedNames, kept, feedback } = r.discovery;
  const excluded = new Set([...(s.rule.excluded ?? []), ...r.manual.excluded]);
  const pinned = [...new Set([...(s.rule.pinned ?? []), ...r.manual.pinned])].filter((id) => !excluded.has(id));
  return {
    ...s,
    rule: { ...s.rule, pinned, excluded: [...excluded] },
    discovery: { ...s.discovery, current, proposed, proposedNames, kept, feedback },
    trackCount: r.trackCount,
    updatedAt: r.updatedAt,
  };
}

/** Résumé lisible d'une mise à jour, pour le journal et les notifications. */
export function describeRefresh(r: DiscoveryRefresh | null): string {
  if (!r) return 'rien à remplacer';
  return `${r.removed} retiré(s), ${r.added} nouveau(x) · ${r.trackCount} titres`;
}

/**
 * « Découvertes de la semaine » (ancienne automatisation) → playlist de découvertes dans Mes playlists.
 * Idempotent : renvoie null quand il n'y a plus rien à migrer.
 */
export function migrateWeeklyDiscoveries(
  a: Automations,
  state: AutoState,
  saved: SavedPlaylist[],
  prefix = '',
): { automations: Automations; saved: SavedPlaylist[] } | null {
  const conf = a.discoveries;
  if (!conf.enabled && !conf.playlistId) return null;
  const automations: Automations = { ...a, discoveries: { ...conf, enabled: false, playlistId: undefined } };
  if (!conf.playlistId || saved.some((s) => s.spotifyId === conf.playlistId)) return { automations, saved };
  // Les derniers titres proposés sont en tête de l'état : c'est le contenu actuel de la playlist.
  const current = state.recommended.slice(0, conf.size).map((id, i) => ({ id, key: state.recommendedNames[i] ?? '' }));
  const now = new Date().toISOString();
  const entry: SavedPlaylist = {
    spotifyId: conf.playlistId,
    name: `${prefix}${conf.name}`.slice(0, 100),
    description: '',
    rule: { ...defaultRule(), pinned: [], excluded: [] },
    createdAt: now,
    updatedAt: now,
    trackCount: current.length,
    isPublic: false,
    schedule: conf.enabled ? conf.schedule : null,
    discovery: {
      source: conf.seed,
      size: conf.size,
      unknownArtistsOnly: conf.unknownOnly,
      current,
      proposed: state.recommended,
      proposedNames: state.recommendedNames,
      kept: 0,
    },
  };
  return { automations, saved: [entry, ...saved] };
}
