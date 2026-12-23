import { useEffect, useState } from 'react';
import { knownSuggestions, loadSuggestions } from '../lib/home';
import type { Suggestion } from '../lib/suggestions';
import { useStore } from '../store';

/** Idées de playlists. `null` pendant le tout premier calcul ; ensuite les anciennes restent là jusqu'aux nouvelles. */
export function useSuggestions(seed = 42): Suggestion[] | null {
  const { index, artistName } = useStore();
  const [list, setList] = useState<Suggestion[] | null>(null);
  const known = index ? knownSuggestions(index, seed) : undefined;
  useEffect(() => {
    if (!index) return;
    const ready = knownSuggestions(index, seed);
    if (ready) return setList(ready);
    return loadSuggestions(index, artistName, seed, setList);
  }, [index, seed]);
  return known ?? list;
}
