import { useEffect, useMemo, useRef, useState } from 'react';
import { buildConstellation } from '../lib/constellation';
import { defaultRule } from '../lib/generator';
import type { Rule } from '../lib/types';
import { useStore } from '../store';

const MAX_ZOOM = 8;

/** Tes artistes en constellation, par genre. On zoome, on en choisit, et ça fait une playlist. */
export default function TasteMap({ onOpenRule, onOpenArtist }: { onOpenRule: (r: Rule) => void; onOpenArtist: (id: string) => void }) {
  const store = useStore();
  const map = useMemo(() => buildConstellation(store.index!), [store.index]);
  const [picked, setPicked] = useState<string[]>([]);
  const [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const svg = useRef<SVGSVGElement>(null);
  const side = (map.size + 20) / view.zoom;

  /** Zoome en gardant sous le doigt le point (fx, fy), exprimé de 0 à 1 dans le cadre. */
  const zoomBy = (factor: number, fx = 0.5, fy = 0.5) =>
    setView((v) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(1, v.zoom * factor));
      const full = map.size + 20;
      const shift = full / v.zoom - full / zoom;
      return zoom === 1 ? { x: 0, y: 0, zoom } : { zoom, x: v.x + (fx - 0.5) * shift, y: v.y + (fy - 0.5) * shift };
    });

  // La molette doit pouvoir bloquer le défilement de la page : React l'écoute en mode passif, donc on s'abonne nous-mêmes.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY / 200), (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [map]);

  // Un doigt déplace, deux doigts zooment. En dessous de quelques pixels, c'est un appui.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const onMove = (e: React.PointerEvent) => {
    const p = pointers.current;
    const prev = p.get(e.pointerId);
    if (!prev) return;
    const rect = svg.current!.getBoundingClientRect();
    const other = [...p.entries()].find(([id]) => id !== e.pointerId)?.[1];
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    p.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current += Math.abs(dx) + Math.abs(dy);
    if (other) {
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (before > 0) zoomBy(after / before, ((e.clientX + other.x) / 2 - rect.left) / rect.width, ((e.clientY + other.y) / 2 - rect.top) / rect.height);
    } else if (view.zoom > 1 && moved.current > 5) {
      const limit = (map.size / 2) * (1 - 1 / view.zoom);
      const clamp = (n: number) => Math.max(-limit, Math.min(limit, n));
      setView((v) => ({ ...v, x: clamp(v.x - (dx / rect.width) * side), y: clamp(v.y - (dy / rect.height) * side) }));
    }
  };
  const release = (e: React.PointerEvent) => void pointers.current.delete(e.pointerId);

  const toggle = (id: string) => moved.current <= 5 && setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const name = store.artistName;
  return (
    <div className="taste-map">
      <div className="section-head">
        <div>
          <h2>Carte de tes goûts</h2>
          <p className="muted small">Plus un point est gros, plus l’artiste est présent chez toi. Touche ceux que tu veux réunir dans une playlist.</p>
        </div>
        <span className="row">
          <button className="ghost" onClick={() => zoomBy(1 / 1.6)} disabled={view.zoom === 1} aria-label="Dézoomer">
            −
          </button>
          <button className="ghost" onClick={() => zoomBy(1.6)} disabled={view.zoom === MAX_ZOOM} aria-label="Zoomer">
            +
          </button>
        </span>
      </div>
      <svg
        ref={svg}
        className={view.zoom > 1 ? 'map zoomed' : 'map'}
        viewBox={`${view.x - side / 2} ${view.y - side / 2} ${side} ${side}`}
        role="group"
        aria-label="Tes artistes, regroupés par genre"
        onPointerDown={(e) => {
          if (!pointers.current.size) moved.current = 0;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={onMove}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
      >
        {map.clusters.map((c) => (
          <g key={c.family}>
            <circle className="map-cluster" cx={c.x} cy={c.y} r={c.r} />
            <text className="map-family" x={c.x} y={c.y - c.r + 15} fontSize={Math.max(5, 13 / Math.sqrt(view.zoom))}>
              {c.label}
            </text>
          </g>
        ))}
        {map.stars.map((s, i) => {
          const on = picked.includes(s.id);
          // Un nom n'apparaît que s'il a la place d'être lu ; tous s'affichent en zoomant.
          const named = on || s.r * view.zoom >= 17;
          return (
            <g
              key={s.id}
              className={on ? 'star on' : 'star'}
              style={{ '--d': `${i * 8}ms` } as React.CSSProperties}
              role="checkbox"
              aria-checked={on}
              aria-label={`${name(s.id)}, ${s.count} titres`}
              tabIndex={0}
              onClick={() => toggle(s.id)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                moved.current = 0;
                toggle(s.id);
              }}
            >
              <title>{`${name(s.id)} · ${s.count} titres`}</title>
              <circle cx={s.x} cy={s.y} r={s.r} />
              {named && (
                <text x={s.x} y={s.y + s.r + 8 / Math.sqrt(view.zoom)} fontSize={10 / Math.sqrt(view.zoom)}>
                  {name(s.id)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {picked.length > 0 && (
        <div className="save-bar">
          <span className="chips">
            {picked.slice(0, 6).map((id) => (
              <button key={id} className="chip" onClick={() => onOpenArtist(id)} title="Voir sa fiche">
                {name(id)}
              </button>
            ))}
            {picked.length > 6 && <span className="muted small">et {picked.length - 6} autres</span>}
          </span>
          <span className="spacer" />
          <button className="ghost" onClick={() => setPicked([])}>
            Effacer
          </button>
          <button className="primary" onClick={() => onOpenRule({ ...defaultRule(), artistsInclude: picked, maxPerArtist: 0, maxTracks: 80 })}>
            Créer la playlist
          </button>
        </div>
      )}
    </div>
  );
}
