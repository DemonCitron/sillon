// Demandes d'accès : Spotify n'accepte que les comptes ajoutés à la main dans le tableau de bord de l'app.
// Un proche laisse ici l'e-mail de son compte, la personne qui gère le serveur est prévenue et fait l'ajout.
// Deux portes seulement, pour qu'un inconnu ne puisse rien envoyer : une connexion que Spotify vient de refuser,
// ou un lien d'invitation.
import crypto from 'node:crypto';
import { config } from './config';
import { addAccessRequest, countAccessRequests, deleteMeta, findAccessRequest, getMeta, listUsers, purgeAccessRequests, setMeta } from './db';
import { notify } from './notify';

const TICKET_MS = 30 * 60_000;
const INVITE_DAYS = 14;
const MAX_PER_INVITE = 10;
const MAX_PENDING = 20;
const KEEP_DAYS = 60;

/** La personne qui gère le serveur : celle désignée par ADMIN_SPOTIFY_ID, sinon le premier compte connecté. */
export const adminId = () => config.adminId || listUsers()[0]?.id;
export const isAdmin = (userId: string) => userId === adminId();

// ---------- Connexion refusée ----------

const tickets = new Map<string, { at: number; asked: boolean }>();

export function issueTicket(): string {
  for (const [k, t] of tickets) if (Date.now() - t.at > TICKET_MS) tickets.delete(k);
  const id = crypto.randomBytes(24).toString('base64url');
  tickets.set(id, { at: Date.now(), asked: false });
  return id;
}

const ticketOf = (id: string | undefined) => {
  const t = id ? tickets.get(id) : undefined;
  return t && Date.now() - t.at <= TICKET_MS ? t : undefined;
};

/** Ce que cette personne peut faire : demander un accès, ou attendre si c'est fait. */
export function accessState(ticket: string | undefined): 'can' | 'asked' | undefined {
  const t = ticketOf(ticket);
  return !t || !adminId() ? undefined : t.asked ? 'asked' : 'can';
}

// ---------- Invitation ----------

export interface Invite {
  code: string;
  expiresAt: number;
  uses: number;
}

export function currentInvite(): Invite | null {
  const saved = getMeta('invite');
  const invite = saved ? (JSON.parse(saved) as Invite) : null;
  return invite && invite.expiresAt > Date.now() && invite.uses < MAX_PER_INVITE ? invite : null;
}

/** Le lien en cours s'il est encore bon, sinon un nouveau. */
export function createInvite(): Invite {
  const current = currentInvite();
  if (current) return current;
  const invite: Invite = { code: crypto.randomBytes(16).toString('base64url'), expiresAt: Date.now() + INVITE_DAYS * 86_400_000, uses: 0 };
  setMeta('invite', JSON.stringify(invite));
  return invite;
}

export const revokeInvite = () => deleteMeta('invite');

function matchInvite(code: unknown): Invite | null {
  const invite = currentInvite();
  if (!invite || typeof code !== 'string') return null;
  const [a, b] = [Buffer.from(invite.code), Buffer.from(code)];
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? invite : null;
}

/** Prénom de la personne qui invite, seulement pour qui a le bon lien. */
export const inviterOf = (code: string) => (matchInvite(code) ? (listUsers().find((u) => u.id === adminId())?.name ?? '') : null);

// ---------- Demande ----------

export class AccessError extends Error {
  constructor(
    public status: 400 | 403 | 429,
    message: string,
  ) {
    super(message);
  }
}

export async function requestAccess(input: { email?: unknown; name?: unknown; invite?: unknown }, ticketId: string | undefined): Promise<void> {
  const ticket = ticketOf(ticketId);
  const invite = matchInvite(input.invite);
  const admin = adminId();
  if (!admin || (!invite && (!ticket || ticket.asked))) throw new AccessError(403, 'Ce lien n’est plus valable. Demandes-en un autre à la personne qui gère Sillon.');
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) throw new AccessError(400, 'Cette adresse e-mail ne semble pas complète.');
  if (!name) throw new AccessError(400, 'Indique ton prénom, pour qu’on sache qui demande.');
  // Déjà demandé : on ne prévient pas deux fois, mais on ne le dit pas non plus à qui essaierait des adresses.
  const known = findAccessRequest(email);
  if (!known) {
    if (countAccessRequests() >= MAX_PENDING) throw new AccessError(429, 'Trop de demandes en attente. Préviens directement la personne qui gère Sillon.');
    addAccessRequest(email, name);
  }
  if (ticket) ticket.asked = true;
  if (invite) setMeta('invite', JSON.stringify({ ...invite, uses: invite.uses + 1 }));
  // L'e-mail reste dans Sillon : une notification passe par d'autres services.
  if (!known) await notify(admin, 'access', `${name} demande un accès à Sillon`, 'Son adresse est dans Réglages › Inviter un ami, avec la marche à suivre.', `${config.baseUrl}/#/reglages`).catch(() => undefined);
}

/** Une demande oubliée finit par être effacée : c'est l'adresse de quelqu'un. */
export const purgeRequests = () => purgeAccessRequests(new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString());
