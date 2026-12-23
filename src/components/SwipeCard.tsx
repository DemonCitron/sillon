import { useRef, useState, type ReactNode } from 'react';
import { reducedMotion } from './visuals';

const THRESHOLD = 90;

/** Carte à glisser : à droite pour ranger, à gauche pour passer. Les boutons voisins font la même chose. */
export default function SwipeCard({ right, left, onRight, onLeft, children }: { right?: string; left: string; onRight?: () => Promise<unknown>; onLeft: () => void; children: ReactNode }) {
  const [dx, setDx] = useState(0);
  const [state, setState] = useState<'idle' | 'drag' | 'out'>('idle');
  const start = useRef<{ x: number; id: number } | null>(null);
  const past = Math.abs(dx) >= THRESHOLD;
  const side = dx > 0 ? 'right' : 'left';

  const end = () => {
    if (!start.current) return;
    start.current = null;
    if (!past || (side === 'right' && !onRight)) {
      setState('idle');
      setDx(0);
      return;
    }
    // La carte finit sa course hors de l'écran, puis l'action part.
    setState('out');
    setDx(side === 'right' ? 600 : -600);
    setTimeout(
      () => {
        const reset = () => {
          setState('idle');
          setDx(0);
        };
        if (side === 'left') {
          onLeft();
          reset();
        } else void onRight!().finally(reset);
      },
      reducedMotion() ? 0 : 180,
    );
  };

  return (
    <div className="swipe">
      <div className={`swipe-hint left${dx < -20 ? ' on' : ''}${past && dx < 0 ? ' past' : ''}`}>{left}</div>
      {right && <div className={`swipe-hint right${dx > 20 ? ' on' : ''}${past && dx > 0 ? ' past' : ''}`}>{right}</div>}
      <div
        className={`swipe-card ${state}`}
        style={{ transform: dx ? `translateX(${dx}px) rotate(${(dx / 40).toFixed(2)}deg)` : undefined }}
        onDragStart={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (state !== 'idle' || (e.target as HTMLElement).closest('button, a, select, .popover-back')) return;
          start.current = { x: e.clientX, id: e.pointerId };
          e.currentTarget.setPointerCapture?.(e.pointerId);
          setState('drag');
        }}
        onPointerMove={(e) => {
          if (start.current?.id !== e.pointerId) return;
          const d = e.clientX - start.current.x;
          // Sans destination à droite, la carte résiste.
          setDx(d > 0 && !onRight ? d / 5 : d);
        }}
        onPointerUp={end}
        onPointerCancel={() => {
          start.current = null;
          setState('idle');
          setDx(0);
        }}
      >
        {children}
      </div>
    </div>
  );
}
