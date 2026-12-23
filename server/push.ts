// Notifications envoyées à l'app installée (Web Push), sans service tiers ni dépendance :
// le contenu est chiffré pour l'appareil (RFC 8291) et le serveur signe ses envois (VAPID, RFC 8292).
import crypto from 'node:crypto';
import net from 'node:net';
import { config } from './config';
import { addPushDevice, getMeta, listPushDevices, removePushDevice, setMeta, type PushDevice } from './db';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const raw = (s: string) => Buffer.from(s, 'base64url');
const hkdf = (key: Buffer, salt: Buffer, info: Buffer, size: number) => Buffer.from(crypto.hkdfSync('sha256', key, salt, info, size));

/** Clé de signature du serveur, créée une fois et gardée dans la base : en changer couperait tous les appareils abonnés. */
function vapid(): { key: crypto.KeyObject; publicKey: string } {
  let saved = getMeta('vapid');
  if (!saved) {
    saved = JSON.stringify(crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }));
    setMeta('vapid', saved);
  }
  const jwk = JSON.parse(saved) as { x: string; y: string } & Record<string, string>;
  return {
    key: crypto.createPrivateKey({ key: jwk, format: 'jwk' }),
    publicKey: b64(Buffer.concat([Buffer.from([4]), raw(jwk.x), raw(jwk.y)])),
  };
}

export const pushKey = () => vapid().publicKey;

/** Chiffre un message pour un appareil (`aes128gcm`). `fixed` ne sert qu'à rejouer l'exemple de la RFC dans les tests. */
export function encryptPush(message: Buffer, device: { p256dh: string; auth: string }, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const ecdh = crypto.createECDH('prime256v1');
  if (fixed) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const mine = ecdh.getPublicKey();
  const theirs = raw(device.p256dh);
  const salt = fixed?.salt ?? crypto.randomBytes(16);
  const secret = hkdf(ecdh.computeSecret(theirs), raw(device.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const cipher = crypto.createCipheriv('aes-128-gcm', hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // L'octet 2 marque la fin du message : tout tient dans un seul bloc.
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, cipher.update(message), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

function authorization(endpoint: string): string {
  const { key, publicKey } = vapid();
  const part = (o: unknown) => b64(Buffer.from(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: config.baseUrl.startsWith('https://') ? config.baseUrl : 'mailto:sillon@localhost',
  })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64(signature)}, k=${publicKey}`;
}

/** Abonnement reçu du navigateur. Seules des adresses publiques en HTTPS sont acceptées : le serveur leur écrira. */
export function parseDevice(json: unknown): PushDevice {
  const d = json as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const { p256dh, auth } = d?.keys ?? {};
  if (typeof d?.endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string' || d.endpoint.length > 1000) throw new Error('Abonnement illisible');
  let url: URL;
  try {
    url = new URL(d.endpoint);
  } catch {
    throw new Error('Abonnement illisible');
  }
  if (url.protocol !== 'https:' || url.port || !url.hostname.includes('.') || net.isIP(url.hostname.replace(/^\[|\]$/g, ''))) throw new Error('Adresse de notification refusée');
  if (raw(p256dh).length !== 65 || raw(auth).length !== 16) throw new Error('Clés d’abonnement invalides');
  return { endpoint: d.endpoint, p256dh, auth };
}

export const subscribe = (userId: string, json: unknown) => addPushDevice(userId, parseDevice(json));

export interface PushMessage {
  title: string;
  body: string;
  url: string;
}

/** Écrit à tous les appareils d'un compte et renvoie combien l'ont reçu. Un appareil désabonné est oublié. */
export async function push(userId: string, m: PushMessage): Promise<number> {
  const devices = listPushDevices(userId);
  if (!devices.length) return 0;
  // Un bloc chiffré fait 4 096 octets au plus : on reste large, les accents en prennent deux.
  const body = Buffer.from(JSON.stringify({ title: m.title.slice(0, 120), body: m.body.slice(0, 1000), url: m.url.slice(0, 500) }));
  const results = await Promise.allSettled(
    devices.map(async (d) => {
      const res = await fetch(d.endpoint, {
        method: 'POST',
        headers: { Authorization: authorization(d.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400' },
        body: new Uint8Array(encryptPush(body, d)),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 404 || res.status === 410) {
        removePushDevice(userId, d.endpoint);
        return false;
      }
      if (!res.ok) throw new Error(`${res.status}`);
      return true;
    }),
  );
  const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
  const failed = results.find((r) => r.status === 'rejected');
  if (!sent && failed) throw failed.reason;
  return sent;
}
