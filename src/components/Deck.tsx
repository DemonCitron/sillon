import { useEffect, useState } from 'react';
import { playPreview, stopPreview, usePreview } from '../lib/preview';
import type { Recommendation } from '../lib/recommend';
import * as sp from '../lib/spotify';
import { useStore } from '../store';
import SwipeCard from './SwipeCard';
import TrackMenu from './TrackMenu';
import { AsyncButton } from './ui';

/** Les découvertes une par une : on écoute l'extrait, on garde ou on passe. */
export default function Deck({ recos }: { recos: Recommendation[] }) {
  const store = useStore();
  const playing = usePreview();
  const [at, setAt] = useState(0);
  const [liked, setLiked] = useState<string[]>([]);
  // Le navigateur interdit le son avant un premier geste : ensuite, chaque carte se joue toute seule.
  const [listening, setListening] = useState(false);
  const r = recos[at];

  useEffect(() => stopPreview, []);
  useEffect(() => {
    setAt(0);
    setLiked([]);
  }, [recos]);
  useEffect(() => {
    if (!listening) return;
    if (r?.preview) playPreview(r.preview);
    else stopPreview();
  }, [r, listening]);

  const skip = () => setAt((i) => i + 1);
  const like = async () => {
    const { spotify, title } = r;
    try {
      const undo = await store.likeTracks([spotify.id]);
      setLiked((l) => [...l, spotify.uri]);
      setAt((i) => i + 1);
      store.say(`« ${title} » liké.`, async () => {
        await undo();
        setLiked((l) => l.filter((u) => u !== spotify.uri));
        setAt((i) => Math.max(0, i - 1));
      });
    } catch (e) {
      store.report(e);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!r || e.ctrlKey || e.metaKey || e.altKey || document.body.classList.contains('no-scroll')) return;
      if ((e.target as Element).closest?.('input, select, textarea, [role=menu]')) return;
      if (e.key === 'ArrowLeft') skip();
      else if (e.key === 'ArrowRight') void like();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!r) {
    return (
      <div className="deck-end">
        <h3>{liked.length ? `${liked.length} titre${liked.length > 1 ? 's' : ''} gardé${liked.length > 1 ? 's' : ''} sur ${recos.length}` : 'Rien gardé cette fois'}</h3>
        <span className="row wrap center">
          {liked.length > 0 && (
            <AsyncButton
              className="primary"
              onClick={async () => {
                const name = `Trouvailles du ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
                const { count, undo } = await store.createSimplePlaylist(name, 'Mes découvertes gardées, carte après carte — Sillon', liked);
                store.say(`Playlist « ${name} » créée (${count} titres).`, undo);
              }}
            >
              En faire une playlist
            </AsyncButton>
          )}
          <button className="ghost" onClick={() => setAt(0)}>
            Revoir la pile
          </button>
        </span>
      </div>
    );
  }

  const cover = r.spotify.image ?? r.cover;
  const on = !!r.preview && playing === r.preview;
  return (
    <div className="deck">
      <p className="muted small">
        {at + 1} sur {recos.length}. <span className="touch-only">Glisse à droite pour liker, à gauche pour passer.</span>
        <span className="mouse-only">
          Touches <kbd>→</kbd> pour liker, <kbd>←</kbd> pour passer.
        </span>
      </p>
      <SwipeCard key={r.spotify.id} left="Passer" right="Liker" onLeft={skip} onRight={like}>
        <div className="deck-card">
          {cover ? <img src={cover} alt="" /> : <span className="noimg" />}
          <a href={sp.trackUrl(r.spotify.id)} target="_blank" rel="noreferrer" className="sorter-title">
            {r.title}
          </a>
          <span className="tl-sub">{r.artist}</span>
          {r.because.length > 0 && <span className="muted small">car tu écoutes {r.because.join(', ')}</span>}
        </div>
      </SwipeCard>
      <div className="deck-actions">
        <button className="ghost" onClick={skip}>
          Passer
        </button>
        {r.preview && (
          <button
            className="ghost"
            onClick={() => {
              if (on) {
                setListening(false);
                stopPreview();
              } else {
                setListening(true);
                playPreview(r.preview!);
              }
            }}
          >
            {on ? 'Couper le son' : 'Écouter l’extrait'}
          </button>
        )}
        <button className="primary" onClick={() => void like()}>
          Liker
        </button>
        <TrackMenu track={{ id: r.spotify.id, name: r.title, artist: r.artist }} />
      </div>
      {/* La pochette suivante est déjà là quand la carte part. */}
      {recos[at + 1] && <link rel="preload" as="image" href={recos[at + 1].spotify.image ?? recos[at + 1].cover} />}
    </div>
  );
}
