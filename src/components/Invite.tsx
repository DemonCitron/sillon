import { useEffect, useState } from 'react';
import { builtInClientId, getClientId } from '../lib/auth';
import { accessAdmin, closeRequest, createInvite, revokeInvite, type AccessAdmin } from '../lib/remote';
import { useStore } from '../store';
import { shareText } from './share';
import { AsyncButton } from './ui';

const Dashboard = () => (
  <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">
    tableau de bord Spotify
  </a>
);

/** Faire entrer un proche. Spotify impose d'ajouter son adresse à la main : tout le reste est préparé. */
export default function InvitePanel() {
  const store = useStore();
  // Sur un serveur, seule la personne qui le gère peut ajouter quelqu'un. Sans app Spotify (démo), il n'y a rien à ouvrir.
  if (store.server) return store.server.user?.admin ? <ServerInvite baseUrl={store.server.baseUrl} /> : null;
  return getClientId() ? <BrowserInvite /> : null;
}

function useSend() {
  const store = useStore();
  return async (text: string) => {
    if ((await shareText(text)) === 'copied') store.say('Message copié : colle-le dans ta messagerie.');
  };
}

function ServerInvite({ baseUrl }: { baseUrl: string }) {
  const store = useStore();
  const send = useSend();
  const [admin, setAdmin] = useState<AccessAdmin | null>(null);
  useEffect(() => {
    accessAdmin().then(setAdmin, store.report);
  }, []);
  if (!admin) return null;
  const invitation = (url: string) => `Je t’invite sur Sillon : ${url}\nLaisse-y l’e-mail de ton compte Spotify. Je t’ajoute, puis tu te connectes.`;

  return (
    <section className="panel">
      <h3>Inviter un ami</h3>
      <p className="muted small">
        Envoie-lui ton lien : il y laisse l’e-mail de son compte Spotify, et tu reçois une notification. Spotify accepte 5 personnes en plus de toi ({admin.accounts}{' '}
        {admin.accounts > 1 ? 'comptes connectés' : 'compte connecté'} sur ce serveur).
      </p>
      <div className="row wrap">
        <AsyncButton
          className="primary"
          onClick={async () => {
            const next = await createInvite();
            setAdmin(next);
            await send(invitation(next.invite!.url));
          }}
        >
          Envoyer une invitation
        </AsyncButton>
        {admin.invite && (
          <AsyncButton onClick={async () => setAdmin(await revokeInvite())}>Désactiver le lien</AsyncButton>
        )}
      </div>
      {admin.invite && (
        <p className="muted small">
          Lien valable jusqu’au {new Date(admin.invite.expiresAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} : <code className="invite-url">{admin.invite.url}</code>
        </p>
      )}
      {admin.requests.length > 0 && (
        <>
          <h4>
            {admin.requests.length > 1 ? `${admin.requests.length} demandes` : 'Une demande'} en attente
          </h4>
          <p className="small">
            Sur le <Dashboard />, ouvre ton app › Settings › User Management et ajoute le nom et l’e-mail. Ensuite, préviens la personne.
          </p>
          <ul className="requests">
            {admin.requests.map((r) => (
              <li key={r.id}>
                <span>
                  <strong>{r.name}</strong>
                  <span className="muted small">{r.email}</span>
                </span>
                <AsyncButton
                  onClick={async () => {
                    await navigator.clipboard.writeText(r.email);
                    store.say('Adresse copiée.');
                  }}
                >
                  Copier l’e-mail
                </AsyncButton>
                <AsyncButton onClick={() => send(`C’est bon, ton accès à Sillon est prêt. Connecte-toi ici : ${baseUrl}`)}>Prévenir</AsyncButton>
                <AsyncButton onClick={async () => setAdmin(await closeRequest(r.id))}>C’est fait</AsyncButton>
              </li>
            ))}
          </ul>
          <p className="muted small">« C’est fait » efface l’adresse de ton serveur.</p>
        </>
      )}
    </section>
  );
}

/** Sans serveur, personne ne peut recevoir la demande : on prépare le message. */
function BrowserInvite() {
  const send = useSend();
  const site = location.origin + import.meta.env.BASE_URL;
  const own = getClientId() !== builtInClientId;
  const text =
    `Essaie Sillon, pour ranger ta musique Spotify et en tirer des playlists : ${site}\n` +
    `Envoie-moi d’abord l’e-mail de ton compte Spotify, que je t’ajoute.` +
    (own ? `\nEnsuite, ouvre « Utiliser ma propre app Spotify » et colle ce Client ID : ${getClientId()}` : ' Ensuite, connecte-toi.');
  return (
    <section className="panel">
      <h3>Inviter un ami</h3>
      <p className="muted small">
        Si tu gères l’app Spotify utilisée ici : envoie ce message, puis ajoute l’e-mail reçu sur le <Dashboard /> (ton app › Settings › User Management).
        Spotify accepte 5 personnes en plus de toi.
      </p>
      <AsyncButton className="primary" onClick={() => send(text)}>
        Envoyer une invitation
      </AsyncButton>
    </section>
  );
}
