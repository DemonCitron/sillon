// Passage d'un écran à l'autre. Quand le navigateur sait le faire, la pochette touchée grandit jusqu'à sa place dans
// l'écran suivant ; sinon (ou si l'appareil demande moins de mouvement), l'écran change tout simplement.
import { flushSync } from 'react-dom';

type Doc = Document & { startViewTransition?: (run: () => void) => { finished: Promise<void>; ready: Promise<void> } };

const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
export const canTransition = () => typeof document !== 'undefined' && !!(document as Doc).startViewTransition && !calm();

let touched: HTMLElement | null = null;

/** Retient la pochette contenue dans ce qui vient d'être touché. */
export function rememberCover(target: EventTarget | null) {
  const holder = (target as Element | null)?.closest?.('button, a, li, .release');
  touched = holder?.querySelector<HTMLElement>('img:not(.pb-cover), canvas') ?? null;
}

/** Change l'écran avec `run`. Tout état React modifié dedans est appliqué d'un coup. */
export function transition(run: () => void) {
  const apply = () => flushSync(run);
  if (!canTransition()) return apply();
  const from = touched?.isConnected ? touched : null;
  touched = null;
  // Un seul élément peut porter ce nom à la fois : la pochette de départ, puis celle d'arrivée (classe `hero-cover`).
  const current = document.querySelector<HTMLElement>('.hero-cover');
  if (from && !current) from.style.viewTransitionName = 'cover';
  const t = (document as Doc).startViewTransition!(() => {
    if (from) from.style.viewTransitionName = '';
    apply();
  });
  t.ready.catch(() => undefined);
  void t.finished.catch(() => undefined).then(() => {
    if (from) from.style.viewTransitionName = '';
  });
}
