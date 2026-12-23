import { useEffect, useRef } from 'react';
import type { Rule } from '../lib/types';
import PhraseBuilder from './Phrase';
import Suggestions from './Suggestions';

/** Tout pour créer, sur une page : la phrase d'abord, des idées toutes prêtes ensuite, et les réglages fins à un clic. */
export default function Create({ idea, toIdeas, onMore }: { idea: string | null; toIdeas: boolean; onMore: (r: Rule) => void }) {
  const ideas = useRef<HTMLElement>(null);
  useEffect(() => {
    if (toIdeas && !idea) ideas.current?.scrollIntoView?.({ block: 'start' });
  }, [toIdeas, idea]);
  return (
    <div className="create">
      <PhraseBuilder onMore={onMore} />
      <section ref={ideas} className="create-ideas">
        <div className="section-head">
          <div>
            <h2>Ou pars d’une idée</h2>
            <p className="muted">Des playlists trouvées dans ta musique, prêtes à écouter.</p>
          </div>
        </div>
        <Suggestions key={idea} initial={idea} onCustomize={onMore} />
      </section>
    </div>
  );
}
