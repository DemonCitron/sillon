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
} as const;
export type IconName = keyof typeof PATHS;

export default function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
