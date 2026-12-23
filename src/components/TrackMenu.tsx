import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fold } from '../lib/search';
import { trackUrl } from '../lib/spotify';
import type { Track } from '../lib/types';
import { useGo } from '../nav';
import { useStore } from '../store';
import Icon from './icons';

/** Ce qu'il faut savoir d'un titre pour lui proposer des actions. */
export interface MenuTrack {
  id: string;
  name: string;
  artist: string;
  /** Infos complètes, pour un titre absent de la bibliothèque : elles l'accompagnent si on le like. */
  track?: Track;
}

export const menuTrack = (t: Track): MenuTrack => ({ id: t.id, name: t.name, artist: t.artists.map((a) => a.name).join(', '), track: t });

/** Les mêmes actions sur chaque titre, partout dans l'app. */
export default function TrackMenu({ track, extra }: { track: MenuTrack; extra?: { label: string; run: () => void }[] }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        className={at ? 'more on' : 'more'}
        aria-label={`Actions pour ${track.name}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        title="Plus d’actions"
        onClick={() => setAt(at ? null : button.current!.getBoundingClientRect())}
      >
        <Icon name="more" size={18} />
      </button>
      {at && (
        <Popover
          anchor={at}
          label={`Actions pour ${track.name}`}
          onClose={() => {
            setAt(null);
            button.current?.focus();
          }}
        >
          {(close) => <Actions track={track} extra={extra} close={close} />}
        </Popover>
      )}
    </>
  );
}

function Actions({ track, extra, close }: { track: MenuTrack; extra?: { label: string; run: () => void }[]; close: () => void }) {
  const store = useStore();
  const go = useGo();
  const [picking, setPicking] = useState(false);
  const known = store.library?.tracks[track.id];
  const info = known ?? track.track;
  const uri = `spotify:track:${track.id}`;
  const artist = info?.artists.find((a) => store.library?.artists[a.id]);
  const liked = !!known?.likedAt;
  const tracks = info ? [info] : undefined;

  /** Le menu se ferme tout de suite ; le résultat s'annonce en bas de l'écran. */
  const item = (label: string, run: () => unknown) => (
    <button
      role="menuitem"
      onClick={() => {
        close();
        void Promise.resolve().then(run).catch(store.report);
      }}
    >
      {label}
    </button>
  );

  if (picking) return <PickPlaylist track={track} tracks={tracks} close={close} />;
  return (
    <>
      <div className="popover-head">
        <strong>{track.name}</strong>
        <span className="muted small">{track.artist}</span>
      </div>
      {item('Écouter', () => store.playUris([uri]))}
      {item('Ajouter à la file d’attente', () => store.queueUri(uri))}
      {liked
        ? item('Retirer de mes titres likés', async () => store.say(`« ${track.name} » retiré de tes likés.`, await store.unlikeTracks([track.id])))
        : item('Liker', async () => store.say(`« ${track.name} » liké.`, await store.likeTracks([track.id], tracks)))}
      <button role="menuitem" onClick={() => setPicking(true)}>
        Ajouter à une playlist…
      </button>
      {(known || track.artist) && item('Plus comme ça', () => go(`/comme/${track.id}${known ? '' : `/${encodeURIComponent(track.artist.split(', ')[0])}`}`))}
      {artist && item(`Voir ${artist.name}`, () => go(`/artiste/${artist.id}`))}
      {extra?.map((e) => <span key={e.label}>{item(e.label, e.run)}</span>)}
      <a role="menuitem" href={trackUrl(track.id)} target="_blank" rel="noreferrer" onClick={close}>
        Ouvrir dans Spotify
      </a>
    </>
  );
}

function PickPlaylist({ track, tracks, close }: { track: MenuTrack; tracks?: Track[]; close: () => void }) {
  const store = useStore();
  const [q, setQ] = useState('');
  const lists = useMemo(() => {
    const own = (store.library?.playlists ?? []).filter((p) => p.owned || p.collaborative).map((p) => ({ id: p.id, name: p.name }));
    const ids = new Set(own.map((p) => p.id));
    // Les découvertes se gèrent toutes seules : on n'y range rien à la main.
    return [...own, ...store.saved.filter((s) => !s.discovery && !ids.has(s.spotifyId)).map((s) => ({ id: s.spotifyId, name: s.name }))];
  }, [store.library, store.saved]);
  const shown = lists.filter((p) => fold(p.name).includes(fold(q.trim())));
  const add = async (id: string, name: string) => {
    close();
    try {
      const { added, undo } = await store.addToPlaylist(id, [track.id], tracks);
      store.say(added ? `« ${track.name} » ajouté à « ${name} ».` : `« ${track.name} » est déjà dans « ${name} ».`, undo);
    } catch (e) {
      store.report(e);
    }
  };
  return (
    <>
      <div className="popover-head">
        <strong>Ajouter à…</strong>
        {lists.length > 6 && <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher une playlist" aria-label="Chercher une playlist" />}
      </div>
      <div className="popover-list">
        {shown.map((p) => (
          <button key={p.id} role="menuitem" onClick={() => void add(p.id, p.name)}>
            {p.name}
          </button>
        ))}
        {!shown.length && <p className="muted small">{lists.length ? 'Aucune playlist à ce nom.' : 'Tu n’as pas encore de playlist à toi.'}</p>}
      </div>
    </>
  );
}

/** Petite fenêtre accrochée à un bouton. Sur téléphone, elle monte du bas de l'écran, sous le pouce. */
export function Popover({ anchor, label, onClose, children }: { anchor: DOMRect; label: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: 'hidden' });
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const el = box.current!;
    const place = () => {
      if (window.innerWidth <= 720) return setStyle({});
      const { offsetWidth: w, offsetHeight: h } = el;
      const below = anchor.bottom + 6 + h <= window.innerHeight - 12;
      setStyle({
        left: Math.max(12, Math.min(anchor.right - w, window.innerWidth - w - 12)),
        top: below ? anchor.bottom + 6 : Math.max(12, anchor.top - 6 - h),
      });
    };
    place();
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    resized?.observe(el);
    return () => resized?.disconnect();
  }, [anchor]);

  useEffect(() => {
    const el = box.current!;
    const items = () => [...el.querySelectorAll<HTMLElement>('[role=menuitem], input')];
    if (!el.contains(document.activeElement)) (items()[0] ?? el).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        close.current();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
      }
    };
    // Le menu est posé à un endroit précis : si la page défile dessous, il n'a plus de sens.
    const onScroll = (e: Event) => !el.contains(e.target as Node) && window.innerWidth > 720 && close.current();
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, []);

  return createPortal(
    <div className="popover-back" onClick={(e) => e.target === e.currentTarget && close.current()}>
      <div ref={box} className="popover" role="menu" aria-label={label} tabIndex={-1} style={style}>
        {children(() => close.current())}
      </div>
    </div>,
    document.body,
  );
}
