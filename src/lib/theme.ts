// Apparence : clair, sombre ou comme l'appareil, et couleur d'accent. Propre à chaque appareil, donc jamais synchronisé.
export type ThemeMode = 'auto' | 'light' | 'dark';
export type Accent = 'bordeaux' | 'violet' | 'blue' | 'green' | 'orange' | 'pink';

export const THEME_MODES: { id: ThemeMode; label: string }[] = [
  { id: 'auto', label: 'Comme l’appareil' },
  { id: 'light', label: 'Clair' },
  { id: 'dark', label: 'Sombre' },
];
export const ACCENTS: { id: Accent; label: string }[] = [
  { id: 'bordeaux', label: 'Bordeaux' },
  { id: 'orange', label: 'Ocre' },
  { id: 'green', label: 'Sauge' },
  { id: 'blue', label: 'Indigo' },
  { id: 'violet', label: 'Prune' },
  { id: 'pink', label: 'Terra' },
];

export interface Theme {
  mode: ThemeMode;
  accent: Accent;
}
const KEY = 'sillon.theme';

export function loadTheme(): Theme {
  let t: Partial<Theme> = {};
  try {
    t = JSON.parse(localStorage.getItem(KEY) || '{}') ?? {};
  } catch {
    /* réglage illisible : on repart du défaut */
  }
  return {
    mode: THEME_MODES.find((m) => m.id === t.mode)?.id ?? 'auto',
    accent: ACCENTS.find((a) => a.id === t.accent)?.id ?? 'bordeaux',
  };
}

/** Pose les attributs lus par la feuille de style, et la couleur de la barre du navigateur. */
export function applyTheme(t: Theme) {
  const root = document.documentElement;
  root.dataset.theme = t.mode;
  root.dataset.accent = t.accent;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
    m.dataset.auto ??= m.content;
    m.content = t.mode === 'auto' ? m.dataset.auto : t.mode === 'dark' ? '#121011' : '#F7F5F1';
  });
}

export function saveTheme(t: Theme) {
  localStorage.setItem(KEY, JSON.stringify(t));
  applyTheme(t);
}
