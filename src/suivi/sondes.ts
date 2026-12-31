/**
 * « Mes adresses » : les identifiants qu'une personne fait chercher sur elle-même (adresse, pseudo, domaine, numéro).
 * Saisie libre, sans preuve : les résultats ne sont lus que par leur auteur, chaque recherche entre dans le journal
 * (qui, quand, sorte, valeur masquée, moteur) et le nombre de recherches par jour est plafonné.
 */
import type { Transaction } from 'kysely';
import { z } from 'zod';
import type { Base } from '../base/ouvrir.js';
import type { Identifiant, SorteIdentifiant, Tables } from '../base/schema.js';
import { nouvelId } from '../coeur/empreinte.js';
import { Souci } from '../erreurs.js';
import { Porte, propre } from './commun.js';
import type { Moteur } from './moteur.js';
import type { Radar } from './radar.js';

export const SORTES_IDENTIFIANT: readonly SorteIdentifiant[] = ['courriel', 'pseudo', 'domaine', 'telephone'];
export const IDENTIFIANTS_MAX = 20;
const JOUR = 86_400;

/** Ce que le journal garde d'une valeur : assez pour la reconnaître, pas pour la lire. */
export function masquer(sorte: SorteIdentifiant, valeur: string): string {
  const debut = (t: string, n = 2) => `${t.slice(0, n)}…`;
  if (sorte === 'courriel') { const [nom = '', domaine = ''] = valeur.split('@'); return `${debut(nom, 1)}@${domaine}`; }
  if (sorte === 'telephone') return `${valeur.slice(0, 3)}…${valeur.slice(-2)}`;
  return valeur.length <= 4 ? '…' : debut(valeur);
}

/** Une valeur propre et de la bonne forme, ou un refus clair. */
export function valeurSure(sorte: SorteIdentifiant, brut: string): string {
  const v = propre(brut, 200).toLowerCase();
  const ok = sorte === 'courriel' ? z.email().safeParse(v).success
    : sorte === 'domaine' ? /^(?=.{4,100}$)([a-z0-9-]{1,63}\.)+[a-z]{2,}$/.test(v)
    : sorte === 'telephone' ? /^\+?[0-9 .-]{6,20}$/.test(v)
    : /^[\p{L}\p{N}_.-]{2,40}$/u.test(v);
  if (!ok) throw new Souci('identifiantInvalide');
  return sorte === 'telephone' ? v.replace(/[ .-]/g, '') : v;
}

export class Sondes extends Porte {
  constructor(base: ConstructorParameters<typeof Porte>[0], compteId: string, acteur: ConstructorParameters<typeof Porte>[2], horloge: ConstructorParameters<typeof Porte>[3], private readonly radar: Radar, readonly parJour = 10) {
    super(base, compteId, acteur, horloge);
  }

  liste(): Promise<Identifiant[]> {
    return this.base.selectFrom('identifiants').selectAll().where('compte_id', '=', this.compteId).orderBy('cree').orderBy('id').execute();
  }

  async ajouter(sorte: SorteIdentifiant, brut: string, libelle = '', miens = false): Promise<{ id: string; nouveau: boolean }> {
    this.personne();
    if (!SORTES_IDENTIFIANT.includes(sorte)) throw new Souci('choixInconnu');
    if (!miens) throw new Souci('identifiantPasAMoi');
    const valeur = valeurSure(sorte, brut);
    const etiquette = propre(libelle, 40);
    return this.verrouille(async (t) => {
      const deja = await t.selectFrom('identifiants').select('id').where('compte_id', '=', this.compteId).where('sorte', '=', sorte).where('valeur', '=', valeur).executeTakeFirst();
      if (deja) return { id: deja.id, nouveau: false };
      const { n } = await t.selectFrom('identifiants').select((e) => e.fn.countAll<number>().as('n')).where('compte_id', '=', this.compteId).executeTakeFirstOrThrow();
      if (Number(n) >= IDENTIFIANTS_MAX) throw new Souci('identifiantsPleins', 429, IDENTIFIANTS_MAX);
      const id = nouvelId();
      await t.insertInto('identifiants').values({ compte_id: this.compteId, id, sorte, valeur, libelle: etiquette, cree: this.horloge(), vu: null }).execute();
      await this.noter('adresse ajoutée', `${sorte} ${masquer(sorte, valeur)} (déclaré comme sien)`, t);
      return { id, nouveau: true };
    });
  }

  async retirer(id: string): Promise<void> {
    this.personne();
    const ligne = await this.un(id);
    await this.base.deleteFrom('identifiants').where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('adresse retirée', `${ligne.sorte} ${masquer(ligne.sorte, ligne.valeur)}`);
  }

  private async un(id: string): Promise<Identifiant> {
    const ligne = await this.base.selectFrom('identifiants').selectAll().where('compte_id', '=', this.compteId).where('id', '=', id).executeTakeFirst();
    if (!ligne) throw new Souci('identifiantInconnu', 404);
    return ligne;
  }

  /** Recherches faites depuis un jour : le plafond se lit dans le journal, qui sert de preuve. */
  private async faitesAujourdhui(db: Base | Transaction<Tables> = this.base): Promise<number> {
    const { n } = await db.selectFrom('journal').select((e) => e.fn.countAll<number>().as('n'))
      .where('compte_id', '=', this.compteId).where('action', '=', 'recherche faite').where('quand', '>', this.horloge() - JOUR).executeTakeFirstOrThrow();
    return Number(n);
  }

  /** Cherche, note chaque trouvaille dans les traces de la personne, puis écrit au journal. */
  async chercher(id: string, moteur: Moteur): Promise<{ trouvees: number; nouvelles: number }> {
    this.preparer();
    const ligne = await this.un(id);
    // Le moteur ne cherche que les adresses et les pseudos : le reste se note, sans entamer le plafond.
    if (ligne.sorte !== 'courriel' && ligne.sorte !== 'pseudo') throw new Souci('moteurIndisponible', 400);
    // Compter et noter dans la même transaction : deux requêtes en parallèle ne passent pas le plafond.
    // Le journal d'abord : une recherche qui plante compte quand même, pour que le plafond tienne.
    await this.verrouille(async (t) => {
      if (await this.faitesAujourdhui(t) >= this.parJour) throw new Souci('plafondRecherches', 429, this.parJour);
      await this.noter('recherche faite', `${ligne.sorte} ${masquer(ligne.sorte, ligne.valeur)} (${moteur.nom})`, t);
    });
    const trouvailles = await moteur.sonder(ligne.sorte, ligne.valeur).catch(() => { throw new Souci('moteurIndisponible', 400); });
    let nouvelles = 0;
    for (const f of trouvailles) {
      const r = await this.radar.ajouter({ titre: f.titre, lien: f.lien, detail: f.detail, source: f.source }).catch((e: unknown) => { if (e instanceof Souci && e.code !== 'tracesPleines') return null; throw e; });
      if (r?.nouvelle) nouvelles++;
    }
    await this.base.updateTable('identifiants').set({ vu: this.horloge() }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    return { trouvees: trouvailles.length, nouvelles };
  }
}
