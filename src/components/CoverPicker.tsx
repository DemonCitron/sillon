import { useEffect, useRef, useState } from 'react';
import { login } from '../lib/auth';
import { COVER_STYLES, defaultCover, drawCover, type CoverSpec } from '../lib/cover';
import { serverLogin } from '../lib/remote';
import { useStore } from '../store';
import { AsyncButton } from './ui';

function CoverCanvas({ spec, selected, onClick, label }: { spec: CoverSpec; selected: boolean; onClick: () => void; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawCover(ref.current, spec);
  }, [spec.title, spec.style, spec.seed]);
  return (
    <button className={selected ? 'cover on' : 'cover'} onClick={onClick} aria-pressed={selected} aria-label={`Motif ${label}`}>
      <canvas ref={ref} />
    </button>
  );
}

/** Choix d'une pochette dessinée par Sillon, puis envoi sur Spotify. */
export default function CoverPicker({ playlistId, name, onClose }: { playlistId: string; name: string; onClose: () => void }) {
  const store = useStore();
  const [spec, setSpec] = useState(() => defaultCover(name));
  return (
    <div className="cover-picker">
      <div className="covers">
        {COVER_STYLES.map((s) => (
          <CoverCanvas key={s.id} label={s.label} spec={{ ...spec, style: s.id }} selected={spec.style === s.id} onClick={() => setSpec({ ...spec, style: s.id })} />
        ))}
      </div>
      <div className="row wrap">
        <input value={spec.title} onChange={(e) => setSpec({ ...spec, title: e.target.value })} maxLength={60} aria-label="Texte de la pochette" />
        <button className="ghost small" onClick={() => setSpec({ ...spec, seed: Math.floor(Math.random() * 1e9) })}>
          🎲 Autres couleurs
        </button>
        {store.canSetCover ? (
          <AsyncButton className="primary small" onClick={() => store.setCover(playlistId, spec).then(onClose)}>
            Envoyer sur Spotify
          </AsyncButton>
        ) : (
          <button className="primary small" onClick={() => (store.server ? serverLogin() : login().catch(store.report))}>
            Autoriser l’envoi de pochettes (reconnexion)
          </button>
        )}
        <button className="ghost small" onClick={onClose}>
          Annuler
        </button>
      </div>
      <p className="muted small">Remplace la pochette actuelle de la playlist sur Spotify.</p>
    </div>
  );
}
