import type { Transaction } from 'kysely';
import type { Base } from '../base/ouvrir.js';
import type { Tables } from '../base/schema.js';
import { nouvelId } from '../coeur/empreinte.js';
import type { Acteur } from '../coeur/espace.js';
import { Interdit, Souci } from '../erreurs.js';
import type { Horloge } from '../horloge.js';

/** Un texte venu de l'extérieur : sans caractère de contrôle ni moitié de caractère, sur une ligne. */
export const propre = (texte: string, max: number): string => texte.toWellFormed().replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max).toWellFormed();
/** Pour comparer : sans accents ni majuscules. */
export const plat = (texte: string): string => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Les mêmes droits que `Espace` : le compte est fixé à la construction, chaque requête le porte. */
export class Porte {
  constructor(protected readonly base: Base, readonly compteId: string, protected readonly acteur: Acteur, protected readonly horloge: Horloge) {}

  protected personne(): void {
    if (this.acteur.genre !== 'personne') throw new Interdit();
  }
  protected preparer(): void {
    if (this.acteur.genre === 'agent' && this.acteur.niveau !== 'preparer') throw new Interdit('Cet agent peut seulement regarder.');
  }
  protected async noter(action: string, detail = '', db: Base | Transaction<Tables> = this.base): Promise<void> {
    const acteur = this.acteur.genre === 'agent' ? `agent : ${this.acteur.nom}` : this.acteur.genre;
    await db.insertInto('journal').values({ id: nouvelId(), compte_id: this.compteId, quand: this.horloge(), acteur, action, detail: detail.slice(0, 300) }).execute();
  }
  /** Compter puis écrire sans qu'un autre appel du même compte passe entre les deux. */
  protected verrouille<T>(faire: (t: Transaction<Tables>) => Promise<T>): Promise<T> {
    return this.base.transaction().execute(async (t) => {
      const r = await t.updateTable('comptes').set((e) => ({ verrou: e('verrou', '+', 1) })).where('id', '=', this.compteId).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) throw new Souci('Ce compte n’existe plus.', 404);
      return faire(t);
    });
  }
}
