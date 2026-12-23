// Graphiques animés. Ils partagent deux règles : l'information reste lisible sans l'animation,
// et tout s'affiche d'un coup si l'appareil demande moins de mouvement.
import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultCover, drawCover } from '../lib/cover';
import type { EnrichedTrack } from '../lib/indexer';

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Nombre qui défile jusqu'à sa nouvelle valeur. La valeur finale est toujours celle que lisent les lecteurs d'écran. */
export function CountUp({ value, format = (v) => Math.round(v).toLocaleString('fr-FR') }: { value: number; format?: (v: number) => string }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0));
  const from = useRef(0);
  useEffect(() => {
    if (reducedMotion()) {
      setShown(value);
      return;
    }
    const start = from.current;
    const t0 = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const x = Math.min(1, Math.max(0, (t - t0) / 700));
      from.current = start + (value - start) * (1 - (1 - x) ** 3);
      setShown(x < 1 ? from.current : value);
      if (x < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}

// ---------- Le disque : une semaine d'écoute, un sillon par jour, un tour par 24 h ----------

const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const CELLS = Array.from({ length: 7 * 24 }, (_, i) => {
  const day = Math.floor(i / 24);
  const hour = i % 24;
  const r = 56 + day * 11.5;
  const R = r + 9.5;
  const a = (hour / 24) * 2 * Math.PI + 0.012;
  const b = ((hour + 1) / 24) * 2 * Math.PI - 0.012;
  const at = (radius: number, angle: number) => `${(150 + radius * Math.sin(angle)).toFixed(1)} ${(150 - radius * Math.cos(angle)).toFixed(1)}`;
  return { day, hour, d: `M${at(r, a)}A${r} ${r} 0 0 1 ${at(r, b)}L${at(R, b)}A${R} ${R} 0 0 0 ${at(R, a)}Z` };
});

/**
 * `heatmap` : minutes par jour (lundi = 0) et par heure. `progress` (0 à 1) : le disque se grave au fil d'une tâche.
 */
export function Disc({ heatmap, progress, title, subtitle, label }: { heatmap?: number[][]; progress?: number; title?: string; subtitle?: string; label?: string }) {
  const [over, setOver] = useState<{ day: number; hour: number } | null>(null);
  const max = useMemo(() => Math.max(1, ...(heatmap ?? []).flat()), [heatmap]);
  const value = (day: number, hour: number) => heatmap?.[day]?.[hour] ?? 0;
  const engraving = progress !== undefined;
  return (
    <div className={engraving ? 'disc engraving' : 'disc'} onPointerLeave={() => setOver(null)}>
      <svg viewBox="0 0 300 300" role="img" aria-label={label ?? 'Tes écoutes, par jour et par heure'}>
        {CELLS.map(({ day, hour, d }) => {
          const lit = engraving ? (hour + day / 7) / 24 < progress! : true;
          // Pendant la gravure, pas encore de données : un relief régulier, juste pour montrer que ça avance.
          const v = engraving ? 0.35 + 0.3 * Math.abs(Math.sin(day * 5 + hour * 2.4)) : value(day, hour) / max;
          return (
            <path
              key={`${day}-${hour}`}
              d={d}
              style={{ '--o': lit ? (0.07 + 0.93 * Math.sqrt(v)).toFixed(3) : 0.07, '--d': `${Math.round(hour * 34 + day * 18)}ms` } as React.CSSProperties}
              onPointerEnter={engraving ? undefined : () => setOver({ day, hour })}
              onClick={engraving ? undefined : () => setOver({ day, hour })}
            />
          );
        })}
        {[0, 6, 12, 18].map((h) => {
          const a = (h / 24) * 2 * Math.PI;
          return (
            <text key={h} x={150 + 142 * Math.sin(a)} y={153 - 142 * Math.cos(a)}>
              {h} h
            </text>
          );
        })}
      </svg>
      <div className="disc-center" aria-live={engraving ? 'polite' : undefined}>
        {over ? (
          <>
            <strong>{DAYS[over.day]}</strong>
            {over.hour} h – {over.hour + 1} h
            <br />
            {Math.round(value(over.day, over.hour)).toLocaleString('fr-FR')} min
          </>
        ) : (
          <>
            <strong>{title}</strong>
            {subtitle}
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Énergie au fil de la playlist ----------

const POINTS = 16;

export function EnergyCurve({ tracks }: { tracks: EnrichedTrack[] }) {
  const path = useMemo(() => {
    const known = tracks.map((t) => t.features?.energy).filter((e): e is number => e !== undefined);
    // Avec trop peu de titres analysés, la courbe raconterait n'importe quoi.
    if (known.length < 6 || known.length < tracks.length * 0.6) return null;
    const pts = Array.from({ length: POINTS }, (_, i) => {
      const from = Math.floor((i * known.length) / POINTS);
      const slice = known.slice(from, Math.max(from + 1, Math.floor(((i + 1) * known.length) / POINTS)));
      return [(i * 600) / (POINTS - 1), 78 - (slice.reduce((a, b) => a + b, 0) / slice.length) * 72];
    });
    return pts.slice(1).reduce((d, [x, y], i) => {
      const [px, py] = pts[i];
      const mid = ((px + x) / 2).toFixed(1);
      return `${d}C${mid} ${py.toFixed(1)} ${mid} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
    }, `M${pts[0][0]} ${pts[0][1].toFixed(1)}`);
  }, [tracks]);
  if (!path) return null;
  return (
    <figure className="curve">
      <svg viewBox="0 0 600 84" preserveAspectRatio="none" role="img" aria-label="Énergie des titres, du début à la fin de la playlist">
        <path className="curve-area" d={`${path}L600 84L0 84Z`} />
        <path className="curve-line" d={path} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption>
        <span>début</span>
        <span>énergie au fil de la playlist</span>
        <span>fin</span>
      </figcaption>
    </figure>
  );
}

/** Pochette dessinée par Sillon (aucune pochette d'album : Spotify interdit de les transformer). */
export function CoverArt({ title }: { title: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawCover(ref.current, defaultCover(title));
  }, [title]);
  return <canvas ref={ref} className="cover-art" aria-hidden="true" />;
}
