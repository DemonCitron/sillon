// Carte des goûts : un point par artiste, regroupés par genre. Placement calculé une fois, toujours le même pour les mêmes données.
import { FAMILY_BY_ID } from './genres';
import type { LibraryIndex } from './indexer';

export interface Star {
  id: string;
  x: number;
  y: number;
  r: number;
  count: number;
  family: string;
}
export interface Cluster {
  family: string;
  label: string;
  x: number;
  y: number;
  r: number;
}
export interface Constellation {
  stars: Star[];
  clusters: Cluster[];
  /** Côté du carré qui contient tout, centré sur 0. */
  size: number;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Place des disques du plus grand au plus petit, chacun à la première place libre d'une spirale : aucun ne se touche. */
function pack<T extends { r: number; x: number; y: number }>(items: T[], gap: number): number {
  const placed: T[] = [];
  let extent = 0;
  for (const it of items) {
    for (let i = 0; ; i++) {
      const d = gap * 0.6 * Math.sqrt(i);
      const x = Math.cos(i * GOLDEN) * d;
      const y = Math.sin(i * GOLDEN) * d;
      if (placed.every((p) => (p.x - x) ** 2 + (p.y - y) ** 2 >= (p.r + it.r + gap) ** 2)) {
        it.x = x;
        it.y = y;
        break;
      }
    }
    placed.push(it);
    extent = Math.max(extent, Math.hypot(it.x, it.y) + it.r);
  }
  return extent;
}

export function buildConstellation(index: LibraryIndex, max = 120): Constellation {
  const groups = new Map<string, Star[]>();
  const top = [...index.artistCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
  for (const [id, count] of top) {
    const family = index.artistProfiles.get(id)?.families[0] ?? 'other';
    const list = groups.get(family) ?? [];
    list.push({ id, x: 0, y: 0, r: 5 + Math.min(20, Math.sqrt(count) * 2.6), count, family });
    groups.set(family, list);
  }
  const clusters = [...groups.entries()].map(([family, stars]) => {
    // Place pour le nom du genre au-dessus de son groupe.
    const r = pack(stars, 7) + 22;
    return { family, label: FAMILY_BY_ID[family]?.label ?? 'Genre pas encore connu', x: 0, y: 0, r, stars };
  });
  clusters.sort((a, b) => b.r - a.r || a.family.localeCompare(b.family));
  const extent = clusters.length ? pack(clusters, 16) : 100;
  return {
    stars: clusters.flatMap((c) => c.stars.map((s) => ({ ...s, x: s.x + c.x, y: s.y + c.y }))),
    clusters: clusters.map(({ stars: _, ...c }) => c),
    size: Math.ceil(extent * 2),
  };
}
