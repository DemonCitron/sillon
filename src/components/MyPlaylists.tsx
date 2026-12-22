import { useEffect, useState } from 'react';
import { describeSchedule } from '../lib/automations';
import { describeDiscovery, feedbackSummary } from '../lib/discovery';
import { describeRule } from '../lib/generator';
import { playlistUrl } from '../lib/spotify';
import type { Rule, SavedPlaylist } from '../lib/types';
import { useStore } from '../store';
import { AutoPlaylistCards, SchedulePicker } from './Automations';
import CoverPicker from './CoverPicker';
import PlaylistEditor from './PlaylistEditor';

export default function MyPlaylists({ onEdit, onDuplicate }: { onEdit: (s: SavedPlaylist) => void; onDuplicate: (r: Rule) => void }) {
  const store = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(store.editRequest?.id ?? null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [cover, setCover] = useState<string | null>(null);

  // Ouverture demandée depuis ailleurs (ex. juste après la création d'une playlist).
  useEffect(() => {
    if (store.editRequest) setEditing(store.editRequest.id);
  }, [store.editRequest?.nonce]);

  const close = () => {
    setEditing(null);
    store.openEditor(null);
  };

  if (editing) return <PlaylistEditor playlistId={editing} onClose={close} />;

  const act = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      store.report(e);
    } finally {
      setBusy(null);
    }
  };

  // En mode serveur, l'actualisation passe par le serveur (même code que la tâche planifiée).
  const refresh = (s: SavedPlaylist) => act(s.spotifyId, () => (store.server && !s.discovery ? store.runServerJob('living', s.spotifyId) : store.refreshSaved(s)));
  const refreshAll = async () => {
    for (const s of store.saved) await refresh(s);
  };
  const remove = (id: string) => act(id, () => store.deletePlaylist(id)).then(() => setConfirmDelete(null));

  const deleteButtons = (id: string) =>
    confirmDelete === id ? (
      <>
        <button className="danger small" onClick={() => remove(id)} disabled={busy === id}>
          {busy === id ? 'Suppression…' : 'Confirmer la suppression'}
        </button>
        <button className="ghost small" onClick={() => setConfirmDelete(null)}>
          Annuler
        </button>
      </>
    ) : null;

  const sillonIds = new Set(store.saved.map((s) => s.spotifyId));
  const others = (store.library?.playlists ?? [])
    .filter((p) => (p.owned || p.collaborative) && !sillonIds.has(p.id))
    .filter((p) => !filter || p.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="mine">
      <section>
        <div className="toolbar">
          <h3>Créées par Sillon</h3>
          <span className="muted small">recettes (nouveau tirage à chaque actualisation, retouches gardées) et découvertes (titres likés remplacés par du neuf)</span>
          <span className="spacer" />
          {store.saved.length > 1 && (
            <button className="ghost small" onClick={refreshAll} disabled={!!busy}>
              Tout actualiser
            </button>
          )}
        </div>
        {!store.saved.length ? (
          <p className="muted small panel">Aucune pour l’instant : crée-en une depuis Créer, ou une playlist de découvertes depuis Découvrir.</p>
        ) : (
          <ul className="saved-list">
            {store.saved.map((s) => {
              const d = s.discovery;
              const learned = feedbackSummary(d?.feedback);
              const touches = (s.rule.pinned?.length ?? 0) + (s.rule.excluded?.length ?? 0);
              return (
                <li key={s.spotifyId} className="panel saved">
                  <div className="saved-main">
                    <span className="row">
                      <span className={d ? 'badge discovery' : 'badge'}>{d ? 'Découvertes' : 'Recette'}</span>
                      <a href={playlistUrl(s.spotifyId)} target="_blank" rel="noreferrer" className="saved-title">
                        {s.name} ↗
                      </a>
                    </span>
                    <span className="muted small">
                      {d ? capitalize(describeDiscovery(d, store.library)) : describeRule(s.rule, store.artistName, store.playlistName).description.split(' — ')[0]}
                    </span>
                    <span className="muted small">
                      {s.trackCount} titres · {s.isPublic ? 'publique' : 'privée'}
                      {s.pool ? ' · ambiance figée' : ''}
                      {d?.kept ? ` · ${d.kept} gardé(s) et remplacé(s)` : ''}
                      {!d && touches ? ` · ${s.rule.pinned?.length ?? 0} épinglé(s), ${s.rule.excluded?.length ?? 0} exclu(s)` : ''} · mise à jour le{' '}
                      {new Date(s.updatedAt).toLocaleDateString('fr-FR')}
                    </span>
                    {(learned.more.length > 0 || learned.less.length > 0) && (
                      <span className="muted small" title="D’après ce que tu likes, ranges, retires ou skippes dans cette playlist">
                        {learned.more.length > 0 && `Plus de : ${learned.more.slice(0, 4).join(', ')}`}
                        {learned.more.length > 0 && learned.less.length > 0 && ' · '}
                        {learned.less.length > 0 && `Moins de : ${learned.less.slice(0, 4).join(', ')}`}
                      </span>
                    )}
                    {store.server && (
                      <span className="row small living-auto">
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={!!s.schedule}
                            onChange={(e) => store.setLivingSchedule(s.spotifyId, e.target.checked ? { freq: 'weekly', day: 1, hour: 6 } : null)}
                          />
                          {d ? 'Renouvellement automatique' : 'Actualisation automatique'}
                          {s.schedule && !store.automations.livingRefresh ? ' (plannings désactivés dans Réglages › Automatisations)' : ''}
                        </label>
                        {s.schedule && <SchedulePicker value={s.schedule} onChange={(sc) => store.setLivingSchedule(s.spotifyId, sc)} />}
                      </span>
                    )}
                    {!store.server && s.schedule && <span className="muted small">Planifiée côté serveur : {describeSchedule(s.schedule)}</span>}
                  </div>
                  <div className="saved-actions">
                    {deleteButtons(s.spotifyId) ?? (
                      <>
                        <button
                          className="primary small"
                          onClick={() => refresh(s)}
                          disabled={!!busy}
                          title={d ? 'Remplace les titres likés ou rangés, et complète' : 'Nouveau tirage selon la recette, retouches gardées'}
                        >
                          {busy === s.spotifyId ? 'Actualisation…' : 'Actualiser'}
                        </button>
                        {d && (
                          <button className="ghost small" onClick={() => act(s.spotifyId, () => store.renewSaved(s))} disabled={!!busy} title="Nouvelle sélection complète (jamais les titres déjà proposés)">
                            Renouveler
                          </button>
                        )}
                        <button className="ghost small" onClick={() => onEdit(s)}>
                          Modifier
                        </button>
                        <details className="menu">
                          <summary className="ghost small" aria-label="Plus d’actions">
                            ⋯
                          </summary>
                          <div className="menu-items">
                            <button className="ghost small" onClick={() => setEditing(s.spotifyId)}>
                              Retoucher les titres
                            </button>
                            <button className="ghost small" onClick={() => setCover(s.spotifyId)}>
                              Changer la pochette
                            </button>
                            {!d && !s.pool && (
                              <button className="ghost small" onClick={() => onDuplicate({ ...s.rule, pinned: [], excluded: [] })}>
                                Dupliquer la recette
                              </button>
                            )}
                            <button
                              className="ghost small"
                              onClick={() => store.forgetSaved(s.spotifyId)}
                              title="Sillon oublie la recette ; la playlist reste sur Spotify comme une playlist normale"
                            >
                              Ne plus gérer
                            </button>
                            <button className="ghost small danger-text" onClick={() => setConfirmDelete(s.spotifyId)}>
                              Supprimer
                            </button>
                          </div>
                        </details>
                      </>
                    )}
                  </div>
                  {cover === s.spotifyId && <CoverPicker playlistId={s.spotifyId} name={s.name} onClose={() => setCover(null)} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {store.server && (
        <section>
          <div className="toolbar">
            <h3>Playlists automatiques</h3>
            <span className="muted small">générées par le serveur, toujours au même lien Spotify</span>
          </div>
          <AutoPlaylistCards />
        </section>
      )}

      <section className="panel">
        <header>
          <h3>Toutes mes playlists</h3>
          <input className="filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrer…" aria-label="Filtrer les playlists" />
        </header>
        {!others.length ? (
          <p className="muted small">{filter ? 'Aucune playlist ne correspond.' : 'Aucune autre playlist (resynchronise si tu viens d’en créer).'}</p>
        ) : (
          <ul className="rows">
            {others.map((p) => (
              <li key={p.id} className="trackrow">
                {p.image ? <img src={p.image} alt="" loading="lazy" /> : <span className="noimg" />}
                <span className="tl-main">
                  <a className="tl-title" href={playlistUrl(p.id)} target="_blank" rel="noreferrer">
                    {p.name}
                  </a>
                  <span className="tl-sub">
                    {p.trackCount} titres{p.collaborative ? ' · collaborative' : ''}
                  </span>
                </span>
                {deleteButtons(p.id) ?? (
                  <>
                    <button className="ghost small" onClick={() => setEditing(p.id)}>
                      Modifier
                    </button>
                    {p.owned && (
                      <button className="ghost small" onClick={() => setConfirmDelete(p.id)} aria-label={`Supprimer ${p.name}`} title="Supprimer">
                        🗑
                      </button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
