import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Visite } from './types.js';

/** `same-origin` et non `no-referrer` : ce dernier envoie « Origin: null » et les formulaires seraient refusés. */
export const ENTETES: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  // no-transform : sans lui, Cloudflare remplace chaque adresse par « [email protected] », jusque dans la lettre à confirmer.
  'cache-control': 'no-store, no-transform',
};
/** `mots` : la page qui contrôle les mots de passe. Elle seule peut joindre le service des fuites publiques, qui ne reçoit que 5 caractères d'une empreinte. */
export const csp = (script: boolean | 'mots'): string =>
  `default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'${script ? `; script-src 'self'; connect-src 'self'${script === 'mots' ? ' https://api.pwnedpasswords.com' : ''}` : ''}`;

const jetons = new WeakMap<Visite, string>();
export const jetonCsrf = (cle: string, sessionId: string): string => createHmac('sha256', cle).update(sessionId).digest('base64url');
export const poserCsrf = (v: Visite, jeton: string): void => { jetons.set(v, jeton); };
export const csrfDe = (v: Visite): string => jetons.get(v)!;
export function memeJeton(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
