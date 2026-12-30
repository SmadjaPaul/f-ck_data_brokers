import { createHash, randomBytes } from 'node:crypto';

/** Ce que la personne confirme, au caractère près. Changer un seul de ces champs annule son accord. */
export interface Scelle { expediteur: string; reponse_a: string; destinataire: string; objet: string; corps: string }

export const empreinte = (l: Scelle): string => createHash('sha256').update(JSON.stringify([l.expediteur, l.reponse_a, l.destinataire, l.objet, l.corps])).digest('hex');
export const hacher = (secret: string): string => createHash('sha256').update(secret).digest('hex');
export const nouvelId = (): string => randomBytes(16).toString('hex');
/** Sans caractères ambigus : la référence se lit et se dicte. */
export function nouvelleRef(): string {
  const lettres = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((o) => lettres[o % 32]).join('');
}
