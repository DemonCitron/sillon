// « Une playlist calme d'une heure, avec surtout du jazz, parmi mes titres oubliés. »
// Chaque morceau de la phrase est une liste de choix ; l'ensemble devient une recette du Créateur.
import { defaultRule } from './generator';
import { FAMILY_BY_ID } from './genres';
import type { LibraryIndex } from './indexer';
import type { Mood, Rule } from './types';

export type SlotId = 'mood' | 'duration' | 'genre' | 'source';
export type Phrase = Record<SlotId, string>;
export interface Choice {
  id: string;
  label: string;
  rule: Partial<Rule>;
}

export const defaultPhrase = (): Phrase => ({ mood: 'any', duration: '60', genre: 'any', source: 'all' });

const MOOD_WORDS: [Mood, string][] = [
  ['chill', 'calme'],
  ['energy', 'énergique'],
  ['feelgood', 'joyeuse'],
  ['melancholy', 'mélancolique'],
  ['party', 'pour faire la fête'],
  ['focus', 'pour se concentrer'],
  ['intense', 'intense'],
  ['acoustic', 'acoustique'],
];
// « surtout du rock », « surtout de l'électro » : l'article dépend du genre.
const GENRE_WORDS: Record<string, string> = {
  metal: 'du metal', punk: 'du punk', hiphop: 'du rap', rnb: 'de la soul et du R&B', ambient: 'de l’ambient', electronic: 'de l’électro',
  jazz: 'du jazz', classical: 'du classique', blues: 'du blues', country: 'de la country', reggae: 'du reggae', latin: 'de la musique latine',
  world: 'des musiques du monde', chanson: 'de la chanson', folk: 'de la folk', indie: 'de l’indé', rock: 'du rock', pop: 'de la pop',
};

/** Les choix qui ont un sens pour cette bibliothèque (genres présents, ambiances connues). */
export function phraseChoices(index: LibraryIndex): Record<SlotId, Choice[]> {
  const families = new Map<string, number>();
  const moods = new Map<Mood, number>();
  for (const t of index.tracks) {
    if (t.families[0]) families.set(t.families[0], (families.get(t.families[0]) ?? 0) + 1);
    t.moods.forEach((m) => moods.set(m, (moods.get(m) ?? 0) + 1));
  }
  return {
    mood: [
      { id: 'any', label: 'variée', rule: {} },
      ...MOOD_WORDS.filter(([m]) => (moods.get(m) ?? 0) >= 5).map(([m, label]) => ({
        id: m,
        label,
        rule: { moods: [m], ...(m === 'party' || m === 'energy' ? { sort: 'energy_arc' as const } : {}) },
      })),
    ],
    duration: [
      { id: '30', label: 'de 30 minutes', rule: { maxMinutes: 30 } },
      { id: '60', label: 'd’une heure', rule: { maxMinutes: 60 } },
      { id: '120', label: 'de 2 heures', rule: { maxMinutes: 120 } },
      { id: '180', label: 'de 3 heures', rule: { maxMinutes: 180 } },
      // Tout ce qui correspond : le plafond par artiste n'a plus de sens non plus.
      { id: 'all', label: 'sans limite de durée', rule: { maxTracks: 0, maxPerArtist: 0 } },
    ],
    genre: [
      { id: 'any', label: 'de tout', rule: {} },
      ...[...families.entries()]
        .filter(([, n]) => n >= 5)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 9)
        .map(([f]) => ({ id: f, label: `seulement ${GENRE_WORDS[f] ?? `du ${FAMILY_BY_ID[f]?.label ?? f}`}`, rule: { families: [f] } })),
    ],
    source: [
      { id: 'all', label: 'tous mes titres', rule: {} },
      { id: 'top', label: 'mes préférés', rule: { sources: ['top'] } },
      { id: 'new', label: 'mes ajouts récents', rule: { sources: ['liked'], addedWithinDays: 90 } },
      { id: 'forgotten', label: 'mes titres oubliés', rule: { sources: ['liked'], addedBeforeDays: 365, excludeHeavyRotation: true } },
    ],
  };
}

const SLOT_IDS: SlotId[] = ['mood', 'duration', 'genre', 'source'];

/** « J'ai 35 minutes » : une durée libre, tenue à quelques secondes près. */
export const tripMinutes = (id: string): number | null => {
  const n = /^m:(\d+)$/.exec(id)?.[1];
  return n ? Math.max(5, Math.min(600, Number(n))) : null;
};
const tripLabel = (m: number) => (m < 60 ? `de ${m} minutes pile` : m % 60 ? `de ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} pile` : `de ${m / 60} heure${m >= 120 ? 's' : ''} pile`);

/** Un choix devenu absent (la bibliothèque a changé) retombe sur le premier de sa liste. */
export function chosen(choices: Record<SlotId, Choice[]>, p: Phrase, slot: SlotId): Choice {
  const trip = slot === 'duration' ? tripMinutes(p.duration) : null;
  if (trip) return { id: p.duration, label: tripLabel(trip), rule: { maxMinutes: trip, exactMinutes: true } };
  return choices[slot].find((c) => c.id === p[slot]) ?? choices[slot][0];
}

export function phraseRule(choices: Record<SlotId, Choice[]>, p: Phrase, seed: number): Rule {
  return Object.assign({ ...defaultRule(), maxTracks: 200, maxPerArtist: 4, seed }, ...SLOT_IDS.map((s) => chosen(choices, p, s).rule));
}
