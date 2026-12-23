import { useMemo, useState } from 'react';
import { defaultRule } from '../lib/generator';
import { computeStats } from '../lib/stats';
import { trackUrl } from '../lib/spotify';
import type { Mood, Rule } from '../lib/types';
import { useStore } from '../store';
import { AsyncButton, BarChart, Columns } from './ui';
import { CountUp } from './visuals';

const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function Dashboard({ onOpenRule, onOpenArtist }: { onOpenRule: (r: Rule) => void; onOpenArtist: (id: string) => void }) {
  const { library, index, unlikeTracks, say } = useStore();
  const stats = useMemo(() => computeStats(library!, index!), [library, index]);
  const open = (patch: Partial<Rule>) => onOpenRule({ ...defaultRule(), ...patch });
  const cov = index!.coverage;
  const hasFeatures = stats.profile.length > 0;
  const [allDupes, setAllDupes] = useState(false);

  return (
    <div className="dashboard">
      <section className="kpis">
        <div className="kpi hero">
          <span className="kpi-value">
            <CountUp value={stats.totalTracks} />
          </span>
          <span className="kpi-label">titres dans ta bibliothèque</span>
        </div>
        <div className="kpi">
          <span className="kpi-value">{stats.likedTracks.toLocaleString('fr-FR')}</span>
          <span className="kpi-label">titres likés</span>
        </div>
        <div className="kpi">
          <span className="kpi-value">{stats.totalArtists.toLocaleString('fr-FR')}</span>
          <span className="kpi-label">artistes</span>
        </div>
        <div className="kpi">
          <span className="kpi-value">{Math.round(stats.totalHours).toLocaleString('fr-FR')} h</span>
          <span className="kpi-label">d’écoute bout à bout</span>
        </div>
        <div className="kpi">
          <span className="kpi-value">{stats.medianYear ?? '—'}</span>
          <span className="kpi-label">année médiane de sortie</span>
        </div>
        <div className="kpi">
          <span className="kpi-value">{pct(stats.explicitShare)}</span>
          <span className="kpi-label">de titres explicites</span>
        </div>
      </section>

      {(cov.features < 0.5 || cov.tags < 0.5) && (
        <p className="info">Sillon analyse encore ta musique : ces graphiques se complètent tout seuls (genres connus pour {pct(cov.tags)} des titres).</p>
      )}

      <div className="grid">
        <Card title="Familles de genres" hint="Clique pour créer une playlist">
          <BarChart bars={stats.families} onSelect={(b) => open({ families: [b.key], sort: 'affinity' })} emptyText="Tes genres apparaîtront pendant l’analyse." />
        </Card>
        <Card title="Ambiances" hint={hasFeatures ? 'L’ambiance principale de chaque titre' : 'Estimées d’après les artistes'}>
          <BarChart bars={stats.moods} onSelect={(b) => open({ moods: [b.key as Mood] })} emptyText="Tes ambiances apparaîtront pendant l’analyse." />
        </Card>
        <Card title="Décennies de sortie">
          <BarChart bars={stats.decades} onSelect={(b) => open({ yearMin: Number(b.key), yearMax: Number(b.key) + 9 })} />
        </Card>
        <Card title="Genres précis" hint="Top 20">
          <BarChart bars={stats.genres} onSelect={(b) => open({ genres: [b.key] })} emptyText="Aucun genre connu pour l’instant." />
        </Card>
        <Card title="Artistes les plus présents" hint="Touche un artiste pour voir sa fiche">
          <BarChart bars={stats.topArtists} onSelect={(b) => onOpenArtist(b.key)} />
        </Card>
        <Card title="Profil sonore" hint="Moyenne de ta bibliothèque">
          <BarChart bars={stats.profile} format={pct} max={1} emptyText="Il apparaîtra pendant l’analyse." />
        </Card>
        <Card title="Titres likés par année">
          <Columns bars={stats.likedPerYear} unit="titres" />
        </Card>
        <Card title="Nouveaux artistes découverts par année" hint="Premier titre liké de chaque artiste">
          <Columns bars={stats.newArtistsPerYear} unit="artistes" />
        </Card>
      </div>

      <Card title={`Doublons probables dans tes likés (${stats.duplicates.length})`} hint="Même titre, même artiste : versions remaster, single vs album…">
        {stats.duplicates.length === 0 ? (
          <p className="muted small">Aucun doublon détecté. 👌</p>
        ) : (
          <ul className="dupes">
            {stats.duplicates.slice(0, allDupes ? undefined : 6).map((g) => (
              <li key={g.key}>
                <strong>{g.tracks[0].track.name}</strong> <span className="muted">— {g.tracks[0].track.artists[0]?.name}</span>
                <span className="dupe-versions">
                  {g.tracks.map((t) => (
                    <span key={t.track.id} className="dupe-version">
                      <a href={trackUrl(t.track.id)} target="_blank" rel="noreferrer" className="tag subtle">
                        {t.track.album.name} ({t.year ?? '?'}){t.listen ? ` · ${t.listen.plays}×` : ''}
                      </a>
                      <AsyncButton onClick={() => unlikeTracks([t.track.id]).then((undo) => say(`« ${t.track.name} » (${t.track.album.name}) retiré de tes likés.`, undo))} title="Retirer cette version de tes titres likés">
                        Retirer le like
                      </AsyncButton>
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
        {stats.duplicates.length > 6 && (
          <button className="ghost small dupes-toggle" onClick={() => setAllDupes(!allDupes)}>
            {allDupes ? 'Réduire' : `Voir les ${stats.duplicates.length}`}
          </button>
        )}
      </Card>
    </div>
  );
}

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="panel">
      <header>
        <h3>{title}</h3>
        {hint && <span className="muted small">{hint}</span>}
      </header>
      {children}
    </section>
  );
}
