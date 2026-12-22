// Pochettes de playlists dessinées par Sillon : un motif abstrait et le nom, sans aucune pochette d'album
// (Spotify interdit de les modifier). Même playlist, même motif : tout part d'une graine.
import { mulberry32 } from './ordering';

export type CoverStyle = 'groove' | 'waves' | 'blocks' | 'sun';
export const COVER_STYLES: { id: CoverStyle; label: string }[] = [
  { id: 'groove', label: 'Sillons' },
  { id: 'waves', label: 'Vagues' },
  { id: 'blocks', label: 'Blocs' },
  { id: 'sun', label: 'Soleil' },
];

export interface CoverSpec {
  title: string;
  style: CoverStyle;
  seed: number;
}

const SIZE = 640;
/** Limite Spotify : 256 Ko une fois en base64. */
const MAX_BASE64 = 256_000;

// Fond sombre, deux accents, texte clair : le contraste du titre est assuré quelle que soit la palette.
const PALETTES: [string, string, string][] = [
  ['#1b1730', '#7c6cf0', '#f2a65a'],
  ['#10262b', '#2fb5a5', '#f4d06f'],
  ['#2b1420', '#e4577c', '#f7c59f'],
  ['#14213d', '#4d9de0', '#fca311'],
  ['#1f2a16', '#8ab661', '#f0e68c'],
  ['#2a1a12', '#dd6b3f', '#ffd9a0'],
  ['#1c1c22', '#b8b8c8', '#e85d5d'],
  ['#251036', '#c05bd8', '#5bd8c0'],
];

export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const defaultCover = (title: string): CoverSpec => {
  const seed = seedOf(title);
  return { title, seed, style: COVER_STYLES[seed % COVER_STYLES.length].id };
};

/** Coupe le titre en lignes qui tiennent dans la largeur ; « … » s'il en faudrait davantage. */
export function wrapTitle(title: string, fits: (line: string) => boolean, maxLines: number): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const word of title.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) line = next;
    else {
      if (line) lines.push(line);
      if (!fits(word)) return null;
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length <= maxLines ? lines : null;
}

export function drawCover(canvas: HTMLCanvasElement, spec: CoverSpec) {
  canvas.width = SIZE;
  canvas.height = SIZE;
  const g = canvas.getContext('2d')!;
  const rand = mulberry32(spec.seed);
  const [bg, a, b] = PALETTES[Math.floor(rand() * PALETTES.length)];
  g.fillStyle = bg;
  g.fillRect(0, 0, SIZE, SIZE);

  if (spec.style === 'groove') {
    const cx = SIZE * (0.55 + rand() * 0.35);
    const cy = SIZE * (0.1 + rand() * 0.3);
    for (let r = 40; r < SIZE; r += 14 + rand() * 12) {
      g.strokeStyle = rand() > 0.8 ? b : a;
      g.globalAlpha = 0.25 + rand() * 0.55;
      g.lineWidth = 2 + rand() * 6;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = b;
    g.beginPath();
    g.arc(cx, cy, 26, 0, Math.PI * 2);
    g.fill();
  } else if (spec.style === 'waves') {
    for (let i = 0; i < 7; i++) {
      const y = 60 + i * 62;
      const amp = 18 + rand() * 40;
      const len = 90 + rand() * 120;
      const shift = rand() * 10;
      g.globalAlpha = 0.35 + i * 0.08;
      g.fillStyle = i % 3 === 2 ? b : a;
      g.beginPath();
      g.moveTo(0, SIZE);
      for (let x = 0; x <= SIZE; x += 8) g.lineTo(x, y + Math.sin(x / len + shift) * amp);
      g.lineTo(SIZE, SIZE);
      g.closePath();
      g.fill();
      g.globalAlpha = 0.55;
      g.fillStyle = bg;
      g.fill();
    }
  } else if (spec.style === 'blocks') {
    const n = 5;
    const c = SIZE / n;
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) {
        const v = rand();
        if (v < 0.35) continue;
        g.globalAlpha = 0.35 + rand() * 0.65;
        g.fillStyle = v > 0.85 ? b : a;
        g.beginPath();
        if (rand() > 0.5) g.arc(x * c + c / 2, y * c + c / 2, c * 0.42, 0, Math.PI * 2);
        else g.rect(x * c + c * 0.08, y * c + c * 0.08, c * 0.84, c * 0.84);
        g.fill();
      }
    }
  } else {
    const cx = SIZE * (0.3 + rand() * 0.4);
    const cy = SIZE * 0.36;
    const r = 150 + rand() * 60;
    g.fillStyle = b;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = bg;
    for (let i = 0; i < 6; i++) g.fillRect(0, cy + i * 30 + 10, SIZE, 4 + i * 3);
    g.fillStyle = a;
    g.globalAlpha = 0.9;
    g.fillRect(0, cy + r * 0.95, SIZE, 8);
  }
  g.globalAlpha = 1;

  // Bas assombri, pour que le titre se lise sur tous les motifs.
  const shade = g.createLinearGradient(0, SIZE * 0.35, 0, SIZE);
  shade.addColorStop(0, `${bg}00`);
  shade.addColorStop(0.55, `${bg}e6`);
  shade.addColorStop(1, bg);
  g.fillStyle = shade;
  g.fillRect(0, SIZE * 0.35, SIZE, SIZE * 0.65);

  // Titre : la plus grande taille qui tient en trois lignes.
  g.fillStyle = '#ffffff';
  g.textBaseline = 'alphabetic';
  let lines: string[] | null = null;
  let size = 84;
  for (; size >= 34 && !lines; size -= 6) {
    g.font = `800 ${size}px ui-sans-serif, system-ui, "Segoe UI", sans-serif`;
    lines = wrapTitle(spec.title, (l) => g.measureText(l).width <= SIZE - 88, 3);
    if (lines) break;
  }
  lines ??= [spec.title.slice(0, 28)];
  lines.forEach((l, i) => g.fillText(l, 44, SIZE - 48 - (lines.length - 1 - i) * size * 1.08));
}

/** JPEG en base64 (sans l'en-tête « data: »), sous la limite de poids de Spotify. */
export function coverJpeg(spec: CoverSpec): string {
  const canvas = document.createElement('canvas');
  drawCover(canvas, spec);
  for (const quality of [0.9, 0.8, 0.65, 0.5]) {
    const b64 = canvas.toDataURL('image/jpeg', quality).split(',')[1] ?? '';
    if (b64 && b64.length <= MAX_BASE64) return b64;
  }
  throw new Error('Pochette trop lourde pour Spotify.');
}
