import { useEffect, useRef, useState } from 'react';
import { toTrack } from '../lib/sync';
import * as sp from '../lib/spotify';
import { useStore } from '../store';
import Icon from './icons';
import Overlay from './Overlay';
import { AsyncButton, PlaylistPicker } from './ui';

const fmt = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Mini-lecteur Spotify Connect : pilote l'appareil actif (téléphone, ordi, enceinte). Premium requis. */
export default function PlayerBar() {
  const { playerTick, bumpPlayer, needsReauth } = useStore();
  const [state, setState] = useState<sp.PlaybackState | null | undefined>(undefined);
  const [devices, setDevices] = useState<sp.Device[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [full, setFull] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const fetchedAt = useRef(Date.now());

  const poll = async () => {
    if (document.hidden || needsReauth) return;
    try {
      const s = await sp.getPlayback();
      fetchedAt.current = Date.now();
      setState(s ?? null);
      // Pas d'appareil actif : état normal, pas une erreur.
      if (!s) setDevices(await sp.getDevices().catch(() => []));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void poll();
    const t = setInterval(poll, 8000);
    return () => clearInterval(t);
  }, [playerTick, needsReauth]);

  // Interpolation locale de la progression entre deux sondages.
  useEffect(() => {
    if (!state?.is_playing) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state?.is_playing]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    bumpPlayer();
  };

  if (hidden || state === undefined || needsReauth) return null;

  const item = state?.item;
  const progress = state ? Math.min((state.progress_ms ?? 0) + (state.is_playing ? now - fetchedAt.current : 0), item?.duration_ms ?? 0) : 0;

  const controls = state && (
    <div className="pb-controls">
      <button className="ghost small icon" onClick={() => act(sp.previousTrack)} aria-label="Précédent">
        ⏮
      </button>
      <button className="primary small icon" onClick={() => act(state.is_playing ? sp.pause : sp.resume)} aria-label={state.is_playing ? 'Pause' : 'Lecture'}>
        {state.is_playing ? '❚❚' : '▶'}
      </button>
      <button className="ghost small icon" onClick={() => act(sp.nextTrack)} aria-label="Suivant">
        ⏭
      </button>
    </div>
  );
  const artists = item?.artists?.map((a) => a.name).join(', ');

  return (
    <div className={state ? 'playerbar' : 'playerbar idle'} role="region" aria-label="Lecteur Spotify">
      {full && state && item && (
        <Overlay label="Lecture en cours" className="now-playing" onClose={() => setFull(false)}>
          <button className="icon-button np-close" onClick={() => setFull(false)} aria-label="Réduire le lecteur">
            <Icon name="close" />
          </button>
          <div className={state.is_playing ? 'np-record playing' : 'np-record'}>
            <Record progress={item.duration_ms ? progress / item.duration_ms : 0} />
            {item.album?.images?.[0] ? <img src={item.album.images[0].url} alt={`Pochette de ${item.album.name}`} /> : <span className="np-blank" />}
          </div>
          <div className="np-info">
            <a className="np-title" href={item.id ? sp.trackUrl(item.id) : undefined} target="_blank" rel="noreferrer">
              {item.name}
            </a>
            <span className="muted">{artists}</span>
          </div>
          <div className="np-time small muted">
            <span>{fmt(progress)}</span>
            <span>{fmt(item.duration_ms)}</span>
          </div>
          {controls}
          {item.id && item.type !== 'episode' && <TrackActions key={item.id} item={item} />}
          <span className="muted small">sur {state.device.name}</span>
          {error && <span className="error-text small">{error}</span>}
        </Overlay>
      )}
      {!state ? (
        <div className="pb-empty">
          <span className="muted small">Aucune lecture en cours.</span>
          {devices && devices.length > 0 ? (
            <>
              <span className="muted small">Lire sur :</span>
              {devices.map((d) => (
                <button key={d.id ?? d.name} className="ghost small" disabled={!d.id} onClick={() => act(() => sp.transferPlayback(d.id!))}>
                  {d.name}
                </button>
              ))}
            </>
          ) : (
            <span className="muted small">Ouvre Spotify sur un appareil pour piloter la lecture d’ici.</span>
          )}
        </div>
      ) : (
        <>
          <button className="pb-open" onClick={() => setFull(true)} disabled={!item} aria-label="Agrandir le lecteur" title="Agrandir">
            {item?.album?.images?.[0] ? <img src={item.album.images[item.album.images.length - 1].url} alt="" /> : <Icon name="expand" />}
            <span className="pb-info">
              <span className="pb-title">{item?.name ?? '—'}</span>
              <span className="tl-sub">
                {artists} · sur {state.device.name}
              </span>
            </span>
          </button>
          {controls}
          {item?.id && item.type !== 'episode' && <TrackActions key={item.id} item={item} />}
          {item && (
            <div className="pb-progress">
              <span className="small muted">{fmt(progress)}</span>
              <div className="progress">
                <div className="progress-fill" style={{ width: `${(progress / item.duration_ms) * 100}%` }} />
              </div>
              <span className="small muted">{fmt(item.duration_ms)}</span>
            </div>
          )}
        </>
      )}
      {error && <span className="error-text small pb-error">{error}</span>}
      <button className="ghost small icon pb-close" onClick={() => setHidden(true)} aria-label="Masquer le lecteur">
        ✕
      </button>
    </div>
  );
}

/** Vinyle dont le sillon se remplit avec le morceau. */
function Record({ progress }: { progress: number }) {
  const r = 92;
  const turn = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={`Morceau écouté à ${Math.round(progress * 100)} %`}>
      <g className="np-spin">
        <circle className="np-vinyl" cx="100" cy="100" r="98" />
        {[46, 54, 62, 70, 78].map((x) => (
          <circle key={x} className="np-groove" cx="100" cy="100" r={x} strokeDasharray={`${x * 5} ${x * 1.28}`} />
        ))}
        <circle className="np-label" cx="100" cy="100" r="30" />
      </g>
      <circle className="np-track" cx="100" cy="100" r={r} />
      <circle className="np-progress" cx="100" cy="100" r={r} strokeDasharray={turn} strokeDashoffset={turn * (1 - Math.min(1, progress))} transform="rotate(-90 100 100)" />
    </svg>
  );
}

/** ❤ et « ajouter à une playlist » pour le titre en cours. */
function TrackActions({ item }: { item: sp.RawTrack }) {
  const store = useStore();
  const id = item.id!;
  const known = store.library?.tracks[id];
  // Liké dans l'app Spotify depuis la dernière synchro ? On demande directement à Spotify.
  const [liked, setLiked] = useState(!!known?.likedAt);
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    let on = true;
    sp.libraryContains([item.uri]).then(([v]) => on && setLiked(v)).catch(() => undefined);
    return () => {
      on = false;
    };
  }, [item.uri]);

  const track = toTrack(item);
  const toggle = async () => {
    const undo = liked ? await store.unlikeTracks([id]) : await store.likeTracks([id], track ? [track] : undefined);
    setLiked(!liked);
    store.say(liked ? `« ${item.name} » retiré de tes likés.` : `« ${item.name} » liké.`, () => undo().then(() => setLiked(liked)));
  };
  const add = async (playlistId: string) => {
    if (!playlistId) return;
    setAdding(false);
    try {
      const { added, undo } = await store.addToPlaylist(playlistId, [id], track ? [track] : undefined);
      store.say(added ? `« ${item.name} » ajouté à « ${store.playlistName(playlistId)} ».` : `« ${item.name} » est déjà dans cette playlist.`, undo);
    } catch (e) {
      store.report(e);
    }
  };

  return (
    <div className="pb-actions">
      <AsyncButton className={liked ? 'ghost small icon liked' : 'ghost small icon'} onClick={toggle} title={liked ? 'Retirer de tes titres likés' : 'Ajouter à tes titres likés'}>
        {liked ? '❤' : '♡'}
        <span className="sr-only">{liked ? 'Retirer le like' : 'Liker'}</span>
      </AsyncButton>
      {adding ? (
        <PlaylistPicker value="" onChange={add} placeholder="Ajouter à…" />
      ) : (
        <button className="ghost small icon" onClick={() => setAdding(true)} aria-label="Ajouter à une playlist" title="Ajouter à une playlist">
          ＋
        </button>
      )}
    </div>
  );
}
