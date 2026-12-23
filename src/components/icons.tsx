// Icônes au trait, dessinées pour Sillon : même grille de 24, même épaisseur.
const PATHS = {
  home: 'M3 11l9-7 9 7v9h-6v-6H9v6H3z',
  create: 'M12 4v16M4 12h16',
  mine: 'M4 6h16M4 12h10M4 18h7M18 12v7M15.5 19h5',
  discover: 'M11 4.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM16 16l4.5 4.5M11 8v6M8 11h6',
  stats: 'M5 20v-7M12 20V5M19 20v-10',
  search: 'M11 4.5a6.5 6.5 0 100 13 6.5 6.5 0 000-13zM16 16l4.5 4.5',
  user: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4.5 20.5c1-4 4-6 7.5-6s6.5 2 7.5 6',
  expand: 'M6 15l6-6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M15 5l-7 7 7 7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  volume: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 010 6M18 6.5a7.5 7.5 0 010 11',
  device: 'M7 3h10v18H7zM12 17.5h.01',
  shuffle: 'M3 7h3.5l10 10H21M18 14l3 3-3 3M3 17h3.5l2.7-2.7M13.8 9.7L16.5 7H21M18 4l3 3-3 3',
  heart: 'M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0112 7.2a4.3 4.3 0 017.5 2.6C19.5 15.4 12 20 12 20z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
} as const;
export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
