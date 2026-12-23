import { useDeferredValue, useMemo, useState } from 'react';
import { defaultRule } from '../lib/generator';
import { search, SEARCH_LABELS, searchIndex, type SearchItem } from '../lib/search';
import type { Rule } from '../lib/types';
import { useStore } from '../store';
import type { Go } from './Home';
import Icon from './icons';
import Overlay from './Overlay';

/** Pages et réglages accessibles par leur nom, ou par les mots qu'on leur associe. */
const PAGES: [string, string, string, boolean?][] = [
  ['/accueil', 'Accueil', 'début'],
  ['/creer/simple', 'Créer une playlist', 'nouvelle générer phrase'],
  ['/creer/idees', 'Idées de playlists', 'suggestions ambiances'],
  ['/creer/sur-mesure', 'Créer sur mesure', 'réglages avancés tempo énergie étapes ordre'],
  ['/playlists', 'Mes playlists', 'actualiser modifier supprimer pochette'],
  ['/playlists/ranger/a-ranger', 'Ranger mes titres likés', 'trier orphelins'],
  ['/playlists/ranger/pas-likes', 'Titres de mes playlists sans like', 'liker'],
  ['/playlists/ranger/sante', 'Doublons, fusion et tri de playlists', 'découper réordonner santé'],
  ['/playlists/ranger/artistes', 'Artistes à suivre', 'abonnement'],
  ['/playlists/ranger/sauvegardes', 'Sauvegardes', 'restaurer récupérer annuler'],
  ['/decouvrir', 'Découvrir de la musique', 'recommandations nouveautés'],
  ['/decouvrir/autres', 'Playlists des autres', 'lien ami'],
  ['/decouvrir/sorties', 'Sorties de tes artistes', 'radar nouveautés albums singles'],
  ['/decouvrir/a-creuser', 'Artistes et albums à creuser', ''],
  ['/stats/ecoutes', 'Tes écoutes', 'stats historique rétro importer last.fm heures'],
  ['/stats/bibliotheque', 'Ta bibliothèque en chiffres', 'stats genres décennies'],
  ['/stats/carte', 'Carte de tes goûts', 'constellation artistes'],
  ['/stats/amis', 'Amis', 'compatibilité blend comparer'],
  ['/reglages', 'Réglages', 'thème couleur sombre clair last.fm export déconnexion données'],
  ['/reglages/automatisations', 'Automatisations', 'planning notifications serveur', true],
];

export default function SearchPalette({ go, onOpenRule, onClose }: { go: Go; onOpenRule: (r: Rule) => void; onClose: () => void }) {
  const store = useStore();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const deferred = useDeferredValue(query);
  const entries = useMemo(
    () =>
      searchIndex(
        store.library,
        store.index,
        store.saved,
        PAGES.filter((p) => !p[3] || store.server).map(([id, label, words]): SearchItem => ({ kind: 'page', id, label, words, weight: 0 })),
      ),
    [store.library, store.index, store.saved, store.server],
  );
  const groups = useMemo(() => search(entries, deferred), [entries, deferred]);
  const flat = groups.flatMap((g) => g.items);

  const choose = (item: SearchItem | undefined) => {
    if (!item) return;
    onClose();
    if (item.kind === 'page') go(item.id);
    else if (item.kind === 'artist') go(`/artiste/${item.id}`);
    else if (item.kind === 'genre') onOpenRule({ ...defaultRule(), ...(item.id.startsWith('f:') ? { families: [item.id.slice(2)] } : { genres: [item.id.slice(2)] }) });
    else if (item.kind === 'playlist') {
      const p = store.library?.playlists.find((x) => x.id === item.id);
      // Celles des autres se lisent dans Spotify ; les tiennes s'ouvrent dans l'éditeur.
      if (p && !p.owned && !p.collaborative && store.demo) store.say('Dans la démo, cette playlist n’existe pas sur Spotify.');
      else if (p && !p.owned && !p.collaborative) window.open(`https://open.spotify.com/playlist/${item.id}`, '_blank', 'noopener');
      else store.openEditor(item.id);
    } else void store.playUris([`spotify:track:${item.id}`]);
  };

  let row = -1;
  return (
    <Overlay label="Rechercher dans Sillon" className="palette" onClose={onClose}>
      <div className="palette-input">
        <Icon name="search" />
        <input
          autoFocus
          value={query}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={flat.length ? `palette-${active}` : undefined}
          aria-label="Rechercher"
          placeholder="Artiste, genre, playlist, titre, réglage…"
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (flat.length) setActive((active + (e.key === 'ArrowDown' ? 1 : flat.length - 1)) % flat.length);
            } else if (e.key === 'Enter') choose(flat[active]);
          }}
        />
        <button className="icon-button" onClick={onClose} aria-label="Fermer la recherche">
          <Icon name="close" />
        </button>
      </div>
      <div className="palette-results" id="palette-results" role="listbox" aria-label="Résultats">
        {groups.map((g) => (
          <div key={g.kind} role="group" aria-label={SEARCH_LABELS[g.kind]}>
            <p className="palette-kind">{SEARCH_LABELS[g.kind]}</p>
            {g.items.map((item) => {
              const i = ++row;
              return (
                <div
                  key={item.id}
                  id={`palette-${i}`}
                  ref={i === active ? (el) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'palette-item on' : 'palette-item'}
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => choose(item)}
                >
                  <span>{item.label}</span>
                  <span className="muted small">{item.kind === 'track' ? `écouter · ${item.detail}` : item.detail}</span>
                </div>
              );
            })}
          </div>
        ))}
        {!flat.length && <p className="muted palette-none">Rien trouvé pour « {deferred} ».</p>}
      </div>
    </Overlay>
  );
}
