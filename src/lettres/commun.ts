import { JOUR } from '../horloge.js';
import type { Contexte } from '../coeur/types.js';

/** Tout ce qui vient du profil ou d'ailleurs tient sur une ligne : ni retour à la ligne, ni caractère de contrôle. */
export const ligne = (texte: string): string => texte.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();

/** « Re: » + l'objet de la première lettre. La référence y figure toujours. */
export function objetReponse(c: Contexte, premier: string): string {
  const objet = ligne(c.objetInitial ?? premier);
  return `Re: ${objet}${objet.includes(`[${c.ref}]`) ? '' : ` [${c.ref}]`}`;
}

export const paragraphes = (...blocs: (string | false | undefined)[]): string => blocs.filter(Boolean).join('\n\n');
export const puces = (lignes: readonly string[]): string => lignes.map((l) => `- ${l}`).join('\n');
/** Jours entiers écoulés depuis le départ de la première lettre, au moins un. */
export const joursDepuis = (c: Contexte, envoyee: number): number => Math.max(1, Math.floor((c.maintenant - envoyee) / JOUR));
/** Délai laissé par le dernier avis. */
export const DELAI_DERNIER_AVIS = 7 * JOUR;
/** Délai de réponse d'un mois (article 12), compté large. */
export const UN_MOIS = 31 * JOUR;
