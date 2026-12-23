/// <reference types="node" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Cite tous les écrans dans index.html, en préchargement discret. Le navigateur les prend quand il n'a rien d'autre à faire,
 * et le service worker (qui ne garde en cache que les fichiers cités par la page) les conserve : ils s'ouvrent hors ligne.
 */
function prefetchScreens(): Plugin {
  let base = '/';
  return {
    name: 'sillon-prefetch',
    apply: 'build',
    configResolved: (c) => void (base = c.base),
    transformIndexHtml: {
      order: 'post',
      handler: (html, { bundle }) =>
        Object.values(bundle ?? {})
          // Le fil de calcul (src/worker.ts) est construit à part : il arrive ici comme un simple fichier.
          .filter((f) => (f.type === 'chunk' ? !f.isEntry : f.fileName.endsWith('.js')) && !html.includes(f.fileName))
          .map((f) => ({ tag: 'link', attrs: { rel: 'prefetch', as: 'script', crossorigin: true, href: base + f.fileName }, injectTo: 'head' as const })),
    },
  };
}

// Spotify n'accepte plus "localhost" comme redirect URI : on sert sur l'IP de loopback.
// VITE_BASE=/sillon/ pour GitHub Pages (servi sous un sous-chemin).
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react(), prefetchScreens()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Dev contre le serveur local : SILLON_SERVER=http://127.0.0.1:8080 npm run dev
    proxy: process.env.SILLON_SERVER
      ? { '/api': process.env.SILLON_SERVER, '/auth': process.env.SILLON_SERVER, '/healthz': process.env.SILLON_SERVER }
      : undefined,
  },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true },
});
