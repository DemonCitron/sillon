import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { useHistoryQuery } from '../lib/background';
import { normalizeName } from '../lib/enrich';
import type { HistoryStore } from '../lib/history';
import { familyLabel } from '../lib/social';
import { useStore } from '../store';
import { reducedMotion } from './visuals';

const monthName = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
};
const percent = (v: number) => `${Math.round(v * 100)} %`;

/** Une ligne par genre, toutes à la même échelle : on voit d'un coup lequel prend la place d'un autre. */
export default function Timeline({ h }: { h: HistoryStore }) {
  const { library, index } = useStore();
  const families = useMemo(() => {
    const out: Record<string, string> = {};
    for (const a of Object.values(library?.artists ?? {})) {
      const f = index?.artistProfiles.get(a.id)?.families[0];
      if (f) out[normalizeName(a.name)] = f;
    }
    return out;
  }, [library, index]);
  const key = useMemo(() => `${Object.keys(families).length}:${Object.values(families).join()}`, [families]);
  const t = useHistoryQuery('timeline', h, [families], key);
  const last = (t?.months.length ?? 1) - 1;
  const [at, setAt] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const month = Math.min(at ?? last, last);

  // Une dizaine de secondes pour tout l'historique, quelle que soit sa longueur.
  useEffect(() => {
    if (!playing) return;
    if (month >= last) return setPlaying(false);
    const timer = setTimeout(() => setAt(month + 1), Math.max(60, Math.min(450, 10_000 / (last + 1))));
    return () => clearTimeout(timer);
  }, [playing, month, last]);

  if (!t) return null;
  const max = Math.max(...t.shares.flatMap((row) => row.slice(0, -1)));
  const x = (month / last) * 100;
  const area = (f: number) => `M0 1L${t.shares.map((row, i) => `${i} ${(1 - row[f] / max).toFixed(3)}`).join('L')}L${last} 1Z`;
  const point = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' && e.type === 'pointermove' && !e.buttons) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    setPlaying(false);
    setAt(Math.round(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * last));
  };

  return (
    <section className="panel timeline">
      <header>
        <h3>Tes goûts au fil du temps</h3>
        <span className="muted small">part de chaque genre dans tes écoutes, mois par mois</span>
      </header>
      <div className="timeline-now">
        <strong>{monthName(t.months[month])}</strong>
        <span className="muted">
          {t.artists[month] ? `${t.hours[month].toLocaleString('fr-FR')} h, surtout ${t.artists[month]}` : 'aucune écoute'}
        </span>
      </div>
      <ul className="timeline-rows" style={{ '--x': `${x}%` } as React.CSSProperties}>
        {t.families.map((f, i) => (
          <li key={f}>
            <span className="timeline-name">{familyLabel(f)}</span>
            <span className="timeline-plot" onPointerMove={point} onPointerDown={point}>
              <svg viewBox={`0 0 ${last} 1`} preserveAspectRatio="none" aria-hidden="true">
                <path className="timeline-all" d={area(i)} />
                <path className="timeline-played" d={area(i)} />
              </svg>
            </span>
            <span className="timeline-value">{percent(t.shares[month][i])}</span>
          </li>
        ))}
      </ul>
      <div className="timeline-controls">
        <button
          className="ghost"
          onClick={() => {
            // Sans animation : on ne fait pas défiler, le curseur suffit.
            if (reducedMotion()) return setAt(month >= last ? 0 : month + 1);
            if (!playing && month >= last) setAt(0);
            setPlaying(!playing);
          }}
        >
          {playing ? 'Pause' : 'Rejouer'}
        </button>
        <input
          type="range"
          min={0}
          max={last}
          value={month}
          aria-label="Mois affiché"
          aria-valuetext={monthName(t.months[month])}
          onChange={(e) => {
            setPlaying(false);
            setAt(Number(e.target.value));
          }}
        />
      </div>
    </section>
  );
}
