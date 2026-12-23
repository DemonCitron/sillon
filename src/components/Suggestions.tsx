import { useEffect, useRef, useState } from 'react';
import { describeRule, generate } from '../lib/generator';
import { KIND_LABELS, type Suggestion, type SuggestionKind } from '../lib/suggestions';
import type { Rule } from '../lib/types';
import { useStore } from '../store';
import PlaylistPreview from './PlaylistPreview';
import { Loading, stripEmoji } from './ui';
import { CoverArt } from './visuals';
import { useSuggestions } from './useSuggestions';

const KIND_ORDER: SuggestionKind[] = ['ambiance', 'mood', 'rediscover', 'genre', 'era', 'artist'];

/** `initial` : idée à ouvrir d'emblée (choisie sur l'accueil). */
export default function Suggestions({ initial, onCustomize }: { initial?: string | null; onCustomize: (r: Rule) => void }) {
  const store = useStore();
  const index = store.index!;
  const [seed, setSeed] = useState(42);
  const loaded = useSuggestions(seed);
  const suggestions = loaded ?? [];
  const [openId, setOpenId] = useState<string | null>(initial ?? null);
  const preview = useRef<HTMLDivElement>(null);
  // Arrivée depuis l'accueil : on amène l'aperçu sous les yeux.
  useEffect(() => {
    if (initial && loaded) preview.current?.scrollIntoView?.({ block: 'start' });
  }, [initial, !loaded]);
  const [rerolls, setRerolls] = useState<Record<string, number>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState<{ done: number; total: number; errors: string[] } | null>(null);

  const withSeed = (s: Suggestion): Rule => ({ ...s.rule, seed: s.rule.seed + (rerolls[s.id] ?? 0) });
  const open = suggestions.find((s) => s.id === openId);

  const createPicked = async () => {
    const list = suggestions.filter((s) => picked.has(s.id));
    const errors: string[] = [];
    const ids: string[] = [];
    setBatch({ done: 0, total: list.length, errors });
    for (const [i, s] of list.entries()) {
      try {
        const rule = withSeed(s);
        const { tracks } = generate(index, rule, s.trackIds ? new Set(s.trackIds) : undefined);
        const title = stripEmoji(s.title);
        const { spotifyId } = await store.createPlaylist({
          name: title,
          description: `${s.subtitle} — ${describeRule(rule, store.artistName).description}`.slice(0, 300),
          isPublic: store.settings.publicByDefault,
          tracks,
          rule,
          pool: s.trackIds,
        });
        ids.push(spotifyId);
      } catch (e) {
        errors.push(`${s.title} : ${e instanceof Error ? e.message : e}`);
      }
      setBatch({ done: i + 1, total: list.length, errors });
    }
    setPicked(new Set());
    if (ids.length) store.say(`${ids.length} playlist${ids.length > 1 ? 's' : ''} créée${ids.length > 1 ? 's' : ''} sur Spotify.`, store.undoCreation(...ids));
  };

  if (!loaded) return <Loading label="Recherche des titres qui vont ensemble" />;
  if (!suggestions.length) return <p className="info">Les idées de playlists arrivent au fil de l’analyse. Il faut au moins quinze titres par idée.</p>;

  return (
    <div className="suggestions">
      <div className="toolbar">
        <p className="muted">
          {suggestions.length} playlists possibles avec ta musique. Ouvres-en une pour l’écouter, ou coches-en plusieurs pour les créer d’un coup.
        </p>
        <span className="spacer" />
        <button className="ghost" onClick={() => setSeed((s) => s + 1)} title="Relance la détection d’ambiances">
          🎲 Nouvelles ambiances
        </button>
        <button className="primary" disabled={!picked.size || (batch !== null && batch.done < batch.total)} onClick={createPicked}>
          Créer {picked.size || ''} playlist{picked.size > 1 ? 's' : ''}
        </button>
      </div>
      {batch && (
        <p className={batch.errors.length ? 'warn small' : 'success small'}>
          {batch.done < batch.total ? `Création ${batch.done}/${batch.total}…` : `${batch.total - batch.errors.length} playlist(s) créée(s).`}
          {batch.errors.map((e) => (
            <span key={e} className="block">
              {e}
            </span>
          ))}
        </p>
      )}

      {KIND_ORDER.map((kind) => {
        const list = suggestions.filter((s) => s.kind === kind);
        if (!list.length) return null;
        return (
          <section key={kind} className="sugg-group">
            <h3>
              {KIND_LABELS[kind]}
              {kind === 'ambiance' && <span className="muted small"> — des titres qui sonnent pareil</span>}
            </h3>
            <div className="cards">
              {list.map((s) => (
                <div key={s.id} className={`card ${openId === s.id ? 'active' : ''}`}>
                  <label className="card-check" title="Sélectionner pour la création en lot">
                    <input
                      type="checkbox"
                      checked={picked.has(s.id)}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(s.id);
                        else next.delete(s.id);
                        setPicked(next);
                      }}
                    />
                  </label>
                  <button className="card-body" onClick={() => setOpenId(openId === s.id ? null : s.id)}>
                    <strong>{s.title}</strong>
                    <span className="muted small">{s.subtitle}</span>
                    <span className="card-size">{s.size} titres dispo</span>
                  </button>
                </div>
              ))}
            </div>
            {open && open.kind === kind && (
              <div className="sugg-preview" ref={preview}>
                <div className="toolbar">
                  <span className="hero-cover small-cover">
                    <CoverArt title={stripEmoji(open.title)} />
                  </span>
                  <h3>{open.title}</h3>
                  <span className="spacer" />
                  {!open.trackIds && (
                    <button className="ghost" onClick={() => onCustomize(withSeed(open))}>
                      Régler plus finement
                    </button>
                  )}
                </div>
                <PlaylistPreview
                  rule={withSeed(open)}
                  pool={open.trackIds}
                  defaultName={stripEmoji(open.title)}
                  onReroll={() => setRerolls({ ...rerolls, [open.id]: (rerolls[open.id] ?? 0) + 1 })}
                />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
