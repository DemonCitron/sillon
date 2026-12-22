// Export complet (toutes les données d'un compte dans un seul JSON) et restauration.
// Même format en mode navigateur et en mode serveur : un export de l'un s'importe dans l'autre.
import { FLAG_LASTFM, mergePlays, playsOf, type HistoryStore } from './history';
import type { FeatureStore, PlaylistBackup, SavedPlaylist, TagStore } from './types';

export const EXPORT_DOCS = ['library', 'tags', 'features', 'saved', 'backups', 'friends', 'settings', 'automations', 'history', 'autostate'] as const;
export type ExportDoc = (typeof EXPORT_DOCS)[number];

export interface FullExport {
  app: 'sillon';
  format: 1;
  exportedAt: string;
  /** Compte Spotify d'où viennent les données. */
  user: string;
  docs: Partial<Record<ExportDoc, unknown>>;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const LISTS: ExportDoc[] = ['saved', 'backups', 'friends'];

/** Vérifie la forme avant de toucher à quoi que ce soit : un fichier abîmé ne doit rien écraser. */
export function parseFullExport(json: unknown): FullExport {
  if (!isObject(json) || json.app !== 'sillon' || !isObject(json.docs)) throw new Error('Ce fichier n’est pas un export complet de Sillon.');
  if (json.format !== 1) throw new Error('Cet export vient d’une version plus récente de Sillon : mets l’app à jour.');
  const docs: FullExport['docs'] = {};
  for (const key of EXPORT_DOCS) {
    const v = json.docs[key];
    if (v === undefined || v === null) continue;
    if (LISTS.includes(key) ? !Array.isArray(v) : !isObject(v)) throw new Error(`Export abîmé : « ${key} » est illisible.`);
    docs[key] = v;
  }
  const lib = docs.library as Record<string, unknown> | undefined;
  if (lib && !(isObject(lib.tracks) && isObject(lib.artists) && isObject(lib.user) && Array.isArray(lib.playlists))) throw new Error('Export abîmé : la bibliothèque est illisible.');
  const h = docs.history as HistoryStore | undefined;
  if (h && !(Array.isArray(h.tracks) && h.ts instanceof Float64Array && [h.ms, h.track, h.flags].every((c) => c?.length === h.ts.length) && h.track.every((t) => t < h.tracks.length))) {
    throw new Error('Export abîmé : l’historique est illisible.');
  }
  if (!Object.keys(docs).length) throw new Error('Cet export est vide.');
  return { app: 'sillon', format: 1, exportedAt: String(json.exportedAt ?? ''), user: String(json.user ?? ''), docs };
}

const unionBy = <T>(first: T[], second: T[], key: (t: T) => string): T[] => {
  const seen = new Set(first.map(key));
  return [...first, ...second.filter((t) => !seen.has(key(t)))];
};

/**
 * Valeur finale d'un document restauré. L'export fait foi, mais ce qui s'est ajouté depuis n'est pas perdu :
 * écoutes, sauvegardes, playlists Sillon, cartes d'amis et enrichissements sont réunis.
 */
export function mergeDoc(key: ExportDoc, current: unknown, imported: unknown): unknown {
  if (current === undefined || current === null) return imported;
  switch (key) {
    case 'history': {
      const a = imported as HistoryStore;
      const b = current as HistoryStore;
      return mergePlays(a, playsOf(b), b.importedFiles);
    }
    case 'saved':
      return unionBy(imported as SavedPlaylist[], current as SavedPlaylist[], (s) => s.spotifyId);
    case 'backups':
      return unionBy(imported as PlaylistBackup[], current as PlaylistBackup[], (b) => b.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case 'friends':
      return unionBy(imported as { name: string; createdAt: string }[], current as { name: string; createdAt: string }[], (f) => `${f.name}|${f.createdAt}`);
    case 'features':
    case 'tags':
      return { ...(current as FeatureStore | TagStore), ...(imported as FeatureStore | TagStore) };
    default:
      return imported;
  }
}

export function describeExport(e: FullExport): string {
  const parts: string[] = [];
  const lib = e.docs.library as { tracks: object } | undefined;
  const h = e.docs.history as HistoryStore | undefined;
  if (lib) parts.push(`${Object.keys(lib.tracks).length.toLocaleString('fr-FR')} titres`);
  if (h) parts.push(`${h.ts.length.toLocaleString('fr-FR')} écoutes${h.flags.some((f) => f & FLAG_LASTFM) ? ' (dont Last.fm)' : ''}`);
  const saved = (e.docs.saved as unknown[] | undefined)?.length;
  if (saved) parts.push(`${saved} playlist(s) Sillon`);
  const backups = (e.docs.backups as unknown[] | undefined)?.length;
  if (backups) parts.push(`${backups} sauvegarde(s)`);
  return parts.join(', ') || 'réglages seulement';
}
