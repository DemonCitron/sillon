// Couleur d'ambiance d'une pochette. La pochette n'est ni modifiée ni recouverte (Spotify l'interdit) :
// on en lit une version minuscule, juste pour choisir la teinte du fond.
import { useEffect, useState } from 'react';

/** Teinte dominante parmi des pixels RGBA. Les couleurs vives comptent plus que le gris, le noir et le blanc. */
export function dominantColor(px: ArrayLike<number>): [number, number, number] | null {
  const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i + 3 < px.length; i += 4) {
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    if (chroma < 24 || px[i + 3] < 128) continue;
    const h = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
    const k = buckets[Math.floor(h * 2) % 12];
    const w = chroma / 255;
    k.w += w;
    k.r += r * w;
    k.g += g * w;
    k.b += b * w;
  }
  const best = buckets.reduce((a, b) => (b.w > a.w ? b : a));
  // Pochette en noir et blanc : pas de couleur plutôt qu'une couleur inventée.
  if (best.w < (px.length / 4) * 0.02) return null;
  return [Math.round(best.r / best.w), Math.round(best.g / best.w), Math.round(best.b / best.w)];
}

const cache = new Map<string, string | null>();

function read(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const g = c.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(img, 0, 0, 24, 24);
        const rgb = dominantColor(g.getImageData(0, 0, 24, 24).data);
        resolve(rgb && `rgb(${rgb.join(' ')})`);
      } catch {
        // L'image ne se laisse pas lire : le fond garde la couleur de l'app.
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function useAmbientColor(url: string | undefined): string | null {
  const [color, setColor] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return setColor(null);
    if (cache.has(url)) return setColor(cache.get(url)!);
    let on = true;
    void read(url).then((c) => {
      if (cache.size > 200) cache.clear();
      cache.set(url, c);
      if (on) setColor(c);
    });
    return () => {
      on = false;
    };
  }, [url]);
  return color;
}
