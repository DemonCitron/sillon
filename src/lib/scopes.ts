// Autorisations Spotify demandées (navigateur et serveur).
export const SCOPES = [
  'user-library-read',
  'playlist-read-private',
  'playlist-read-collaborative',
  'playlist-modify-private',
  'playlist-modify-public',
  'user-top-read',
  'user-read-recently-played',
  'user-follow-read',
  'user-follow-modify',
  'user-library-modify',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'ugc-image-upload',
];

/** Demandées à la connexion, mais dont l'absence ne bloque qu'une fonction annexe : pas de bandeau de reconnexion. */
export const OPTIONAL_SCOPES = ['ugc-image-upload'];

/** Autorisations qui manquent vraiment à une session. */
export const requiredMissing = (granted: string | undefined | null): string[] => {
  const have = new Set((granted ?? '').split(' '));
  return SCOPES.filter((s) => !have.has(s) && !OPTIONAL_SCOPES.includes(s));
};

// ---------- Durée de vie de la connexion ----------
// Depuis juillet 2026, une autorisation Spotify expire six mois après la connexion,
// même si l'app s'en sert tous les jours : il faut alors se reconnecter.

export function authorizationExpiry(authorizedAt: string | number): Date {
  const d = new Date(authorizedAt);
  const day = d.getDate();
  d.setMonth(d.getMonth() + 6);
  // 31 août + 6 mois : dernier jour de février, pas début mars.
  if (d.getDate() !== day) d.setDate(0);
  return d;
}

/** Jours restants avant expiration (négatif si dépassée). */
export const daysBeforeExpiry = (authorizedAt: string | number, now = Date.now()) =>
  Math.floor((authorizationExpiry(authorizedAt).getTime() - now) / 86_400_000);

/** On prévient deux semaines avant. */
export const EXPIRY_WARNING_DAYS = 14;
