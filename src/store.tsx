import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { authorizedAt, hasScope, isSessionExpired, logout as clearTokens, missingScopes, onSessionExpired } from './lib/auth';
import { JOB_LABELS, withDefaults, type Automations, type JobKind, type Schedule } from './lib/automations';
import { bodiesInBackground, importInBackground } from './lib/background';
import { demoPersistence, localPersistence, serverPersistence } from './lib/persistence';
import { disablePush } from './lib/push';
import * as remote from './lib/remote';
import { coverJpeg, defaultCover, type CoverSpec } from './lib/cover';
import { describeExport, EXPORT_DOCS, mergeDoc, parseFullExport, type ExportDoc, type FullExport } from './lib/fullExport';
import { fetchScrobbles, lastScrobble, playsFromScrobbles } from './lib/lastfm';
import { applyLibraryOp, playlistContent, trackIdOf, type LibraryOp } from './lib/libraryOps';
import { daysBeforeExpiry, requiredMissing } from './lib/scopes';
import { decode, encode } from './lib/serialize';
import { dedupeSongs, dedupeUris, SongSet, trackRef } from './lib/dedupe';
import { applyRefresh, newDiscoveryRecipe, refreshDiscovery, describeRefresh, type DiscoveryQuery } from './lib/discovery';
import { applyManualEdits } from './lib/editor';
import type { DemoData } from './lib/demo';
import { fetchArtistTags, fetchAudioFeatures, pendingAnalysis } from './lib/enrich';
import { defaultRule, EmptyResultError, livingRefresh } from './lib/generator';
import { emptyHistory, mergePlays, playsFromApi, type HistoryStore, type RawPlay } from './lib/history';
import { mostPlayedIds } from './lib/historyStats';
import { HttpError, isAbort } from './lib/http';
import { createHub, useHub, type Hub } from './lib/hub';
import { artistsByImportance, buildIndex, type EnrichedTrack, type LibraryIndex } from './lib/indexer';
import type { Recommendation } from './lib/recommend';
import type { TasteCard } from './lib/social';
import * as sp from './lib/spotify';
import { syncLibrary } from './lib/sync';
import { addBackup, backupOf, hasLocalFiles, restorableUris, snapshot } from './lib/tools';
import type { FeatureStore, Library, PlaylistBackup, Rule, SavedPlaylist, Settings, TagStore, Track } from './lib/types';

export interface TaskState {
  kind: 'sync' | 'enrich';
  label: string;
  done: number;
  total?: number;
  /** Mode serveur : exécution suivie (annulable). */
  serverRunId?: number;
}

/** Défait une action qui vient d'être faite. */
export type Undo = () => Promise<void>;

interface Store {
  /** Bibliothèque inventée : rien n'est envoyé à Spotify ni enregistré. */
  demo: boolean;
  ready: boolean;
  library: Library | null;
  index: LibraryIndex | null;
  tags: TagStore;
  features: FeatureStore;
  saved: SavedPlaylist[];
  history: HistoryStore | null;
  backups: PlaylistBackup[];
  friends: TasteCard[];
  settings: Settings;
  task: TaskState | null;
  error: string | null;
  notice: string | null;
  /** Annule l'action annoncée par `notice`, quand c'est possible. */
  undo: (() => void) | null;
  /** Analyse (son et genres) : ce qu'il reste à faire, et pourquoi elle n'avance pas. */
  analysis: { tracks: number; artists: number; paused: boolean; failed: string | null };
  /** Il faut se reconnecter : session expirée, ou autorisations manquantes. */
  needsReauth: boolean;
  /** Connexion Spotify : expirée, ou nombre de jours restants quand on connaît la date de connexion. */
  session: { expired: boolean; daysLeft?: number };
  /** Dernière erreur signalée par le worker d'enregistrement des écoutes. */
  workerError: string | null;
  /** Incrémenté après chaque commande de lecture, pour que la barre de lecture se rafraîchisse. */
  playerTick: number;
  artistName: (id: string) => string;
  playlistName: (id: string) => string | undefined;
  sync: () => Promise<void>;
  enrich: () => Promise<void>;
  cancel: () => void;
  createPlaylist: (p: { name: string; description: string; isPublic: boolean; tracks: EnrichedTrack[]; rule: Rule; pool?: string[] }) => Promise<SavedPlaylist>;
  /** Crée une playlist sans doublons (sauf `exact`, ex. restauration) ; renvoie son id et le nombre de titres envoyés. */
  createSimplePlaylist: (name: string, description: string, uris: string[], opts?: { exact?: boolean }) => Promise<{ id: string; count: number; undo: Undo }>;
  /** Retire une ou plusieurs playlists que Sillon vient de créer. */
  undoCreation: (...ids: string[]) => Undo;
  /** Réécrit une playlist Sillon selon une recette modifiée dans le Créateur (même lien Spotify). */
  updateLivingPlaylist: (id: string, p: { name: string; description: string; isPublic: boolean; tracks: EnrichedTrack[]; rule: Rule; pool?: string[] }) => Promise<SavedPlaylist>;
  /** Actualise : nouveau tirage pour une recette ; pour des découvertes, remplace les titres gardés et complète. */
  refreshSaved: (s: SavedPlaylist) => Promise<void>;
  /** Découvertes : nouvelle sélection complète (épinglés gardés). */
  renewSaved: (s: SavedPlaylist) => Promise<void>;
  createDiscoveryPlaylist: (p: { name: string; query: DiscoveryQuery; size: number; recos: Recommendation[]; isPublic: boolean; schedule?: Schedule | null }) => Promise<SavedPlaylist>;
  /** Modifie la recette d'une playlist de découvertes ; renouvelle si ce qu'on cherche a changé. */
  updateDiscovery: (id: string, p: { name: string; query: DiscoveryQuery; size: number }) => Promise<void>;
  forgetSaved: (id: string) => void;
  /** Supprime une playlist de Spotify (et de Sillon), après une sauvegarde de son contenu. */
  deletePlaylist: (id: string) => Promise<void>;
  updateSavedRule: (id: string, rule: Rule) => void;
  /** `tracks` : infos des titres absents de la bibliothèque (lecteur, découvertes), pour les y ajouter. */
  likeTracks: (trackIds: string[], tracks?: Track[]) => Promise<Undo>;
  unlikeTracks: (trackIds: string[]) => Promise<Undo>;
  followArtists: (artistIds: string[]) => Promise<Undo>;
  /** Ajoute les titres absents de la playlist (ni le même titre, ni une autre version) ; renvoie le nombre ajouté, et de quoi les retirer. */
  addToPlaylist: (playlistId: string, trackIds: string[], tracks?: Track[]) => Promise<{ added: number; undo?: Undo }>;
  /** Transforme sur place le contenu d'une playlist, relu sur Spotify juste avant et sauvegardé. */
  rewritePlaylist: (playlistId: string, transform: (entries: sp.PlaylistEntry[]) => sp.PlaylistEntry[], reason: string) => Promise<void>;
  /** Pose une pochette dessinée par Sillon. */
  setCover: (playlistId: string, cover: CoverSpec) => Promise<void>;
  /** L'envoi de pochettes demande une autorisation que les anciennes connexions n'ont pas. */
  canSetCover: boolean;
  createBackup: () => Promise<void>;
  restoreFromBackup: (backupId: string, playlistId: string) => Promise<void>;
  savePlaylistEdit: (p: PlaylistEdit) => Promise<void>;
  /** Demande d'ouverture de l'éditeur (lue par l'onglet Playlists). */
  editRequest: { id: string; nonce: number } | null;
  openEditor: (playlistId: string | null) => void;
  importHistory: (files: FileList | File[]) => Promise<{ added: number; skipped: string[] }>;
  pullWorker: (quiet?: boolean) => Promise<number>;
  importLastfm: () => Promise<void>;
  /** Mode navigateur : toutes les données dans un seul JSON. */
  exportFull: () => Promise<string>;
  /** Restaure un export complet ; `otherUser` s'il vient d'un autre compte (à confirmer avec `force`). */
  restoreFull: (text: string, force?: boolean) => Promise<{ restored: string } | { otherUser: string }>;
  clearHistory: () => Promise<void>;
  addFriend: (card: TasteCard) => void;
  removeFriend: (name: string, createdAt: string) => void;
  playUris: (uris: string[], offset?: number) => Promise<void>;
  playContext: (contextUri: string) => Promise<void>;
  queueUri: (uri: string) => Promise<void>;
  bumpPlayer: () => void;
  updateSettings: (patch: Partial<Settings>) => void;
  report: (e: unknown) => void;
  say: (msg: string, undo?: Undo) => void;
  dismiss: () => void;
  resetAll: () => Promise<void>;
  logout: () => void;
  // ---- Mode serveur ----
  server: remote.ServerConfig | null;
  automations: Automations;
  updateAutomations: (fn: (a: Automations) => Automations) => void;
  serverJobs: remote.JobsState | null;
  runServerJob: (kind: JobKind, target?: string) => Promise<void>;
  setLivingSchedule: (playlistId: string, schedule: Schedule | null) => void;
}

export interface PlaylistEdit {
  id: string;
  name: string;
  description: string;
  /** Contenu final, dans l'ordre. */
  uris: string[];
  /** État à l'ouverture de l'éditeur (pour la sauvegarde et les playlists vivantes). */
  before: { name: string; description: string; uris: string[]; snapshotId: string };
  /** Écrase même si la playlist a changé ailleurs depuis l'ouverture. */
  force?: boolean;
}

export class PlaylistConflictError extends Error {}

const Ctx = createContext<Hub<Store> | null>(null);
/** Fonctions qui dépendent des données : un composant qui les utilise se redessine quand elles changent. */
const DATA_FUNCTIONS: ReadonlySet<keyof Store> = new Set(['artistName', 'playlistName', 'undo'] as const);

const DEFAULT_SETTINGS: Settings = {
  lastfmKey: '',
  playlistPrefix: '',
  publicByDefault: false,
  workerUrl: '',
  workerKey: '',
  autoRefreshDays: 0,
};
const K_SETTINGS = 'sillon.settings';
const K_PAUSED = 'sillon.analysisPaused';
const MAX_BACKUPS = 15;

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(K_SETTINGS) || '{}') };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function StoreProvider({ children, onLogout, server = null, demo = null }: { children: ReactNode; onLogout: () => void; server?: remote.ServerConfig | null; demo?: DemoData | null }) {
  const persist = useMemo(() => (demo ? demoPersistence(demo.docs) : server ? serverPersistence() : localPersistence), [server, demo]);
  const [ready, setReady] = useState(false);
  const [library, setLibraryState] = useState<Library | null>(null);
  const [tags, setTags] = useState<TagStore>({});
  const [features, setFeatures] = useState<FeatureStore>({});
  const [saved, setSaved] = useState<SavedPlaylist[]>([]);
  const [history, setHistory] = useState<HistoryStore | null>(null);
  const [backups, setBackups] = useState<PlaylistBackup[]>([]);
  const [friends, setFriends] = useState<TasteCard[]>([]);
  const [settings, setSettings] = useState<Settings>(() => (demo ? DEFAULT_SETTINGS : loadSettings()));
  const [task, setTask] = useState<TaskState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: Undo } | null>(null);
  const setNotice = (text: string | null, undo?: Undo) => setToast(text ? { text, undo } : null);
  const [paused, setPausedState] = useState(() => !demo && !!localStorage.getItem(K_PAUSED));
  const setPaused = (v: boolean) => {
    setPausedState(v);
    if (v) localStorage.setItem(K_PAUSED, '1');
    else localStorage.removeItem(K_PAUSED);
  };
  const [analysisFailed, setAnalysisFailed] = useState<string | null>(null);
  /** Synchro pour laquelle l'analyse est déjà allée au bout de ce qu'elle pouvait : on ne la relance pas en boucle. */
  const analysed = useRef<string | null>(null);
  const [playerTick, setPlayerTick] = useState(0);
  const [editRequest, setEditRequest] = useState<Store['editRequest']>(null);
  const [automations, setAutomations] = useState<Automations>(withDefaults(undefined));
  const [serverJobs, setServerJobs] = useState<remote.JobsState | null>(null);
  const [serverScope, setServerScope] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Références à jour pour les actions asynchrones enchaînées (évite les closures périmées).
  const libRef = useRef<Library | null>(null);
  const historyRef = useRef<HistoryStore | null>(null);
  const savedRef = useRef<SavedPlaylist[]>([]);
  savedRef.current = saved;
  const backupsRef = useRef<PlaylistBackup[]>([]);
  const automationsRef = useRef(automations);
  automationsRef.current = automations;
  const [expired, setExpired] = useState(() => (demo ? false : server ? !!server.user?.needsReauth : isSessionExpired()));
  const [workerError, setWorkerError] = useState<string | null>(null);

  // Session expirée pendant l'utilisation : le bandeau de reconnexion apparaît tout de suite.
  useEffect(() => (demo ? undefined : server ? remote.onServerReauth(() => setExpired(true)) : onSessionExpired(() => setExpired(true))), [server, demo]);

  const setLibrary = (lib: Library | null) => {
    libRef.current = lib;
    setLibraryState(lib);
  };
  const setBackupsState = (list: PlaylistBackup[]) => {
    backupsRef.current = list;
    setBackups(list);
  };
  const setHistoryState = (h: HistoryStore | null) => {
    historyRef.current = h;
    setHistory(h);
  };

  // Setters par document : utilisés quand le serveur impose sa version ou qu'un autre appareil a écrit.
  const setters: Record<string, (v: never) => void> = {
    library: (v: Library | undefined) => setLibrary(v ?? null),
    tags: (v: TagStore | undefined) => setTags(v ?? {}),
    features: (v: FeatureStore | undefined) => setFeatures(v ?? {}),
    saved: (v: SavedPlaylist[] | undefined) => setSaved(v ?? []),
    history: (v: HistoryStore | undefined) => setHistoryState(v ?? null),
    backups: (v: PlaylistBackup[] | undefined) => setBackupsState(v ?? []),
    friends: (v: TasteCard[] | undefined) => setFriends(v ?? []),
    settings: (v: Partial<Settings> | undefined) => setSettings({ ...DEFAULT_SETTINGS, ...(v ?? {}) }),
    automations: (v: Partial<Automations> | undefined) => setAutomations(withDefaults(v)),
  };

  const saveNow = async <T,>(key: string, value: T, rebase?: (fresh: T | undefined) => T) => {
    const r = await persist.save(key, value, rebase);
    if (r.replaced !== undefined) (setters[key] as (v: T) => void)?.(r.replaced);
  };
  const save = <T,>(key: string, value: T, rebase?: (fresh: T | undefined) => T) => {
    saveNow(key, value, rebase).catch((e) => setError(message(e)));
  };

  const commitLibrary = (lib: Library, rebase?: (fresh: Library | undefined) => Library) => {
    setLibrary(lib);
    save('library', lib, rebase);
  };
  const commitHistory = (h: HistoryStore | null) => {
    setHistoryState(h);
    // En mode serveur, l'historique appartient au serveur (import et relève passent par l'API).
    if (!persist.server) save('history', h);
  };

  useEffect(() => {
    const keys = ['library', 'tags', 'features', 'saved', 'history', 'backups', 'friends', ...(persist.server ? ['settings', 'automations'] : [])];
    Promise.all(keys.map((k) => persist.load(k)))
      .then((values) => {
        keys.forEach((k, i) => (setters[k] as (v: unknown) => void)(values[i]));
        setReady(true);
      })
      .catch((e) => {
        setError(`Chargement impossible : ${message(e)}`);
        setReady(true);
      });
  }, [persist]);

  // Mode serveur : on récupère ce que les tâches planifiées ou les autres appareils ont modifié.
  const reloadChanged = useCallback(async () => {
    if (!persist.server) return;
    try {
      for (const key of await persist.changedKeys()) {
        if (setters[key]) (setters[key] as (v: unknown) => void)(await persist.load(key));
      }
    } catch {
      /* hors ligne : on réessaiera */
    }
  }, [persist]);

  useEffect(() => {
    if (!persist.server) return;
    const t = setInterval(reloadChanged, 20_000);
    const onFocus = () => void reloadChanged();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [reloadChanged]);

  // Mode serveur : suivi des tâches (rapide pendant qu'une tâche tourne).
  const jobsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollJobs = useCallback(async () => {
    if (!persist.server) return;
    if (jobsTimer.current) clearTimeout(jobsTimer.current);
    let busy = false;
    try {
      const j = await remote.jobs();
      busy = j.running.length > 0;
      setServerJobs((prev) => {
        // Une tâche vient de se terminer : ses résultats sont à recharger.
        if (prev && prev.running.length > j.running.length) void reloadChanged();
        // Rien de neuf (le cas presque toujours, relu toutes les 30 s) : rien à redessiner.
        return JSON.stringify(prev) === JSON.stringify(j) ? prev : j;
      });
    } catch {
      /* réessai au prochain tour */
    }
    jobsTimer.current = setTimeout(pollJobs, busy ? 2500 : 30_000);
  }, [persist, reloadChanged]);

  useEffect(() => {
    void pollJobs();
    return () => {
      if (jobsTimer.current) clearTimeout(jobsTimer.current);
    };
  }, [pollJobs]);

  useEffect(() => {
    if (!server) return;
    remote.serverToken().then(() => setServerScope(remote.serverScope())).catch(() => undefined);
  }, [server]);

  const runServerJob = async (kind: JobKind, target?: string) => {
    await remote.runJob(kind, target);
    setTimeout(pollJobs, 400);
  };

  const index = useMemo(() => (library ? buildIndex(library, tags, features, history) : null), [library, tags, features, history]);
  const artistName = useCallback((id: string) => library?.artists[id]?.name ?? id, [library]);

  // Mises à jour fonctionnelles : réappliquées telles quelles si le serveur a une version plus récente.
  const updateSaved = (fn: (prev: SavedPlaylist[]) => SavedPlaylist[]) =>
    setSaved((prev) => {
      const next = fn(prev);
      save('saved', next, (fresh) => fn(fresh ?? []));
      return next;
    });

  // En mode serveur, c'est la rétention choisie dans les automatisations qui s'applique.
  const backupsToKeep = () => (persist.server ? automationsRef.current.backups.keep : MAX_BACKUPS);
  /** Enregistre une sauvegarde. À attendre avant toute écriture sur Spotify : si elle échoue, rien ne doit être modifié. */
  const pushBackup = async (b: PlaylistBackup) => {
    const next = addBackup(backupsRef.current, b, backupsToKeep());
    if (next === backupsRef.current) return;
    setBackupsState(next);
    try {
      await saveNow('backups', next, (fresh) => addBackup(fresh ?? [], b, backupsToKeep()));
    } catch (e) {
      throw new Error(`Sauvegarde impossible, rien n’a été modifié : ${message(e)}`);
    }
  };

  const updateAutomations = (fn: (a: Automations) => Automations) =>
    setAutomations((prev) => {
      const next = fn(prev);
      save('automations', next, (fresh) => fn(withDefaults(fresh)));
      return next;
    });

  const setLivingSchedule = (playlistId: string, sched: Schedule | null) =>
    updateSaved((prev) => prev.map((s) => (s.spotifyId === playlistId ? { ...s, schedule: sched } : s)));

  // L'écran se ferme (déconnexion, fin de la démo) : la tâche en cours n'a plus de raison d'être.
  useEffect(() => () => abortRef.current?.abort(), []);

  const run = async (kind: TaskState['kind'], fn: (signal: AbortSignal) => Promise<void>, onFail: (msg: string) => void = setError) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setError(null);
    setTask({ kind, label: 'Démarrage…', done: 0 });
    try {
      await fn(ctrl.signal);
    } catch (e) {
      if (!isAbort(e)) onFail(message(e));
    } finally {
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        setTask(null);
      }
    }
  };

  const mergeIntoHistory = (plays: RawPlay[], files: string[] = []) => {
    const before = historyRef.current?.ts.length ?? 0;
    const base = historyRef.current ?? emptyHistory();
    const next = mergePlays(base, plays, files);
    // Rien de neuf : inutile de réécrire plusieurs Mo et de recalculer les statistiques.
    if (next !== base) commitHistory(next);
    return next.ts.length - before;
  };

  const pullWorker = async (quiet = false): Promise<number> => {
    if (persist.server || !settings.workerUrl || !settings.workerKey) return 0;
    try {
      const since = historyRef.current?.ts.length ? historyRef.current.ts[historyRef.current.ts.length - 1] - 7 * 86_400_000 : 0;
      const res = await fetch(`${settings.workerUrl.replace(/\/$/, '')}/plays?since=${Math.floor(since)}`, {
        headers: { Authorization: `Bearer ${settings.workerKey}` },
      });
      if (!res.ok) throw new Error(`Worker : ${res.status} ${await res.text()}`);
      const json: { plays: [number, string, string, string, string, number][] } = await res.json();
      const added = mergeIntoHistory(
        json.plays.map(([ts, uri, name, artist, album, ms]) => ({ ts, uri, name, artist, album, ms, flags: 4 })),
      );
      // Le worker continue de répondre même s'il n'arrive plus à relever les écoutes : on lit son état.
      const status = await fetch(`${settings.workerUrl.replace(/\/$/, '')}/`).then((r) => r.json() as Promise<{ lastError?: string | null }>).catch(() => null);
      setWorkerError(status?.lastError ?? null);
      if (!quiet) setNotice(`Worker : ${added} nouvelle(s) écoute(s) ajoutée(s).`);
      return added;
    } catch (e) {
      setWorkerError(message(e));
      if (!quiet) setError(message(e));
      return 0;
    }
  };

  const sync = async () => {
    if (persist.demo) return setNotice('Dans la démo, la bibliothèque est inventée : rien à actualiser.');
    await (persist.server ? runServerJob('sync').catch((e) => setError(message(e))) : run('sync', async (signal) => {
      const lib = await syncLibrary(
        { excludePlaylistIds: new Set(saved.map((s) => s.spotifyId)), previous: libRef.current },
        (p) => setTask({ kind: 'sync', ...p }),
        signal,
      );
      commitLibrary(lib);
      await pushBackup(snapshot(lib));
      // Les 50 dernières écoutes viennent compléter l'historique à chaque synchro.
      mergeIntoHistory(playsFromApi(await sp.getRecentlyPlayed(signal)));
      await pullWorker(true);
      setNotice(`Bibliothèque à jour : ${Object.keys(lib.tracks).length.toLocaleString('fr-FR')} titres.`);
    }));
  };

  /** `auto` : lancée toute seule. Elle reste discrète, et une panne s'affiche dans la barre d'analyse plutôt qu'en erreur. */
  const enrich = (auto = false) =>
    persist.server ? runServerJob('enrich').catch((e) => setError(message(e))) : run('enrich', async (signal) => {
      if (!library) return;
      if (!auto) setPaused(false);
      setAnalysisFailed(null);
      const syncedAt = library.syncedAt;
      const begun = Date.now();
      const f: FeatureStore = { ...features };
      const t: TagStore = { ...tags };
      let lastFlush = 0;
      // Chaque écriture reconstruit l'index de toute la bibliothèque : toutes les 5 s au début (les premières
      // ambiances arrivent vite), puis toutes les 30 s pour ne pas ralentir l'app.
      const flush = (force = false) => {
        if (!force && Date.now() - lastFlush < (Date.now() - begun < 60_000 ? 5000 : 30_000)) return;
        lastFlush = Date.now();
        setFeatures({ ...f });
        setTags({ ...t });
        save('features', f);
        save('tags', t);
      };
      try {
        // Bibliothèque d'abord, puis les titres les plus écoutés de l'historique (humeur × moment).
        const ids = [...Object.keys(library.tracks), ...(historyRef.current ? mostPlayedIds(historyRef.current, 3000) : [])];
        await fetchAudioFeatures(
          [...new Set(ids)],
          f,
          (patch, p) => {
            Object.assign(f, patch);
            setTask({ kind: 'enrich', ...p });
            flush();
          },
          signal,
        );
        flush(true);
        const artists = artistsByImportance(library).map((id) => library.artists[id]).filter(Boolean);
        await fetchArtistTags(
          artists,
          t,
          { lastfmKey: settings.lastfmKey || undefined },
          (id, value, p) => {
            t[id] = value;
            setTask({ kind: 'enrich', ...p });
            flush();
          },
          signal,
        );
        analysed.current = syncedAt;
        if (!auto) setNotice('Analyse terminée : genres et ambiances sont à jour.');
      } finally {
        flush(true);
      }
    }, (msg) => {
      analysed.current = library?.syncedAt ?? null;
      setAnalysisFailed(msg);
    });

  const pending = useMemo(
    () => (library ? pendingAnalysis(library, features, tags, settings.lastfmKey || (server?.lastfm ? 'serveur' : undefined)) : { tracks: 0, artists: 0 }),
    [library, features, tags, settings.lastfmKey, server],
  );
  // L'analyse se lance et reprend toute seule : après une synchro, à l'ouverture, ou quand une autre tâche a pris la place.
  // En mode serveur, c'est lui qui enchaîne après chaque synchro.
  useEffect(() => {
    if (persist.server || persist.demo || !ready || !library || task || paused || expired) return;
    if (!pending.tracks && !pending.artists) return;
    if (analysed.current === library.syncedAt || !navigator.onLine) return;
    const t = setTimeout(() => void enrich(true), 800);
    return () => clearTimeout(t);
  }, [persist, ready, library, task, paused, expired, pending]);

  const cancel = () => {
    if (task?.kind === 'enrich') setPaused(true);
    const serverRun = serverJobs?.running[0];
    if (persist.server && serverRun) void remote.cancelRun(serverRun).then(() => setTimeout(pollJobs, 400));
    abortRef.current?.abort();
    abortRef.current = null;
    setTask(null);
  };

  const createPlaylist: Store['createPlaylist'] = async ({ name, description, isPublic, tracks, rule, pool }) => {
    const fullName = `${settings.playlistPrefix}${name}`.slice(0, 100);
    const created = await sp.createPlaylist(fullName, description, isPublic);
    await sp.setPlaylistItems(created.id, tracks.map((t) => t.track.uri));
    const now = new Date().toISOString();
    const entry: SavedPlaylist = {
      spotifyId: created.id,
      name: fullName,
      description,
      rule,
      pool,
      createdAt: now,
      updatedAt: now,
      trackCount: tracks.length,
      isPublic,
    };
    updateSaved((prev) => [entry, ...prev]);
    await autoCover(created.id, name);
    return entry;
  };

  // ---- Pochettes ----

  const canSetCover = demo ? true : server ? !!serverScope?.split(' ').includes('ugc-image-upload') : hasScope('ugc-image-upload');
  const setCover: Store['setCover'] = async (id, cover) => {
    await sp.uploadPlaylistCover(id, coverJpeg(cover));
    setNotice('Pochette envoyée : Spotify met parfois une minute à l’afficher.');
  };
  /** Pochette à la création, si l'option est active. Un échec ne remet pas en cause la playlist. */
  const autoCover = async (id: string, name: string) => {
    if (!settings.autoCover || !canSetCover) return;
    try {
      await sp.uploadPlaylistCover(id, coverJpeg(defaultCover(name)));
    } catch (e) {
      setError(`Playlist créée, mais sans sa pochette : ${message(e)}`);
    }
  };

  /**
   * Sauvegarde le contenu réel d'une playlist, lu sur Spotify. Toute erreur remonte : sans sauvegarde,
   * l'appelant ne doit ni réécrire ni supprimer. Renvoie le contenu lu.
   */
  const backupPlaylist = async (id: string, name: string, label: string, auto = false) => {
    const entries = await sp.getPlaylistEntries(id);
    if (entries.length) await pushBackup(backupOf(id, name, entries.map((e) => e.uri), label, auto));
    return entries;
  };

  const updateLivingPlaylist: Store['updateLivingPlaylist'] = async (id, { name, description, isPublic, tracks, rule, pool }) => {
    if (!tracks.length) throw new Error('Aucun titre ne correspond : la playlist est laissée telle quelle.');
    const prev = saved.find((s) => s.spotifyId === id);
    const fullName = `${settings.playlistPrefix}${name}`.slice(0, 100);
    await backupPlaylist(id, prev?.name ?? fullName, `avant modification de « ${prev?.name ?? fullName} »`);
    await sp.updatePlaylistDetails(id, fullName, description, isPublic);
    await sp.setPlaylistItems(id, tracks.map((t) => t.track.uri));
    const now = new Date().toISOString();
    const entry: SavedPlaylist = {
      ...(prev ?? { spotifyId: id, createdAt: now }),
      name: fullName,
      description,
      rule,
      pool,
      updatedAt: now,
      trackCount: tracks.length,
      isPublic,
    };
    updateSaved((list) => list.map((s) => (s.spotifyId === id ? { ...s, ...entry, schedule: s.schedule } : s)));
    setNotice(`« ${fullName} » enregistrée (${tracks.length} titres).`);
    return entry;
  };

  const deletePlaylist = async (id: string) => {
    const entry = saved.find((s) => s.spotifyId === id);
    const meta = libRef.current?.playlists.find((p) => p.id === id);
    const uris = libRef.current ? playlistContent(libRef.current, id) : undefined;
    const name = entry?.name ?? meta?.name ?? 'Playlist';
    let saveable = true;
    try {
      await backupPlaylist(id, name, `avant suppression de « ${name} »`);
    } catch (e) {
      // Déjà disparue de Spotify : rien à sauvegarder. Toute autre erreur annule la suppression.
      if (!(e instanceof HttpError) || e.status !== 404) throw new Error(`« ${name} » n’a pas été supprimée, faute d’avoir pu la sauvegarder : ${message(e)}`);
      saveable = false;
    }
    await sp.deletePlaylist(id);
    updateSaved((prev) => prev.filter((s) => s.spotifyId !== id));
    patchLibrary({ op: 'playlistDelete', id });
    // Spotify ne supprime jamais vraiment une playlist : la remettre dans la bibliothèque la fait revenir telle quelle.
    const undo = async () => {
      await sp.followPlaylist(id);
      if (entry) updateSaved((prev) => (prev.some((s) => s.spotifyId === id) ? prev : [entry, ...prev]));
      if (meta) patchLibrary({ op: 'playlistRestore', id, meta, uris });
    };
    setNotice(`« ${name} » supprimée${saveable ? ' (aussi récupérable dans Playlists › Ranger › Sauvegardes)' : ''}.`, saveable ? undo : undefined);
  };

  /** Référence d'un titre connu de la bibliothèque, pour reconnaître ses autres versions. */
  const refOfUri = (uri: string) => {
    const t = libRef.current?.tracks[uri.replace('spotify:track:', '')];
    return t ? trackRef(t) : undefined;
  };

  // Pas de sauvegarde comme pour une suppression : ces playlists n'ont que quelques secondes.
  const undoCreation: Store['undoCreation'] = (...ids) => async () => {
    for (const id of ids) {
      await sp.deletePlaylist(id);
      if (libRef.current?.playlists.some((p) => p.id === id)) patchLibrary({ op: 'playlistDelete', id });
      updateSaved((prev) => prev.filter((s) => s.spotifyId !== id));
    }
  };

  const createSimplePlaylist: Store['createSimplePlaylist'] = async (name, description, uris, opts) => {
    const list = opts?.exact ? uris : dedupeUris(uris, refOfUri);
    const created = await sp.createPlaylist(`${settings.playlistPrefix}${name}`.slice(0, 100), description.slice(0, 300), settings.publicByDefault);
    await sp.setPlaylistItems(created.id, list);
    await autoCover(created.id, name);
    return { id: created.id, count: list.length, undo: undoCreation(created.id) };
  };

  const discoveryCtx = () => ({
    library: libRef.current!,
    history: historyRef.current,
    index: index!,
    lastfmKey: settings.lastfmKey || undefined,
    managed: new Set(savedRef.current.map((x) => x.spotifyId)),
  });

  /** Découvertes, navigateur : met à jour la playlist et mémorise la recette. */
  const updateDiscoveryLocal = async (s: SavedPlaylist, mode: 'auto' | 'refresh' | 'renew', liked?: Set<string>) => {
    const r = await refreshDiscovery(
      s,
      {
        ...discoveryCtx(),
        liked,
        beforeWrite: (uris) => (uris.length ? pushBackup(backupOf(s.spotifyId, s.name, uris, `avant mise à jour de « ${s.name} »`, true)) : undefined),
      },
      mode,
    );
    if (r) {
      updateSaved((prev) => prev.map((x) => (x.spotifyId === s.spotifyId ? applyRefresh(x, r) : x)));
    }
    return r;
  };

  const refreshSaved = async (s: SavedPlaylist) => {
    if (!index || !libRef.current) return;
    if (s.discovery) {
      if (persist.server) return runServerJob('discoveryCheck', s.spotifyId);
      setNotice(`« ${s.name} » : ${describeRefresh(await updateDiscoveryLocal(s, 'refresh'))}.`);
      return;
    }
    // Lève une erreur si plus rien ne correspond : la playlist garde alors son contenu.
    const { rule, uris } = livingRefresh(index, s);
    const before = await backupPlaylist(s.spotifyId, s.name, `avant actualisation de « ${s.name} »`, true);
    await sp.setPlaylistItems(s.spotifyId, uris);
    updateSaved((prev) =>
      prev.map((x) => (x.spotifyId === s.spotifyId ? { ...x, rule, updatedAt: new Date().toISOString(), trackCount: uris.length } : x)),
    );
    setNotice(`« ${s.name} » actualisée (${uris.length} titres).`, before.length && !hasLocalFiles(before) ? async () => {
      await sp.setPlaylistItems(s.spotifyId, before.map((e) => e.uri));
      updateSaved((prev) => prev.map((x) => (x.spotifyId === s.spotifyId ? s : x)));
    } : undefined);
  };

  const renewSaved = async (s: SavedPlaylist) => {
    if (!s.discovery) return refreshSaved(s);
    if (persist.server) return runServerJob('living', s.spotifyId);
    if (!index || !libRef.current) return;
    setNotice(`« ${s.name} » renouvelée : ${describeRefresh(await updateDiscoveryLocal(s, 'renew'))}.`);
  };

  const createDiscoveryPlaylist: Store['createDiscoveryPlaylist'] = async ({ name, query, size, recos, isPublic, schedule }) => {
    const fullName = `${settings.playlistPrefix}${name}`.slice(0, 100);
    const description = `Découvertes Sillon, renouvelées : un titre liké ou rangé dans une playlist est remplacé par une nouvelle découverte.`;
    const created = await sp.createPlaylist(fullName, description, isPublic);
    await sp.setPlaylistItems(created.id, recos.map((r) => r.spotify.uri));
    const now = new Date().toISOString();
    const entry: SavedPlaylist = {
      spotifyId: created.id,
      name: fullName,
      description,
      rule: { ...defaultRule(), pinned: [], excluded: [] },
      createdAt: now,
      updatedAt: now,
      trackCount: recos.length,
      isPublic,
      schedule: schedule ?? null,
      discovery: newDiscoveryRecipe(query, size, recos),
    };
    updateSaved((prev) => [entry, ...prev]);
    await autoCover(created.id, name);
    setNotice(`Playlist « ${fullName} » créée (${recos.length} titres) : tu la retrouves dans Playlists.`, undoCreation(created.id));
    return entry;
  };

  const updateDiscovery: Store['updateDiscovery'] = async (id, { name, query, size }) => {
    const s = savedRef.current.find((x) => x.spotifyId === id);
    if (!s?.discovery) return;
    const fullName = `${settings.playlistPrefix}${name}`.slice(0, 100);
    if (fullName !== s.name) await sp.updatePlaylistDetails(id, fullName, s.description);
    const d = s.discovery;
    const changed =
      query.source !== d.source ||
      query.unknownArtistsOnly !== d.unknownArtistsOnly ||
      (query.depth ?? 'balanced') !== (d.depth ?? 'balanced') ||
      (query.genres ?? []).join() !== (d.genres ?? []).join() ||
      (query.artists ?? []).join() !== (d.artists ?? []).join() ||
      query.playlistId !== d.playlistId;
    const apply = (list: SavedPlaylist[]) => list.map((x) => (x.spotifyId === id && x.discovery ? { ...x, name: fullName, discovery: { ...x.discovery, ...query, size } } : x));
    const nextList = apply(savedRef.current);
    const next = nextList.find((x) => x.spotifyId === id)!;
    savedRef.current = nextList;
    setSaved(nextList);
    // Enregistrée avant de lancer la tâche serveur, qui relit la recette.
    const r0 = await persist.save('saved', nextList, (fresh) => apply(fresh ?? []));
    if (r0.replaced !== undefined) setters.saved(r0.replaced as never);
    if (persist.server) {
      if (changed || size !== d.size) await runServerJob(changed ? 'living' : 'discoveryCheck', id);
      setNotice(`« ${fullName} » enregistrée${changed ? ' : renouvellement en cours sur le serveur' : ''}.`);
      return;
    }
    if (!index || !libRef.current) return;
    const r = changed || size !== d.size ? await updateDiscoveryLocal(next, changed ? 'renew' : 'refresh') : null;
    setNotice(`« ${fullName} » enregistrée${r ? ` : ${describeRefresh(r)}` : ''}.`);
  };

  /** Après un like dans Sillon : les découvertes concernées sont mises à jour tout de suite. */
  const purgeDiscoveriesFor = (trackIds: string[]) => {
    const ids = new Set(trackIds);
    const hit = savedRef.current.filter((s) => s.discovery?.current.some((c) => ids.has(c.id)));
    if (!hit.length) return;
    if (persist.server) {
      void runServerJob('discoveryCheck').catch(() => undefined);
      return;
    }
    void (async () => {
      for (const s of hit) await updateDiscoveryLocal(s, 'auto', ids).catch((e) => setError(message(e)));
    })();
  };

  // Découvertes, navigateur : à l'ouverture, on remplace ce qui a été liké ou rangé depuis.
  const discoveriesChecked = useRef(false);
  useEffect(() => {
    if (persist.server || !ready || !index || discoveriesChecked.current) return;
    discoveriesChecked.current = true;
    const list = saved.filter((s) => s.discovery);
    if (!list.length) return;
    (async () => {
      let changed = 0;
      for (const s of list) {
        try {
          // Likés depuis l'app Spotify : vérifiés directement (la bibliothèque n'est pas forcément resynchronisée).
          const ids = s.discovery!.current.map((c) => c.id);
          const flags = await sp.libraryContains(ids.map((id) => `spotify:track:${id}`)).catch(() => [] as boolean[]);
          const liked = new Set(ids.filter((_, i) => flags[i]));
          if (await updateDiscoveryLocal(s, 'auto', liked)) changed++;
        } catch (e) {
          setError(message(e));
          return;
        }
      }
      if (changed) setNotice(`${changed} playlist(s) de découvertes mise(s) à jour (titres likés ou rangés remplacés).`);
    })();
  }, [ready, index]);

  // Actualisation automatique des playlists vivantes à l'ouverture.
  const autoRefreshed = useRef(false);
  useEffect(() => {
    // En mode serveur, c'est le planificateur qui s'en charge.
    if (persist.server || !ready || !index || autoRefreshed.current || !settings.autoRefreshDays) return;
    autoRefreshed.current = true;
    const limit = Date.now() - settings.autoRefreshDays * 86_400_000;
    const stale = saved.filter((s) => !s.discovery && Date.parse(s.updatedAt) < limit);
    (async () => {
      let done = 0;
      const failed: string[] = [];
      for (const s of stale) {
        try {
          await refreshSaved(s);
          done++;
        } catch (e) {
          failed.push(message(e));
          // Une recette qui ne trouve plus rien ne doit pas bloquer les autres ; une panne, si.
          if (!(e instanceof EmptyResultError)) break;
        }
      }
      if (failed.length) setError(failed.join(' '));
      if (done) setNotice(`${done} playlist(s) renouvelée(s) automatiquement.`);
    })();
  }, [ready, index]);

  // Récupère les écoutes du worker à l'ouverture.
  const pulled = useRef(false);
  useEffect(() => {
    if (!ready || pulled.current) return;
    pulled.current = true;
    void pullWorker(true);
  }, [ready]);

  const forgetSaved = (id: string) => {
    const entry = savedRef.current.find((s) => s.spotifyId === id);
    updateSaved((prev) => prev.filter((s) => s.spotifyId !== id));
    if (entry) setNotice(`Sillon ne gère plus « ${entry.name} ». Elle reste sur Spotify.`, async () => updateSaved((prev) => (prev.some((s) => s.spotifyId === id) ? prev : [entry, ...prev])));
  };
  const updateSavedRule = (id: string, rule: Rule) => updateSaved((prev) => prev.map((s) => (s.spotifyId === id ? { ...s, rule } : s)));

  // ---- Actions sur la bibliothèque (mise à jour locale optimiste après succès de l'API) ----

  const patchLibrary = (op: LibraryOp) => {
    const current = libRef.current;
    if (!current) return;
    const next = applyLibraryOp(current, op);
    setLibrary(next);
    // Seule l'opération part au serveur (la bibliothèque pèse plusieurs Mo).
    persist.patchLibrary(op, next).catch((e) => setError(message(e)));
  };

  const likeTracks = async (trackIds: string[], tracks?: Track[]): Promise<Undo> => {
    const fresh = trackIds.filter((id) => !libRef.current?.tracks[id]?.likedAt);
    await sp.saveToLibrary(trackIds.map((id) => `spotify:track:${id}`));
    patchLibrary({ op: 'like', ids: trackIds, at: new Date().toISOString(), tracks });
    purgeDiscoveriesFor(trackIds);
    return async () => void (await unlikeTracks(fresh));
  };

  const unlikeTracks = async (trackIds: string[]): Promise<Undo> => {
    await sp.removeFromLibrary(trackIds.map((id) => `spotify:track:${id}`));
    patchLibrary({ op: 'unlike', ids: trackIds });
    // Spotify date le like du jour où il est remis : l'ancienne date ne se récupère pas.
    return async () => {
      await sp.saveToLibrary(trackIds.map((id) => `spotify:track:${id}`));
      patchLibrary({ op: 'like', ids: trackIds, at: new Date().toISOString() });
    };
  };

  const followArtists = async (artistIds: string[]): Promise<Undo> => {
    const fresh = artistIds.filter((id) => !libRef.current?.artists[id]?.followed);
    await sp.saveToLibrary(artistIds.map((id) => `spotify:artist:${id}`));
    patchLibrary({ op: 'follow', ids: artistIds });
    return async () => {
      await sp.removeFromLibrary(fresh.map((id) => `spotify:artist:${id}`));
      patchLibrary({ op: 'unfollow', ids: fresh });
    };
  };

  const addToPlaylist = async (playlistId: string, ids: string[], tracks?: Track[]) => {
    const lib = libRef.current;
    // Déjà présents (contenu connu si la playlist est synchronisée) : on ne les rajoute pas.
    const present = new SongSet();
    const presentIds = new Set(lib?.playlistItems?.[playlistId] ?? []);
    for (const id of presentIds) if (lib?.tracks[id]) present.add(trackRef(lib.tracks[id]));
    const info = new Map((tracks ?? []).map((t) => [t.id, t]));
    const trackIds = dedupeSongs(
      [...new Set(ids)].filter((id) => !presentIds.has(id)),
      (id) => {
        const t = lib?.tracks[id] ?? info.get(id);
        return t ? trackRef(t) : undefined;
      },
      present,
    ).kept;
    if (!trackIds.length) return { added: 0 };
    await sp.addPlaylistItems(playlistId, trackIds.map((id) => `spotify:track:${id}`));
    patchLibrary({ op: 'playlistAdd', id: playlistId, ids: trackIds, tracks });
    return { added: trackIds.length, undo: () => removeAdded(playlistId, trackIds) };
  };

  /** Retire les titres qui viennent d'être ajoutés, en partant du contenu réel : le reste n'est pas touché. */
  const removeAdded = async (playlistId: string, trackIds: string[]) => {
    const entries = await sp.getPlaylistEntries(playlistId);
    if (hasLocalFiles(entries)) throw new Error('Cette playlist contient des fichiers locaux, que l’API Spotify ne sait pas réécrire : retire le titre depuis Spotify.');
    const uris = entries.map((e) => e.uri);
    for (const id of trackIds) {
      const at = uris.lastIndexOf(`spotify:track:${id}`);
      if (at >= 0) uris.splice(at, 1);
    }
    await sp.setPlaylistItems(playlistId, uris);
    patchLibrary({ op: 'playlistContent', id: playlistId, uris });
  };

  /** Transforme une playlist sur place. Tout part du contenu réel : la dernière synchro peut dater. */
  const rewritePlaylist: Store['rewritePlaylist'] = async (playlistId, transform, reason) => {
    const entries = await sp.getPlaylistEntries(playlistId);
    if (hasLocalFiles(entries)) {
      throw new Error('Cette playlist contient des fichiers locaux, que l’API Spotify ne sait pas réécrire : ils seraient perdus. Rien n’a été modifié.');
    }
    const before = entries.map((e) => e.uri);
    const uris = transform(entries).map((e) => e.uri);
    if (!uris.length && before.length) throw new Error('Le résultat serait vide : rien n’a été modifié.');
    if (uris.join() === before.join()) {
      patchLibrary({ op: 'playlistContent', id: playlistId, uris });
      setNotice('Rien à changer : la playlist est déjà comme ça sur Spotify.');
      return;
    }
    const name = libRef.current?.playlists.find((p) => p.id === playlistId)?.name ?? savedRef.current.find((s) => s.spotifyId === playlistId)?.name ?? 'Playlist';
    await pushBackup(backupOf(playlistId, name, before, `avant modification de « ${name} »`));
    await sp.setPlaylistItems(playlistId, uris);
    patchLibrary({ op: 'playlistContent', id: playlistId, uris });
    setNotice(`${reason} (une sauvegarde a été faite juste avant).`, async () => {
      await sp.setPlaylistItems(playlistId, before);
      patchLibrary({ op: 'playlistContent', id: playlistId, uris: before });
    });
  };

  const createBackup = async () => {
    const lib = libRef.current;
    if (!lib) return;
    await pushBackup(snapshot(lib));
    setNotice('Sauvegarde créée.');
  };

  const restoreFromBackup = async (backupId: string, playlistId: string) => {
    const b = backups.find((x) => x.id === backupId);
    const p = b?.playlists.find((x) => x.id === playlistId);
    const lib = libRef.current;
    if (!p || !lib) return;
    const { uris, locals } = restorableUris(p);
    const lost = locals ? ` ${locals} fichier(s) local(aux) à remettre à la main dans l’app Spotify.` : '';
    if (!uris.length) throw new Error('Cette sauvegarde ne contient aucun titre que l’API Spotify sache remettre.');
    const recreate = async (why = '') => {
      const { undo } = await createSimplePlaylist(`${p.name} (restaurée)`, `Restaurée par Sillon depuis la sauvegarde du ${new Date(b!.createdAt).toLocaleString('fr-FR')}`, uris, { exact: true });
      setNotice(`« ${p.name} » recréée (${uris.length} titres).${why}${lost} Actualise la bibliothèque pour la voir.`, undo);
    };
    // Ni synchronisée ni gérée par Sillon : supprimée entre-temps. La réécrire la laisserait invisible.
    if (!lib.playlists.some((x) => x.id === playlistId) && !saved.some((s) => s.spotifyId === playlistId)) return recreate();
    let entries: sp.PlaylistEntry[];
    try {
      entries = await sp.getPlaylistEntries(playlistId);
    } catch (e) {
      if (!(e instanceof HttpError) || (e.status !== 404 && e.status !== 403)) throw e;
      return recreate();
    }
    // Des fichiers locaux seraient effacés par la réécriture : on restaure à côté.
    if (hasLocalFiles(entries)) return recreate(' L’originale contient des fichiers locaux : elle n’a pas été touchée.');
    await pushBackup(backupOf(playlistId, p.name, entries.map((e) => e.uri), `avant restauration de « ${p.name} »`));
    await sp.setPlaylistItems(playlistId, uris);
    patchLibrary({ op: 'playlistContent', id: playlistId, uris });
    setNotice(`« ${p.name} » restaurée (l’état précédent est sauvegardé).${lost}`);
  };

  const savePlaylistEdit = async (e: PlaylistEdit) => {
    // Garde-fou : si la playlist a bougé ailleurs (app Spotify, autre appareil) depuis l'ouverture, on prévient.
    const current = await sp.getPlaylistMeta(e.id);
    if (!e.force && current.snapshot_id !== e.before.snapshotId) {
      throw new PlaylistConflictError('Cette playlist a été modifiée ailleurs depuis que tu l’as ouverte.');
    }
    const beforeIds = e.before.uris.map(trackIdOf).filter((x): x is string => !!x);
    const afterIds = e.uris.map(trackIdOf).filter((x): x is string => !!x);
    const label = `avant modification de « ${e.before.name} »`;
    // Écrasement assumé d'une version modifiée ailleurs : c'est elle qu'il faut pouvoir retrouver.
    if (current.snapshot_id !== e.before.snapshotId) await backupPlaylist(e.id, e.before.name, label);
    else await pushBackup(backupOf(e.id, e.before.name, e.before.uris, label));
    if (e.name !== e.before.name || e.description !== e.before.description) {
      await sp.updatePlaylistDetails(e.id, e.name, e.description);
    }
    if (e.uris.join() !== e.before.uris.join()) await sp.setPlaylistItems(e.id, e.uris);

    patchLibrary({ op: 'playlistContent', id: e.id, uris: e.uris, name: e.name });
    // Playlist vivante : les retouches deviennent des épinglés / exclus, pour survivre aux actualisations.
    updateSaved((prev) =>
      prev.map((s) =>
        s.spotifyId === e.id
          ? { ...s, name: e.name, description: e.description, rule: applyManualEdits(s.rule, beforeIds, afterIds), trackCount: e.uris.length, updatedAt: new Date().toISOString() }
          : s,
      ),
    );
    // Annulable seulement si l'ancienne version est exactement celle qu'on avait ouverte.
    const previous = saved.find((s) => s.spotifyId === e.id);
    const undoable = current.snapshot_id === e.before.snapshotId && !e.before.uris.some((u) => u.startsWith('spotify:local:'));
    setNotice(`« ${e.name} » enregistrée (une sauvegarde de l’ancienne version a été faite).`, undoable ? async () => {
      if (e.name !== e.before.name || e.description !== e.before.description) await sp.updatePlaylistDetails(e.id, e.before.name, e.before.description);
      if (e.uris.join() !== e.before.uris.join()) await sp.setPlaylistItems(e.id, e.before.uris);
      patchLibrary({ op: 'playlistContent', id: e.id, uris: e.before.uris, name: e.before.name });
      if (previous) updateSaved((prev) => prev.map((s) => (s.spotifyId === e.id ? previous : s)));
    } : undefined);
  };

  // ---- Historique ----

  const importHistory = async (files: FileList | File[]) => {
    // Lecture et fusion se font à part : quelques centaines de milliers d'écoutes figeraient l'écran.
    const list = Array.from(files);
    if (persist.server) {
      const { bodies, names, skipped } = await bodiesInBackground(list);
      const { added } = await remote.importPlays(bodies);
      setters.history((await persist.load<HistoryStore>('history')) as never);
      setNotice(`${added.toLocaleString('fr-FR')} écoutes importées sur le serveur depuis ${names.length} fichier(s).`);
      return { added, skipped };
    }
    for (;;) {
      const base = historyRef.current;
      const { store, added, names, skipped } = await importInBackground(base ?? emptyHistory(), list);
      // Des écoutes sont arrivées pendant la lecture : on recommence avec elles, pour n'en perdre aucune.
      if (historyRef.current !== base) continue;
      if (store) commitHistory(store);
      setNotice(`${added.toLocaleString('fr-FR')} écoutes importées depuis ${names.length} fichier(s).`);
      return { added, skipped };
    }
  };

  const importLastfm = async () => {
    const user = settings.lastfmUser?.trim();
    if (!user) throw new Error('Indique ton pseudo Last.fm.');
    if (persist.server) return runServerJob('lastfm');
    if (!settings.lastfmKey) throw new Error('Il faut une clé API Last.fm (Réglages › Source des genres).');
    await run('sync', async (signal) => {
      const scrobbles = await fetchScrobbles(
        { user, key: settings.lastfmKey, since: lastScrobble(historyRef.current) },
        (label, done, total) => setTask({ kind: 'sync', label, done, total }),
        signal,
      );
      const added = mergeIntoHistory(playsFromScrobbles(scrobbles, historyRef.current, libRef.current));
      setNotice(`Last.fm : ${added.toLocaleString('fr-FR')} écoute(s) ajoutée(s) sur ${scrobbles.length.toLocaleString('fr-FR')} scrobbles (le reste était déjà connu).`);
    });
  };

  // ---- Export complet ----

  const exportFull = async () => {
    const docs: FullExport['docs'] = {};
    for (const key of EXPORT_DOCS) {
      const v = key === 'settings' ? settings : await persist.load(key);
      if (v !== undefined && v !== null) docs[key] = v;
    }
    return encode({ app: 'sillon', format: 1, exportedAt: new Date().toISOString(), user: libRef.current?.user.id ?? '', docs } satisfies FullExport);
  };

  const restoreFull: Store['restoreFull'] = async (text, force = false) => {
    if (persist.server) {
      const r = await remote.restoreFull(text, force);
      if ('restored' in r) await reloadChanged();
      return r;
    }
    let json: unknown;
    try {
      json = decode(text);
    } catch {
      throw new Error('Ce fichier n’est pas du JSON.');
    }
    const data = parseFullExport(json);
    const me = libRef.current?.user.id;
    if (data.user && me && data.user !== me && !force) return { otherUser: data.user };
    const merged = await Promise.all(
      (Object.entries(data.docs) as [ExportDoc, unknown][]).map(async ([key, value]) => [key, mergeDoc(key, key === 'settings' ? settings : await persist.load(key), value)] as const),
    );
    for (const [key, value] of merged) {
      if (key === 'settings' && !persist.demo) localStorage.setItem(K_SETTINGS, JSON.stringify(value));
      else await persist.save(key, value);
      (setters[key] as ((v: unknown) => void) | undefined)?.(value);
    }
    return { restored: describeExport(data) };
  };

  const clearHistory = async () => {
    if (persist.server) await remote.clearServerHistory();
    commitHistory(null);
  };

  // ---- Amis ----

  const updateFriends = (fn: (prev: TasteCard[]) => TasteCard[]) =>
    setFriends((prev) => {
      const next = fn(prev);
      save('friends', next, (fresh) => fn(fresh ?? []));
      return next;
    });
  const addFriend = (card: TasteCard) => updateFriends((prev) => [card, ...prev.filter((f) => f.name !== card.name)]);
  const removeFriend = (name: string, createdAt: string) => {
    const card = friends.find((f) => f.name === name && f.createdAt === createdAt);
    updateFriends((prev) => prev.filter((f) => !(f.name === name && f.createdAt === createdAt)));
    if (card) setNotice(`Carte de ${name} retirée.`, async () => addFriend(card));
  };

  // ---- Lecteur ----

  const bumpPlayer = () => setTimeout(() => setPlayerTick((t) => t + 1), 600);
  const withPlayer = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      bumpPlayer();
    } catch (e) {
      setError(message(e));
    }
  };
  const playUris = (uris: string[], offset?: number) => withPlayer(() => sp.play({ uris, offset }));
  const playContext = (contextUri: string) => withPlayer(() => sp.play({ contextUri }));
  const queueUri = (uri: string) =>
    withPlayer(async () => {
      await sp.queue(uri);
      setNotice('Ajouté à la file d’attente.');
    });

  const updateSettings = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    // Nouvelle clé : les artistes restés sans genre méritent un nouvel essai.
    if ('lastfmKey' in patch) analysed.current = null;
    if (persist.demo) return;
    // Mode serveur : réglages partagés entre appareils et lus par les tâches planifiées.
    if (persist.server) save('settings', next, (fresh) => ({ ...DEFAULT_SETTINGS, ...(fresh ?? {}), ...patch }));
    else localStorage.setItem(K_SETTINGS, JSON.stringify(next));
  };

  const resetAll = async () => {
    cancel();
    await persist.clear();
    setLibrary(null);
    setTags({});
    setFeatures({});
    setSaved([]);
    commitHistory(null);
    setBackupsState([]);
    setFriends([]);
  };

  const logout = () => {
    cancel();
    if (persist.demo) onLogout();
    else if (persist.server) void disablePush().catch(() => undefined).then(remote.serverLogout).then(onLogout);
    else {
      clearTokens();
      onLogout();
    }
  };

  // Tâche serveur en cours → affichée comme une tâche locale dans la barre d'état.
  const serverTask = useMemo<TaskState | null>(() => {
    const id = serverJobs?.running[0];
    const run = id ? serverJobs?.runs.find((r) => r.id === id) : undefined;
    if (!run) return null;
    return {
      kind: run.kind === 'enrich' ? 'enrich' : 'sync',
      label: run.progress?.label ?? `Serveur : ${run.kind === 'sync' ? 'lecture de ta bibliothèque' : JOB_LABELS[run.kind].toLowerCase()}…`,
      done: run.progress?.done ?? 0,
      total: run.progress?.total,
      serverRunId: run.id,
    };
  }, [serverJobs]);

  const missing = demo ? false : server ? serverScope !== null && requiredMissing(serverScope).length > 0 : missingScopes().length > 0;
  const loginDate = demo ? undefined : server ? server.user?.authorizedAt : authorizedAt();
  const daysLeft = loginDate ? daysBeforeExpiry(loginDate) : undefined;
  const session = useMemo(() => ({ expired, daysLeft }), [expired, daysLeft]);
  const analysis = useMemo(() => ({ ...pending, paused, failed: analysisFailed }), [pending, paused, analysisFailed]);
  const undo = useMemo(() => {
    const fn = toast?.undo;
    if (!fn) return null;
    return () => {
      setNotice(null);
      fn().then(() => setNotice('Annulé.'), (e) => setError(`Annulation impossible : ${message(e)}`));
    };
  }, [toast]);
  const needsReauth = expired || missing;
  const playlistName = useCallback(
    (id: string) => library?.playlists.find((p) => p.id === id)?.name ?? saved.find((s) => s.spotifyId === id)?.name,
    [library, saved],
  );

  const value: Store = {
    demo: !!demo,
    ready,
    library,
    index,
    tags,
    features,
    saved,
    history,
    backups,
    friends,
    settings,
    task: task ?? serverTask,
    error,
    notice: toast?.text ?? null,
    undo,
    analysis,
    needsReauth,
    session,
    workerError,
    playerTick,
    artistName,
    playlistName,
    sync,
    enrich: () => enrich(),
    cancel,
    createPlaylist,
    createSimplePlaylist,
    undoCreation,
    updateLivingPlaylist,
    refreshSaved,
    renewSaved,
    createDiscoveryPlaylist,
    updateDiscovery,
    forgetSaved,
    deletePlaylist,
    updateSavedRule,
    likeTracks,
    unlikeTracks,
    followArtists,
    addToPlaylist,
    rewritePlaylist,
    setCover,
    canSetCover,
    createBackup,
    restoreFromBackup,
    savePlaylistEdit,
    editRequest,
    openEditor: (id) => setEditRequest(id ? { id, nonce: Date.now() } : null),
    importHistory,
    pullWorker,
    importLastfm,
    exportFull,
    restoreFull,
    clearHistory,
    addFriend,
    removeFriend,
    playUris,
    playContext,
    queueUri,
    bumpPlayer,
    updateSettings,
    report: (e) => !isAbort(e) && setError(message(e)),
    say: setNotice,
    dismiss: () => {
      setError(null);
      setNotice(null);
    },
    resetAll,
    logout,
    server,
    automations,
    updateAutomations,
    serverJobs,
    runServerJob,
    setLivingSchedule,
  };
  const [hub] = useState(() => createHub(value));
  // Avant l'affichage : les composants concernés se redessinent dans la foulée, sans image intermédiaire.
  useLayoutEffect(() => hub.set(value));
  return <Ctx.Provider value={hub}>{children}</Ctx.Provider>;
}

/** Données et actions de l'app. Le composant n'est redessiné que si une donnée qu'il a lue change. */
export function useStore(): Store {
  const hub = useContext(Ctx);
  if (!hub) throw new Error('useStore hors StoreProvider');
  return useHub(hub, DATA_FUNCTIONS);
}
