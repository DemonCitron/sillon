import { useEffect, useState, type FormEvent } from 'react';
import { builtInClientId, getClientId, getRedirectUri, login, setClientId } from '../lib/auth';
import { askAccess, inviteFrom, serverLogin, type ServerConfig } from '../lib/remote';
import { Disc } from './visuals';

interface Props {
  error: string | null;
  server: ServerConfig | null;
  /** Code d'invitation présent dans l'adresse (« ?invite=… »). */
  invite?: string | null;
  onDemo: () => void;
}

/** Une seule chose à faire : se connecter. Tout le reste est replié. */
export default function Welcome({ error, server, invite, onDemo }: Props) {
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
  const notInvited = !!server && (!!server.access || !!error?.includes('pas encore autorisé'));
  const invited = useInvite(server ? invite : null, !!server);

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

        {notInvited ? <NotInvited server={server!} /> : invited ? <Invited {...invited} /> : shown && <p className="error-text">{shown}</p>}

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
        <div className="welcome-footer">
          <a className="dc-portal-link" href="https://demoncitron.com" target="_blank" rel="noopener noreferrer" title="Retour vers demoncitron.com">
            <span className="dc-seal-mark" aria-hidden="true" />
            <span>Démon Citron</span>
          </a>
        </div>
      </div>
    </div>
  );
}

function NotInvited({ server }: { server: ServerConfig }) {
  return (
    <div className="panel access-help">
      <p>
        <strong>Il te manque une invitation.</strong>{' '}
        {server.access
          ? 'Spotify n’ouvre Sillon qu’aux personnes ajoutées une par une.'
          : 'Demande un accès à la personne qui gère Sillon, en lui donnant l’adresse e-mail de ton compte Spotify. Ensuite, reconnecte-toi.'}
      </p>
      {server.access && <AskForm asked={server.access === 'asked'} />}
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

const K_INVITE = 'sillon.invite';

/** L'invitation reste valable après un rechargement de la page : son adresse, elle, est nettoyée tout de suite. */
function useInvite(fromUrl: string | null | undefined, active: boolean) {
  const [state, setState] = useState<{ code: string; from: string; asked: boolean } | null>(null);
  useEffect(() => {
    if (!active) return;
    const saved = JSON.parse(localStorage.getItem(K_INVITE) ?? 'null') as { code: string; asked: boolean } | null;
    const code = fromUrl ?? saved?.code;
    if (!code) return;
    const asked = saved?.code === code && saved.asked;
    inviteFrom(code).then(
      ({ from }) => {
        localStorage.setItem(K_INVITE, JSON.stringify({ code, asked }));
        setState({ code, from, asked });
      },
      // Lien expiré : si la demande est partie, la suite est la même.
      () => (asked ? setState({ code, from: '', asked }) : localStorage.removeItem(K_INVITE)),
    );
  }, []);
  return state;
}

function Invited({ code, from, asked }: { code: string; from: string; asked: boolean }) {
  return (
    <div className="panel access-help">
      <p>
        <strong>{from ? `${from} t’invite sur Sillon.` : 'On t’invite sur Sillon.'}</strong>
      </p>
      <ol>
        <li>Laisse ici l’e-mail de ton compte Spotify.</li>
        <li>{from || 'La personne qui t’invite'} t’ajoute, puis te prévient.</li>
        <li>Reviens te connecter avec Spotify.</li>
      </ol>
      <AskForm asked={asked} invite={code} onSent={() => localStorage.setItem(K_INVITE, JSON.stringify({ code, asked: true }))} />
    </div>
  );
}

function AskForm({ asked, invite, onSent }: { asked: boolean; invite?: string; onSent?: () => void }) {
  const [sent, setSent] = useState(asked);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (sent) {
    return (
      <p className="success" role="status">
        Demande envoyée. Dès qu’on te prévient, reviens te connecter ici.
      </p>
    );
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await askAccess({ name, email, invite });
      onSent?.();
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="ask" onSubmit={submit}>
      <label className="field">
        <span>Ton prénom</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" maxLength={60} required />
      </label>
      <label className="field">
        <span>L’e-mail de ton compte Spotify</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} required />
      </label>
      {error && <p className="error-text small">{error}</p>}
      <button className="primary" disabled={busy}>
        {busy ? 'Envoi…' : 'Demander un accès'}
      </button>
      <p className="muted small">Ton adresse ne sert qu’à t’ajouter dans Spotify. Elle est effacée une fois que c’est fait.</p>
    </form>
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
