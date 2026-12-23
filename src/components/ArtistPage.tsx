import { useMemo } from 'react';
import { artistSheet } from '../lib/artist';
import { defaultRule } from '../lib/generator';
import type { EnrichedTrack } from '../lib/indexer';
import { familyLabel } from '../lib/social';
import { artistUrl } from '../lib/spotify';
import type { Rule } from '../lib/types';
import { useStore } from '../store';
import Icon from './icons';
import { AsyncButton, Columns, TrackList } from './ui';
import { CountUp } from './visuals';

/** Fiche d'un artiste de la bibliothèque. */
export default function ArtistPage({ id, onOpenRule }: { id: string; onOpenRule: (r: Rule) => void }) {
  const store = useStore();
  const { index, history } = store;
  const artist = store.library!.artists[id];
  const sheet = useMemo(() => (artist ? artistSheet(index!, history, id, artist.name) : null), [index, history, id, artist]);

  const back = (
    <button className="link back" onClick={() => window.history.back()}>
      <Icon name="back" size={16} /> Retour
    </button>
  );
  if (!artist || !sheet) {
    return (
      <div className="empty">
        <h2>Artiste introuvable</h2>
        <p className="muted">Il n’est plus dans ta bibliothèque.</p>
        {back}
      </div>
    );
  }
  const families = index!.artistProfiles.get(id)?.families ?? [];
  const l = sheet.listening;
  const date = (ts: number) => new Date(ts).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const play = (list: EnrichedTrack[]) => (i: number) => void store.playUris(list.map((t) => t.track.uri), i);

  return (
    <div className="artist">
      {back}
      <div className="artist-head">
        <div>
          <h1>{artist.name}</h1>
          <p className="muted">
            {[families.slice(0, 2).map(familyLabel).join(', '), l ? `découvert en ${date(l.first)}, écouté pour la dernière fois en ${date(l.last)}` : ''].filter(Boolean).join(' · ')}
          </p>
        </div>
        <span className="row wrap">
          <button className="primary" onClick={() => onOpenRule({ ...defaultRule(), artistsInclude: [id], sort: 'affinity', maxTracks: 100 })}>
            En faire une playlist
          </button>
          {!artist.followed && (
            <AsyncButton className="ghost" onClick={() => store.followArtists([id]).then((undo) => store.say(`Tu suis maintenant ${artist.name}.`, undo))}>
              Suivre
            </AsyncButton>
          )}
          <a className="button ghost" href={artistUrl(id)} target="_blank" rel="noreferrer">
            Ouvrir dans Spotify ↗
          </a>
        </span>
      </div>

      <section className="kpis">
        {l && (
          <div className="kpi hero">
            <span className="kpi-value">
              <CountUp value={l.minutes >= 60 ? l.minutes / 60 : l.minutes} /> {l.minutes >= 60 ? 'h' : 'min'}
            </span>
            <span className="kpi-label">passées ensemble, en {l.streams.toLocaleString('fr-FR')} écoutes</span>
          </div>
        )}
        <div className="kpi">
          <span className="kpi-value">{sheet.tracks.length}</span>
          <span className="kpi-label">titres dans ta bibliothèque</span>
        </div>
        <div className="kpi">
          <span className="kpi-value">{sheet.liked}</span>
          <span className="kpi-label">likés</span>
        </div>
      </section>

      {l && l.perYear.length > 1 && (
        <section className="panel">
          <header>
            <h3>Votre histoire</h3>
            <span className="muted small">heures d’écoute par année</span>
          </header>
          <Columns bars={l.perYear.map((y) => ({ key: String(y.year), label: String(y.year), value: Math.round((y.minutes / 60) * 10) / 10 }))} unit="h" />
        </section>
      )}

      <section>
        <div className="section-head">
          <h2>Tes préférés</h2>
        </div>
        <TrackList tracks={sheet.favorites} onPlay={play(sheet.favorites)} />
      </section>
      {sheet.forgotten.length > 0 && (
        <section>
          <div className="section-head">
            <h2>Ceux que tu as oubliés</h2>
            <span className="muted small">aimés, mais plus écoutés depuis longtemps</span>
          </div>
          <TrackList tracks={sheet.forgotten} onPlay={play(sheet.forgotten)} />
        </section>
      )}
    </div>
  );
}
