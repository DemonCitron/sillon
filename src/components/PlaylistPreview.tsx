import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { describeRule, generate, SPOTIFY_MAX_TRACKS } from '../lib/generator';
import { playlistUrl } from '../lib/spotify';
import type { Rule, SavedPlaylist } from '../lib/types';
import { useStore } from '../store';
import { totalDuration, TrackList } from './ui';
import { EnergyCurve } from './visuals';

const PEEK = 8;

/**
 * Aperçu d'une playlist générée : on peut retirer des titres, relancer le tirage,
 * renommer, puis créer la playlist sur Spotify (ou réécrire `editing`, la playlist Sillon en cours de modification).
 */
export default function PlaylistPreview({
  rule: liveRule,
  pool,
  defaultName,
  onReroll,
  editing,
  folded,
}: {
  rule: Rule;
  pool?: string[];
  defaultName?: string;
  onReroll?: () => void;
  editing?: SavedPlaylist;
  /** Montre d'abord les premiers titres : la page continue en dessous. */
  folded?: boolean;
}) {
  const store = useStore();
  const index = store.index!;
  // Les curseurs restent fluides : l'aperçu se recalcule juste après, sans bloquer la saisie.
  const rule = useDeferredValue(liveRule);
  const stale = rule !== liveRule;
  const poolSet = useMemo(() => (pool ? new Set(pool) : undefined), [pool]);
  const auto = useMemo(() => describeRule(rule, store.artistName, store.playlistName), [rule, store.artistName, store.playlistName]);

  // Titres retirés de l'aperçu : remplacés par d'autres, et mémorisés comme exclus dans la recette.
  const [removed, setRemoved] = useState<string[]>([]);
  const effectiveRule = useMemo<Rule>(() => (removed.length ? { ...rule, excluded: [...(rule.excluded ?? []), ...removed] } : rule), [rule, removed]);
  const result = useMemo(() => generate(index, effectiveRule, poolSet), [index, effectiveRule, poolSet]);
  const [name, setName] = useState(defaultName ?? auto.name);
  // En modification, le nom existant ne suit pas les filtres.
  const [nameTouched, setNameTouched] = useState(!!editing);
  const [isPublic, setPublic] = useState(editing?.isPublic ?? store.settings.publicByDefault);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState(!folded);

  // Le nom suit les filtres tant que l'utilisateur ne l'a pas modifié.
  useEffect(() => {
    if (!nameTouched) setName(defaultName ?? auto.name);
  }, [auto.name, defaultName, nameTouched]);
  useEffect(() => {
    setRemoved([]);
    setCreated(null);
  }, [rule, poolSet]);

  const tracks = result.tracks;
  // Un ou deux titres de plus ne valent pas un bouton.
  const cut = !unfolded && tracks.length > PEEK + 2;
  const shown = useMemo(() => (cut ? tracks.slice(0, PEEK) : tracks), [tracks, cut]);
  const short = (result.stages ?? []).filter((s) => s.minutes < s.wanted * 0.75);
  const djInfo = !!rule.stages?.length || rule.sort === 'harmonic' || rule.sort === 'energy_arc' || rule.sort === 'tempo_asc' || rule.sort === 'tempo_desc';
  const fullName = `${store.settings.playlistPrefix}${name.trim() || auto.name}`.slice(0, 100);
  const nameTaken = useMemo(
    () =>
      !created &&
      [...(store.library?.playlists ?? []), ...store.saved.map((s) => ({ id: s.spotifyId, name: s.name }))]
        .filter((p) => p.id !== editing?.spotifyId)
        .some((p) => p.name.toLowerCase() === fullName.toLowerCase()),
    [created, fullName, store.library, store.saved, editing],
  );

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = { name: name.trim() || auto.name, description: auto.description, isPublic, tracks, rule: effectiveRule, pool };
      const saved = editing ? await store.updateLivingPlaylist(editing.spotifyId, p) : await store.createPlaylist(p);
      setCreated(saved.spotifyId);
      if (!editing) {
        const undo = store.undoCreation(saved.spotifyId);
        store.say(`« ${saved.name} » créée sur Spotify.`, () => undo().then(() => setCreated(null)));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={stale ? 'preview stale' : 'preview'}>
      <div className="preview-head">
        <div>
          <h3>
            {tracks.length} titres <span className="muted">· {totalDuration(tracks)}</span>
          </h3>
          <p className="muted small">
            {result.matchedCount} titres correspondent aux critères
            {tracks.length >= SPOTIFY_MAX_TRACKS && ' · Spotify s’arrête à 10 000 par playlist'}
            {result.duplicatesRemoved > 0 && (
              <span title="Autres versions d’un morceau déjà retenu (remaster, single / album…). Désactivable dans « Mise en forme ».">
                {` · ${result.duplicatesRemoved} doublon(s) écarté(s)`}
              </span>
            )}
            {removed.length > 0 && ` · ${removed.length} retiré(s) à la main`}
            {result.missingFeatures > 0 &&
              ` · ${result.missingFeatures} pas encore analysés`}
          </p>
        </div>
        <span className="row">
          {tracks.length > 0 && (
            <button
              className="ghost"
              onClick={() => (created ? store.playContext(`spotify:playlist:${created}`) : store.playUris(tracks.map((t) => t.track.uri)))}
              title={created ? 'Lire la playlist sur ton appareil Spotify actif' : `Lire sur ton appareil Spotify actif, sans créer la playlist${tracks.length > 200 ? ' (les 200 premiers titres)' : ''}`}
            >
              ▶ Écouter
            </button>
          )}
          {onReroll && tracks.length > 0 && (
            <button className="ghost" onClick={onReroll} title="Nouveau tirage avec les mêmes critères">
              🎲 Autre tirage
            </button>
          )}
        </span>
      </div>

      {result.stages && tracks.length > 0 && (
        <p className="small muted">
          {result.stages.map((s) => `${s.label} : ${s.count} titres, ${s.minutes} min`).join(' → ')}
        </p>
      )}
      {short.length > 0 && tracks.length > 0 && (
        <p className="warn small">Pas assez de titres pour remplir : {short.map((s) => `${s.label} (${s.minutes} min sur ${s.wanted})`).join(', ')}. Élargis l’énergie ou les critères.</p>
      )}

      {tracks.length === 0 ? (
        <p className="empty-inline">Aucun titre ne correspond. Élargis un peu les critères.</p>
      ) : (
        <>
          <div className="create-row">
            <input
              className="name-input"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              aria-label="Nom de la playlist"
              maxLength={100}
            />
            <label className="check">
              <input type="checkbox" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} /> Publique
            </label>
            {created ? (
              <>
                <button className="ghost" onClick={() => store.openEditor(created)}>
                  Modifier à la main
                </button>
                <a className="button primary" href={playlistUrl(created)} target="_blank" rel="noreferrer">
                  Ouvrir dans Spotify ↗
                </a>
              </>
            ) : (
              <button className="primary" onClick={create} disabled={busy}>
                {editing ? (busy ? 'Enregistrement…' : 'Enregistrer les modifications') : busy ? 'Création…' : 'Créer sur Spotify'}
              </button>
            )}
          </div>
          {nameTaken && <p className="warn small">Une playlist porte déjà ce nom sur ton compte : Spotify en créera une deuxième.</p>}
          {created && (
            <p className="success small">
              {editing ? 'Modifications enregistrées sur Spotify.' : 'Playlist créée. Tu la retrouves dans « Playlists » pour l’actualiser plus tard.'}
            </p>
          )}
          {error && <p className="error-text small">{error}</p>}
          <EnergyCurve tracks={tracks} />
          <TrackList
            tracks={shown}
            showDjInfo={djInfo}
            onPlay={(i) => store.playUris(tracks.map((t) => t.track.uri), i)}
            onRemove={
              created
                ? undefined
                : (id) => {
                    setRemoved([...removed, id]);
                    store.say(`« ${index.byId.get(id)?.track.name ?? 'Titre'} » retiré et remplacé.`, async () => setRemoved((r) => r.filter((x) => x !== id)));
                  }
            }
            removeHint="Retirer (remplacé par un autre titre s’il en reste, et jamais remis lors des actualisations)"
          />
          {folded && tracks.length > PEEK + 2 && (
            <button className="ghost" onClick={() => setUnfolded(!unfolded)}>
              {cut ? `Voir les ${tracks.length} titres` : 'Réduire la liste'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
