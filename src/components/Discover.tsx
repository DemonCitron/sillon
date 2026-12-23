import { useMemo, useState } from 'react';
import { normalizeName } from '../lib/enrich';
import { useHistoryQuery } from '../lib/background';
import { radarArtists, radarTracks, releaseRadar, type Release } from '../lib/radar';
import { describeDiscovery, discoveryName, findDiscoveries, GENRE_IDEAS, type DiscoveryQuery } from '../lib/discovery';
import { artistEssentials, knownSets, type Recommendation } from '../lib/recommend';
import * as sp from '../lib/spotify';
import type { DiscoveryDepth, DiscoverySource, SavedPlaylist } from '../lib/types';
import { useStore } from '../store';
import Deck from './Deck';
import { JobProgress, useJob } from './job';
import OthersView from './OthersView';
import { AsyncButton, ChipSelect, PlaylistPicker, PreviewButton, TrackRow, useSelection } from './ui';

export type DiscoverView = 'reco' | 'others' | 'radar' | 'dig';

export default function Discover({ view, editingId, onCloseEdit }: { view: DiscoverView; editingId: string | null; onCloseEdit: () => void }) {
  const store = useStore();
  const editing = store.saved.find((s) => s.spotifyId === editingId && s.discovery);
  if (store.demo) {
    return (
      <div className="empty">
        <h2>Les découvertes ont besoin de vrais artistes</h2>
        <p className="muted">
          Ici, Sillon part de ce que tu écoutes pour trouver des artistes proches, suivre leurs sorties et prolonger tes playlists. Les artistes de la
          démo sont inventés : connecte ton compte Spotify pour essayer.
        </p>
      </div>
    );
  }
  if (editing) {
    return (
      <div className="discover">
        <Recommendations key={editing.spotifyId} editing={editing} onCloseEdit={onCloseEdit} />
      </div>
    );
  }
  return (
    <div className="discover">
      {view === 'reco' && <Recommendations onCloseEdit={onCloseEdit} />}
      {view === 'others' && <OthersView />}
      {view === 'radar' && <Radar />}
      {view === 'dig' && <Dig />}
    </div>
  );
}

// ---------- Ce que l'utilisateur connaît déjà ----------

function useKnown() {
  const { library, history } = useStore();
  return useMemo(() => knownSets(library, history), [library, history]);
}

// ---------- Recommandations ----------

const SOURCES: { id: DiscoverySource; label: string }[] = [
  { id: 'recent', label: 'Mes écoutes récentes' },
  { id: 'alltime', label: 'Mes favoris de toujours' },
  { id: 'genre', label: 'Un genre' },
  { id: 'artists', label: 'Des artistes précis' },
  { id: 'playlist', label: 'Prolonger une playlist' },
];

const DEPTHS: { id: DiscoveryDepth; label: string }[] = [
  { id: 'popular', label: 'Plutôt connus' },
  { id: 'balanced', label: 'Équilibré' },
  { id: 'deep', label: 'Plutôt confidentiels' },
];

let lastRecos: { recos: Recommendation[]; query: DiscoveryQuery; size: number } | null = null;

/** Recommandations ponctuelles, playlists de découvertes vivantes, et modification de leur recette (`editing`). */
function Recommendations({ editing, onCloseEdit }: { editing?: SavedPlaylist; onCloseEdit: () => void }) {
  const store = useStore();
  const { library, index, history } = store;
  const job = useJob();
  const recipe = editing?.discovery;
  const idOfArtist = useMemo(() => new Map(Object.values(library?.artists ?? {}).map((a) => [a.name, a.id])), [library]);
  const [mode, setMode] = useState<DiscoverySource>(recipe?.source ?? 'recent');
  const [playlistId, setPlaylistId] = useState(recipe?.playlistId ?? '');
  const [artistIds, setArtistIds] = useState<string[]>(() => (recipe?.artists ?? []).map((n) => idOfArtist.get(n) ?? n));
  const [genres, setGenres] = useState<string[]>(recipe?.genres ?? []);
  const [unknownOnly, setUnknownOnly] = useState(recipe?.unknownArtistsOnly ?? true);
  const [depth, setDepth] = useState<DiscoveryDepth>(recipe?.depth ?? 'balanced');
  const [size, setSize] = useState(recipe?.size ?? 30);
  const [result, setResult] = useState(editing ? null : lastRecos);
  const [target, setTarget] = useState('');
  const [name, setName] = useState(editing?.name.replace(store.settings.playlistPrefix, '') ?? '');
  const [nameTouched, setNameTouched] = useState(!!editing);
  const [renewal, setRenewal] = useState<'weekly' | 'monthly' | 'manual'>('weekly');
  // Au doigt, la pile est plus agréable ; à la souris, la liste montre tout d'un coup.
  const [cards, setCards] = useState(() => window.innerWidth <= 720);
  const sel = useSelection(result?.recos.map((r) => r.spotify.id) ?? []);

  const artistOptions = useMemo(
    () => [...(index?.artistCounts.entries() ?? [])].sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ value: id, label: store.artistName(id), count: n })),
    [index, store.artistName],
  );
  const genreCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of index?.tracks ?? []) t.genres.forEach((g) => m.set(g, (m.get(g) ?? 0) + 1));
    return m;
  }, [index]);
  const genreOptions = useMemo(() => [...genreCounts.entries()].sort((a, b) => b[1] - a[1]).map(([g, n]) => ({ value: g, label: g, count: n })), [genreCounts]);
  // Idées de genres peu ou pas présents dans la bibliothèque.
  const ideas = GENRE_IDEAS.filter((g) => (genreCounts.get(g.tag) ?? 0) < 10 && !genres.includes(g.tag));

  const query: DiscoveryQuery = {
    source: mode,
    unknownArtistsOnly: unknownOnly,
    depth,
    ...(mode === 'genre' ? { genres } : {}),
    ...(mode === 'artists' ? { artists: artistIds.map(store.artistName) } : {}),
    ...(mode === 'playlist' ? { playlistId } : {}),
  };
  const incomplete = (mode === 'playlist' && !playlistId) || (mode === 'artists' && !artistIds.length) || (mode === 'genre' && !genres.length);
  const autoName = discoveryName(query, library);
  const shownName = nameTouched ? name : autoName;

  const run = () =>
    job.start(async (signal, onProgress) => {
      const recos = await findDiscoveries(query, { library: library!, history, index: index!, lastfmKey: store.settings.lastfmKey || undefined, onProgress, signal }, size);
      const next = { recos, query, size };
      lastRecos = next;
      setResult(next);
      if (mode === 'playlist') setTarget(playlistId);
      sel.clear();
    });

  const chosen = result?.recos.filter((r) => sel.has(r.spotify.id)) ?? [];
  const targetList = chosen.length ? chosen : result?.recos ?? [];

  const createLiving = async () => {
    if (!result) return;
    const schedule = !store.server || renewal === 'manual' ? null : renewal === 'weekly' ? { freq: 'weekly' as const, day: 1, hour: 7 } : { freq: 'monthly' as const, day: 1, hour: 7 };
    await store.createDiscoveryPlaylist({
      name: (shownName.trim() || discoveryName(result.query, library)).slice(0, 90),
      query: result.query,
      size: result.size,
      recos: targetList,
      isPublic: store.settings.publicByDefault,
      schedule,
    });
  };

  return (
    <>
      <section className="panel reco-form">
        {editing && (
          <div className="edit-banner">
            <span>
              Modification de <strong>{editing.name}</strong>
            </span>
            <button className="ghost small" onClick={onCloseEdit}>
              Fermer
            </button>
          </div>
        )}
        <div className="row wrap">
          <label className="field">
            <span>Point de départ</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as DiscoverySource)}>
              {SOURCES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          {mode === 'playlist' && (
            <label className="field">
              <span>Playlist</span>
              <PlaylistPicker value={playlistId} onChange={setPlaylistId} />
            </label>
          )}
          <label className="field narrow">
            <span>Notoriété</span>
            <select value={depth} onChange={(e) => setDepth(e.target.value as DiscoveryDepth)}>
              {DEPTHS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field narrow">
            <span>Nombre</span>
            <input type="number" min={10} max={80} value={size} onChange={(e) => setSize(Math.max(5, Math.min(80, Number(e.target.value) || 30)))} />
          </label>
        </div>
        {mode === 'artists' && <ChipSelect options={artistOptions} selected={artistIds} onChange={setArtistIds} placeholder="Chercher un artiste de ta bibliothèque…" maxSuggestions={8} />}
        {mode === 'genre' && (
          <>
            <ChipSelect options={genreOptions} selected={genres} onChange={setGenres} placeholder="Un genre : k-pop, shoegaze, afrobeats… (Entrée pour l’ajouter)" maxSuggestions={8} allowCustom />
            {ideas.length > 0 && (
              <div className="chips genre-ideas">
                <span className="muted small">Pas encore chez toi :</span>
                {ideas.map((g) => (
                  <button key={g.tag} className="chip" onClick={() => setGenres([...genres, g.tag])}>
                    {g.label}
                  </button>
                ))}
              </div>
            )}
            {!store.settings.lastfmKey && !store.server && (
              <p className="muted small">Astuce : une clé Last.fm (Réglages) donne de bien meilleurs artistes par genre.</p>
            )}
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={unknownOnly} onChange={(e) => setUnknownOnly(e.target.checked)} />
          Uniquement des artistes que je n’écoute jamais
        </label>
        {editing ? (
          <div className="row wrap">
            <input
              className="name-input"
              value={shownName}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              aria-label="Nom de la playlist"
              maxLength={90}
            />
            <AsyncButton
              className="primary"
              disabled={incomplete}
              onClick={async () => {
                await store.updateDiscovery(editing.spotifyId, { name: shownName.trim() || autoName, query, size });
                onCloseEdit();
              }}
            >
              Enregistrer
            </AsyncButton>
            <span className="muted small">Si le point de départ change, la playlist est renouvelée entièrement.</span>
          </div>
        ) : (
          <div className="row">
            <button className="primary" onClick={run} disabled={job.running || incomplete}>
              Trouver des titres
            </button>
            <span className="muted small">Artistes similaires via Deezer, puis correspondance Spotify. Tout ce que tu connais déjà (bibliothèque et historique) est écarté.</span>
          </div>
        )}
        <JobProgress job={job} />
      </section>

      {result && !editing && (
        <section className="panel">
          <header>
            <h3>
              {result.recos.length} découvertes <span className="muted">{describeDiscovery(result.query, library)}</span>
            </h3>
          </header>
          <div className="create-row">
            <input
              className="name-input"
              value={shownName}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              aria-label="Nom de la playlist de découvertes"
              maxLength={90}
            />
            {store.server && (
              <label className="field narrow">
                <span>Renouveler</span>
                <select value={renewal} onChange={(e) => setRenewal(e.target.value as typeof renewal)}>
                  <option value="weekly">chaque semaine</option>
                  <option value="monthly">chaque mois</option>
                  <option value="manual">à la main</option>
                </select>
              </label>
            )}
            <AsyncButton className="primary" onClick={createLiving} disabled={!result.recos.length}>
              Créer la playlist de découvertes{chosen.length ? ` (${chosen.length})` : ''}
            </AsyncButton>
          </div>
          <p className="muted small">
            Elle arrive dans Mes playlists : chaque titre que tu likes ou ranges dans une playlist y est remplacé par une nouvelle découverte, et rien
            n’est jamais reproposé.
          </p>
          <div className="segmented" role="group" aria-label="Affichage">
            <button className={cards ? 'on' : ''} aria-pressed={cards} onClick={() => setCards(true)}>
              Une par une
            </button>
            <button className={cards ? '' : 'on'} aria-pressed={!cards} onClick={() => setCards(false)}>
              En liste
            </button>
          </div>
          {cards && <Deck recos={result.recos} />}
          {!cards && (
            <>
          <div className="bulk">
            <label className="check">
              <input type="checkbox" checked={sel.all} onChange={sel.toggleAll} /> {chosen.length ? `${chosen.length} sélectionné(s)` : 'Tout sélectionner'}
            </label>
            <span className="spacer" />
            <AsyncButton onClick={() => store.playUris(targetList.map((r) => r.spotify.uri))}>▶ Lire {chosen.length ? 'la sélection' : 'tout'}</AsyncButton>
            <AsyncButton
              onClick={async () => {
                const undo = await store.likeTracks(targetList.map((r) => r.spotify.id));
                store.say(`${targetList.length} titre(s) liké(s).`, undo);
              }}
            >
              ❤ Liker
            </AsyncButton>
            <PlaylistPicker value={target} onChange={setTarget} placeholder="Ajouter à…" />
            <AsyncButton
              disabled={!target}
              onClick={async () => {
                const { added, undo } = await store.addToPlaylist(target, targetList.map((r) => r.spotify.id));
                const skipped = targetList.length - added;
                store.say(`${added} titre(s) ajouté(s) à la playlist${skipped ? ` (${skipped} déjà présent(s))` : ''}.`, undo);
              }}
            >
              Ajouter
            </AsyncButton>
          </div>
          <ul className="rows">
            {result.recos.map((r) => (
              <TrackRow
                key={r.spotify.id}
                image={r.spotify.image ?? r.cover}
                title={r.title}
                subtitle={`${r.artist}${r.because.length ? ` · car tu écoutes ${r.because.join(', ')}` : ''}`}
                href={sp.trackUrl(r.spotify.id)}
                selected={sel.has(r.spotify.id)}
                onSelect={(v) => sel.set(r.spotify.id, v)}
                menu={{ id: r.spotify.id, name: r.title, artist: r.artist }}
              >
                <PreviewButton url={r.preview} />
                <AsyncButton onClick={() => store.queueUri(r.spotify.uri)} title="Ajouter à la file d’attente">
                  + File
                </AsyncButton>
                <AsyncButton onClick={() => store.likeTracks([r.spotify.id]).then((undo) => store.say(`« ${r.title} » liké.`, undo))} title="Liker">
                  ❤
                </AsyncButton>
              </TrackRow>
            ))}
          </ul>
            </>
          )}
        </section>
      )}
    </>
  );
}

// ---------- Radar de sorties ----------

let lastRadar: { releases: Release[]; days: number; at: number } | null = null;

function Radar() {
  const store = useStore();
  const { library, index } = store;
  const job = useJob();
  const [days, setDays] = useState(30);
  const [result, setResult] = useState(lastRadar);
  const artists = useMemo(() => (library && index ? radarArtists(library, index) : []), [library, index]);
  const knownAlbums = useMemo(() => new Set(Object.values(library?.tracks ?? {}).filter((t) => t.likedAt).map((t) => t.album.id)), [library]);

  const run = () =>
    job.start(async (signal, onProgress) => {
      const releases = await releaseRadar(artists, days, (d, t) => onProgress('Sorties de tes artistes', d, t), signal);
      const next = { releases, days, at: Date.now() };
      lastRadar = next;
      setResult(next);
    });

  const buildPlaylist = async () => {
    if (!result) return;
    const uris = await radarTracks(result.releases, 'all');
    const name = `Radar de sorties · ${new Date().toLocaleDateString('fr-FR')}`;
    const { count, undo } = await store.createSimplePlaylist(name, `Les sorties des ${result.days} derniers jours de mes artistes — Sillon`, uris);
    store.say(`Playlist « ${name} » créée (${count} titres).`, undo);
  };

  return (
    <>
      <section className="panel reco-form">
        <p className="muted small">
          Surveille {artists.length} artistes : ceux que tu suis, ceux de tes tops et les plus présents dans ta bibliothèque.
          Spotify ne fournit plus de flux de nouveautés aux petites apps : on interroge chaque artiste (≈ {Math.ceil((artists.length * 2 * 0.3) / 60)} min).
        </p>
        <div className="row">
          <label className="field narrow">
            <span>Période</span>
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={14}>14 derniers jours</option>
              <option value={30}>30 derniers jours</option>
              <option value={90}>3 derniers mois</option>
            </select>
          </label>
          <button className="primary" onClick={run} disabled={job.running || !artists.length}>
            Scanner les sorties
          </button>
        </div>
        <JobProgress job={job} />
      </section>
      {result && (
        <section className="panel">
          <header>
            <h3>
              {result.releases.length} sorties <span className="muted">sur {result.days} jours</span>
            </h3>
            {result.releases.length > 0 && (
              <AsyncButton className="primary small" onClick={buildPlaylist}>
                Créer la playlist des sorties
              </AsyncButton>
            )}
          </header>
          <div className="releases">
            {result.releases.map((r) => (
              <article key={r.album.id} className="release">
                <img src={r.album.images?.[1]?.url ?? r.album.images?.[0]?.url} alt="" loading="lazy" />
                <div className="release-body">
                  <a href={sp.albumUrl(r.album.id)} target="_blank" rel="noreferrer" className="tl-title">
                    {r.album.name}
                  </a>
                  <span className="tl-sub">{r.album.artists.map((a) => a.name).join(', ')}</span>
                  <span className="muted small">
                    {r.album.album_type === 'single' ? (r.album.total_tracks > 1 ? 'EP' : 'Single') : 'Album'} ·{' '}
                    {new Date(r.album.release_date).toLocaleDateString('fr-FR')}
                    {knownAlbums.has(r.album.id) && ' · déjà liké'}
                  </span>
                  <span className="row">
                    <AsyncButton onClick={() => store.playContext(r.album.uri)}>▶ Lire</AsyncButton>
                    <AsyncButton onClick={() => sp.saveToLibrary([r.album.uri]).then(() => store.say(`« ${r.album.name} » ajouté à ta bibliothèque.`, () => sp.removeFromLibrary([r.album.uri])))}>
                      + Bibliothèque
                    </AsyncButton>
                  </span>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

// ---------- À creuser ----------

function Dig() {
  const store = useStore();
  const { library, index, history } = store;
  const known = useKnown();
  const [open, setOpen] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Record<string, Recommendation[]>>({});
  const job = useJob();

  const listened = useHistoryQuery('stats', history, [{ from: 0, to: Infinity }]);

  // Artistes très écoutés (historique) ou dans tes tops, mais presque absents de ta bibliothèque.
  const artists = useMemo(() => {
    if (!library || !index) return [];
    const inLib = new Map<string, number>();
    for (const [id, n] of index.artistCounts) inLib.set(normalizeName(library.artists[id]?.name ?? ''), n);
    const rows: { name: string; why: string; score: number }[] = [];
    for (const a of listened?.topArtists ?? []) {
      const n = inLib.get(normalizeName(a.key)) ?? 0;
      if (n <= 2 && a.ms > 2 * 3_600_000) rows.push({ name: a.key, why: `${Math.round(a.ms / 3_600_000)} h d’écoute, ${n} titre(s) chez toi`, score: a.ms });
    }
    for (const a of Object.values(library.artists)) {
      const best = Math.min(...Object.values(a.topRanks).map((r) => r!), 99);
      const n = index.artistCounts.get(a.id) ?? 0;
      if (best <= 50 && n <= 2 && !rows.some((r) => normalizeName(r.name) === normalizeName(a.name))) {
        rows.push({ name: a.name, why: `n°${best} de tes tops, ${n} titre(s) chez toi`, score: (51 - best) * 1e5 });
      }
    }
    return rows.sort((a, b) => b.score - a.score).slice(0, 20);
  }, [library, index, listened]);

  // Albums dont tu as liké plusieurs titres sans les avoir tous.
  const albums = useMemo(() => {
    if (!index) return [];
    const m = new Map<string, { album: (typeof index.tracks)[number]['track']['album']; artist: string; liked: number }>();
    for (const t of index.tracks) {
      if (!t.track.likedAt) continue;
      const e = m.get(t.track.album.id) ?? { album: t.track.album, artist: t.track.artists[0]?.name ?? '', liked: 0 };
      e.liked++;
      m.set(t.track.album.id, e);
    }
    return [...m.values()]
      .filter((e) => e.liked >= 3 && (e.album.totalTracks ?? 0) >= e.liked + 3)
      .sort((a, b) => b.liked - a.liked)
      .slice(0, 24);
  }, [index]);

  const explore = (name: string) => {
    setOpen(open === name ? null : name);
    if (tracks[name] || open === name) return;
    void job.start(async (signal, onProgress) => {
      onProgress(`Titres phares de ${name}`, 0, 0);
      const list = await artistEssentials(name, known.ids, signal);
      setTracks((t) => ({ ...t, [name]: list }));
    });
  };

  return (
    <div className="grid wide-first">
      <section className="panel">
        <header>
          <h3>Artistes à creuser</h3>
          <span className="muted small">tu les écoutes beaucoup, mais tu n’en as presque rien gardé</span>
        </header>
        {artists.length === 0 ? (
          <p className="muted small">Rien à creuser pour l’instant (importe ton historique pour des suggestions plus fines).</p>
        ) : (
          <ul className="dig-list">
            {artists.map((a) => (
              <li key={a.name}>
                <button className={open === a.name ? 'dig-head open' : 'dig-head'} onClick={() => explore(a.name)}>
                  <strong>{a.name}</strong>
                  <span className="muted small">{a.why}</span>
                  <span aria-hidden>{open === a.name ? '▾' : '▸'}</span>
                </button>
                {open === a.name && (
                  <>
                    <JobProgress job={job} />
                    {tracks[a.name] && (
                      <ul className="rows">
                        {tracks[a.name].length === 0 && <li className="muted small">Tu as déjà tous ses titres phares.</li>}
                        {tracks[a.name].map((r) => (
                          <TrackRow key={r.spotify.id} image={r.spotify.image ?? r.cover} title={r.title} subtitle={r.album} href={sp.trackUrl(r.spotify.id)} menu={{ id: r.spotify.id, name: r.title, artist: r.artist }}>
                            <PreviewButton url={r.preview} />
                            <AsyncButton onClick={() => store.queueUri(r.spotify.uri)}>+ File</AsyncButton>
                            <AsyncButton onClick={() => store.likeTracks([r.spotify.id]).then((undo) => store.say(`« ${r.title} » liké.`, undo))}>❤</AsyncButton>
                          </TrackRow>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel">
        <header>
          <h3>Albums à écouter en entier</h3>
          <span className="muted small">tu en as liké plusieurs titres, pas tous</span>
        </header>
        {albums.length === 0 ? (
          <p className="muted small">Aucun album concerné.</p>
        ) : (
          <ul className="rows">
            {albums.map((a) => (
              <TrackRow key={a.album.id} image={a.album.image} title={a.album.name} subtitle={a.artist} href={sp.albumUrl(a.album.id)} meta={`${a.liked}/${a.album.totalTracks} likés`}>
                <AsyncButton onClick={() => store.playContext(`spotify:album:${a.album.id}`)}>▶ Lire</AsyncButton>
              </TrackRow>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
