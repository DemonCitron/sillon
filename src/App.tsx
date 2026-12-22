import { useEffect, useRef, useState } from 'react';
import AutomationsPage from './components/Automations';
import Builder from './components/Builder';
import Dashboard from './components/Dashboard';
import Discover from './components/Discover';
import Friends from './components/Friends';
import History from './components/History';
import MyPlaylists from './components/MyPlaylists';
import PlayerBar from './components/PlayerBar';
import SettingsPage from './components/SettingsPage';
import Suggestions from './components/Suggestions';
import TaskBar from './components/TaskBar';
import Tidy from './components/Tidy';
import { SubTabs } from './components/ui';
import Welcome from './components/Welcome';
import { handleCallback, isLoggedIn, login } from './lib/auth';
import { serverLogin, type ServerConfig } from './lib/remote';
import { EXPIRY_WARNING_DAYS } from './lib/scopes';
import type { Rule, SavedPlaylist } from './lib/types';
import { StoreProvider, useStore } from './store';

type Tab = 'stats' | 'create' | 'mine' | 'discover' | 'tidy' | 'settings';

interface NavItem {
  id: Tab;
  slug: string;
  label: string;
  subs?: { id: string; slug: string; label: string; serverOnly?: boolean }[];
}

// L'onglet et le sous-onglet sont reflétés dans l'URL (#/creer/sur-mesure) : rechargement et bouton Retour.
const NAV: NavItem[] = [
  {
    id: 'stats',
    slug: 'stats',
    label: 'Stats',
    subs: [
      { id: 'library', slug: 'bibliotheque', label: 'Bibliothèque' },
      { id: 'history', slug: 'ecoutes', label: 'Écoutes' },
      { id: 'friends', slug: 'amis', label: 'Amis' },
    ],
  },
  {
    id: 'create',
    slug: 'creer',
    label: 'Créer',
    subs: [
      { id: 'ideas', slug: 'idees', label: 'Idées' },
      { id: 'custom', slug: 'sur-mesure', label: 'Sur mesure' },
    ],
  },
  { id: 'mine', slug: 'playlists', label: 'Mes playlists' },
  { id: 'discover', slug: 'decouvrir', label: 'Découvrir' },
  { id: 'tidy', slug: 'ranger', label: 'Ranger' },
  {
    id: 'settings',
    slug: 'reglages',
    label: 'Réglages',
    subs: [
      { id: 'prefs', slug: 'general', label: 'Général' },
      { id: 'auto', slug: 'automatisations', label: 'Automatisations', serverOnly: true },
    ],
  },
];

interface Route {
  tab: Tab;
  sub?: string;
}

function parseHash(): Route {
  const [, tabSlug, subSlug] = location.hash.split('/');
  const nav = NAV.find((n) => n.slug === tabSlug) ?? NAV[0];
  return { tab: nav.id, sub: (nav.subs?.find((s) => s.slug === subSlug) ?? nav.subs?.[0])?.id };
}

function useRoute(): [Route, (tab: Tab, sub?: string) => void] {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const go = (tab: Tab, sub?: string) => {
    const nav = NAV.find((n) => n.id === tab)!;
    const s = nav.subs?.find((x) => x.id === sub) ?? nav.subs?.[0];
    location.hash = `/${nav.slug}${s ? `/${s.slug}` : ''}`;
  };
  return [route, go];
}

export default function App({ server }: { server: ServerConfig | null }) {
  const [loggedIn, setLoggedIn] = useState(() => (server ? !!server.user : isLoggedIn()));
  const [authError, setAuthError] = useState<string | null>(() => new URLSearchParams(location.search).get('authError'));
  const handled = useRef(false);

  useEffect(() => {
    if (authError) history.replaceState(null, '', location.pathname);
    // Mode serveur : c'est le serveur qui reçoit le retour OAuth.
    // StrictMode monte deux fois en dev : un code OAuth ne s'échange qu'une fois.
    if (server || handled.current) return;
    handled.current = true;
    handleCallback()
      .then((ok) => ok && setLoggedIn(true))
      .catch((e: Error) => setAuthError(e.message));
  }, []);

  if (!loggedIn) return <Welcome error={authError} server={server} />;
  return (
    <StoreProvider server={server} onLogout={() => setLoggedIn(false)}>
      <Shell />
    </StoreProvider>
  );
}

function Shell() {
  const store = useStore();
  const [route, go] = useRoute();
  const [draft, setDraft] = useState<Rule | null>(null);
  // Playlist Sillon en cours de modification (recette dans le Créateur, découvertes dans Découvrir).
  const [editing, setEditing] = useState<SavedPlaylist | null>(null);
  const [editingDiscovery, setEditingDiscovery] = useState<string | null>(null);
  const autoSynced = useRef(false);

  // Premier lancement : on synchronise directement.
  useEffect(() => {
    if (store.ready && !store.library && !autoSynced.current) {
      autoSynced.current = true;
      void store.sync();
    }
  }, [store.ready, store.library]);

  useEffect(() => {
    if (store.editRequest) go('mine');
  }, [store.editRequest?.nonce]);

  const openInBuilder = (rule: Rule) => {
    setDraft(rule);
    setEditing(null);
    go('create', 'custom');
  };
  const editPlaylist = (s: SavedPlaylist) => {
    if (s.discovery) {
      setEditingDiscovery(s.spotifyId);
      go('discover');
    } else {
      setEditing(s);
      go('create', 'custom');
    }
  };
  const closeEdit = () => {
    setEditing(null);
    setEditingDiscovery(null);
    go('mine');
  };

  const daysLeft = store.session.daysLeft ?? Infinity;
  const expiresSoon = daysLeft <= EXPIRY_WARNING_DAYS;

  const nav = NAV.find((n) => n.id === route.tab)!;
  const subs = nav.subs?.filter((s) => !s.serverOnly || store.server);
  const subTabs = subs && subs.length > 1 && <SubTabs tabs={subs} value={route.sub ?? subs[0].id} onChange={(sub) => go(route.tab, sub)} />;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden />
          Sillon
        </div>
        <nav className="tabs" role="tablist">
          {NAV.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={route.tab === t.id}
              aria-label={t.id === 'settings' ? t.label : undefined}
              title={t.id === 'settings' ? t.label : undefined}
              className={`tab${route.tab === t.id ? ' active' : ''}${t.id === 'settings' ? ' gear' : ''}`}
              onClick={() => {
                // Changer d'onglet abandonne une modification en cours.
                if (t.id !== route.tab) {
                  setEditing(null);
                  setEditingDiscovery(null);
                }
                go(t.id);
              }}
            >
              {t.id === 'settings' ? '⚙' : t.label}
              {t.id === 'mine' && store.saved.length > 0 && <span className="count">{store.saved.length}</span>}
            </button>
          ))}
        </nav>
        {store.library && (
          <div className="user">
            {store.library.user.image && <img src={store.library.user.image} alt="" />}
            <span>{store.library.user.name}</span>
          </div>
        )}
      </header>

      <TaskBar />

      {(store.needsReauth || expiresSoon) && (
        <div className={store.session.expired ? 'banner error' : 'banner'} role="status">
          <span>
            {store.session.expired
              ? 'Ta connexion Spotify a expiré (Spotify la limite à six mois). Reconnecte-toi : tes données et tes playlists restent en place.'
              : store.needsReauth
                ? 'Sillon a de nouvelles fonctions (liker, suivre, lecteur) qui demandent une autorisation supplémentaire.'
                : `Ta connexion Spotify expire ${daysLeft <= 0 ? 'aujourd’hui' : daysLeft === 1 ? 'demain' : `dans ${daysLeft} jours`} (Spotify la limite à six mois). Reconnecte-toi maintenant pour éviter une coupure.`}
          </span>
          <button className="primary small" onClick={() => (store.server ? serverLogin() : login())}>
            Reconnecter Spotify
          </button>
        </div>
      )}

      {(store.error || store.notice) && (
        <div className={store.error ? 'banner error' : 'banner'} role="status">
          <span>{store.error ?? store.notice}</span>
          <button className="ghost small" onClick={store.dismiss} aria-label="Fermer">
            ✕
          </button>
        </div>
      )}

      <main className="content">
        {!store.ready ? (
          <p className="muted">Chargement…</p>
        ) : route.tab === 'settings' ? (
          <>
            {subTabs}
            {route.sub === 'auto' && store.server ? <AutomationsPage /> : <SettingsPage />}
          </>
        ) : !store.library || !store.index ? (
          <div className="empty">
            <h2>Aucune bibliothèque chargée</h2>
            <p className="muted">La synchronisation récupère tes titres likés, tes playlists, tes tops et tes écoutes récentes.</p>
            {!store.task && (
              <button className="primary" onClick={store.sync}>
                Synchroniser ma bibliothèque
              </button>
            )}
          </div>
        ) : (
          <>
            {subTabs}
            {route.tab === 'stats' && route.sub === 'library' && <Dashboard onOpenRule={openInBuilder} />}
            {route.tab === 'stats' && route.sub === 'history' && <History />}
            {route.tab === 'stats' && route.sub === 'friends' && <Friends />}
            {route.tab === 'create' && route.sub === 'ideas' && <Suggestions onCustomize={openInBuilder} />}
            {route.tab === 'create' && route.sub === 'custom' && (
              <Builder initialRule={draft} editing={editing ?? undefined} onCancelEdit={closeEdit} key={editing?.spotifyId ?? draft?.seed ?? 'new'} />
            )}
            {route.tab === 'mine' && <MyPlaylists onEdit={editPlaylist} onDuplicate={openInBuilder} />}
            {route.tab === 'discover' && <Discover editingId={editingDiscovery} onCloseEdit={closeEdit} />}
            {route.tab === 'tidy' && <Tidy />}
          </>
        )}
      </main>
      <PlayerBar />
    </div>
  );
}
