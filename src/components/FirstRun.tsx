import { NOT_INVITED } from '../lib/spotify';
import { useStore } from '../store';
import { Disc } from './visuals';

// Étapes de la première synchro, dans l'ordre, avec la part du disque gravée quand elles commencent.
const STEPS: [RegExp, number, number][] = [
  [/^Profil/, 0, 0.03],
  [/^Titres likés/, 0.03, 0.45],
  [/^Playlists$/, 0.45, 0.5],
  [/^(Contenu|Playlist «)/, 0.5, 0.85],
  [/^Tops/, 0.85, 0.92],
  [/^Écoutes/, 0.92, 0.96],
  [/^Artistes/, 0.96, 1],
];

/** Première connexion : le disque se grave pendant que la bibliothèque arrive. Rien à cliquer. */
export default function FirstRun() {
  const store = useStore();
  const { task, error } = store;

  if (!task && error?.includes(NOT_INVITED)) {
    return (
      <div className="empty first-run">
        <h2>Il te manque une invitation</h2>
        <p className="muted">
          Spotify limite Sillon à quelques personnes invitées. Demande à la personne qui gère cette app d’ajouter l’adresse e-mail de ton compte
          Spotify, puis réessaie. Tu peux aussi te déconnecter pour utiliser ta propre app Spotify, ou regarder la démo.
        </p>
        <div className="row wrap center">
          <button className="primary" onClick={store.sync}>
            Réessayer
          </button>
          <button className="ghost" onClick={store.logout}>
            Se déconnecter
          </button>
        </div>
      </div>
    );
  }
  if (!task) {
    return (
      <div className="empty first-run">
        <h2>{error ? 'La lecture de ta bibliothèque s’est arrêtée' : 'Ta bibliothèque n’est pas encore là'}</h2>
        <p className="muted">Sillon a besoin de tes titres likés et de tes playlists pour travailler. Il ne modifie rien.</p>
        <button className="primary" onClick={store.sync}>
          {error ? 'Réessayer' : 'Charger ma bibliothèque'}
        </button>
      </div>
    );
  }

  const [, from, to] = STEPS.find(([re]) => re.test(task.label)) ?? [null, 0, 0];
  const progress = from + (to - from) * (task.total ? Math.min(1, task.done / task.total) : 0);
  const liked = /^Titres likés/.test(task.label) && task.done > 0;
  return (
    <div className="empty first-run">
      <h2>On découvre ta musique…</h2>
      <p className="muted">
        {progress < 0.45 ? 'Tes titres likés arrivent.' : progress < 0.85 ? 'Au tour de tes playlists.' : 'Presque fini : tes artistes et tes écoutes récentes.'}
        {' '}Tes premières playlists seront prêtes juste après.
      </p>
      <Disc progress={progress} title={liked ? task.done.toLocaleString('fr-FR') : `${Math.round(progress * 100)} %`} subtitle={liked ? 'titres' : ''} label={`Chargement : ${Math.round(progress * 100)} %`} />
      {store.server && <p className="muted small">Ton serveur s’en charge : tu peux fermer cette page et revenir plus tard.</p>}
    </div>
  );
}
