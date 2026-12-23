import type { Schedule } from './automations';

export type TimeRange = 'short_term' | 'medium_term' | 'long_term';
export const TIME_RANGES: TimeRange[] = ['short_term', 'medium_term', 'long_term'];

export interface ArtistRef {
  id: string;
  name: string;
}

export interface Track {
  id: string;
  uri: string;
  name: string;
  artists: ArtistRef[];
  album: { id: string; name: string; releaseDate: string; image?: string; totalTracks?: number };
  durationMs: number;
  explicit: boolean;
  isrc?: string;
  /** Date d'ajout aux Titres likés. */
  likedAt?: string;
  /** Playlists (possédées par l'utilisateur) qui contiennent ce titre. */
  playlists: string[];
  /** Rang (1 = premier) dans les top titres, par période. */
  topRanks: Partial<Record<TimeRange, number>>;
  lastPlayedAt?: string;
}

export interface Artist {
  id: string;
  name: string;
  /** Genres renvoyés par Spotify quand il en fournit encore (souvent null depuis 2026). */
  spotifyGenres?: string[];
  topRanks: Partial<Record<TimeRange, number>>;
  followed: boolean;
}

export interface PlaylistMeta {
  id: string;
  name: string;
  owned: boolean;
  collaborative: boolean;
  trackCount: number;
  image?: string;
  /** Nom du propriétaire, pour les playlists des autres. */
  ownerName?: string;
  /** Version du contenu au dernier téléchargement : inchangée, la synchro ne le relit pas. */
  snapshotId?: string;
  /** false si la playlist a été ignorée (pas à toi, ou créée par Sillon). */
  synced: boolean;
}

export interface User {
  id: string;
  name: string;
  image?: string;
}

export interface Library {
  user: User;
  tracks: Record<string, Track>;
  artists: Record<string, Artist>;
  playlists: PlaylistMeta[];
  /** Contenu ordonné de chaque playlist synchronisée (ids de titres, doublons compris). */
  playlistItems?: Record<string, string[]>;
  /** Contenu complet (URIs) des seules playlists qui contiennent autre chose que des titres : épisodes, fichiers locaux. */
  playlistUris?: Record<string, string[]>;
  syncedAt: string;
  /** Titres likés vus à la dernière synchro : permet de ne relire que les nouveaux. */
  likes?: { total: number; newest: string };
  /** Dernière synchro complète (sans réutiliser le contenu précédent). */
  fullSyncedAt?: string;
}

export interface AudioFeatures {
  acousticness: number;
  danceability: number;
  energy: number;
  instrumentalness: number;
  liveness: number;
  loudness: number;
  speechiness: number;
  tempo: number;
  valence: number;
  key: number;
  mode: number;
}

export type TagSource = 'spotify' | 'lastfm' | 'musicbrainz' | 'none';

export interface ArtistTags {
  tags: string[];
  source: TagSource;
  fetchedAt: string;
}

/** Features par id de titre ; null = inconnu de ReccoBeats (ne pas redemander). */
export type FeatureStore = Record<string, AudioFeatures | null>;
export type TagStore = Record<string, ArtistTags>;

export type Source = 'liked' | 'playlists' | 'top' | 'recent';

export type Mood =
  | 'chill'
  | 'energy'
  | 'party'
  | 'feelgood'
  | 'melancholy'
  | 'focus'
  | 'intense'
  | 'acoustic';

export type SortMode =
  | 'shuffle'
  | 'affinity'
  | 'added_desc'
  | 'release_asc'
  | 'release_desc'
  | 'energy_asc'
  | 'energy_arc'
  | 'tempo_asc'
  | 'harmonic'
  | 'artist'
  | 'artist_blocks'
  | 'album'
  | 'title'
  | 'plays_desc'
  | 'energy_desc'
  | 'tempo_desc';

export type Range = [number, number];

/** Étape d'une playlist en plusieurs temps (échauffement, effort, retour au calme…). */
export interface Stage {
  label: string;
  minutes: number;
  energy?: Range;
  tempo?: Range;
  /** Évolution de l'énergie pendant l'étape. */
  flow: 'up' | 'down' | 'mix';
}

export interface Rule {
  families: string[];
  genres: string[];
  moods: Mood[];
  artistsInclude: string[];
  artistsExclude: string[];
  familiesExclude?: string[];
  genresExclude?: string[];
  moodsExclude?: Mood[];
  /** Uniquement les titres d'au moins une de ces playlists. */
  playlistsInclude?: string[];
  /** Jamais un morceau présent dans une de ces playlists (autres versions comprises). */
  playlistsExclude?: string[];
  /** Vide = toutes les sources. */
  sources: Source[];
  yearMin?: number;
  yearMax?: number;
  /** Ajouté aux likés il y a moins de N jours. */
  addedWithinDays?: number;
  /** Ajouté aux likés il y a plus de N jours. */
  addedBeforeDays?: number;
  energy?: Range;
  valence?: Range;
  danceability?: Range;
  acousticness?: Range;
  instrumentalness?: Range;
  tempo?: Range;
  maxDurationMin?: number;
  explicit: 'any' | 'exclude' | 'only';
  /** Exclut les titres présents dans le top / écoutés récemment (pour les redécouvertes). */
  excludeHeavyRotation?: boolean;
  // --- Historique d'écoute (nécessite un historique importé) ---
  /** Écouté au moins N fois (écoutes de plus de 30 s). */
  minPlays?: number;
  /** Pas écouté depuis au moins N jours (jamais écouté compte). */
  notPlayedForDays?: number;
  /** Écouté dans les N derniers jours. */
  playedWithinDays?: number;
  /** Taux de skip maximal (0–1), quand il est connu. */
  maxSkipRate?: number;
  /** Première écoute dans les N derniers jours. */
  discoveredWithinDays?: number;
  // --- Retouches manuelles d'une playlist vivante ---
  /** Titres toujours inclus (ajoutés à la main dans l'éditeur). */
  pinned?: string[];
  /** Titres jamais inclus (retirés à la main dans l'éditeur). */
  excluded?: string[];
  /** 0 = illimité : tous les titres qui correspondent. */
  maxTracks: number;
  /** Durée totale maximale de la playlist, en minutes. */
  maxMinutes?: number;
  /** Durée visée à la minute près (un trajet), au lieu d'un simple maximum. */
  exactMinutes?: boolean;
  maxPerArtist: number;
  /** Garde les différentes versions d'un même morceau (remaster, single / album…) ; dédoublonné sinon. */
  keepVersions?: boolean;
  sort: SortMode;
  /** Playlist en étapes : chacune a sa durée et son énergie (remplace nombre de titres, durée max et ordre). */
  stages?: Stage[];
  seed: number;
}

export type DiscoverySource = 'recent' | 'alltime' | 'genre' | 'artists' | 'playlist';

/** Titres phares des artistes trouvés, équilibre, ou morceaux moins connus. */
export type DiscoveryDepth = 'popular' | 'balanced' | 'deep';

export interface DiscoveryEntry {
  id: string;
  key: string;
  artist?: string;
  /** Artistes de départ qui ont mené à ce titre. */
  because?: string[];
}

/** Recette d'une playlist de découvertes : ce qu'on cherche, et ce qui a déjà été proposé. */
export interface DiscoveryRecipe {
  source: DiscoverySource;
  /** Genres (tags libres : « k-pop », « shoegaze »…) pour la source `genre`. */
  genres?: string[];
  /** Noms d'artistes pour la source `artists`. */
  artists?: string[];
  /** Playlist à prolonger pour la source `playlist`. */
  playlistId?: string;
  size: number;
  unknownArtistsOnly: boolean;
  depth?: DiscoveryDepth;
  /** Ce que tes réactions ont appris : artiste (nom normalisé) → de −3 (retiré, skippé) à +3 (liké, réécouté). */
  feedback?: Record<string, number>;
  /** Titres actuellement dans la playlist (id Spotify + songKey). */
  current: DiscoveryEntry[];
  /** Tout ce qui a déjà été proposé (ids, songKeys) : jamais reproposé. */
  proposed: string[];
  proposedNames: string[];
  /** Titres remplacés parce que likés ou rangés dans une playlist, depuis la création. */
  kept?: number;
}

export interface SavedPlaylist {
  spotifyId: string;
  name: string;
  description: string;
  rule: Rule;
  /** Sous-ensemble de titres figé (ambiances détectées par clustering). */
  pool?: string[];
  createdAt: string;
  updatedAt: string;
  trackCount: number;
  isPublic: boolean;
  /** Mode serveur : actualisation automatique (null/absent = manuelle). */
  schedule?: Schedule | null;
  /**
   * Présent pour une playlist de découvertes. `rule` ne sert alors qu'aux retouches manuelles
   * (épinglés gardés, exclus jamais reproposés).
   */
  discovery?: DiscoveryRecipe;
}

export interface Settings {
  lastfmKey: string;
  playlistPrefix: string;
  publicByDefault: boolean;
  /** URL du worker Cloudflare qui enregistre les écoutes (optionnel). */
  workerUrl: string;
  workerKey: string;
  /** Actualise les playlists vivantes à l'ouverture si elles ont plus de N jours (0 = jamais). */
  autoRefreshDays: number;
  /** Mode serveur : partager sa carte de goûts avec les autres comptes du serveur. */
  shareOnServer?: boolean;
  /** Pseudo Last.fm, pour importer les scrobbles. */
  lastfmUser?: string;
  /** Pose une pochette Sillon sur chaque playlist créée. */
  autoCover?: boolean;
}

export interface PlaylistBackup {
  id: string;
  createdAt: string;
  /** Contexte de la sauvegarde (ex. « avant modification de X »). */
  label?: string;
  /** Prise avant une actualisation automatique : conservée à part, pour ne pas chasser les sauvegardes complètes. */
  auto?: boolean;
  playlists: BackupPlaylist[];
}

export interface BackupPlaylist {
  id: string;
  name: string;
  trackIds: string[];
  /** Contenu complet, dans l'ordre, quand il n'y a pas que des titres (épisodes, fichiers locaux). */
  uris?: string[];
}
