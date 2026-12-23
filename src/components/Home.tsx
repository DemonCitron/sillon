import { useMemo } from 'react';
import { normalizeName } from '../lib/enrich';
import { defaultRule } from '../lib/generator';
import { rankedUris } from '../lib/historyStats';
import { useHistoryQuery } from '../lib/background';
import { dailyPicks } from '../lib/home';
import { computeStats } from '../lib/stats';
import { inPlaylistsNotLiked, likedOrphans } from '../lib/tools';
import type { Rule } from '../lib/types';
import { useStore } from '../store';
import { AsyncButton, Loading, stripEmoji } from './ui';
import { useSuggestions } from './useSuggestions';
import { CoverArt, Disc } from './visuals';

export type Go = (path: string) => void;

/** L'accueil : une chose à retenir, des playlists prêtes, et ce qui mérite un coup d'œil. */
export default function Home({ go, onOpenRule, onOpenIdea }: { go: Go; onOpenRule: (r: Rule) => void; onOpenIdea: (id: string) => void }) {
  const store = useStore();
  const { history } = store;
  const library = store.library!;
  const index = store.index!;
  const week = useHistoryQuery('week', history, []);
  const suggestions = useSuggestions();
  const picks = useMemo(() => dailyPicks(suggestions ?? []), [suggestions]);
  const forgotten = useHistoryQuery('forgotten', history, [new Date().setHours(0, 0, 0, 0)]);
  // Un artiste différent chaque jour, parmi ceux qu'on a dans sa bibliothèque : sa fiche propose quoi réécouter.
  const missed = useMemo(() => {
    const ids = new Map(Object.values(library.artists).map((a) => [normalizeName(a.name), a.id]));
    const known = (forgotten ?? []).flatMap((f) => (ids.has(normalizeName(f.name)) ? [{ ...f, id: ids.get(normalizeName(f.name))! }] : []));
    return known[Math.floor(Date.now() / 86_400_000) % (known.length || 1)];
  }, [forgotten, library]);
  const todo = useMemo(() => {
    const orphans = likedOrphans(index).length;
    const notLiked = inPlaylistsNotLiked(index).length;
    const duplicates = computeStats(library, index).duplicates.length;
    return [
      { n: orphans, title: `${orphans.toLocaleString('fr-FR')} titre${orphans > 1 ? 's' : ''} à ranger`, text: 'likés, mais dans aucune playlist', to: '/playlists/ranger/a-ranger' },
      { n: 1, title: 'Les sorties de tes artistes', text: 'albums et singles des dernières semaines', to: '/decouvrir/sorties' },
      { n: notLiked, title: `${notLiked.toLocaleString('fr-FR')} titre${notLiked > 1 ? 's' : ''} sans like`, text: 'dans tes playlists, mais pas dans tes likés', to: '/playlists/ranger/pas-likes' },
      { n: duplicates, title: `${duplicates.toLocaleString('fr-FR')} doublon${duplicates > 1 ? 's' : ''} probable${duplicates > 1 ? 's' : ''}`, text: 'le même morceau liké plusieurs fois', to: '/stats/bibliotheque' },
    ].filter((t) => t.n > 0).slice(0, 4);
  }, [library, index]);

  const moment = week?.moment;
  const momentUris = useMemo(() => (history && moment ? rankedUris(history, moment.tracks) : []), [history, moment]);
  const top = [...index.artistCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  return (
    <div className="home">
      <section className="home-hero">
        <div>
          {history?.ts.length && !week ? (
            <Loading label="Lecture de tes écoutes" />
          ) : moment ? (
            <>
              <h1>Le {moment.label}, c’est ton moment.</h1>
              <p>
                {moment.ratio >= 1.5
                  ? `Tu y écoutes ${moment.ratio.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} fois plus de musique que sur un créneau moyen de ta semaine.`
                  : 'C’est là que tu écoutes le plus de musique en ce moment.'}
              </p>
              {momentUris.length >= 10 && (
                <AsyncButton
                  className="primary"
                  onClick={async () => {
                    const name = `Mon ${moment.label}`;
                    const { count, undo } = await store.createSimplePlaylist(name, `Ce que j’écoute le plus le ${moment.label} — Sillon`, momentUris);
                    store.say(`« ${name} » créée sur Spotify (${count} titres).`, undo);
                  }}
                >
                  Créer ma playlist du {moment.label}
                </AsyncButton>
              )}
            </>
          ) : (
            <>
              <h1>{top ? `${library.tracks ? Object.keys(library.tracks).length.toLocaleString('fr-FR') : 0} titres, et surtout ${store.artistName(top[0])}.` : 'Ta bibliothèque est prête.'}</h1>
              <p>Importe ton historique Spotify pour graver le disque : il montre quand tu écoutes, heure par heure.</p>
              <span className="row wrap">
                <button className="primary" onClick={() => go('/creer/simple')}>
                  Créer une playlist
                </button>
                <button className="ghost" onClick={() => go('/stats/ecoutes')}>
                  Importer mon historique
                </button>
              </span>
            </>
          )}
        </div>
        <Disc heatmap={week?.heatmap} title="Ta semaine" subtitle={week ? 'touche un sillon' : 'à graver'} />
      </section>

      {!suggestions && <Loading label="Recherche d’idées de playlists" />}
      {picks.length > 0 && (
        <section>
          <div className="section-head">
            <h2>Prêtes à écouter</h2>
            <button className="link" onClick={() => go('/creer/idees')}>
              Toutes les idées
            </button>
          </div>
          <div className="tiles">
            {picks.map((s) => (
              <button key={s.id} className="tile" onClick={() => onOpenIdea(s.id)}>
                <CoverArt title={stripEmoji(s.title)} />
                <strong>{stripEmoji(s.title)}</strong>
                <span>{s.kind === 'ambiance' ? `${s.size} titres qui vont ensemble` : s.subtitle}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>À voir</h2>
        </div>
        <div className="todos">
          {missed && (
            <button className="todo" onClick={() => go(`/artiste/${missed.id}`)}>
              <strong>{missed.name}, ça fait longtemps</strong>
              <span>
                {missed.streams} écoutes, mais plus rien depuis {missed.months} mois
              </span>
            </button>
          )}
          {todo.map((t) => (
            <button key={t.to} className="todo" onClick={() => go(t.to)}>
              <strong>{t.title}</strong>
              <span>{t.text}</span>
            </button>
          ))}
          {top && (
            <button className="todo" onClick={() => onOpenRule({ ...defaultRule(), artistsInclude: [top[0]], sort: 'affinity', maxTracks: 100 })}>
              <strong>Le meilleur de {store.artistName(top[0])}</strong>
              <span>ton artiste le plus présent, {top[1]} titres</span>
            </button>
          )}
        </div>
      </section>

      <p className="muted small home-foot">
        Bibliothèque lue le {new Date(library.syncedAt).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}.{' '}
        <button className="link" onClick={store.sync} disabled={store.task?.kind === 'sync'}>
          Actualiser
        </button>
      </p>
    </div>
  );
}
