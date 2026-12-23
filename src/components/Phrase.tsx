import { useMemo, useState } from 'react';
import { chosen, defaultPhrase, phraseChoices, phraseRule, type Phrase, type SlotId } from '../lib/phrase';
import type { Rule } from '../lib/types';
import { useStore } from '../store';
import PlaylistPreview from './PlaylistPreview';

const QUESTIONS: Record<SlotId, string> = { mood: 'Quelle ambiance ?', duration: 'Quelle durée ?', genre: 'Quel genre ?', source: 'Où piocher ?' };

// La phrase survit à un changement d'onglet.
let last: { phrase: Phrase; seed: number } | null = null;

/** Créer sans formulaire : on change les mots de la phrase, la playlist suit. */
export default function PhraseBuilder({ onMore }: { onMore: (r: Rule) => void }) {
  const index = useStore().index!;
  const choices = useMemo(() => phraseChoices(index), [index]);
  const [state, setState] = useState(() => last ?? { phrase: defaultPhrase(), seed: Math.floor(Math.random() * 1e9) });
  const [open, setOpen] = useState<SlotId>('mood');
  const update = (next: typeof state) => {
    last = next;
    setState(next);
  };
  const rule = useMemo(() => phraseRule(choices, state.phrase, state.seed), [choices, state]);

  const word = (slot: SlotId) => (
    <button className={open === slot ? 'slot on' : 'slot'} aria-expanded={open === slot} aria-controls="phrase-choices" onClick={() => setOpen(slot)}>
      {chosen(choices, state.phrase, slot).label}
    </button>
  );
  return (
    <div className="phrase">
      <p className="phrase-text">
        Une playlist {word('mood')} {word('duration')}, avec {word('genre')}, parmi {word('source')}.
      </p>
      <div className="phrase-choices" id="phrase-choices" role="group" aria-label={QUESTIONS[open]}>
        {choices[open].map((c) => {
          const on = chosen(choices, state.phrase, open).id === c.id;
          return (
            <button key={c.id} className={on ? 'chip big on' : 'chip big'} aria-pressed={on} onClick={() => update({ ...state, phrase: { ...state.phrase, [open]: c.id } })}>
              {c.label}
            </button>
          );
        })}
      </div>
      {choices.mood.length === 1 && <p className="muted small">Les ambiances apparaîtront ici dès que l’analyse de tes titres aura avancé.</p>}
      <PlaylistPreview rule={rule} onReroll={() => update({ ...state, seed: Math.floor(Math.random() * 1e9) })} />
      <button className="link" onClick={() => onMore(rule)}>
        Plus de réglages : artistes, époque, tempo, ordre, étapes…
      </button>
    </div>
  );
}
