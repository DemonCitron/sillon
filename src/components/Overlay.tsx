import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Calque plein écran ou fenêtre : Échap ferme, le clavier reste dedans, et le focus revient où il était. */
export default function Overlay({ label, className, onClose, style, children }: { label: string; className: string; onClose: () => void; style?: React.CSSProperties; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    if (!el.contains(document.activeElement)) el.focus();
    const onKey = (e: KeyboardEvent) => {
      // Un menu ouvert par-dessus gère ses propres touches.
      if (document.querySelector('.popover')) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, select')];
        if (!items.length) return;
        const edge = e.shiftKey ? items[0] : items[items.length - 1];
        if (document.activeElement === edge || document.activeElement === el) {
          e.preventDefault();
          (e.shiftKey ? items[items.length - 1] : items[0]).focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.classList.add('no-scroll');
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.classList.remove('no-scroll');
      before?.focus?.();
    };
  }, []);
  // Sorti du flux : un parent flouté ou animé (le lecteur, un écran qui entre) enfermerait le plein écran.
  return createPortal(
    <div className={`overlay ${className}`} style={style} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="overlay-box" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
