import { useMemo, useState, type ReactNode } from 'react';
import type { Recap } from '../lib/recap';
import { formatDuration } from '../lib/recap';
import Icon from './icons';
import Overlay from './Overlay';
import { CountUp, Disc } from './visuals';

const hoursOrMinutes = (minutes: number) => (v: number) => formatDuration(minutes >= 60 ? Math.max(60, v) : v);

/** La rétro en plein écran : une idée par page, qu'on fait défiler à son rythme. */
export default function Story({ recap: r, heatmap, change, actions, onClose }: { recap: Recap; heatmap: number[][]; change: string | null; actions: ReactNode; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const pages = useMemo(() => {
    const list: { id: string; body: ReactNode }[] = [
      {
        id: 'temps',
        body: (
          <>
            <p className="story-kicker">Ta rétro, {r.label}</p>
            <p className="story-big">
              <CountUp value={r.minutes} format={hoursOrMinutes(r.minutes)} />
            </p>
            <p>de musique, en {r.streams.toLocaleString('fr-FR')} écoutes.</p>
            {change && <p className="story-soft">{change}</p>}
          </>
        ),
      },
      {
        id: 'semaine',
        body: (
          <>
            <Disc heatmap={heatmap} title={r.peak ? `${r.peak.hour} h` : ''} subtitle={r.peak ? `le ${r.peak.weekday}` : ''} />
            <h2>{r.peak ? `Ton heure à toi : le ${r.peak.weekday} vers ${r.peak.hour} h.` : 'Ta semaine en musique.'}</h2>
          </>
        ),
      },
    ];
    if (r.topArtists.length) {
      list.push({
        id: 'artistes',
        body: (
          <>
            <p className="story-kicker">Tes artistes</p>
            <ol className="story-list">
              {r.topArtists.map((a) => (
                <li key={a.name}>
                  <strong>{a.name}</strong>
                  <span>{formatDuration(a.minutes)}</span>
                </li>
              ))}
            </ol>
          </>
        ),
      });
    }
    if (r.topTracks.length) {
      list.push({
        id: 'titres',
        body: (
          <>
            <p className="story-kicker">Tes titres</p>
            <ol className="story-list">
              {r.topTracks.map((t) => (
                <li key={t.key}>
                  <strong>{t.name}</strong>
                  <span>
                    {t.artist}, {t.streams} fois
                  </span>
                </li>
              ))}
            </ol>
          </>
        ),
      });
    }
    if (r.discovery) {
      list.push({
        id: 'decouverte',
        body: (
          <>
            <p className="story-kicker">Ta découverte</p>
            <p className="story-name">{r.discovery.name}</p>
            <p>
              {r.discovery.streams} écoutes depuis votre rencontre{r.newArtists > 1 ? `, et ${r.newArtists.toLocaleString('fr-FR')} nouveaux artistes en tout` : ''}.
            </p>
          </>
        ),
      });
    }
    if (r.obsession) {
      list.push({
        id: 'obsession',
        body: (
          <>
            <p className="story-kicker">Ton obsession</p>
            <p className="story-name">{r.obsession.name}</p>
            <p>
              de {r.obsession.artist}, {r.obsession.count} fois en 14 jours.
            </p>
          </>
        ),
      });
    }
    list.push({
      id: 'fin',
      body: (
        <>
          <h2>Voilà pour {r.label}.</h2>
          <p>
            {r.tracks.toLocaleString('fr-FR')} titres, {r.artists.toLocaleString('fr-FR')} artistes, {r.streak} jours d’affilée au mieux.
          </p>
          <div className="story-actions">{actions}</div>
        </>
      ),
    });
    return list;
  }, [r, heatmap, change, actions]);

  const last = pages.length - 1;
  const move = (by: number) => setAt((i) => Math.max(0, Math.min(last, i + by)));
  const page = pages[Math.min(at, last)];
  return (
    <Overlay label={`Ta rétro, ${r.label}`} className="story" onClose={onClose}>
      <div
        className="story-stage"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') move(1);
          else if (e.key === 'ArrowLeft') move(-1);
        }}
      >
        <div className="story-top">
          <span className="story-dots" role="img" aria-label={`Page ${at + 1} sur ${pages.length}`}>
            {pages.map((p, i) => (
              <span key={p.id} className={i <= at ? 'on' : ''} />
            ))}
          </span>
          <button className="icon-button" onClick={onClose} aria-label="Fermer la rétro">
            <Icon name="close" />
          </button>
        </div>
        <div className="story-page" key={page.id} aria-live="polite">
          {page.body}
        </div>
        <div className="story-nav">
          <button className="ghost" onClick={() => move(-1)} disabled={at === 0}>
            Précédent
          </button>
          {at < last ? (
            <button className="primary" onClick={() => move(1)} autoFocus>
              Suivant
            </button>
          ) : (
            <button className="primary" onClick={onClose}>
              Terminer
            </button>
          )}
        </div>
      </div>
    </Overlay>
  );
}
