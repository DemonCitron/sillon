// Cartes de goûts des comptes du serveur (Stats › Amis, playlist commune).
import type { HistoryStore } from '../src/lib/history';
import { buildIndex } from '../src/lib/indexer';
import { buildTasteCard, type TasteCard } from '../src/lib/social';
import type { FeatureStore, Library, Settings, TagStore } from '../src/lib/types';
import { docRevs, getDoc, listUsers } from './db';

const cache = new Map<string, { key: string; card: TasteCard }>();

/** Carte d'un compte, recalculée seulement si ses données ont changé. */
export function tasteCard(userId: string): TasteCard | null {
  const revs = docRevs(userId);
  const key = ['library', 'tags', 'features', 'history'].map((k) => revs[k] ?? 0).join('.');
  const hit = cache.get(userId);
  if (hit?.key === key) return hit.card;
  const lib = getDoc<Library>(userId, 'library');
  if (!lib) return null;
  const history = getDoc<HistoryStore>(userId, 'history') ?? null;
  const index = buildIndex(lib, getDoc<TagStore>(userId, 'tags') ?? {}, getDoc<FeatureStore>(userId, 'features') ?? {}, history);
  const card = buildTasteCard(lib, index, history);
  cache.set(userId, { key, card });
  return card;
}

/** Les autres comptes qui ont choisi de partager leur carte. */
export function sharedCards(me: string): { id: string; card: TasteCard }[] {
  return listUsers().flatMap((u) => {
    if (u.id === me || !getDoc<Settings>(u.id, 'settings')?.shareOnServer) return [];
    const card = tasteCard(u.id);
    return card ? [{ id: u.id, card }] : [];
  });
}
