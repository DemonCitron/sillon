import { useEffect, useState } from 'react';
import { useStore } from '../store';

/** Confirmation d'une action, avec « Annuler » quand c'est possible. Elle part seule, sauf si on la survole. */
export default function Toast() {
  const { notice, undo, dismiss } = useStore();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!notice || held) return;
    const t = setTimeout(dismiss, undo ? 9000 : 6000);
    return () => clearTimeout(t);
    // `undo` est recréé à chaque rendu : seul le message relance le délai.
  }, [notice, held]);
  return (
    <div className="toast-zone" role="status" aria-live="polite">
      {notice && (
        <div className="toast" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
          <span>{notice}</span>
          {undo && (
            <button className="toast-undo" onClick={undo}>
              Annuler
            </button>
          )}
          <button className="toast-close" onClick={dismiss} aria-label="Fermer">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
