import { randomBytes } from 'node:crypto';
import type { Base } from '../base/ouvrir.js';
import { hacher, nouvelId } from '../coeur/empreinte.js';
import { JOUR, type Horloge } from '../horloge.js';

/** Une invitation crée un compte ; avec `compte_id`, elle redonne une clé à un compte existant. */
export const DUREE_INVITATION = 7 * JOUR;
export interface Invitation { id: string; nom: string; role: 'personne' | 'admin'; compte_id: string | null }

export async function inviter(base: Base, horloge: Horloge, v: { nom: string; role: 'personne' | 'admin'; compteId?: string }): Promise<string> {
  const secret = randomBytes(32).toString('base64url');
  await base.insertInto('invitations').values({
    id: nouvelId(), empreinte: hacher(secret), nom: v.nom, role: v.role, cree: horloge(), expire: horloge() + DUREE_INVITATION, prise: null, compte_id: v.compteId ?? null,
  }).execute();
  return secret;
}

export async function lireInvitation(base: Base, horloge: Horloge, secret: string): Promise<Invitation | undefined> {
  return base.selectFrom('invitations').select(['id', 'nom', 'role', 'compte_id'])
    .where('empreinte', '=', hacher(secret)).where('prise', 'is', null).where('expire', '>', horloge()).executeTakeFirst();
}

/** Une seule prise : deux navigateurs avec le même lien ne font pas deux clés. */
export async function prendreInvitation(base: Base, horloge: Horloge, secret: string): Promise<Invitation | undefined> {
  return base.updateTable('invitations').set({ prise: horloge() })
    .where('empreinte', '=', hacher(secret)).where('prise', 'is', null).where('expire', '>', horloge())
    .returning(['id', 'nom', 'role', 'compte_id']).executeTakeFirst();
}
