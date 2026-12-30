import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { sql } from 'kysely';
import type { Base } from '../base/ouvrir.js';
import type { Lettre } from '../base/schema.js';
import { JOUR, type Horloge } from '../horloge.js';
import { empreinte } from './empreinte.js';
import { marquerPartie } from './espace.js';
import type { Transport } from './types.js';

/** Un repère hors de la base : combien d'envois ont commencé. Il trahit une base restaurée depuis une copie plus ancienne. */
export class Repere {
  constructor(private readonly chemin: string) {}
  lire(): number | null {
    try {
      const lu = readFileSync(this.chemin, 'utf8').trim();
      // Un fichier vide ou abîmé n'est pas un zéro : ce serait croire que rien n'est jamais parti.
      return /^\d{1,15}$/.test(lu) ? Number(lu) : null;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  }
  ecrire(n: number): void {
    const f = openSync(this.chemin + '.neuf', 'w', 0o600);
    try { writeSync(f, String(n)); fsyncSync(f); } finally { closeSync(f); }
    renameSync(this.chemin + '.neuf', this.chemin);
  }
}

/** `presence` : voir PRESENCE dans identite/jetons.ts. */
export interface OutilsFile { base: Base; transport: Transport; horloge: Horloge; repere: Repere; plafond: number; plafondGlobal: number; presence?: number | undefined; souci?: (e: unknown) => void }

/**
 * La file d'envoi. Règle : l'intention est écrite et validée en base AVANT tout contact avec le serveur, le résultat après.
 * Une lettre dont on ne sait pas si elle est partie n'est jamais renvoyée seule. Une seule copie du service vide la file.
 */
export class File {
  private occupe = false;
  constructor(private readonly o: OutilsFile) {}

  private async compteur(): Promise<number> {
    const l = await this.o.base.selectFrom('globaux').select('valeur').where('cle', '=', 'envois').executeTakeFirst();
    return Number(l?.valeur ?? 0);
  }

  /** Au démarrage, avant tout envoi. Rend vrai si la base est plus ancienne que le dernier envoi connu. */
  async reprendre(): Promise<boolean> {
    // Un arrêt brutal en plein envoi laisse un doute : la personne tranchera.
    await this.o.base.updateTable('lettres').set({ etat: 'a_verifier', fin: this.o.horloge(), erreur: 'Le service s’est arrêté pendant l’envoi.' }).where('etat', '=', 'en_cours').execute();
    const [connu, repere] = [await this.compteur(), this.o.repere.lire()];
    // Il est écrit dès le premier démarrage. Absent alors que la base a déjà servi, il est perdu : on ne peut rien garantir,
    // même si la base ne compte encore aucun envoi (copie prise avant le premier).
    const ancienne = repere === null
      ? connu > 0 || !!await this.o.base.selectFrom('lettres').select('id').limit(1).executeTakeFirst()
      : repere > connu;
    if (ancienne) {
      const comptes = await this.o.base.selectFrom('comptes').select('id').execute();
      for (const { id } of comptes) {
        await this.o.base.insertInto('reglages').values({ compte_id: id, cle: 'revue', valeur: 'true' }).onConflict((c) => c.columns(['compte_id', 'cle']).doUpdateSet({ valeur: 'true' })).execute();
      }
      const n = Math.max(connu, repere ?? 0);
      await this.o.base.insertInto('globaux').values({ cle: 'envois', valeur: String(n) }).onConflict((c) => c.column('cle').doUpdateSet({ valeur: String(n) })).execute();
      this.o.repere.ecrire(n);
    } else if (repere === null) this.o.repere.ecrire(0);
    return ancienne;
  }

  /** Envoie ce qui est confirmé, chacun son tour pour que personne n'occupe toute la file. Rend le nombre de lettres traitées. `arreter` est demandé entre deux lettres. */
  async vider(max = 20, arreter: () => boolean = () => false): Promise<number> {
    if (this.occupe) return 0;
    this.occupe = true;
    try {
      let faites = 0;
      const servis = new Map<string, number>();
      const passees = new Set<string>();
      while (faites < max && !arreter()) {
        const pretes = await this.o.base.selectFrom('lettres').select(['id', 'compte_id']).where('etat', '=', 'confirmee').where('pas_avant', '<=', this.o.horloge()).orderBy('confirmee').orderBy('id').execute();
        const suivante = pretes.filter((l) => !passees.has(l.id)).sort((a, b) => (servis.get(a.compte_id) ?? 0) - (servis.get(b.compte_id) ?? 0))[0];
        if (!suivante) break;
        passees.add(suivante.id);
        servis.set(suivante.compte_id, (servis.get(suivante.compte_id) ?? 0) + 1);
        // La messagerie cassée de l'un ne bloque pas les autres. Tout ce qui échoue ici échoue avant la réservation, ou la laisse en_cours.
        try { if (await this.envoyer(suivante.id)) faites++; } catch (e) { this.o.souci?.(e); }
      }
      return faites;
    } finally { this.occupe = false; }
  }

  private async envoyer(id: string): Promise<boolean> {
    const vue = await this.o.base.selectFrom('lettres').innerJoin('demandes', 'demandes.id', 'lettres.demande_id').select(['lettres.compte_id', 'demandes.ref']).where('lettres.id', '=', id).executeTakeFirst();
    if (!vue) return false;
    const identite = await this.o.transport.identite(vue.compte_id, vue.ref);
    const reservee = await this.reserver(id, identite);
    if (!reservee) return false;
    const { lettre, numero } = reservee;
    this.o.repere.ecrire(numero);
    let verdict;
    try {
      verdict = await this.o.transport.envoyer(lettre.compte_id, {
        expediteur: lettre.expediteur, reponseA: lettre.reponse_a, destinataire: lettre.destinataire, objet: lettre.objet, corps: lettre.corps, messageId: lettre.message_id, enReponseA: lettre.en_reponse_a ?? undefined,
      });
    } catch (e) {
      verdict = { etat: 'incertain' as const, erreur: e instanceof Error ? e.name : 'erreur inconnue' };
    }
    const fin = this.o.horloge();
    await this.o.base.transaction().execute(async (t) => {
      const maj = { partie: { etat: 'partie' as const, erreur: '' }, refusee: { etat: 'refusee' as const }, incertain: { etat: 'a_verifier' as const }, plus_tard: { etat: 'confirmee' as const, debut: null, pas_avant: fin + 1800 } }[verdict.etat];
      await t.updateTable('lettres').set({ ...maj, fin, ...('erreur' in verdict ? { erreur: verdict.erreur.slice(0, 300) } : {}) }).where('id', '=', id).where('etat', '=', 'en_cours').execute();
      if (verdict.etat === 'partie') await marquerPartie(t, lettre);
    });
    return true;
  }

  /** Une seule transaction vérifie tout et prend la place sous le plafond. */
  private reserver(id: string, identite: { expediteur: string; reponseA: string } | null): Promise<{ lettre: Lettre; numero: number } | null> {
    return this.o.base.transaction().execute(async (t) => {
      await t.insertInto('globaux').values({ cle: 'envois', valeur: '0' }).onConflict((c) => c.column('cle').doNothing()).execute();
      // Cette écriture verrouille le compteur global : deux réservations ne se croisent jamais, même sur PostgreSQL.
      const { valeur } = await t.updateTable('globaux').set({ valeur: sql<string>`valeur` }).where('cle', '=', 'envois').returning('valeur').executeTakeFirstOrThrow();
      const lettre = await t.selectFrom('lettres').selectAll().where('id', '=', id).executeTakeFirst();
      if (!lettre || lettre.etat !== 'confirmee') return null;
      const compte = await t.updateTable('comptes').set((e) => ({ verrou: e('verrou', '+', 1) })).where('id', '=', lettre.compte_id).returning(['etat', 'vu']).executeTakeFirst();
      if (compte?.etat !== 'actif') return null;
      if (this.o.presence !== undefined && compte.vu + this.o.presence <= this.o.horloge()) return null;
      const reglages = new Map((await t.selectFrom('reglages').select(['cle', 'valeur']).where('compte_id', '=', lettre.compte_id).where('cle', 'in', ['pause', 'revue', 'plafond']).execute()).map((r) => [r.cle, JSON.parse(r.valeur) as unknown]));
      if (reglages.get('pause') === true || reglages.get('revue') === true) return null;
      const intacte = identite && lettre.empreinte_confirmee === empreinte(lettre) && lettre.expediteur === identite.expediteur && lettre.reponse_a === identite.reponseA;
      if (!intacte) {
        await t.updateTable('lettres').set({ etat: 'a_confirmer', empreinte_confirmee: null, confirmee: null }).where('id', '=', id).where('etat', '=', 'confirmee').execute();
        return null;
      }
      const maintenant = this.o.horloge();
      const recents = await t.selectFrom('lettres').select('compte_id').where('debut', '>', maintenant - JOUR).execute();
      const plafond = Math.min(Number(reglages.get('plafond') ?? this.o.plafond), this.o.plafond);
      if (recents.length >= this.o.plafondGlobal || recents.filter((r) => r.compte_id === lettre.compte_id).length >= plafond) return null;
      // Sur PostgreSQL, la lettre a pu être écartée ou réécrite depuis sa lecture : l'accord doit tenir encore ici.
      const prise = await t.updateTable('lettres').set({ etat: 'en_cours', debut: maintenant, fin: null, erreur: '' })
        .where('id', '=', id).where('etat', '=', 'confirmee').where('empreinte_confirmee', '=', lettre.empreinte_confirmee).executeTakeFirst();
      if (!Number(prise.numUpdatedRows)) return null;
      const numero = Number(valeur) + 1;
      await t.updateTable('globaux').set({ valeur: String(numero) }).where('cle', '=', 'envois').execute();
      return { lettre: { ...lettre, etat: 'en_cours' as const, debut: maintenant }, numero };
    });
  }
}
