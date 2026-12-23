import { useState } from 'react';
import { builtInClientId, getClientId, getRedirectUri, login, setClientId } from '../lib/auth';
import { serverLogin, type ServerConfig } from '../lib/remote';
import { Disc } from './visuals';

interface Props {
  error: string | null;
  server: ServerConfig | null;
  onDemo: () => void;
}

/** Une seule chose à faire : se connecter. Tout le reste est replié. */
export default function Welcome({ error, server, onDemo }: Props) {
  const [ownApp, setOwnApp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const ready = !!server || !!getClientId();

  const connect = async () => {
    if (server) return serverLogin();
    if (!ready) return setOwnApp(true);
    setLocalError(null);
    setBusy(true);
    try {
      await login();
    } catch (e) {
      setBusy(false);
      setLocalError(e instanceof Error ? e.message : String(e));
    }
  };
  const shown = localError ?? error;
  const notInvited = !!server && !!error?.includes('pas encore autorisé');

  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="brand big">
          <span className="logo" aria-hidden />
          Sillon
        </div>
        <Disc progress={1} label="Un disque, le sillon de ta semaine" />
        <h1>Ta musique, enfin rangée.</h1>
        <p className="lead">Des playlists prêtes à écouter, faites avec tes propres titres, et ce que tes écoutes racontent de toi.</p>

        {notInvited ? <NotInvited server={server!} /> : shown && <p className="error-text">{shown}</p>}

        <button className="primary wide big" onClick={connect} disabled={busy}>
          {busy ? 'Ouverture de Spotify…' : error ? 'Réessayer avec Spotify' : 'Se connecter avec Spotify'}
        </button>
        <button className="ghost wide" onClick={onDemo}>
          Voir la démo, sans compte
        </button>
        <p className="fine">
          {server ? `Tes données restent sur ce serveur (${new URL(server.baseUrl).host}).` : 'Tes données restent dans ce navigateur.'} Sillon ne modifie rien sur Spotify sans que tu le demandes.
          {ready && ' Spotify limite l’accès aux personnes invitées : si la connexion est refusée, demande un accès à la personne qui gère Sillon.'}
        </p>

        {!server && <OwnApp open={ownApp} onToggle={setOwnApp} />}
      </div>
    </div>
  );
}

function NotInvited({ server }: { server: ServerConfig }) {
  return (
    <div className="panel access-help">
      <p>
        <strong>Il te manque une invitation.</strong> Demande un accès à la personne qui gère Sillon, en lui donnant l’adresse e-mail de ton compte
        Spotify. Ensuite, reconnecte-toi.
      </p>
      {server.adminContact && <p>Contact : {server.adminContact}</p>}
      <details>
        <summary className="small">C’est moi qui gère ce serveur</summary>
        <p className="small">
          Sur le{' '}
          <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">
            tableau de bord Spotify
          </a>
          , ouvre ton app › Settings › User Management, puis ajoute le nom et l’e-mail du compte. Spotify accepte 5 personnes en plus de toi.
        </p>
      </details>
    </div>
  );
}

/** Réglage avancé : passer par une app Spotify à soi, plutôt que par celle du site. */
function OwnApp({ open, onToggle }: { open: boolean; onToggle: (open: boolean) => void }) {
  const [id, setId] = useState(() => (getClientId() === builtInClientId ? '' : getClientId()));
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!/^[0-9a-f]{32}$/i.test(id.trim())) return setError('Un Client ID fait 32 caractères, des chiffres et des lettres de a à f.');
    setError(null);
    setClientId(id);
    await login().catch((e: Error) => setError(e.message));
  };
  return (
    <details className="setup" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>Utiliser ma propre app Spotify</summary>
      {!builtInClientId && <p className="small">Ce site n’a pas encore d’app Spotify associée : il faut en créer une. C’est gratuit, une seule fois, et prend deux minutes.</p>}
      <ol>
        <li>
          Ouvre le{' '}
          <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">
            tableau de bord Spotify
          </a>{' '}
          et crée une app, avec l’option <em>Web API</em>. Il faut un compte Premium.
        </li>
        <li>
          Comme Redirect URI, colle exactement : <code>{getRedirectUri()}</code>
        </li>
        <li>
          Pour inviter des proches, ajoute leur e-mail dans <em>User Management</em> : 5 personnes en plus de toi.
        </li>
        <li>Copie le Client ID de l’app ici (jamais le Client Secret).</li>
      </ol>
      <label className="field">
        <span>Client ID</span>
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder="32 caractères, ex. 8f3c…" spellCheck={false} autoComplete="off" />
      </label>
      {error && <p className="error-text small">{error}</p>}
      <div className="row wrap">
        <button className="ghost" onClick={save} disabled={!id.trim()}>
          Me connecter avec mon app
        </button>
        {builtInClientId && getClientId() !== builtInClientId && (
          <button
            className="link"
            onClick={() => {
              setClientId('');
              setId('');
            }}
          >
            Revenir à l’app du site
          </button>
        )}
      </div>
    </details>
  );
}
