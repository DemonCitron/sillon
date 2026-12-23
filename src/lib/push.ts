// Notifications sur cet appareil (mode serveur) : autorisation, abonnement, désabonnement.
import { pushAdd, pushInfo, pushRemove } from './remote';

/** `install` : sur iPhone et iPad, il faut d'abord ajouter Sillon à l'écran d'accueil. */
export type PushState = 'unsupported' | 'install' | 'denied' | 'off' | 'on';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const registration = () => navigator.serviceWorker.getRegistration();
const base64url = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function pushState(): Promise<PushState> {
  if (!supported()) return /iPhone|iPad/.test(navigator.userAgent) ? 'install' : 'unsupported';
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await reg.pushManager.getSubscription();
  // Le serveur peut avoir oublié l'appareil (base restaurée, autre compte) : lui seul fait foi.
  return sub && (await pushInfo()).endpoints.includes(sub.endpoint) ? 'on' : 'off';
}

/** À appeler depuis un clic : le navigateur demande alors l'autorisation. */
export async function enablePush(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg) return 'unsupported';
  const { key } = await pushInfo();
  let sub = await reg.pushManager.getSubscription();
  // Abonnement fait avec un autre serveur : ses messages seraient refusés.
  if (sub?.options.applicationServerKey && base64url(sub.options.applicationServerKey) !== key) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await pushAdd(sub.toJSON());
  return 'on';
}

/** Aussi appelé à la déconnexion : cet appareil ne doit plus rien recevoir de ce compte. */
export async function disablePush(): Promise<void> {
  const sub = supported() ? await (await registration())?.pushManager.getSubscription() : null;
  if (!sub) return;
  await pushRemove(sub.endpoint).catch(() => undefined);
  await sub.unsubscribe();
}
