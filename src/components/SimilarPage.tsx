import { useEffect, useMemo, useState } from 'react';
import { findDiscoveries } from '../lib/discovery';
import { defaultRule } from '../lib/generator';
import type { Recommendation } from '../lib/recommend';
import { similarTracks } from '../lib/similar';
import type { Rule } from '../lib/types';
import { useStore } from '../store';
import Deck from './Deck';
import { JobProgress, useJob } from './job';
import PlaylistPreview from './PlaylistPreview';
import { AsyncButton, SubTabs } from './ui';
import { CoverArt } from './visuals';

/** « Plus comme ça » : une playlist à partir d'un seul titre, dans sa musique ou ailleurs. */
export default function SimilarPage({ id, artist }: { id: string; artist?: string }) {
  const store = useStore();
  const index = store.index!;
  const seed = index.byId.get(id);
  const [view, setView] = useState<'mine' | 'new'>(seed ? 'mine' : 'new');
  const [draw, setDraw] = useState(() => Math.floor(Math.random() * 1e9));
  const pool = useMemo(() => similarTracks(index, id).map((t) => t.track.id), [index, id]);
  const rule = useMemo<Rule>(() => ({ ...defaultRule(), sort: 'harmonic', maxTracks: 40, maxPerArtist: 4, pinned: [id], seed: draw }), [id, draw]);
  const from = seed?.track.artists[0]?.name ?? artist;
  const title = seed ? `Comme « ${seed.track.name} »` : `Dans l’esprit de ${from ?? 'ce titre'}`;

  return (
    <div className="similar">
      <header className="page-head">
        {seed?.track.album.image ? <img className="hero-cover" src={seed.track.album.image} alt={`Pochette de ${seed.track.album.name}`} /> : <span className="hero-cover"><CoverArt title={title} /></span>}
        <div>
          <h1>{title}</h1>
          <p className="muted">{seed ? `${from} · des titres qui ont le même son, le même genre ou la même époque` : 'Des artistes proches, que tu ne connais pas encore'}</p>
        </div>
      </header>
      {seed && (
        <SubTabs
          tabs={[
            { id: 'mine', label: 'Dans ma musique' },
            { id: 'new', label: 'À découvrir' },
          ]}
          value={view}
          onChange={setView}
          minor
        />
      )}
      {view === 'mine' && seed ? (
        pool.length < 8 ? (
          <p className="info">
            {seed.features ? 'Peu de titres de ta bibliothèque lui ressemblent. Essaie « À découvrir ».' : 'Sillon n’a pas encore analysé ce titre. Reviens dans quelques minutes, ou essaie « À découvrir ».'}
          </p>
        ) : (
          <PlaylistPreview rule={rule} pool={pool} defaultName={title.replace(/[«»]\s?|\s(?=»)/g, '').trim()} onReroll={() => setDraw(Math.floor(Math.random() * 1e9))} />
        )
      ) : (
        <Elsewhere artist={from} />
      )}
    </div>
  );
}

function Elsewhere({ artist }: { artist?: string }) {
  const store = useStore();
  const job = useJob();
  const [recos, setRecos] = useState<Recommendation[] | null>(null);
  const query = { source: 'artists' as const, artists: [artist ?? ''], unknownArtistsOnly: false };
  const run = () =>
    job.start(async (signal, onProgress) => {
      const ctx = { library: store.library!, history: store.history, index: store.index!, lastfmKey: store.settings.lastfmKey || undefined, onProgress, signal };
      setRecos(await findDiscoveries(query, ctx, 25));
    });
  useEffect(() => {
    if (!artist || store.demo) return;
    void run();
    return job.cancel;
  }, [artist]);

  if (store.demo) return <p className="info">Avec ton vrai compte, Sillon cherche ici des titres d’artistes proches que tu ne connais pas encore.</p>;
  if (!artist) return <p className="info">Sillon ne connaît pas l’artiste de ce titre : impossible de chercher autour.</p>;
  return (
    <section className="panel">
      <JobProgress job={job} />
      {recos && !recos.length && <p className="muted">Rien trouvé que tu ne connaisses déjà autour de {artist}.</p>}
      {recos && recos.length > 0 && (
        <>
          <Deck recos={recos} />
          <span className="row wrap center">
            <AsyncButton
              className="ghost"
              onClick={async () => {
                const name = `Autour de ${artist}`;
                const { count, undo } = await store.createSimplePlaylist(name, `Des titres proches de ${artist} — Sillon`, recos.map((r) => r.spotify.uri));
                store.say(`Playlist « ${name} » créée (${count} titres).`, undo);
              }}
            >
              Tout mettre dans une playlist ({recos.length})
            </AsyncButton>
          </span>
        </>
      )}
      {!recos && !job.running && (
        <button className="primary" onClick={() => void run()}>
          Chercher autour de {artist}
        </button>
      )}
    </section>
  );
}
