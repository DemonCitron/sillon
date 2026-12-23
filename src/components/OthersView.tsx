import { useMemo, useState } from 'react';
import { describeDiscovery, findDiscoveries, playlistSeeds, type DiscoveryQuery } from '../lib/discovery';
import { fetchAudioFeatures } from '../lib/enrich';
import { HttpError, isAbort } from '../lib/http';
import { buildIndex } from '../lib/indexer';
import { compareToMe, extendContext, outsideLibrary, parsePlaylistId, type Comparison } from '../lib/outside';
import type { Recommendation } from '../lib/recommend';
import { familyLabel } from '../lib/social';
import * as sp from '../lib/spotify';
import { toTrack } from '../lib/sync';
import type { FeatureStore, Library, Track } from '../lib/types';
import { useStore } from '../store';
import { JobProgress, useJob } from './job';
import { menuTrack } from './TrackMenu';
import { AsyncButton, PlaylistPicker, PreviewButton, TrackRow } from './ui';

interface Opened {
  id: string;
  name: string;
  owner: string;
  lib: Library;
  features: FeatureStore;
  comparison: Comparison;
}

// Gardée en changeant d'onglet : relire une playlist coûte des requêtes.
let last: Opened | null = null;

const EXTEND_SIZE = 30;
const pct = (x: number) => `${Math.round(x * 100)} %`;

export default function OthersView() {
  const store = useStore();
  const { library, index, history } = store;
  const job = useJob();
  const [link, setLink] = useState('');
  const [open, setOpen] = useState<Opened | null>(last);
  const [recos, setRecos] = useState<Recommendation[] | null>(null);
  const [target, setTarget] = useState('');
  const followed = useMemo(() => (library?.playlists ?? []).filter((p) => !p.owned && !p.collaborative), [library]);
  const linkId = parsePlaylistId(link);

  const read = (id: string) =>
    job.start(async (signal, onProgress) => {
      onProgress('Lecture de la playlist', 0, 0);
      const [meta, raw] = await Promise.all([sp.getPlaylistMeta(id), sp.getPlaylistTracks(id, signal)]).catch((e) => {
        if (e instanceof HttpError && (e.status === 403 || e.status === 404)) {
          throw new Error('Spotify ne laisse pas lire cette playlist : elle est privée, supprimée, ou créée par Spotify lui-même.');
        }
        throw e;
      });
      const tracks = [...new Map(raw.map(toTrack).filter((t): t is Track => !!t).map((t) => [t.id, t])).values()];
      if (!tracks.length) throw new Error('Cette playlist ne contient aucun titre.');
      const lib = outsideLibrary(id, meta.name, tracks);
      const features: FeatureStore = { ...store.features };
      await fetchAudioFeatures(tracks.map((t) => t.id).filter((t) => features[t] === undefined), features, (patch, p) => {
        Object.assign(features, patch);
        onProgress('Analyse du son', p.done, p.total);
      }, signal).catch((e) => {
        // L'analyse du son est un plus : sans elle, la playlist s'ouvre quand même.
        if (isAbort(e)) throw e;
      });
      const comparison = compareToMe(lib, buildIndex(lib, store.tags, features), { library: library!, history, index: index! });
      last = { id, name: meta.name, owner: followed.find((p) => p.id === id)?.ownerName ?? meta.owner.id, lib, features, comparison };
      setOpen(last);
      setRecos(null);
    });

  const extend = () =>
    job.start(async (signal, onProgress) => {
      const ctx = extendContext(open!.lib, { library: library!, history, index: index!, lastfmKey: store.settings.lastfmKey || undefined, onProgress, signal }, store.tags, open!.features);
      setRecos(await findDiscoveries({ source: 'playlist', playlistId: open!.id, unknownArtistsOnly: false }, ctx, EXTEND_SIZE));
    });

  /** La playlist d'origine n'est pas dans ta bibliothèque : la version vivante part de ses artistes principaux. */
  const createLiving = async () => {
    const theirIndex = buildIndex(open!.lib, store.tags, open!.features);
    const query: DiscoveryQuery = { source: 'artists', artists: playlistSeeds(open!.lib, theirIndex, open!.id).seeds.map((s) => s.name), unknownArtistsOnly: false };
    await store.createDiscoveryPlaylist({
      name: `Découvertes · suite de « ${open!.name} »`.slice(0, 90),
      query,
      size: recos!.length,
      recos: recos!,
      isPublic: store.settings.publicByDefault,
      schedule: store.server ? { freq: 'weekly', day: 1, hour: 7 } : null,
    });
  };

  const c = open?.comparison;
  return (
    <>
      <section className="panel reco-form">
        <p className="muted small">
          Ouvre la playlist de quelqu’un d’autre pour voir ce que tu connais déjà, piocher le reste ou la prolonger. Rien n’est ajouté à tes stats.
        </p>
        <div className="row wrap">
          {followed.length > 0 && (
            <label className="field">
              <span>Que tu suis</span>
              <select value={followed.some((p) => p.id === open?.id) ? open!.id : ''} disabled={job.running} onChange={(e) => e.target.value && read(e.target.value)}>
                <option value="">Choisir…</option>
                {followed.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.ownerName ? ` — ${p.ownerName}` : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Ou par son lien</span>
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://open.spotify.com/playlist/…" spellCheck={false} />
          </label>
          <button className="primary" disabled={!linkId || job.running} onClick={() => read(linkId!)}>
            Ouvrir
          </button>
        </div>
        {link.trim() && !linkId && <p className="warn small">Ce n’est pas un lien de playlist Spotify.</p>}
        <JobProgress job={job} />
      </section>

      {open && c && (
        <section className="panel">
          <header>
            <h3>
              <a href={`https://open.spotify.com/playlist/${open.id}`} target="_blank" rel="noreferrer" className="saved-title">
                {open.name}
              </a>{' '}
              <span className="muted">par {open.owner}</span>
            </h3>
          </header>
          <div className="kpis">
            <Kpi value={`${c.known}/${c.total}`} label="titres que tu connais" />
            <Kpi value={pct(c.familiar)} label="titres d’artistes connus" />
            {c.sound !== undefined && <Kpi value={pct(c.sound)} label="proche de ton son habituel" />}
          </div>
          <ul className="small recap-facts">
            {c.families.length > 0 && <li>Genres reconnus : {c.families.slice(0, 4).map(familyLabel).join(', ')}</li>}
            {c.sharedArtists.length > 0 && <li>En commun : {c.sharedArtists.slice(0, 10).join(', ')}</li>}
            {c.newArtists.length > 0 && <li>Nouveaux pour toi : {c.newArtists.slice(0, 10).join(', ')}</li>}
          </ul>
          <div className="bulk">
            <button className="primary small" onClick={extend} disabled={job.running}>
              Prolonger cette playlist
            </button>
            <span className="spacer" />
            <PlaylistPicker value={target} onChange={setTarget} placeholder="Ajouter à…" />
            <AsyncButton
              disabled={!target || !c.unknown.length}
              onClick={async () => {
                const { added, undo } = await store.addToPlaylist(target, c.unknown.map((t) => t.id), c.unknown);
                store.say(`${added} titre(s) ajouté(s) à « ${store.playlistName(target)} ».`, undo);
              }}
            >
              Ajouter les {c.unknown.length} que je ne connais pas
            </AsyncButton>
          </div>
          {c.unknown.length === 0 ? (
            <p className="muted small">Tu connais déjà tout ce qu’elle contient.</p>
          ) : (
            <ul className="rows tall">
              {c.unknown.map((t) => (
                <TrackRow key={t.id} image={t.album.image} title={t.name} subtitle={t.artists.map((a) => a.name).join(', ')} href={sp.trackUrl(t.id)} menu={menuTrack(t)}>
                  <AsyncButton onClick={() => store.queueUri(t.uri)}>+ File</AsyncButton>
                  <AsyncButton title="Liker" onClick={() => store.likeTracks([t.id], [t]).then((undo) => store.say(`« ${t.name} » liké.`, undo))}>
                    ❤
                  </AsyncButton>
                </TrackRow>
              ))}
            </ul>
          )}
        </section>
      )}

      {open && recos && (
        <section className="panel">
          <header>
            <h3>
              {recos.length} titres <span className="muted">{describeDiscovery({ source: 'playlist', unknownArtistsOnly: false }).replace('une playlist', open.name)}</span>
            </h3>
            <AsyncButton className="primary small" disabled={!recos.length} onClick={createLiving}>
              Créer la playlist de découvertes
            </AsyncButton>
          </header>
          <ul className="rows">
            {recos.map((r) => (
              <TrackRow
                key={r.spotify.id}
                image={r.spotify.image ?? r.cover}
                title={r.title}
                subtitle={`${r.artist}${r.because.length ? ` · proche de ${r.because.join(', ')}` : ''}`}
                href={sp.trackUrl(r.spotify.id)}
                menu={{ id: r.spotify.id, name: r.title, artist: r.artist }}
              >
                <PreviewButton url={r.preview} />
                <AsyncButton onClick={() => store.queueUri(r.spotify.uri)}>+ File</AsyncButton>
                <AsyncButton title="Liker" onClick={() => store.likeTracks([r.spotify.id]).then((undo) => store.say(`« ${r.title} » liké.`, undo))}>
                  ❤
                </AsyncButton>
              </TrackRow>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <div className="kpi">
      <span className="kpi-value">{value}</span>
      <span className="kpi-label">{label}</span>
    </div>
  );
}
