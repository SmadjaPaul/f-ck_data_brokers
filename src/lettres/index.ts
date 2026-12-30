import type { Redacteur } from '../coeur/types.js';
import { redigerEn } from './en.js';
import { redigerFr } from './fr.js';

/** La langue est celle de la société. */
export const rediger: Redacteur = (genre, contexte) => (contexte.courtier.langue === 'fr' ? redigerFr : redigerEn)(genre, contexte);
export { formulaire, languePlainte, miseEnDemeure, plainte, type Evenement, type Siege } from './documents.js';
