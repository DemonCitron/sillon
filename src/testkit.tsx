// Outils communs aux tests de prise en main : l'app entière, montée dans une page simulée.
import 'fake-indexeddb/auto';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, vi } from 'vitest';
import App from './App';
import { kvClear } from './lib/db';
import type { ServerConfig } from './lib/remote';
import { setApiHandler } from './lib/spotify';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export let root: Root;
export let box: HTMLElement;
export const fetched = vi.fn(async (_url: string) => new Response('{}', { status: 404 }));
export const settle = async (n = 10) => {
  for (let i = 0; i < n; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
};
export const text = () => document.body.textContent!;
export const main = () => box.querySelector('main')!;
export const find = (label: string) => [...document.querySelectorAll<HTMLElement>('button, [role=option]')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)!.trim().startsWith(label));
export const click = async (label: string) => {
  const b = find(label);
  if (!b) throw new Error(`« ${label} » introuvable`);
  await act(async () => b.click());
  await settle();
};
export const goTo = async (hash: string) => {
  await act(async () => {
    location.hash = hash;
    window.dispatchEvent(new Event('hashchange'));
  });
  await settle();
};
export const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};
export const start = async (server: ServerConfig | null = null) => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(<App server={server} />));
  await settle();
};
export const demo = async () => {
  await start();
  await click('Voir la démo');
  await settle(20);
};

/** À appeler en tête de fichier : écrans en cache, et rien qui reste d'un test à l'autre. */
export function prepare() {
  // Les compteurs animés durent 0,7 s par écran : sur une machine chargée, un parcours complet dépasse les 5 s par défaut.
  vi.setConfig({ testTimeout: 30_000 });
  beforeAll(() => Promise.all([...Object.values(import.meta.glob('./components/*.tsx')), () => import('./lib/demo')].map((load) => load())), 30_000);
  beforeEach(async () => {
    await kvClear();
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, '', '/');
    const ctx: unknown = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : () => ctx), set: () => true });
    HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
    fetched.mockClear();
    vi.stubGlobal('fetch', fetched);
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    box?.remove();
    setApiHandler(null);
    vi.unstubAllGlobals();
  });
}
