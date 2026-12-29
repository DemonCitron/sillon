import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import FirstRun from './components/FirstRun';
import Home from './components/Home';
import Icon, { type IconName } from './components/icons';
import PlayerBar from './components/PlayerBar';
import TaskBar from './components/TaskBar';
import Toast from './components/Toast';
import { Loading, SubTabs } from './components/ui';
import Welcome from './components/Welcome';
import { handleCallback, isLoggedIn, login } from './lib/auth';
import type { DemoData } from './lib/demo';
import { serverLogin, type ServerConfig } from './lib/remote';
import { EXPIRY_WARNING_DAYS } from './lib/scopes';
import { setApiHandler } from './lib/spotify';
import { canTransition, rememberCover, transition } from './lib/transition';
import type { Rule, SavedPlaylist } from './lib/types';
import { NavContext } from './nav';
import { StoreProvider, useStore } from './store';

// Chaque écran n'est chargé qu'à sa première ouverture : l'accueil arrive plus vite.
const ArtistPage = lazy(() => import('./components/ArtistPage'));
const AutomationsPage = lazy(() => import('./components/Automations'));
const Builder = lazy(() => import('./components/Builder'));
const Create = lazy(() => import('./components/Create'));
const Dashboard = lazy(() => import('./components/Dashboard'));
const Discover = lazy(() => import('./components/Discover'));
const Friends = lazy(() => import('./components/Friends'));
const History = lazy(() => import('./components/History'));
const MyPlaylists = lazy(() => import('./components/MyPlaylists'));
const SearchPalette = lazy(() => import('./components/SearchPalette'));
const SettingsPage = lazy(() => import('./components/SettingsPage'));
const SimilarPage = lazy(() => import('./components/SimilarPage'));
const TasteMap = lazy(() => import('./components/TasteMap'));
const Tidy = lazy(() => import('./components/Tidy'));

type Tab = 'home' | 'create' | 'mine' | 'discover' | 'stats' | 'settings' | 'artist' | 'similar';

interface Sub {
  id: string;
  /** Vide pour l'écran par défaut : l'adresse reste courte. */
  slug: string;
  label: string;
  serverOnly?: boolean;
}
interface NavItem {
  id: Tab;
  slug: string;
  label: string;
  /** Présent dans le menu principal. */
  icon?: IconName;
  subs?: Sub[];
  noTabs?: boolean;
}

// L'écran est reflété dans l'URL (#/creer/sur-mesure) : rechargement et bouton Retour.
const NAV: NavItem[] = [
  { id: 'home', slug: 'accueil', label: 'Accueil', icon: 'home' },
  {
    id: 'create',
    slug: 'creer',
    label: 'Créer',
    icon: 'create',
    // Une seule page : les deux premières adresses y mènent, la troisième ouvre tous les réglages.
    noTabs: true,
    subs: [
      { id: 'simple', slug: '', label: 'Créer' },
      { id: 'ideas', slug: 'idees', label: 'Idées' },
      { id: 'custom', slug: 'sur-mesure', label: 'Sur mesure' },
    ],
  },
  {
    id: 'mine',
    slug: 'playlists',
    label: 'Playlists',
    icon: 'mine',
    subs: [
      { id: 'list', slug: '', label: 'Mes playlists' },
      { id: 'tidy', slug: 'ranger', label: 'Ranger' },
    ],
  },
  {
    id: 'discover',
    slug: 'decouvrir',
    label: 'Découvrir',
    icon: 'discover',
    subs: [
      { id: 'reco', slug: '', label: 'Pour toi' },
      { id: 'radar', slug: 'sorties', label: 'Sorties' },
      { id: 'dig', slug: 'a-creuser', label: 'À creuser' },
      { id: 'others', slug: 'autres', label: 'Playlists des autres' },
    ],
  },
  {
    id: 'stats',
    slug: 'stats',
    label: 'Stats',
    icon: 'stats',
    subs: [
      { id: 'history', slug: 'ecoutes', label: 'Écoutes' },
      { id: 'library', slug: 'bibliotheque', label: 'Bibliothèque' },
      { id: 'map', slug: 'carte', label: 'Carte' },
      { id: 'friends', slug: 'amis', label: 'Amis' },
    ],
  },
  {
    id: 'settings',
    slug: 'reglages',
    label: 'Réglages',
    subs: [
      { id: 'prefs', slug: '', label: 'Général' },
      { id: 'auto', slug: 'automatisations', label: 'Automatisations', serverOnly: true },
    ],
  },
];

interface Route {
  tab: Tab;
  sub?: string;
  /** Artiste ou titre affiché, ou vue de « Ranger ». */
  param?: string;
  /** Artiste d'un titre absent de la bibliothèque (« Plus comme ça »). */
  extra?: string;
}

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function parseHash(): Route {
  const [, tabSlug, second, third] = location.hash.split('/');
  if (tabSlug === 'artiste' && second) return { tab: 'artist', param: second };
  if (tabSlug === 'comme' && second) return { tab: 'similar', param: second, extra: third && safeDecode(third) };
  // Ancienne adresse, encore dans les favoris de certains.
  if (tabSlug === 'ranger') return { tab: 'mine', sub: 'tidy', param: second };
  const nav = NAV.find((n) => n.slug === tabSlug) ?? NAV[0];
  return { tab: nav.id, sub: (nav.subs?.find((s) => s.slug === second) ?? nav.subs?.[0])?.id, param: third };
}

/** Le retour en haut attend le changement d'écran : sinon la page saute avant de s'effacer. */
let toTop = false;

function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () =>
      transition(() => {
        setRoute(parseHash());
        if (toTop) window.scrollTo(0, 0);
        toTop = false;
      });
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

const goTo = (path: string) => {
  if (location.hash === `#${path}`) return window.scrollTo(0, 0);
  toTop = true;
  location.hash = path;
};
const pathOf = (nav: NavItem, sub?: Sub) => `/${nav.slug}${sub?.slug ? `/${sub.slug}` : ''}`;

const K_DEMO = 'sillon.demo';

export default function App({ server }: { server: ServerConfig | null }) {
  const [loggedIn, setLoggedIn] = useState(() => (server ? !!server.user : isLoggedIn()));
  const [authError, setAuthError] = useState<string | null>(() => new URLSearchParams(location.search).get('authError'));
  const [invite] = useState(() => new URLSearchParams(location.search).get('invite'));
  // Démo demandée par le bouton, par un lien « ?demo », ou déjà en cours avant un rechargement.
  const [demoWanted, setDemoWanted] = useState(() => new URLSearchParams(location.search).has('demo') || !!sessionStorage.getItem(K_DEMO));
  const [demo, setDemo] = useState<DemoData | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    if (location.search && !location.pathname.endsWith('/callback')) history.replaceState(null, '', location.pathname + location.hash);
    // Mode serveur : c'est le serveur qui reçoit le retour OAuth.
    // StrictMode monte deux fois en dev : un code OAuth ne s'échange qu'une fois.
    if (server || handled.current) return;
    handled.current = true;
    handleCallback()
      .then((ok) => ok && setLoggedIn(true))
      .catch((e: Error) => setAuthError(e.message));
  }, []);

  useEffect(() => {
    if (!demoWanted) return;
    let gone = false;
    sessionStorage.setItem(K_DEMO, '1');
    import('./lib/demo')
      .then(({ buildDemo }) => {
        if (gone) return;
        const data = buildDemo();
        setApiHandler(data.api);
        setDemo(data);
      })
      .catch(() => {
        sessionStorage.removeItem(K_DEMO);
        setDemoWanted(false);
        setAuthError('La démo n’a pas pu se charger. Vérifie ta connexion, puis réessaie.');
      });
    return () => {
      gone = true;
    };
  }, [demoWanted]);

  const leaveDemo = () => {
    sessionStorage.removeItem(K_DEMO);
    setApiHandler(null);
    setDemo(null);
    setDemoWanted(false);
    goTo('/accueil');
  };

  if (demoWanted) {
    if (!demo) return <Loading />;
    return (
      <StoreProvider key="demo" demo={demo} onLogout={leaveDemo}>
        <Shell />
      </StoreProvider>
    );
  }
  if (!loggedIn) return <Welcome error={authError} server={server} invite={invite} onDemo={() => setDemoWanted(true)} />;
  return (
    <StoreProvider server={server} onLogout={() => setLoggedIn(false)}>
      <Shell />
    </StoreProvider>
  );
}

/** Un écran qui n'a pas pu se charger (hors ligne, nouvelle version publiée) ne doit pas vider toute la page. */
class ScreenGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="empty">
        <h2>Cet écran n’a pas pu s’afficher</h2>
        <p className="muted">Vérifie ta connexion, puis recharge la page. Tes données sont intactes.</p>
        <button className="primary" onClick={() => location.reload()}>
          Recharger
        </button>
      </div>
    );
  }
}

function Shell() {
  const store = useStore();
  const route = useRoute();
  // Le fondu entre écrans remplace l'animation d'entrée : les deux ensemble feraient trembler la page.
  useEffect(() => void document.documentElement.classList.toggle('vt', canTransition()), []);
  const [draft, setDraft] = useState<Rule | null>(null);
  const [idea, setIdea] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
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
    if (store.editRequest) goTo('/playlists');
  }, [store.editRequest?.nonce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching((s) => !s);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Changer d'écran abandonne une modification en cours. */
  const go = (path: string) => {
    setEditing(null);
    setEditingDiscovery(null);
    setIdea(null);
    goTo(path);
  };
  const openArtist = (id: string) => go(`/artiste/${id}`);
  const openInBuilder = (rule: Rule) => {
    go('/creer/sur-mesure');
    setDraft(rule);
  };
  const openIdea = (id: string) => {
    go('/creer/idees');
    setIdea(id);
  };
  const editPlaylist = (s: SavedPlaylist) => {
    if (s.discovery) {
      go('/decouvrir');
      setEditingDiscovery(s.spotifyId);
    } else {
      go('/creer/sur-mesure');
      setEditing(s);
    }
  };
  const closeEdit = () => go('/playlists');

  const daysLeft = store.session.daysLeft ?? Infinity;
  const expiresSoon = daysLeft <= EXPIRY_WARNING_DAYS;

  const nav = NAV.find((n) => n.id === route.tab);
  const subs = nav?.subs?.filter((s) => !s.serverOnly || store.server);
  const sub = subs?.find((s) => s.id === route.sub) ?? subs?.[0];
  const user = store.library?.user;

  const screen = () => {
    if (!store.ready) return <Loading />;
    if (route.tab === 'settings') return sub?.id === 'auto' ? <AutomationsPage /> : <SettingsPage />;
    if (!store.library || !store.index) return <FirstRun />;
    if (route.tab === 'similar') return <SimilarPage key={route.param} id={route.param!} artist={route.extra} />;
    switch (route.tab === 'artist' ? 'artist' : `${route.tab}/${sub?.id ?? ''}`) {
      case 'artist':
        return <ArtistPage id={route.param!} onOpenRule={openInBuilder} />;
      case 'create/simple':
      case 'create/ideas':
        return <Create idea={idea} toIdeas={sub!.id === 'ideas'} onMore={openInBuilder} />;
      case 'create/custom':
        return <Builder initialRule={draft} editing={editing ?? undefined} onCancelEdit={closeEdit} key={editing?.spotifyId ?? draft?.seed ?? 'new'} />;
      case 'mine/list':
        return <MyPlaylists onEdit={editPlaylist} onDuplicate={openInBuilder} />;
      case 'mine/tidy':
        return <Tidy param={route.param} onView={(v) => go(`/playlists/ranger/${v}`)} />;
      case 'discover/reco':
      case 'discover/others':
      case 'discover/radar':
      case 'discover/dig':
        return <Discover view={sub!.id as 'reco'} editingId={editingDiscovery} onCloseEdit={closeEdit} />;
      case 'stats/history':
        return <History onOpenRule={openInBuilder} onOpenArtist={openArtist} />;
      case 'stats/library':
        return <Dashboard onOpenRule={openInBuilder} onOpenArtist={openArtist} />;
      case 'stats/map':
        return <TasteMap onOpenRule={openInBuilder} onOpenArtist={openArtist} />;
      case 'stats/friends':
        return <Friends />;
      default:
        return <Home go={go} onOpenRule={openInBuilder} onOpenIdea={openIdea} />;
    }
  };
  const screenKey = route.tab === 'create' && sub?.id !== 'custom' ? 'create' : `${route.tab}/${sub?.id ?? route.param ?? ''}`;

  return (
    <NavContext.Provider value={go}>
    <div
      className="app"
      // Démo : ces titres n'existent pas, leurs liens Spotify mèneraient à une page d'erreur.
      onClickCapture={(e) => {
        rememberCover(e.target);
        if (store.demo && (e.target as Element).closest?.('a[href*="open.spotify.com"]')) {
          e.preventDefault();
          store.say('Dans la démo, la musique est inventée : il n’y a rien à ouvrir dans Spotify.');
        }
      }}
    >
      <header className="topbar">
        <a className="brand" href="#/accueil" onClick={() => go('/accueil')}>
          <span className="logo" aria-hidden />
          <span className="brand-name">Sillon</span>
        </a>
        <nav
          className="nav"
          aria-label="Menu principal"
          style={{ ['--nav-index' as string]: Math.max(0, NAV.filter((t) => t.icon).findIndex((t) => t.id === route.tab)) }}
        >
          {NAV.some((t) => t.icon && t.id === route.tab) && <span className="nav-marker" aria-hidden />}
          {NAV.filter((t) => t.icon).map((t) => (
            <button key={t.id} aria-current={route.tab === t.id ? 'page' : undefined} className={route.tab === t.id ? 'nav-item on' : 'nav-item'} onClick={() => go(pathOf(t))}>
              <Icon name={t.icon!} size={20} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        <span className="topbar-end">
          <button className="icon-button" onClick={() => setSearching(true)} aria-label="Rechercher" title="Rechercher (Ctrl+K)">
            <Icon name="search" />
          </button>
          <button className={route.tab === 'settings' ? 'avatar on' : 'avatar'} onClick={() => go('/reglages')} aria-label="Réglages" title="Réglages" aria-current={route.tab === 'settings' ? 'page' : undefined}>
            {user?.image ? <img src={user.image} alt="" /> : <Icon name="user" />}
          </button>
          <a className="dc-portal-link" href="https://demoncitron.com" target="_blank" rel="noopener noreferrer" title="Retour vers demoncitron.com" aria-label="Retour vers Démon Citron">
            <span className="dc-seal-mark" aria-hidden="true" />
            <span>Démon Citron</span>
          </a>
        </span>
      </header>

      {store.demo && (
        <div className="banner demo-banner">
          <span>Tu explores la démo : la musique est inventée, et rien n’est envoyé à Spotify.</span>
          <button className="primary small" onClick={store.logout}>
            Quitter la démo
          </button>
        </div>
      )}

      {store.library && <TaskBar />}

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

      {store.error && (
        <div className="banner error" role="alert">
          <span>{store.error}</span>
          <button className="ghost small" onClick={store.dismiss} aria-label="Fermer">
            ✕
          </button>
        </div>
      )}

      <main className="content">
        {/* Pendant la modification d'une playlist de découvertes, ses réglages prennent tout l'écran. */}
        {store.ready && nav && subs && subs.length > 1 && !nav.noTabs && !editingDiscovery && (store.library || route.tab === 'settings') && (
          <SubTabs tabs={subs} value={sub!.id} onChange={(id) => goTo(pathOf(nav, subs.find((s) => s.id === id)))} />
        )}
        {route.tab === 'create' && sub?.id === 'custom' && !editing && store.library && (
          <button className="link back" onClick={() => go('/creer')}>
            <Icon name="back" size={16} /> Revenir à la phrase
          </button>
        )}
        <ScreenGuard key={screenKey}>
          <Suspense fallback={<Loading />}>
            <div className="screen">{screen()}</div>
          </Suspense>
        </ScreenGuard>
      </main>

      <PlayerBar />
      <Toast />
      {searching && (
        <ScreenGuard>
          <Suspense fallback={null}>
            <SearchPalette go={go} onOpenRule={openInBuilder} onClose={() => setSearching(false)} />
          </Suspense>
        </ScreenGuard>
      )}
    </div>
    </NavContext.Provider>
  );
}
