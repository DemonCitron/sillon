import { useEffect, useMemo, useState } from 'react';
import { FAMILY_BY_ID } from '../lib/genres';
import { defaultRule, formatMinutes, SPOTIFY_MAX_TRACKS, STAGE_PRESETS } from '../lib/generator';
import { MOODS } from '../lib/moods';
import type { Rule, SavedPlaylist, SortMode, Source, Stage } from '../lib/types';
import { useStore } from '../store';
import Icon from './icons';
import PlaylistPreview from './PlaylistPreview';
import { ChipSelect, RangeField, SortOptions, stripEmoji, type Option } from './ui';

const PRESETS: { label: string; rule: Partial<Rule> }[] = [
  { label: '🏃 Running', rule: { energy: [0.7, 1], tempo: [140, 190], sort: 'harmonic', maxTracks: 60 } },
  { label: '🎉 Soirée', rule: { moods: ['party'], sort: 'energy_arc', maxTracks: 80 } },
  { label: '🧠 Deep focus', rule: { moods: ['focus'], sort: 'shuffle', maxPerArtist: 4 } },
  { label: '🍷 Dîner', rule: { acousticness: [0.3, 1], energy: [0, 0.55], explicit: 'exclude', sort: 'shuffle' } },
  { label: '🌅 Réveil en douceur', rule: { valence: [0.4, 1], energy: [0.15, 0.7], sort: 'energy_asc', maxTracks: 30 } },
  { label: '🚗 Road trip', rule: { valence: [0.5, 1], energy: [0.5, 0.95], sort: 'affinity', maxTracks: 100 } },
  { label: '😴 Pour s’endormir', rule: { energy: [0, 0.35], explicit: 'exclude', sort: 'shuffle', maxTracks: 40 } },
  { label: '💎 Pépites oubliées', rule: { sources: ['liked'], addedBeforeDays: 365, excludeHeavyRotation: true } },
];

// Presets qui s'appuient sur l'historique importé.
const HISTORY_PRESETS: { label: string; rule: Partial<Rule> }[] = [
  { label: '🕰️ Favoris perdus de vue', rule: { minPlays: 10, notPlayedForDays: 180, sort: 'affinity', maxTracks: 50 } },
  { label: '🔁 En boucle en ce moment', rule: { minPlays: 3, playedWithinDays: 30, sort: 'affinity', maxTracks: 40 } },
  { label: '🌱 Découvertes de l’année', rule: { discoveredWithinDays: 365, minPlays: 5, sort: 'affinity', maxTracks: 60 } },
  { label: '🚫 Sans les titres que je passe', rule: { maxSkipRate: 0.3, minPlays: 3, sort: 'shuffle', maxTracks: 60 } },
];

const LAST_PLAYED = [
  { value: '', label: 'Peu importe' },
  { value: 'w30', label: 'Écoutés ces 30 derniers jours' },
  { value: 'w90', label: 'Écoutés ces 3 derniers mois' },
  { value: 'n180', label: 'Pas écoutés depuis 6 mois' },
  { value: 'n365', label: 'Pas écoutés depuis 1 an' },
];

const lastPlayedValue = (r: Rule) => (r.playedWithinDays ? `w${r.playedWithinDays}` : r.notPlayedForDays ? `n${r.notPlayedForDays}` : '');

const DURATIONS = [30, 45, 60, 90, 120, 180];

const SOURCES: { id: Source; label: string }[] = [
  { id: 'liked', label: 'Titres likés' },
  { id: 'playlists', label: 'Mes playlists' },
  { id: 'top', label: 'Mes tops' },
  { id: 'recent', label: 'Écoutés récemment' },
];

const ADDED_OPTIONS = [
  { value: '', label: 'Peu importe' },
  { value: 'w30', label: 'Likés ces 30 derniers jours' },
  { value: 'w90', label: 'Likés ces 3 derniers mois' },
  { value: 'w365', label: 'Likés cette année' },
  { value: 'b365', label: 'Likés il y a plus d’un an' },
  { value: 'b1095', label: 'Likés il y a plus de 3 ans' },
];

const addedValue = (r: Rule) =>
  r.addedWithinDays ? `w${r.addedWithinDays}` : r.addedBeforeDays ? `b${r.addedBeforeDays}` : '';

function countOptions(counts: Map<string, number>, label: (k: string) => string): Option[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: label(value), count }));
}

/** `editing` : playlist Sillon dont on modifie la recette (enregistrée sur la même playlist Spotify). */
export default function Builder({ initialRule, editing, onCancelEdit }: { initialRule: Rule | null; editing?: SavedPlaylist; onCancelEdit?: () => void }) {
  const store = useStore();
  const index = store.index!;
  const startRule = editing?.rule ?? initialRule ?? defaultRule();
  const [rule, setRule] = useState<Rule>(startRule);
  const prefix = store.settings.playlistPrefix;
  const editingName = editing && (prefix && editing.name.startsWith(prefix) ? editing.name.slice(prefix.length) : editing.name);
  const [presetName, setPresetName] = useState<string | undefined>();
  const set = (patch: Partial<Rule>) => {
    setRule((r) => ({ ...r, ...patch }));
    // Modifier les critères d'un preset (hors nouveau tirage) invalide son nom.
    if (!('seed' in patch && Object.keys(patch).length === 1)) setPresetName(undefined);
  };

  const options = useMemo(() => {
    const fam = new Map<string, number>();
    const gen = new Map<string, number>();
    const moods = new Map<string, number>();
    for (const t of index.tracks) {
      t.families.forEach((f) => fam.set(f, (fam.get(f) ?? 0) + 1));
      t.genres.forEach((g) => gen.set(g, (gen.get(g) ?? 0) + 1));
      t.moods.forEach((m) => moods.set(m, (moods.get(m) ?? 0) + 1));
    }
    const years = index.tracks.map((t) => t.year).filter((y): y is number => !!y);
    return {
      families: countOptions(fam, (k) => FAMILY_BY_ID[k]?.label ?? k),
      genres: countOptions(gen, (k) => k),
      moods: MOODS.map((m) => ({ value: m.id, label: `${m.emoji} ${m.label}`, count: moods.get(m.id) ?? 0 })),
      artists: countOptions(index.artistCounts, store.artistName),
      yearMin: years.length ? Math.min(...years) : 1950,
      yearMax: years.length ? Math.max(...years) : new Date().getFullYear(),
    };
  }, [index, store.artistName]);

  // Seules les playlists synchronisées ont un contenu connu.
  const playlists = useMemo(
    () => (store.library?.playlists ?? []).filter((p) => p.synced && store.library?.playlistItems?.[p.id]).map((p) => ({ value: p.id, label: p.name, count: p.trackCount })),
    [store.library],
  );
  /** Liste vide → critère absent, pour que la recette reste compacte. */
  const list = <T,>(v: T[]) => (v.length ? v : undefined);
  const staged = !!rule.stages?.length;

  const coverageWarning = index.coverage.features < 0.3;

  // Téléphone : la playlist occupe l'écran, et les réglages montent du bas quand on en a besoin.
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSheet(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);

  return (
    <div className="builder">
      <button className="primary rules-open" onClick={() => setSheet(true)} aria-expanded={sheet} aria-controls="rules">
        <Icon name="settings" size={18} /> Régler
      </button>
      {sheet && <div className="rules-back" onClick={() => setSheet(false)} />}
      <aside className={sheet ? 'rules open' : 'rules'} id="rules" aria-label="Réglages de la playlist">
        <div className="rules-head">
          <strong>Réglages</strong>
          <button className="primary small" onClick={() => setSheet(false)}>
            Voir la playlist
          </button>
        </div>
        {editing ? (
          <div className="edit-banner">
            <span>
              Modification de <strong>{editing.name}</strong>
            </span>
            <button className="ghost small" onClick={onCancelEdit}>
              Fermer
            </button>
          </div>
        ) : (
          <div className="presets">
            {[...PRESETS, ...(index.hasHistory ? HISTORY_PRESETS : [])].map((p) => (
              <button key={p.label} className="chip" onClick={() => {
                  setRule({ ...defaultRule(), ...p.rule });
                  setPresetName(stripEmoji(p.label));
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        <Section title="Mise en forme">
          {staged && <p className="muted small">Avec des étapes, ce sont elles qui fixent la durée et l’ordre.</p>}
          <label className="field">
            <span>Ordre</span>
            <select disabled={staged} value={rule.sort} onChange={(e) => set({ sort: e.target.value as SortMode })}>
              <SortOptions exclude={index.hasHistory || rule.sort === 'plays_desc' ? [] : ['plays_desc']} />
            </select>
          </label>
          <div className="row wrap">
            <label className="field">
              <span>Nombre de titres</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={SPOTIFY_MAX_TRACKS}
                disabled={staged}
                value={rule.maxTracks || ''}
                placeholder="illimité"
                onChange={(e) => set({ maxTracks: Math.min(SPOTIFY_MAX_TRACKS, Math.max(0, Math.floor(Number(e.target.value) || 0))) })}
              />
            </label>
            <label className="field">
              <span>Durée max</span>
              <select disabled={staged} value={rule.maxMinutes ?? 0} onChange={(e) => set({ maxMinutes: Number(e.target.value) || undefined })}>
                <option value={0}>illimitée</option>
                {[...new Set([...DURATIONS, ...(rule.maxMinutes ? [rule.maxMinutes] : [])])].sort((a, b) => a - b).map((m) => (
                  <option key={m} value={m}>
                    {formatMinutes(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Max par artiste</span>
              <input type="number" min={0} max={50} value={rule.maxPerArtist || ''} placeholder="illimité" onChange={(e) => set({ maxPerArtist: Math.max(0, Number(e.target.value) || 0) })} />
            </label>
          </div>
          {!staged && (
            <label className="check">
              <input type="checkbox" checked={!rule.maxTracks} onChange={(e) => set({ maxTracks: e.target.checked ? 0 : 50 })} />
              Nombre de titres illimité (tout ce qui correspond{rule.maxMinutes ? ', dans la durée choisie' : ''})
            </label>
          )}
          {!!rule.maxMinutes && !staged && (
            <label className="check">
              <input type="checkbox" checked={!!rule.exactMinutes} onChange={(e) => set({ exactMinutes: e.target.checked || undefined })} />
              Tomber pile sur cette durée (pour un trajet)
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={!rule.keepVersions} onChange={(e) => set({ keepVersions: !e.target.checked || undefined })} />
            Sans doublons (une seule version de chaque morceau : remaster, single / album…)
          </label>
        </Section>

        <Section title="Genres">
          <ChipSelect
            options={options.families}
            selected={rule.families}
            onChange={(families) => set({ families })}
            searchable={false}
          />
          <details>
            <summary className="small">Genres précis ({options.genres.length})</summary>
            <ChipSelect options={options.genres} selected={rule.genres} onChange={(genres) => set({ genres })} placeholder="Chercher un genre (shoegaze, french house…)" />
          </details>
          <details open={!!(rule.familiesExclude?.length || rule.genresExclude?.length)}>
            <summary className="small">Exclure des genres {excludedCount(rule.familiesExclude, rule.genresExclude)}</summary>
            <ChipSelect options={options.families} selected={rule.familiesExclude ?? []} onChange={(v) => set({ familiesExclude: list(v) })} searchable={false} />
            <ChipSelect options={options.genres} selected={rule.genresExclude ?? []} onChange={(v) => set({ genresExclude: list(v) })} placeholder="Genre précis à exclure…" maxSuggestions={6} />
          </details>
        </Section>

        <Section title="Ambiances">
          {coverageWarning && <p className="muted small">Sillon n’a pas encore analysé assez de titres : les ambiances sont estimées d’après les artistes, et s’affineront toutes seules.</p>}
          <ChipSelect
            options={options.moods}
            selected={rule.moods}
            onChange={(m) => set({ moods: m as Rule['moods'] })}
            searchable={false}
          />
          <details open={!!rule.moodsExclude?.length}>
            <summary className="small">Exclure des ambiances {excludedCount(rule.moodsExclude)}</summary>
            <ChipSelect options={options.moods} selected={rule.moodsExclude ?? []} onChange={(m) => set({ moodsExclude: list(m as Rule['moods']) })} searchable={false} />
          </details>
        </Section>

        <Section title="Artistes">
          <ChipSelect options={options.artists} selected={rule.artistsInclude} onChange={(artistsInclude) => set({ artistsInclude })} placeholder="Uniquement ces artistes…" maxSuggestions={8} />
          <details>
            <summary className="small">Exclure des artistes {rule.artistsExclude.length ? `(${rule.artistsExclude.length})` : ''}</summary>
            <ChipSelect options={options.artists} selected={rule.artistsExclude} onChange={(artistsExclude) => set({ artistsExclude })} placeholder="Artiste à exclure…" maxSuggestions={8} />
          </details>
        </Section>

        <Section title="Étapes" fold={staged}>
          <label className="field">
            <span>Dérouler la playlist en plusieurs temps</span>
            <select
              value={staged ? (STAGE_PRESETS.find((p) => JSON.stringify(p.stages) === JSON.stringify(rule.stages))?.label ?? 'custom') : ''}
              onChange={(e) => set({ stages: STAGE_PRESETS.find((p) => p.label === e.target.value)?.stages.map((s) => ({ ...s })) })}
            >
              <option value="">Non, d’un seul tenant</option>
              {STAGE_PRESETS.map((p) => (
                <option key={p.label} value={p.label}>
                  {p.label}
                </option>
              ))}
              {staged && <option value="custom">Personnalisé</option>}
            </select>
          </label>
          {staged && <StageEditor stages={rule.stages!} onChange={(stages) => set({ stages: list(stages) })} />}
        </Section>

        {playlists.length > 0 && (
          <Section title="Playlists" fold={!!(rule.playlistsInclude?.length || rule.playlistsExclude?.length)}>
            <span className="muted small">Uniquement les titres de :</span>
            <ChipSelect options={playlists} selected={rule.playlistsInclude ?? []} onChange={(v) => set({ playlistsInclude: list(v) })} placeholder="Chercher une playlist…" maxSuggestions={5} />
            <details open={!!rule.playlistsExclude?.length}>
              <summary className="small">Sauf ce qui est déjà dans… {excludedCount(rule.playlistsExclude)}</summary>
              <ChipSelect options={playlists} selected={rule.playlistsExclude ?? []} onChange={(v) => set({ playlistsExclude: list(v) })} placeholder="Playlist à éviter…" maxSuggestions={5} />
            </details>
          </Section>
        )}

        <Section title="Époque et provenance" fold={!!(rule.yearMin || rule.yearMax || addedValue(rule) || rule.excludeHeavyRotation || rule.sources.length)}>
          <RangeField
            label="Année de sortie"
            min={options.yearMin}
            max={options.yearMax}
            step={1}
            format={String}
            value={rule.yearMin || rule.yearMax ? [rule.yearMin ?? options.yearMin, rule.yearMax ?? options.yearMax] : undefined}
            onChange={(r) => set({ yearMin: r?.[0], yearMax: r?.[1] })}
          />
          <label className="field">
            <span>Date d’ajout</span>
            <select
              value={addedValue(rule)}
              onChange={(e) => {
                const v = e.target.value;
                set({
                  addedWithinDays: v.startsWith('w') ? Number(v.slice(1)) : undefined,
                  addedBeforeDays: v.startsWith('b') ? Number(v.slice(1)) : undefined,
                });
              }}
            >
              {ADDED_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={!!rule.excludeHeavyRotation} onChange={(e) => set({ excludeHeavyRotation: e.target.checked })} />
            Exclure ce que j’écoute déjà en boucle (tops, écoutes récentes)
          </label>
          <div className="checks">
            <span className="muted small">Puiser dans :</span>
            {SOURCES.map((s) => (
              <label key={s.id} className="check">
                <input
                  type="checkbox"
                  checked={rule.sources.length === 0 || rule.sources.includes(s.id)}
                  onChange={(e) => {
                    const all = SOURCES.map((x) => x.id);
                    const current = rule.sources.length ? rule.sources : all;
                    const next = e.target.checked ? [...current, s.id] : current.filter((x) => x !== s.id);
                    set({ sources: next.length === all.length ? [] : next });
                  }}
                />
                {s.label}
              </label>
            ))}
          </div>
        </Section>

        <Section title="Tes écoutes" fold={!!(rule.minPlays || lastPlayedValue(rule) || rule.maxSkipRate !== undefined || rule.discoveredWithinDays)}>
          {!index.hasHistory ? (
            <p className="muted small">Importe ton historique (Stats › Écoutes) pour filtrer selon ce que tu écoutes vraiment : titres les plus écoutés, pas écoutés depuis longtemps, souvent passés…</p>
          ) : (
            <>
              <label className="field">
                <span>Écouté au moins</span>
                <select value={rule.minPlays ?? 0} onChange={(e) => set({ minPlays: Number(e.target.value) || undefined })}>
                  <option value={0}>peu importe</option>
                  {[1, 3, 5, 10, 20, 50].map((n) => (
                    <option key={n} value={n}>
                      {n} fois
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Dernière écoute</span>
                <select
                  value={lastPlayedValue(rule)}
                  onChange={(e) => {
                    const v = e.target.value;
                    set({ playedWithinDays: v.startsWith('w') ? Number(v.slice(1)) : undefined, notPlayedForDays: v.startsWith('n') ? Number(v.slice(1)) : undefined });
                  }}
                >
                  {LAST_PLAYED.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="row">
                <label className="field">
                  <span>Passés au plus</span>
                  <select value={rule.maxSkipRate ?? ''} onChange={(e) => set({ maxSkipRate: e.target.value === '' ? undefined : Number(e.target.value) })}>
                    <option value="">peu importe</option>
                    <option value={0.1}>10 % du temps</option>
                    <option value={0.3}>30 % du temps</option>
                    <option value={0.5}>50 % du temps</option>
                  </select>
                </label>
                <label className="field">
                  <span>Découverts</span>
                  <select value={rule.discoveredWithinDays ?? 0} onChange={(e) => set({ discoveredWithinDays: Number(e.target.value) || undefined })}>
                    <option value={0}>peu importe</option>
                    <option value={30}>ce mois-ci</option>
                    <option value={90}>ces 3 mois</option>
                    <option value={365}>cette année</option>
                  </select>
                </label>
              </div>
            </>
          )}
        </Section>

        <Section title="Son" fold={!!(rule.energy || rule.valence || rule.danceability || rule.acousticness || rule.instrumentalness || rule.tempo || rule.maxDurationMin || rule.explicit !== 'any')}>
          <RangeField label="Énergie" min={0} max={1} step={0.05} value={rule.energy} onChange={(energy) => set({ energy })} />
          <RangeField label="Positivité" min={0} max={1} step={0.05} value={rule.valence} onChange={(valence) => set({ valence })} hint="0 = triste/sombre, 100 = joyeux" />
          <RangeField label="Dansabilité" min={0} max={1} step={0.05} value={rule.danceability} onChange={(danceability) => set({ danceability })} />
          <RangeField label="Acoustique" min={0} max={1} step={0.05} value={rule.acousticness} onChange={(acousticness) => set({ acousticness })} />
          <RangeField label="Instrumental" min={0} max={1} step={0.05} value={rule.instrumentalness} onChange={(instrumentalness) => set({ instrumentalness })} hint="au-delà de 50 : probablement sans voix" />
          <RangeField label="Tempo" min={50} max={200} step={1} format={(v) => `${v} BPM`} value={rule.tempo} onChange={(tempo) => set({ tempo })} />
          <label className="field">
            <span>Contenu explicite</span>
            <select value={rule.explicit} onChange={(e) => set({ explicit: e.target.value as Rule['explicit'] })}>
              <option value="any">Peu importe</option>
              <option value="exclude">Exclure</option>
              <option value="only">Uniquement</option>
            </select>
          </label>
          <label className="field">
            <span>Durée max d’un titre (min)</span>
            <input type="number" min={1} max={30} value={rule.maxDurationMin ?? ''} placeholder="illimitée" onChange={(e) => set({ maxDurationMin: e.target.value ? Number(e.target.value) : undefined })} />
          </label>
        </Section>

        <button
          className="ghost wide"
          onClick={() => {
            setRule(editing ? startRule : defaultRule());
            setPresetName(undefined);
          }}
        >
          {editing ? 'Revenir à la recette enregistrée' : 'Réinitialiser les critères'}
        </button>
      </aside>

      <PlaylistPreview
        rule={rule}
        pool={editing?.pool}
        editing={editing}
        defaultName={editingName ?? presetName}
        onReroll={() => set({ seed: Math.floor(Math.random() * 1e9) })}
      />
    </div>
  );
}

const excludedCount = (...lists: (unknown[] | undefined)[]) => {
  const n = lists.reduce((s, l) => s + (l?.length ?? 0), 0);
  return n ? `(${n})` : '';
};

const FLOWS: { id: Stage['flow']; label: string }[] = [
  { id: 'up', label: 'monte' },
  { id: 'mix', label: 'reste stable' },
  { id: 'down', label: 'descend' },
];

/** Étapes d'une playlist : nom, durée, énergie, et comment elle évolue. */
function StageEditor({ stages, onChange }: { stages: Stage[]; onChange: (s: Stage[]) => void }) {
  const patch = (i: number, p: Partial<Stage>) => onChange(stages.map((s, j) => (j === i ? { ...s, ...p } : s)));
  const total = stages.reduce((s, x) => s + x.minutes, 0);
  return (
    <div className="stages">
      {stages.map((s, i) => (
        <div key={i} className="stage">
          <div className="row">
            <input value={s.label} onChange={(e) => patch(i, { label: e.target.value })} aria-label={`Nom de l’étape ${i + 1}`} maxLength={30} />
            <input
              type="number"
              min={2}
              max={300}
              value={s.minutes}
              onChange={(e) => patch(i, { minutes: Math.max(1, Math.min(300, Number(e.target.value) || 10)) })}
              aria-label={`Durée de l’étape ${i + 1} en minutes`}
            />
            <span className="small muted">min</span>
            <button className="ghost small icon" onClick={() => onChange(stages.filter((_, j) => j !== i))} aria-label={`Retirer l’étape ${s.label}`}>
              ✕
            </button>
          </div>
          <RangeField label="Énergie" min={0} max={1} step={0.05} value={s.energy} onChange={(energy) => patch(i, { energy })} />
          <RangeField label="Tempo" min={50} max={200} step={1} format={(v) => `${v} BPM`} value={s.tempo} onChange={(tempo) => patch(i, { tempo })} />
          <label className="field">
            <span>L’énergie</span>
            <select value={s.flow} onChange={(e) => patch(i, { flow: e.target.value as Stage['flow'] })}>
              {FLOWS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      ))}
      <div className="row">
        <button className="ghost small" onClick={() => onChange([...stages, { label: `Étape ${stages.length + 1}`, minutes: 15, energy: [0.4, 0.8], flow: 'mix' }])}>
          + Étape
        </button>
        <span className="muted small">{formatMinutes(total)} au total</span>
      </div>
    </div>
  );
}

/** `fold` : section repliable, ouverte d'emblée si la recette s'en sert. Une fois ouverte ou fermée à la main, elle ne bouge plus. */
function Section({ title, children, fold }: { title: string; children: React.ReactNode; fold?: boolean }) {
  const [open, setOpen] = useState(!!fold);
  useEffect(() => {
    if (fold) setOpen(true);
  }, [fold]);
  if (fold !== undefined) {
    return (
      <details className="rule-section" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <h4>{title}</h4>
          {fold && !open && <span className="count">actif</span>}
        </summary>
        {children}
      </details>
    );
  }
  return (
    <div className="rule-section">
      <h4>{title}</h4>
      {children}
    </div>
  );
}
