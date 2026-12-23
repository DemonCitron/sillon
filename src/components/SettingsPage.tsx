import { useRef, useState } from 'react';
import { login } from '../lib/auth';
import { serverLogin } from '../lib/remote';
import { ACCENTS, loadTheme, saveTheme, THEME_MODES, type Theme } from '../lib/theme';
import { download } from './share';
import InvitePanel from './Invite';
import PushToggle from './PushToggle';
import { AsyncButton } from './ui';
import { useStore } from '../store';

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export default function SettingsPage() {
  const store = useStore();
  const [key, setKey] = useState(store.settings.lastfmKey);
  const [confirmReset, setConfirmReset] = useState(false);
  const [workerUrl, setWorkerUrl] = useState(store.settings.workerUrl);
  const [workerKey, setWorkerKey] = useState(store.settings.workerKey);
  const [confirmHistory, setConfirmHistory] = useState(false);

  const reconnect = () => (store.server ? serverLogin() : void login().catch(store.report));

  const exportCsv = () => {
    if (!store.index) return;
    const header = ['id', 'titre', 'artistes', 'album', 'année', 'liké le', 'familles', 'genres', 'ambiances', 'énergie', 'positivité', 'dansabilité', 'tempo'];
    const rows = store.index.tracks.map((t) => [
      t.track.id,
      t.track.name,
      t.track.artists.map((a) => a.name).join(' / '),
      t.track.album.name,
      t.year ?? '',
      t.track.likedAt?.slice(0, 10) ?? '',
      t.families.join(' / '),
      t.genres.join(' / '),
      t.moods.join(' / '),
      t.features?.energy ?? '',
      t.features?.valence ?? '',
      t.features?.danceability ?? '',
      t.features ? Math.round(t.features.tempo) : '',
    ]);
    download('sillon-bibliotheque.csv', new Blob([[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }));
  };

  return (
    <div className="settings">
      <AppearancePanel />

      <section className="panel">
        <h3>Ta bibliothèque</h3>
        <p className="muted small">
          {store.library
            ? `Lue le ${new Date(store.library.syncedAt).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}. Actualise-la après avoir changé des choses dans Spotify.`
            : 'Pas encore chargée.'}
        </p>
        <button className="primary" onClick={store.sync} disabled={store.task?.kind === 'sync'}>
          {store.task?.kind === 'sync' ? 'Lecture en cours…' : 'Actualiser la bibliothèque'}
        </button>
      </section>

      <section className="panel">
        <h3>Des genres plus précis (optionnel)</h3>
        <p className="muted small">
          Spotify ne donne plus les genres. Sillon les cherche dans MusicBrainz, un artiste par seconde. Avec une clé Last.fm gratuite, c’est
          environ quatre fois plus rapide, et les genres sont plus variés.{' '}
          <a href="https://www.last.fm/api/account/create" target="_blank" rel="noreferrer">
            Créer une clé Last.fm
          </a>
        </p>
        <div className="row">
          <input value={key} onChange={(e) => setKey(e.target.value.trim())} placeholder="Clé API Last.fm (32 caractères)" spellCheck={false} />
          <button className="primary" onClick={() => store.updateSettings({ lastfmKey: key })} disabled={key === store.settings.lastfmKey}>
            Enregistrer
          </button>
        </div>
        <p className="muted small">Dès qu’une clé est enregistrée, Sillon cherche à nouveau les artistes restés sans genre.</p>
        {store.server?.lastfm && !store.settings.lastfmKey && <p className="success small">Le serveur fournit déjà une clé Last.fm (LASTFM_API_KEY).</p>}
      </section>

      <section className="panel">
        <h3>Création de playlists</h3>
        <label className="field">
          <span>Préfixe ajouté au nom (optionnel)</span>
          <input value={store.settings.playlistPrefix} onChange={(e) => store.updateSettings({ playlistPrefix: e.target.value })} placeholder="ex. « ◎ » ou « Sillon – »" />
        </label>
        <label className="check">
          <input type="checkbox" checked={store.settings.publicByDefault} onChange={(e) => store.updateSettings({ publicByDefault: e.target.checked })} />
          Créer les playlists en public par défaut
        </label>
        <label className="check">
          <input type="checkbox" checked={!!store.settings.autoCover} onChange={(e) => store.updateSettings({ autoCover: e.target.checked })} />
          Dessiner une pochette pour chaque playlist créée
        </label>
        {store.settings.autoCover && !store.canSetCover && (
          <p className="warn small">
            Il manque l’autorisation d’envoyer des images :{' '}
            <button className="ghost small" onClick={reconnect}>
              reconnecter Spotify
            </button>
          </p>
        )}
        {!store.server && (
        <label className="field">
          <span>Renouveler tout seul les playlists créées par Sillon, à l’ouverture</span>
          <select value={store.settings.autoRefreshDays} onChange={(e) => store.updateSettings({ autoRefreshDays: Number(e.target.value) })}>
            <option value={0}>Jamais (manuellement)</option>
            <option value={1}>Si elles ont plus d’un jour</option>
            <option value={7}>Si elles ont plus d’une semaine</option>
            <option value={30}>Si elles ont plus d’un mois</option>
          </select>
        </label>
        )}
      </section>

      {store.server && (
        <section className="panel">
          <h3>Serveur</h3>
          <p className="muted small">
            Sillon {store.server.version} auto-hébergé sur {new URL(store.server.baseUrl).host} · fuseau {store.server.timezone}. Tes données
            sont sur le serveur et synchronisées entre tous tes appareils ; les tâches planifiées sont dans l’onglet Automatisations, en haut de cette page.
          </p>
          <label className="check">
            <input type="checkbox" checked={!!store.settings.shareOnServer} onChange={(e) => store.updateSettings({ shareOnServer: e.target.checked })} />
            Partager ma carte de goûts avec les autres comptes de ce serveur (Stats › Amis)
          </label>
        </section>
      )}

      {store.server && (
        <section className="panel">
          <h3>Notifications</h3>
          <PushToggle />
          <p className="muted small">
            Le choix de ce qui est envoyé, ntfy et Discord sont dans <a href="#/reglages/automatisations">Automatisations</a>.
          </p>
        </section>
      )}

      <InvitePanel />

      {!store.server && (
      <section className="panel">
        <h3>Enregistrement continu des écoutes (optionnel)</h3>
        <p className="muted small">
          Spotify ne donne que tes 50 dernières écoutes. Un petit worker Cloudflare (gratuit) peut les relever toutes les 30 minutes
          pour que ton historique reste complet même quand Sillon est fermé. Mode d’emploi : dossier <code>worker/</code> du dépôt.
        </p>
        <label className="field">
          <span>URL du worker</span>
          <input value={workerUrl} onChange={(e) => setWorkerUrl(e.target.value.trim())} placeholder="https://sillon-history.ton-compte.workers.dev" spellCheck={false} />
        </label>
        <label className="field">
          <span>Clé d’accès (API_KEY définie sur le worker)</span>
          <input type="password" value={workerKey} onChange={(e) => setWorkerKey(e.target.value.trim())} spellCheck={false} autoComplete="off" />
        </label>
        <div className="row wrap">
          <button className="primary" disabled={workerUrl === store.settings.workerUrl && workerKey === store.settings.workerKey} onClick={() => store.updateSettings({ workerUrl, workerKey })}>
            Enregistrer
          </button>
          <AsyncButton className="ghost" disabled={!store.settings.workerUrl} onClick={() => store.pullWorker()}>
            Récupérer les écoutes maintenant
          </AsyncButton>
        </div>
        {store.workerError && (
          <p className="error-text small">
            Le worker n’enregistre plus tes écoutes : {store.workerError}. Si sa connexion Spotify a expiré (tous les six mois), rouvre{' '}
            <code>{store.settings.workerUrl.replace(/\/$/, '')}/login?key=TA_CLE</code>.
          </p>
        )}
      </section>
      )}

      <section className="panel">
        <h3>Historique d’écoute</h3>
        <p className="muted small">
          {store.history?.ts.length
            ? `${store.history.ts.length.toLocaleString('fr-FR')} écoutes, du ${new Date(store.history.ts[0]).toLocaleDateString('fr-FR')} au ${new Date(store.history.ts[store.history.ts.length - 1]).toLocaleDateString('fr-FR')}. Fichiers importés : ${store.history.importedFiles.length}.`
            : 'Aucun historique importé (Stats › Écoutes).'}
        </p>
        {!!store.history?.ts.length &&
          (confirmHistory ? (
            <div className="row">
              <button className="danger" onClick={() => store.clearHistory().then(() => setConfirmHistory(false))}>
                Confirmer : effacer l’historique
              </button>
              <button className="ghost" onClick={() => setConfirmHistory(false)}>
                Annuler
              </button>
            </div>
          ) : (
            <button className="ghost" onClick={() => setConfirmHistory(true)}>
              Effacer l’historique…
            </button>
          ))}
      </section>

      <section className="panel">
        <h3>Données</h3>
        <p className="muted small">{store.server ? 'Tout est stocké sur ton serveur (SQLite, volume /data).' : 'Tout est stocké localement dans ce navigateur (IndexedDB).'}</p>
        <div className="row wrap">
          <button className="ghost" onClick={exportCsv} disabled={!store.index}>
            Exporter ma bibliothèque (CSV)
          </button>
          {store.server ? null : confirmReset ? (
            <>
              <button className="danger" onClick={() => store.resetAll().then(() => setConfirmReset(false))}>
                Confirmer : tout effacer
              </button>
              <button className="ghost" onClick={() => setConfirmReset(false)}>
                Annuler
              </button>
            </>
          ) : (
            <button className="ghost" onClick={() => setConfirmReset(true)}>
              Effacer les données de ce navigateur…
            </button>
          )}
          <button className="ghost" onClick={store.logout}>
            Se déconnecter
          </button>
        </div>
      </section>

      <FullExportPanel />

      <section className="panel">
        <h3>Connexion Spotify</h3>
        <p className="muted small">
          Spotify limite chaque connexion à six mois.{' '}
          {store.session.expired
            ? 'La tienne a expiré.'
            : store.session.daysLeft !== undefined
              ? `La tienne est valable encore ${Math.max(0, store.session.daysLeft)} jour(s).`
              : 'La date de la tienne n’est pas connue (connexion antérieure à cette version) : te reconnecter la remet à zéro.'}
        </p>
        <button className="ghost" onClick={reconnect}>
          Reconnecter Spotify
        </button>
      </section>

      <section className="panel">
        <h3>À propos des données</h3>
        <ul className="small muted about">
          <li>Spotify : titres likés, playlists possédées/collaboratives, tops 3 périodes, 50 dernières écoutes, artistes suivis.</li>
          <li>Son des titres (énergie, tempo, tonalité…) : ReccoBeats, un service gratuit, qui ne connaît pas tous les titres.</li>
          <li>Genres : tags Last.fm ou MusicBrainz, regroupés en familles.</li>
          <li>Les playlists créées par d’autres se lisent à la demande (Découvrir › Playlists des autres), sauf celles de Spotify. Elles ne comptent pas dans tes stats.</li>
          <li>Recommandations : artistes similaires et extraits 30 s via l’API publique de Deezer, puis recherche du titre sur Spotify.</li>
          <li>Historique : tes exports Spotify (restent dans le navigateur), les 50 dernières écoutes à chaque actualisation, et le worker optionnel.</li>
        </ul>
      </section>
    </div>
  );
}

/** Thème et couleur : propres à cet appareil. */
function AppearancePanel() {
  const [theme, setTheme] = useState(loadTheme);
  const change = (patch: Partial<Theme>) => {
    const next = { ...theme, ...patch };
    saveTheme(next);
    setTheme(next);
  };
  return (
    <section className="panel">
      <h3>Apparence</h3>
      <div className="segmented" role="group" aria-label="Thème">
        {THEME_MODES.map((m) => (
          <button key={m.id} aria-pressed={theme.mode === m.id} className={theme.mode === m.id ? 'on' : ''} onClick={() => change({ mode: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="swatches" role="group" aria-label="Couleur">
        {ACCENTS.map((a) => (
          <button key={a.id} data-accent={a.id} aria-pressed={theme.accent === a.id} aria-label={a.label} title={a.label} className={theme.accent === a.id ? 'swatch on' : 'swatch'} onClick={() => change({ accent: a.id })} />
        ))}
      </div>
    </section>
  );
}

/** Toutes les données du compte dans un fichier, et son import : sauvegarde, changement d'appareil, passage au serveur. */
function FullExportPanel() {
  const store = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [other, setOther] = useState<{ text: string; user: string } | null>(null);

  const restore = async (text: string, force = false) => {
    setBusy(true);
    setResult(null);
    setOther(null);
    try {
      const r = await store.restoreFull(text, force);
      if ('otherUser' in r) setOther({ text, user: r.otherUser });
      else setResult(`Restauré : ${r.restored}.`);
    } catch (e) {
      store.report(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <section className="panel">
      <h3>Export complet</h3>
      <p className="muted small">
        Bibliothèque, historique, recettes, sauvegardes et réglages (clés comprises : garde ce fichier pour toi). Un export du navigateur s’importe sur un
        serveur Sillon, et inversement. À la restauration, l’export fait foi, mais les écoutes, sauvegardes et playlists Sillon ajoutées depuis sont gardées.
        {store.server && ' L’état actuel est d’abord copié dans /data/exports.'} Rien n’est modifié sur Spotify.
      </p>
      <div className="row wrap">
        {store.server ? (
          <a className="button ghost" href="/api/export">
            Télécharger un export complet
          </a>
        ) : (
          <AsyncButton className="ghost" onClick={async () => download(`sillon-export-${new Date().toISOString().slice(0, 10)}.json`, new Blob([await store.exportFull()], { type: 'application/json' }))}>
            Télécharger un export complet
          </AsyncButton>
        )}
        <button className="ghost" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'Restauration…' : 'Restaurer un export…'}
        </button>
        <input ref={input} type="file" accept=".json,application/json" hidden onChange={async (e) => e.target.files?.[0] && restore(await e.target.files[0].text())} />
      </div>
      {other && (
        <div className="row wrap">
          <span className="warn small">Cet export vient d’un autre compte Spotify (« {other.user} »).</span>
          <button className="danger small" onClick={() => restore(other.text, true)}>
            Restaurer quand même
          </button>
          <button className="ghost small" onClick={() => setOther(null)}>
            Annuler
          </button>
        </div>
      )}
      {result && <p className="success small">{result}</p>}
    </section>
  );
}
