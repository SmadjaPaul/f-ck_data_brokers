/*
 * BOUCHONS À BRANCHER. Lettres, catalogue, transport, relève, fiches et MCP sont écrits à côté :
 * ce fichier est le seul à changer pour les relier. Tant qu'il n'est pas branché, rien ne peut partir.
 */
import type { Pieces } from './application.js';
import { Souci } from './erreurs.js';

type Bouchons = Pick<Pieces, 'catalogue' | 'rediger' | 'transport' | 'messagerie' | 'fiche' | 'relever' | 'mcp'>;
const pasEncore = (quoi: string): never => { throw new Souci(`${quoi} n’est pas encore branché.`); };

export function assembler(): Bouchons {
  return {
    catalogue: { trouver: () => undefined, pour: () => [] }, // BOUCHON
    rediger: () => pasEncore('La rédaction des lettres'), // BOUCHON
    transport: { identite: async () => null, envoyer: async () => ({ etat: 'plus_tard', erreur: 'Transport non branché.' }) }, // BOUCHON
    messagerie: { relier: async () => pasEncore('La messagerie'), delier: async () => {}, etat: async () => ({ reliee: false }) }, // BOUCHON
    fiche: () => null, // BOUCHON
    relever: async () => {}, // BOUCHON
    mcp: undefined, // BOUCHON : (requête) => réponse
  };
}
