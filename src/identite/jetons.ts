import { randomBytes } from 'node:crypto';
import type { Base } from '../base/ouvrir.js';
import { hacher, nouvelId } from '../coeur/empreinte.js';
import { Souci } from '../erreurs.js';
import { JOUR, type Horloge } from '../horloge.js';

/** Les jetons des agents. Le secret n'est montré qu'à la création ; la base n'en garde que l'empreinte. */
export type Niveau = 'lire' | 'preparer';
export const NIVEAUX: readonly Niveau[] = ['lire', 'preparer'];
export const DUREE_JETON = 90 * JOUR;
/**
 * Avec un annuaire, lui seul sait qui a encore sa place, et on ne l'apprend qu'à la connexion. Sans connexion depuis
 * ce délai, les agents s'arrêtent et les lettres confirmées attendent. Rien n'est perdu : tout reprend à la suivante.
 */
export const PRESENCE = 30 * JOUR;
const PREFIXE = 'ft_';
const MAXIMUM = 20;

export interface Jeton { id: string; nom: string; niveau: Niveau; cree: number; expire: number; vu: number | null }
export interface Porteur { compteId: string; nom: string; niveau: Niveau }

async function noter(base: Base, horloge: Horloge, compteId: string, action: string, detail: string): Promise<void> {
  await base.insertInto('journal').values({ id: nouvelId(), compte_id: compteId, quand: horloge(), acteur: 'personne', action, detail: detail.slice(0, 300) }).execute();
}

export async function creer(base: Base, horloge: Horloge, compteId: string, nom: string, niveau: Niveau = 'lire'): Promise<{ id: string; secret: string; expire: number }> {
  // Le nom finit dans le journal et sur les notes : une seule ligne, sans caractères de contrôle.
  const propre = nom.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 60);
  if (!propre) throw new Souci('Donnez un nom à cet agent.');
  if (!NIVEAUX.includes(niveau)) throw new Souci('Ce niveau n’existe pas.');
  const maintenant = horloge();
  if ((await lister(base, horloge, compteId)).length >= MAXIMUM) throw new Souci('Trop d’agents : coupez-en d’abord.');
  const secret = PREFIXE + randomBytes(32).toString('base64url');
  const id = nouvelId();
  const expire = maintenant + DUREE_JETON;
  await base.insertInto('jetons').values({ id, compte_id: compteId, nom: propre, empreinte: hacher(secret), niveau, cree: maintenant, expire, vu: null }).execute();
  await noter(base, horloge, compteId, 'agent ajouté', propre);
  return { id, secret, expire };
}

/** null : inconnu, périmé, coupé, compte suspendu, ou sans connexion depuis `presence`. Le porteur n'apprend pas lequel. */
export async function verifier(base: Base, horloge: Horloge, secret: string, presence?: number): Promise<Porteur | null> {
  if (!secret.startsWith(PREFIXE) || secret.length > 200) return null;
  const maintenant = horloge();
  const jeton = await base.selectFrom('jetons').innerJoin('comptes', 'comptes.id', 'jetons.compte_id')
    .select(['jetons.id', 'jetons.compte_id', 'jetons.nom', 'jetons.niveau'])
    .where('jetons.empreinte', '=', hacher(secret)).where('jetons.expire', '>', maintenant).where('comptes.etat', '=', 'actif')
    .$if(presence !== undefined, (q) => q.where('comptes.vu', '>', maintenant - presence!)).executeTakeFirst();
  if (!jeton) return null;
  await base.updateTable('jetons').set({ vu: maintenant }).where('id', '=', jeton.id).execute();
  return { compteId: jeton.compte_id, nom: jeton.nom, niveau: jeton.niveau };
}

export async function retirer(base: Base, horloge: Horloge, compteId: string, id: string): Promise<void> {
  const retire = await base.deleteFrom('jetons').where('compte_id', '=', compteId).where('id', '=', id).returning('nom').executeTakeFirst();
  if (!retire) throw new Souci('Cet agent n’existe pas.', 404);
  await noter(base, horloge, compteId, 'agent coupé', retire.nom);
}

/** Les jetons périmés ne servent plus à rien : ils ne sont pas montrés. */
export function lister(base: Base, horloge: Horloge, compteId: string): Promise<Jeton[]> {
  return base.selectFrom('jetons').select(['id', 'nom', 'niveau', 'cree', 'expire', 'vu']).where('compte_id', '=', compteId).where('expire', '>', horloge()).orderBy('cree').orderBy('id').execute();
}
