import { randomBytes, timingSafeEqual } from 'node:crypto';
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
  if (!propre) throw new Souci('nomAgent');
  if (!NIVEAUX.includes(niveau)) throw new Souci('niveauInconnu');
  const maintenant = horloge();
  if ((await lister(base, horloge, compteId)).length >= MAXIMUM) throw new Souci('tropDAgents');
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
  if (!retire) throw new Souci('agentInconnu', 404);
  await noter(base, horloge, compteId, 'agent coupé', retire.nom);
}

/** Les jetons périmés ne servent plus à rien : ils ne sont pas montrés. */
export function lister(base: Base, horloge: Horloge, compteId: string): Promise<Jeton[]> {
  return base.selectFrom('jetons').select(['id', 'nom', 'niveau', 'cree', 'expire', 'vu']).where('compte_id', '=', compteId).where('expire', '>', horloge()).orderBy('cree').orderBy('id').execute();
}

const PREFIXE_PASSERELLE = 'fg_';
/** La clé que la passerelle calcule pour une personne : « fg_ » + sha256(graine:fantomes:sujet), sujet = identifiant du compte. */
export const clePasserelle = (graine: string, compteId: string): string => PREFIXE_PASSERELLE + hacher(`${graine}:fantomes:${compteId}`);

/**
 * Une clé de la passerelle ouvre le compte dont elle est le calcul : aucun jeton à créer ni à coller. Mêmes gardes que
 * `verifier` (compte actif, présence). Niveau « préparer » : la passerelle borne les outils ; aucun ne confirme ni n'envoie.
 * Comparaison sur l'ensemble des comptes actifs, sans court-circuit : le temps ne dit pas lequel s'en approche.
 */
export async function verifierPasserelle(base: Base, horloge: Horloge, secret: string, graine: string, presence?: number): Promise<Porteur | null> {
  if (!/^fg_[0-9a-f]{64}$/.test(secret)) return null;
  const maintenant = horloge();
  const comptes = await base.selectFrom('comptes').select(['id', 'nom']).where('etat', '=', 'actif')
    .$if(presence !== undefined, (q) => q.where('vu', '>', maintenant - presence!)).orderBy('id').limit(1000).execute();
  const voulu = Buffer.from(secret);
  let trouve: { id: string; nom: string } | null = null;
  for (const c of comptes) if (timingSafeEqual(Buffer.from(clePasserelle(graine, c.id)), voulu)) trouve = c;
  return trouve ? { compteId: trouve.id, nom: 'agent personnel', niveau: 'preparer' } : null;
}
