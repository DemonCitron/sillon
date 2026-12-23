import { useLayoutEffect, useRef, useState } from 'react';

const MARGIN = 12;

/**
 * Ne garde dans la page que les lignes visibles d'une longue liste (et quelques-unes autour) : des milliers de titres
 * défilent aussi bien que vingt. Les lignes doivent avoir la même hauteur ; elle est mesurée, pas supposée.
 */
export function useWindowed(count: number, from = 80) {
  const ref = useRef<HTMLElement>(null);
  const height = useRef(49);
  const [range, setRange] = useState({ start: 0, end: Math.min(count, 40) });
  const on = count > from;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const rows = [...el.children].filter((c) => (c as HTMLElement).dataset.row !== undefined);
      if (rows.length > 1) {
        const h = (rows[rows.length - 1].getBoundingClientRect().bottom - rows[0].getBoundingClientRect().top) / rows.length;
        if (h > 0) height.current = h;
      }
      const top = el.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(-top / height.current) - MARGIN);
      const end = Math.min(count, Math.ceil((window.innerHeight - top) / height.current) + MARGIN);
      setRange((r) => (r.start === start && r.end === end ? r : { start: Math.min(start, count), end: Math.max(end, Math.min(count, 1)) }));
    };
    const later = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    // En capture : la liste peut défiler avec la page ou dans son propre cadre.
    window.addEventListener('scroll', later, { capture: true, passive: true });
    window.addEventListener('resize', later);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', later, { capture: true });
      window.removeEventListener('resize', later);
    };
  }, [on, count]);

  if (!on) return { ref, start: 0, end: count, style: undefined };
  const start = Math.min(range.start, Math.max(0, count - 1));
  const end = Math.max(start, Math.min(range.end, count));
  return { ref, start, end, style: { paddingTop: start * height.current, paddingBottom: (count - end) * height.current } };
}
