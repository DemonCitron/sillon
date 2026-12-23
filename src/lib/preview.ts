// Lecteur d'extraits 30 s (Deezer) : fonctionne sans Premium ni appareil Spotify actif.
import { useSyncExternalStore } from 'react';

let audio: HTMLAudioElement | null = null;
let current: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function el(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio();
    audio.volume = 0.8;
    audio.addEventListener('ended', () => {
      current = null;
      emit();
    });
  }
  return audio;
}

export function playPreview(url: string) {
  if (current === url) return;
  const a = el();
  a.src = url;
  current = url;
  void a.play().catch(() => {
    // Un autre extrait a pu démarrer entre-temps : on n'éteint que celui qui a échoué.
    if (current === url) current = null;
    emit();
  });
  emit();
}

export const togglePreview = (url: string) => (current === url ? stopPreview() : playPreview(url));

export function stopPreview() {
  audio?.pause();
  current = null;
  emit();
}

export function usePreview(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
