import { JOUR } from '../horloge.js';
import type { Contexte } from '../coeur/types.js';

/** Tout ce qui vient du profil ou d'ailleurs tient sur une ligne : ni retour à la ligne, ni caractère de contrôle. */
export const ligne = (texte: string): string => texte.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();

const mots = (nom: string): string => ligne(nom).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[\s-]+/).sort().join(' ');
/** Qui reçoit le mandat ; rien si c'est la personne elle-même : elle écrit alors en son propre nom. */
export const mandataire = (c: Contexte): string | undefined => (c.mandat && mots(c.mandat) !== mots(c.profil.nom) ? ligne(c.mandat) : undefined);

/** « Re: » + l'objet de la première lettre. La référence y figure toujours. */
export function objetReponse(c: Contexte, premier: string): string {
  const objet = ligne(c.objetInitial ?? premier);
  return `Re: ${objet}${objet.includes(`[${c.ref}]`) ? '' : ` [${c.ref}]`}`;
}

export const paragraphes = (...blocs: (string | false | undefined)[]): string => blocs.filter(Boolean).join('\n\n');
export const puces = (lignes: readonly string[]): string => lignes.map((l) => `- ${l}`).join('\n');
/**
 * Délai laissé par le dernier avis, en jours. Une lettre peut attendre des jours sa confirmation : son texte ne dit
 * jamais une date ou une durée comptée depuis sa préparation, elle serait fausse au départ.
 */
export const JOURS_DERNIER_AVIS = 7;
/** Délai de réponse d'un mois (article 12), compté large. */
export const UN_MOIS = 31 * JOUR;
