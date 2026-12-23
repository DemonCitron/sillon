import { useEffect, useState } from 'react';
import { disablePush, enablePush, pushState, type PushState } from '../lib/push';
import { useStore } from '../store';
import { AsyncButton } from './ui';

const TEXT: Record<PushState, string> = {
  on: 'Cet appareil reçoit les notifications de Sillon.',
  off: 'Sorties de tes artistes, playlists prêtes, bilan du mois : directement sur cet appareil, sans autre application.',
  denied: 'Les notifications de Sillon sont bloquées dans les réglages de ce navigateur. Autorise-les là-bas, puis reviens ici.',
  install: 'Sur iPhone et iPad, ajoute d’abord Sillon à l’écran d’accueil (Partager › Sur l’écran d’accueil), puis ouvre-le de là.',
  unsupported: 'Ce navigateur ne sait pas recevoir de notifications.',
};

/** Notifications sur cet appareil. `onState` prévient l'écran qui propose d'envoyer un essai. */
export default function PushToggle({ onState }: { onState?: (s: PushState) => void }) {
  const store = useStore();
  const [state, setState] = useState<PushState | null>(null);
  const update = (s: PushState) => {
    setState(s);
    onState?.(s);
  };
  useEffect(() => {
    pushState().then(update, () => update('unsupported'));
  }, []);
  if (!state) return null;
  return (
    <div className="push-toggle">
      <p className="muted small">{TEXT[state]}</p>
      {state === 'off' && (
        <AsyncButton className="primary small" onClick={() => enablePush().then(update, store.report)}>
          Recevoir sur cet appareil
        </AsyncButton>
      )}
      {state === 'on' && (
        <AsyncButton onClick={() => disablePush().then(() => update('off'), store.report)}>Ne plus recevoir ici</AsyncButton>
      )}
    </div>
  );
}
