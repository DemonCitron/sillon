import { useMemo, useState } from 'react';
import type { HistoryStore } from '../lib/history';
import { useHistoryQuery } from '../lib/background';
import { rankedUris } from '../lib/historyStats';
import { buildRecap, formatDuration, recapPeriods, type Recap } from '../lib/recap';
import { trackUrl } from '../lib/spotify';
import { useStore } from '../store';
import { clip, download, imageFont, slug } from './share';
import Story from './Story';
import { AsyncButton, TrackRow } from './ui';

const changeText = (r: Recap) => (r.change === undefined ? null : `${r.change >= 0 ? '+' : '−'}${Math.abs(Math.round(r.change * 100))} % par rapport à ${r.previousLabel}`);
const dayText = (at: number) => new Date(at).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Bilan au format image (1080×1350). Texte seul : les pochettes ne peuvent pas circuler sans lien vers Spotify. */
async function renderRecap(r: Recap, name: string): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1350;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 1080, 1350);
  bg.addColorStop(0, '#2a1d4d');
  bg.addColorStop(1, '#0e0e10');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1080, 1350);
  // Sillons du vinyle, en haut à droite.
  g.strokeStyle = 'rgba(143,130,245,.28)';
  g.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    g.beginPath();
    g.arc(980, 90, 70 + i * 24, 0, Math.PI * 2);
    g.stroke();
  }
  const text = (s: string, x: number, y: number, size: number, weight = 400, color = '#ffffff', width = 920) => {
    g.fillStyle = color;
    g.font = imageFont(size, weight);
    g.fillText(clip(g, s, width), x, y);
  };
  const soft = '#c3c2b7';
  text('SILLON · RÉTRO', 80, 110, 30, 600, '#8f82f5');
  text(r.label.charAt(0).toUpperCase() + r.label.slice(1), 80, 205, 84, 800);
  text(name, 80, 255, 30, 400, soft);

  text(formatDuration(r.minutes), 80, 385, 104, 800);
  text(`d’écoute${changeText(r) ? ` · ${changeText(r)}` : ''}`, 80, 430, 30, 400, soft);
  const facts: [string, string][] = [
    [r.streams.toLocaleString('fr-FR'), 'écoutes'],
    [r.tracks.toLocaleString('fr-FR'), 'titres'],
    [r.artists.toLocaleString('fr-FR'), 'artistes'],
    [`${r.streak} j`, 'd’affilée'],
  ];
  facts.forEach(([v, l], i) => {
    text(v, 80 + i * 235, 530, 48, 700, '#ffffff', 220);
    text(l, 80 + i * 235, 568, 26, 400, soft, 220);
  });

  text('Artistes', 80, 670, 34, 600, '#8f82f5');
  r.topArtists.forEach((a, i) => text(`${i + 1}. ${a.name}`, 80, 725 + i * 50, 34, i === 0 ? 700 : 400, i === 0 ? '#ffffff' : soft, 430));
  text('Titres', 560, 670, 34, 600, '#8f82f5');
  r.topTracks.forEach((t, i) => text(`${i + 1}. ${t.name}`, 560, 725 + i * 50, 34, i === 0 ? 700 : 400, i === 0 ? '#ffffff' : soft, 440));

  const lines: [string, string][] = [];
  if (r.discovery) lines.push(['Découverte', `${r.discovery.name} (${r.discovery.streams} écoutes)`]);
  if (r.obsession) lines.push(['Obsession', `${r.obsession.name} — ${r.obsession.count}× en 14 jours`]);
  if (r.biggestDay) lines.push(['Plus gros jour', `${dayText(r.biggestDay.at)}, ${formatDuration(r.biggestDay.minutes)}`]);
  if (r.peak) lines.push(['Moment préféré', `${r.peak.weekday}, ${r.peak.hour} h`]);
  lines.forEach(([k, v], i) => {
    text(k, 80, 1045 + i * 56, 28, 400, soft, 230);
    text(v, 320, 1045 + i * 56, 30, 600, '#ffffff', 680);
  });
  text('D’après mes écoutes Spotify · généré par Sillon', 80, 1300, 24, 400, '#8d8b85');
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Image impossible à créer'))), 'image/png'));
}

export default function RecapView({ h }: { h: HistoryStore }) {
  const store = useStore();
  const periods = useMemo(() => recapPeriods(h), [h]);
  const all = [...periods.years, ...periods.months];
  const [id, setId] = useState(periods.years[0]?.id ?? '');
  const period = all.find((p) => p.id === id) ?? all[0];
  const r = useMemo(() => (period ? buildRecap(h, period) : null), [h, period]);
  const uris = useMemo(() => (r ? rankedUris(h, r.ranking) : []), [h, r]);
  const imageOf = (key: string) => store.library?.tracks[key]?.album.image;
  const [story, setStory] = useState(false);
  const heatmap = useHistoryQuery('stats', h, [{ from: period?.from ?? 0, to: period?.to ?? 0 }])?.heatmap;
  const actions = r && (
    <>
      <AsyncButton onClick={async () => download(`sillon-retro-${slug(r.label)}.png`, await renderRecap(r, store.library?.user.name ?? ''))}>
        Télécharger l’image
      </AsyncButton>
      {uris.length > 0 && (
        <AsyncButton
          onClick={async () => {
            const name = `Ma rétro · ${r.label}`;
            const { count, undo } = await store.createSimplePlaylist(name, `Mes titres les plus écoutés, ${r.label} — Sillon`, uris);
            store.say(`Playlist « ${name} » créée (${count} titres).`, undo);
          }}
        >
          Créer la playlist ({uris.length})
        </AsyncButton>
      )}
    </>
  );

  return (
    <>
      {story && r && heatmap && <Story recap={r} heatmap={heatmap} change={changeText(r)} actions={actions} onClose={() => setStory(false)} />}
      <section className="panel recap">
        <header>
          <h3>Ta rétro</h3>
          <select value={period?.id ?? ''} onChange={(e) => setId(e.target.value)} aria-label="Période du bilan">
            <optgroup label="Années">
              {periods.years.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Mois">
              {periods.months.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>
        </header>
        {!r ? (
          <p className="muted small">Pas assez d’écoutes sur cette période.</p>
        ) : (
          <>
            <div className="kpis">
              <div className="kpi hero">
                <span className="kpi-value">{formatDuration(r.minutes)}</span>
                <span className="kpi-label">{changeText(r) ?? `d’écoute · ${r.label}`}</span>
              </div>
              <Fact value={r.streams.toLocaleString('fr-FR')} label="écoutes" />
              <Fact value={r.tracks.toLocaleString('fr-FR')} label="titres différents" />
              <Fact value={r.artists.toLocaleString('fr-FR')} label="artistes" />
              <Fact value={r.newArtists.toLocaleString('fr-FR')} label="nouveaux artistes" />
              <Fact value={`${r.streak} j`} label="d’affilée" />
            </div>
            <div className="grid">
              <div>
                <h4>Artistes</h4>
                <ol className="mini">
                  {r.topArtists.map((a) => (
                    <li key={a.name}>
                      {a.name} <span className="muted">— {formatDuration(a.minutes)}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div>
                <h4>Titres</h4>
                <ol className="rows numbered">
                  {r.topTracks.map((t) => (
                    <TrackRow key={t.key} image={imageOf(t.key)} title={t.name} subtitle={t.artist} href={t.key.startsWith('n:') ? undefined : trackUrl(t.key)} meta={`${t.streams}×`} menu={t.key.startsWith('n:') ? undefined : { id: t.key, name: t.name, artist: t.artist }} />
                  ))}
                </ol>
              </div>
              <div>
                <h4>À retenir</h4>
                <ul className="small recap-facts">
                  {r.discovery && (
                    <li>
                      Ta découverte : <strong>{r.discovery.name}</strong> ({r.discovery.streams} écoutes)
                    </li>
                  )}
                  {r.obsession && (
                    <li>
                      Ton obsession : <strong>{r.obsession.name}</strong>, {r.obsession.count}× en 14 jours
                    </li>
                  )}
                  {r.biggestDay && (
                    <li>
                      Ton plus gros jour : {dayText(r.biggestDay.at)} ({formatDuration(r.biggestDay.minutes)})
                    </li>
                  )}
                  {r.peak && (
                    <li>
                      Ton moment préféré : le {r.peak.weekday} vers {r.peak.hour} h
                    </li>
                  )}
                </ul>
              </div>
            </div>
            <div className="row wrap">
              <button className="primary small" onClick={() => setStory(true)}>
                Regarder en plein écran
              </button>
              {actions}
            </div>
            {r.estimated && <p className="muted small">Temps d’écoute estimé : sans l’export Spotify, on compte la durée entière de chaque titre joué.</p>}
          </>
        )}
      </section>
    </>
  );
}

function Fact({ value, label }: { value: string; label: string }) {
  return (
    <div className="kpi">
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
    </div>
  );
}
