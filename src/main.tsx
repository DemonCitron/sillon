import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { getAccessToken } from './lib/auth';
import { detectServer, ServerUnreachable, serverToken } from './lib/remote';
import { setTokenSource } from './lib/spotify';
import { applyTheme, loadTheme } from './lib/theme';
import './styles.css';

applyTheme(loadTheme());

// Une nouvelle version publiée pendant que l'app est ouverte retire les anciens écrans : on recharge, une seule fois.
window.addEventListener('vite:preloadError', (e) => {
  const K = 'sillon.reloadedAt';
  if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(K)) < 60_000) return;
  e.preventDefault();
  sessionStorage.setItem(K, String(Date.now()));
  location.reload();
});

// Mode serveur (auto-hébergé) si /api/config répond ; sinon tout se passe dans le navigateur.
detectServer().then((server) => {
  setTokenSource(server ? serverToken : getAccessToken);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App server={server} />
    </StrictMode>,
  );
}).catch((e) => {
  if (!(e instanceof ServerUnreachable)) throw e;
  createRoot(document.getElementById('root')!).render(
    <div className="empty">
      <h2>Serveur injoignable</h2>
      <p className="muted">Ton serveur Sillon ne répond pas. Vérifie ta connexion, ou qu’il est bien démarré.</p>
      <button className="primary" onClick={() => location.reload()}>
        Réessayer
      </button>
    </div>,
  );
});

// Application installable : seulement en production, pour ne pas gêner le rechargement à chaud.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
}
