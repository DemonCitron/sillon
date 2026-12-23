import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAmbientColor } from '../lib/ambient';
import { toTrack } from '../lib/sync';
import * as sp from '../lib/spotify';
import { transition } from '../lib/transition';
import { useStore } from '../store';
import Icon from './icons';
import Overlay from './Overlay';
import TrackMenu, { Popover } from './TrackMenu';
import { AsyncButton } from './ui';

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
      setNow(Date.now());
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

  const item = state?.item;
  const cover = item?.album?.images?.[0]?.url;
  const ambient = useAmbientColor(full ? cover : undefined);
  // Le mini-lecteur se tire vers le haut pour s'ouvrir en grand.
  const pull = useRef<{ y: number; id: number } | null>(null);
  const resize = (big: boolean) => transition(() => setFull(big));

  if (hidden || state === undefined || needsReauth) return null;

  const progress = state ? Math.max(0, Math.min((state.progress_ms ?? 0) + (state.is_playing ? now - fetchedAt.current : 0), item?.duration_ms ?? 0)) : 0;
  /** Applique tout de suite un réglage à l'écran : Spotify met parfois une seconde à le confirmer. */
  const patch = (p: Partial<sp.PlaybackState>) => setState((s) => (s ? { ...s, ...p } : s));
  const seek = (ms: number) => {
    fetchedAt.current = Date.now();
    setNow(Date.now());
    patch({ progress_ms: ms });
    void act(() => sp.seek(ms));
  };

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
  const isTrack = !!item?.id && item.type !== 'episode';

  return (
    <div className={state ? 'playerbar' : 'playerbar idle'} role="region" aria-label="Lecteur Spotify">
      {full && state && item && (
        <Overlay label="Lecture en cours" className="now-playing" onClose={() => resize(false)} style={ambient ? ({ '--ambient': ambient } as React.CSSProperties) : undefined}>
          <PullDown onClose={() => setFull(false)}>
            <button className="icon-button np-close" onClick={() => resize(false)} aria-label="Réduire le lecteur">
              <Icon name="close" />
            </button>
            <div className="np-handle">
              <div className={state.is_playing ? 'np-record playing' : 'np-record'}>
                <Record progress={item.duration_ms ? progress / item.duration_ms : 0} />
                {cover ? <img className="np-cover" src={cover} alt={`Pochette de ${item.album.name}`} draggable={false} /> : <span className="np-blank" />}
              </div>
            </div>
            <div className="np-info">
              <a className="np-title" href={item.id ? sp.trackUrl(item.id) : undefined} target="_blank" rel="noreferrer">
                {item.name}
              </a>
              <span className="muted">{artists}</span>
            </div>
            <div className="np-seek">
              <Seek key={item.id ?? item.name} progress={progress} duration={item.duration_ms} onSeek={seek} />
              <div className="np-time small muted">
                <span>{fmt(progress)}</span>
                <span>{fmt(item.duration_ms)}</span>
              </div>
            </div>
            <div className="np-main">
              <button
                className={state.shuffle_state ? 'icon-button on' : 'icon-button'}
                aria-pressed={state.shuffle_state}
                aria-label="Lecture aléatoire"
                title="Lecture aléatoire"
                onClick={() => {
                  patch({ shuffle_state: !state.shuffle_state });
                  void act(() => sp.setShuffle(!state.shuffle_state));
                }}
              >
                <Icon name="shuffle" />
              </button>
              {controls}
              {isTrack ? <TrackActions key={item.id} item={item} /> : <span className="icon-button" />}
            </div>
            <div className="np-foot">
              <DevicePicker device={state.device} onPick={(d) => act(() => sp.transferPlayback(d.id!, state.is_playing))} />
              {state.device.supports_volume !== false && state.device.volume_percent !== null && (
                <Volume
                  key={state.device.id}
                  value={state.device.volume_percent}
                  onChange={(v) => {
                    patch({ device: { ...state.device, volume_percent: v } });
                    void act(() => sp.setVolume(v));
                  }}
                />
              )}
            </div>
            {error && <span className="error-text small">{error}</span>}
          </PullDown>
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
          <button
            className="pb-open"
            onClick={() => resize(true)}
            onPointerDown={(e) => (pull.current = { y: e.clientY, id: e.pointerId })}
            onPointerMove={(e) => {
              if (pull.current?.id !== e.pointerId || pull.current.y - e.clientY < 28) return;
              pull.current = null;
              if (item) resize(true);
            }}
            onPointerUp={() => (pull.current = null)}
            onPointerCancel={() => (pull.current = null)}
            disabled={!item}
            aria-label="Agrandir le lecteur"
            title="Agrandir"
          >
            {cover ? <img className={full ? undefined : 'pb-cover'} src={item!.album!.images![item!.album!.images!.length - 1].url} alt="" draggable={false} /> : <Icon name="expand" />}
            <span className="pb-info">
              <span className="pb-title">{item?.name ?? '—'}</span>
              <span className="tl-sub">
                {artists} · sur {state.device.name}
              </span>
            </span>
          </button>
          {controls}
          {isTrack && <TrackActions key={item!.id} item={item!} />}
          {item && (
            <div className="pb-progress">
              <span className="small muted">{fmt(progress)}</span>
              <Seek key={item.id ?? item.name} progress={progress} duration={item.duration_ms} onSeek={seek} />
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

/** Curseur dont la valeur suit le doigt, et ne part vers Spotify qu'une fois le geste fini. */
function useDraft(value: number, commit: (v: number) => void) {
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const change = (v: number) => {
    setDraft(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      commit(v);
      setDraft(null);
    }, 250);
  };
  return [draft ?? value, change] as const;
}

function Seek({ progress, duration, onSeek }: { progress: number; duration: number; onSeek: (ms: number) => void }) {
  const [value, change] = useDraft(progress, onSeek);
  return (
    <input
      type="range"
      className="slider"
      min={0}
      max={duration || 1}
      step={1000}
      value={value}
      style={{ '--v': `${duration ? (value / duration) * 100 : 0}%` } as React.CSSProperties}
      aria-label="Position dans le titre"
      aria-valuetext={`${fmt(value)} sur ${fmt(duration)}`}
      onChange={(e) => change(Number(e.target.value))}
    />
  );
}

function Volume({ value: actual, onChange }: { value: number; onChange: (v: number) => void }) {
  const [value, change] = useDraft(actual, onChange);
  return (
    <label className="np-volume">
      <Icon name="volume" />
      <input type="range" className="slider" min={0} max={100} value={value} style={{ '--v': `${value}%` } as React.CSSProperties} aria-label="Volume" aria-valuetext={`${value} %`} onChange={(e) => change(Number(e.target.value))} />
    </label>
  );
}

function DevicePicker({ device, onPick }: { device: sp.Device; onPick: (d: sp.Device) => void }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const [list, setList] = useState<sp.Device[] | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const open = () => {
    setAt(button.current!.getBoundingClientRect());
    setList(null);
    sp.getDevices().then(setList, () => setList([]));
  };
  return (
    <>
      <button ref={button} className="ghost small" aria-haspopup="menu" aria-expanded={!!at} aria-label={`Appareil : ${device.name}. Changer`} onClick={open}>
        <Icon name="device" size={16} /> {device.name}
      </button>
      {at && (
        <Popover
          anchor={at}
          label="Écouter sur"
          onClose={() => {
            setAt(null);
            button.current?.focus();
          }}
        >
          {(close) => (
            <>
              <div className="popover-head">
                <strong>Écouter sur</strong>
              </div>
              {list?.map((d) => (
                <button
                  key={d.id ?? d.name}
                  role="menuitem"
                  aria-current={d.is_active || undefined}
                  disabled={!d.id}
                  onClick={() => {
                    close();
                    if (!d.is_active) onPick(d);
                  }}
                >
                  {d.name}
                  {d.is_active && <span className="muted small">en cours</span>}
                </button>
              ))}
              {!list && <p className="muted small">Recherche des appareils…</p>}
              {list?.length === 0 && <p className="muted small">Aucun autre appareil. Ouvre Spotify dessus pour le voir ici.</p>}
            </>
          )}
        </Popover>
      )}
    </>
  );
}

/** Tirer le lecteur vers le bas le referme. Le geste part de la pochette, pour laisser les curseurs tranquilles. */
function PullDown({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const [dy, setDy] = useState(0);
  const start = useRef<{ y: number; id: number } | null>(null);
  const end = () => {
    if (!start.current) return;
    start.current = null;
    if (dy > 110) onClose();
    else setDy(0);
  };
  return (
    <div
      className={start.current ? 'np-body dragging' : 'np-body'}
      style={dy ? { transform: `translateY(${dy}px)`, opacity: 1 - Math.min(0.6, dy / 500) } : undefined}
      onPointerDown={(e) => {
        const from = e.target as HTMLElement;
        if (!from.closest('.np-handle')) return;
        start.current = { y: e.clientY, id: e.pointerId };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => start.current?.id === e.pointerId && setDy(Math.max(0, e.clientY - start.current.y))}
      onPointerUp={end}
      onPointerCancel={() => {
        start.current = null;
        setDy(0);
      }}
    >
      {children}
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

/** ❤ et menu d'actions pour le titre en cours. */
function TrackActions({ item }: { item: sp.RawTrack }) {
  const store = useStore();
  const id = item.id!;
  const known = store.library?.tracks[id];
  // Liké dans l'app Spotify depuis la dernière synchro ? On demande directement à Spotify.
  const [liked, setLiked] = useState(!!known?.likedAt);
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
  return (
    <div className="pb-actions">
      <AsyncButton className={liked ? 'ghost small icon liked' : 'ghost small icon'} onClick={toggle} title={liked ? 'Retirer de tes titres likés' : 'Ajouter à tes titres likés'}>
        {liked ? '❤' : '♡'}
        <span className="sr-only">{liked ? 'Retirer le like' : 'Liker'}</span>
      </AsyncButton>
      <TrackMenu track={{ id, name: item.name, artist: item.artists?.map((a) => a.name).join(', ') ?? '', track: track ?? undefined }} />
    </div>
  );
}
