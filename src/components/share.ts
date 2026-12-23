// Images à partager (carte de goûts, rétro) et téléchargements.
export function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  // Laisse au navigateur le temps de démarrer un gros téléchargement.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const imageFont = (size: number, weight = 400) => `${weight} ${size}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;

/** Tronque un texte à une largeur donnée. */
export function clip(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Feuille de partage du téléphone, sinon presse-papiers. `false` si la personne a refermé la feuille. */
export async function shareText(text: string): Promise<'shared' | 'copied' | false> {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return false;
    }
  }
  await navigator.clipboard.writeText(text);
  return 'copied';
}
