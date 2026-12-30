import type { Transaction } from 'kysely';
import type { Base } from '../base/ouvrir.js';
import type { Compte, Demande, Lettre, Reponse, Tables } from '../base/schema.js';
import { Interdit, Souci } from '../erreurs.js';
import { JOUR, type Horloge } from '../horloge.js';
import { suite, type Suite } from './cycle.js';
import { empreinte, nouvelId, nouvelleRef } from './empreinte.js';
import type { Catalogue, Contexte, CourrierRecu, Courtier, GenreLettre, GenreReponse, Motif, Profil, Redacteur, Transport } from './types.js';

export type Acteur = { genre: 'personne' } | { genre: 'agent'; nom: string; niveau: 'lire' | 'preparer' } | { genre: 'service' };
export interface Outils { base: Base; catalogue: Catalogue; rediger: Redacteur; transport: Transport; horloge: Horloge; mandat?: string | undefined; plafond: number }

export const DELAI = 31 * JOUR;
const VIVANTES = ['a_confirmer', 'confirmee', 'en_cours', 'a_verifier'] as const;
/** Parties, ou peut-être : la société a pu les lire. */
const PARTIES = ['partie', 'a_verifier'] as const;
/** Une seule fois par demande : une fois partie, on n'en prépare pas d'autre, même si l'appelant a lu un état d'avant. */
const UNIQUES: readonly GenreLettre[] = ['demande', 'relance'];
const MOTIFS: readonly GenreReponse[] = ['piece_identite', 'formulaire', 'details', 'refus'] satisfies Motif[];

/**
 * Tout ce qu'on peut faire pour UNE personne. Le web et les agents passent ici, et nulle part ailleurs :
 * l'identifiant du compte est fixé à la construction, chaque requête le porte.
 */
export class Espace {
  constructor(private readonly o: Outils, readonly compteId: string, private readonly acteur: Acteur) {}

  // Droits
  private personne(): void {
    if (this.acteur.genre !== 'personne') throw new Interdit();
  }
  private preparer(): void {
    if (this.acteur.genre === 'agent' && this.acteur.niveau !== 'preparer') throw new Interdit('agentRegarde');
  }
  private async noter(action: string, detail = '', db: Base | Transaction<Tables> = this.o.base): Promise<void> {
    const acteur = this.acteur.genre === 'agent' ? `agent : ${this.acteur.nom}` : this.acteur.genre;
    await db.insertInto('journal').values({ id: nouvelId(), compte_id: this.compteId, quand: this.o.horloge(), acteur, action, detail: detail.slice(0, 300) }).execute();
  }

  // Compte et réglages
  async compte(): Promise<Compte> {
    const compte = await this.o.base.selectFrom('comptes').selectAll().where('id', '=', this.compteId).executeTakeFirst();
    if (!compte) throw new Souci('compteParti', 404);
    return compte;
  }
  private async reglage<T>(cle: string, defaut: T): Promise<T> {
    const ligne = await this.o.base.selectFrom('reglages').select('valeur').where('compte_id', '=', this.compteId).where('cle', '=', cle).executeTakeFirst();
    return ligne ? (JSON.parse(ligne.valeur) as T) : defaut;
  }
  private async regler(cle: string, valeur: unknown): Promise<void> {
    const v = JSON.stringify(valeur);
    await this.o.base.insertInto('reglages').values({ compte_id: this.compteId, cle, valeur: v }).onConflict((c) => c.columns(['compte_id', 'cle']).doUpdateSet({ valeur: v })).execute();
  }
  profil(): Promise<Profil | null> { return this.reglage<Profil | null>('profil', null); }
  /** La langue de l'interface, si la personne en a choisi une. Elle ne change pas celle des lettres. */
  langue(): Promise<string | null> { return this.reglage<string | null>('langue', null); }
  async changerLangue(langue: string): Promise<void> {
    this.personne();
    await this.regler('langue', langue);
    await this.noter('réglages modifiés');
  }
  async changerProfil(profil: Profil): Promise<void> {
    this.preparer();
    await this.regler('profil', profil);
    // Les textes citent le profil : tout ce qui n'est pas parti est réécrit, et l'accord tombe.
    await this.reecrire();
    await this.noter('profil modifié');
  }
  async preferences(): Promise<{ pause: boolean; plafond: number; revue: boolean }> {
    return { pause: await this.reglage('pause', false), plafond: Math.min(await this.reglage('plafond', this.o.plafond), this.o.plafond), revue: await this.reglage('revue', false) };
  }
  async changerPreferences(v: { pause?: boolean | undefined; plafond?: number | undefined }): Promise<void> {
    this.personne();
    if (v.pause !== undefined) await this.regler('pause', v.pause);
    if (v.plafond !== undefined) await this.regler('plafond', Math.max(1, Math.min(Math.trunc(v.plafond), this.o.plafond)));
    await this.noter('réglages modifiés');
  }
  /** Après une restauration, la personne a regardé ce qui est vraiment parti. */
  async finirRevue(): Promise<void> {
    this.personne();
    await this.regler('revue', false);
    await this.noter('envois relus après une restauration');
  }

  // Sociétés
  async courtiers(): Promise<{ courtier: Courtier; demande: Demande | null }[]> {
    const profil = await this.profil();
    const demandes = new Map((await this.demandes()).map((d) => [d.courtier, d]));
    return this.o.catalogue.pour(profil?.pays ?? 'FR').map((courtier) => ({ courtier, demande: demandes.get(courtier.id) ?? null }));
  }
  courtier(id: string): Courtier {
    const courtier = this.o.catalogue.trouver(id);
    if (!courtier) throw new Souci('societeInconnue', 404);
    return courtier;
  }

  // Demandes et lettres
  demandes(): Promise<Demande[]> {
    return this.o.base.selectFrom('demandes').selectAll().where('compte_id', '=', this.compteId).orderBy('cree').orderBy('id').execute();
  }
  async demande(id: string, db: Base | Transaction<Tables> = this.o.base): Promise<Demande> {
    const demande = await db.selectFrom('demandes').selectAll().where('compte_id', '=', this.compteId).where('id', '=', id).executeTakeFirst();
    if (!demande) throw new Souci('demandeInconnue', 404);
    return demande;
  }
  lettres(filtre: { demande?: string; etats?: readonly Lettre['etat'][] } = {}, db: Base | Transaction<Tables> = this.o.base): Promise<Lettre[]> {
    let q = db.selectFrom('lettres').selectAll().where('compte_id', '=', this.compteId);
    if (filtre.demande) q = q.where('demande_id', '=', filtre.demande);
    if (filtre.etats) q = q.where('etat', 'in', [...filtre.etats]);
    return q.orderBy('cree').orderBy('id').execute();
  }
  async lettre(id: string): Promise<Lettre> {
    const lettre = await this.o.base.selectFrom('lettres').selectAll().where('compte_id', '=', this.compteId).where('id', '=', id).executeTakeFirst();
    if (!lettre) throw new Souci('lettreInconnue', 404);
    return lettre;
  }

  /** Prépare une première lettre pour chaque société choisie. Rien ne part. */
  async preparerDemandes(ids: readonly string[]): Promise<number> {
    this.preparer();
    if (!(await this.profil())) throw new Souci('presentezVous');
    if (!(await this.o.transport.identite(this.compteId, nouvelleRef()))) throw new Souci('relierMessagerie');
    let faites = 0;
    for (const id of new Set(ids)) {
      const courtier = this.courtier(id);
      if (!courtier.courriel) continue;
      const demande = { id: nouvelId(), compte_id: this.compteId, courtier: id, ref: nouvelleRef(), etat: 'brouillon' as const, cree: this.o.horloge() };
      const cree = await this.o.base.insertInto('demandes').values(demande).onConflict((c) => c.columns(['compte_id', 'courtier']).doNothing()).returningAll().executeTakeFirst();
      // Un brouillon resté sans lettre (arrêt au milieu) est repris ici.
      const reprise = cree ?? await this.o.base.selectFrom('demandes').selectAll().where('compte_id', '=', this.compteId).where('courtier', '=', id).where('etat', '=', 'brouillon').executeTakeFirst();
      if (reprise && await this.ecrire(reprise, 'demande')) faites++;
    }
    if (faites) await this.noter('demandes préparées', String(faites));
    return faites;
  }

  /** Une lettre par genre en attente au plus. Rend faux si elle existe déjà. */
  private async ecrire(demande: Demande, genre: GenreLettre, motif?: Motif): Promise<boolean> {
    const courtier = this.courtier(demande.courtier);
    const profil = await this.profil();
    const identite = await this.o.transport.identite(this.compteId, demande.ref);
    if (!profil) throw new Souci('presentezVousCourt');
    if (!identite) throw new Souci('relierMessagerie');
    if (!courtier.courriel) throw new Souci('sansCourriel');
    const premiere = await this.o.base.selectFrom('lettres').selectAll().where('compte_id', '=', this.compteId).where('demande_id', '=', demande.id).where('genre', '=', 'demande').where('etat', 'in', PARTIES).executeTakeFirst();
    const contexte: Contexte = {
      profil, courtier, ref: demande.ref, maintenant: this.o.horloge(), envoyee: demande.envoyee ?? undefined, objetInitial: premiere?.objet, motif, issue: demande.issue, mandat: this.o.mandat,
    };
    const texte = this.o.rediger(genre, contexte);
    const id = nouvelId();
    return this.o.base.transaction().execute(async (t) => {
      await this.verrouiller(t);
      const deja = await t.selectFrom('lettres').select('id').where('compte_id', '=', this.compteId).where('demande_id', '=', demande.id).where('genre', '=', genre).where('etat', 'in', UNIQUES.includes(genre) ? [...VIVANTES, 'partie'] : VIVANTES).executeTakeFirst();
      if (deja) return false;
      await t.insertInto('lettres').values({
        id, compte_id: this.compteId, demande_id: demande.id, genre, expediteur: identite.expediteur, reponse_a: identite.reponseA, destinataire: courtier.courriel!, objet: texte.objet, corps: texte.corps,
        message_id: `<${id}@${identite.expediteur.split('@')[1]}>`, en_reponse_a: genre === 'demande' ? null : premiere?.message_id ?? null, etat: 'a_confirmer', cree: this.o.horloge(),
      }).execute();
      return true;
    });
  }
  private async verrouiller(t: Transaction<Tables>): Promise<void> {
    await t.updateTable('comptes').set((e) => ({ verrou: e('verrou', '+', 1) })).where('id', '=', this.compteId).execute();
  }

  /** Remet à jour les lettres pas encore parties : profil, expéditeur, adresse de la société. L'accord donné tombe si le texte change. */
  async reecrire(): Promise<void> {
    this.preparer();
    const profil = await this.profil();
    if (!profil) return;
    for (const lettre of await this.lettres({ etats: ['a_confirmer', 'confirmee'] })) {
      if (lettre.genre === 'reponse') { await this.annuler(lettre); continue; }
      const demande = await this.demande(lettre.demande_id);
      const courtier = this.o.catalogue.trouver(demande.courtier);
      const identite = await this.o.transport.identite(this.compteId, demande.ref);
      if (!courtier?.courriel || !identite) { await this.annuler(lettre); continue; }
      const premiere = (await this.lettres({ demande: demande.id })).find((l) => l.genre === 'demande' && (PARTIES as readonly string[]).includes(l.etat));
      const texte = this.o.rediger(lettre.genre, { profil, courtier, ref: demande.ref, maintenant: this.o.horloge(), envoyee: demande.envoyee ?? undefined, objetInitial: premiere?.objet, issue: demande.issue, mandat: this.o.mandat });
      const neuve = { expediteur: identite.expediteur, reponse_a: identite.reponseA, destinataire: courtier.courriel, objet: texte.objet, corps: texte.corps };
      if (empreinte(neuve) === empreinte(lettre)) continue;
      await this.o.base.updateTable('lettres').set({ ...neuve, etat: 'a_confirmer', empreinte_confirmee: null, confirmee: null })
        .where('compte_id', '=', this.compteId).where('id', '=', lettre.id).where('etat', 'in', ['a_confirmer', 'confirmee']).execute();
    }
  }
  private async annuler(lettre: Lettre, db: Base | Transaction<Tables> = this.o.base): Promise<void> {
    await db.updateTable('lettres').set({ etat: 'annulee', empreinte_confirmee: null }).where('compte_id', '=', this.compteId).where('id', '=', lettre.id).where('etat', 'in', ['a_confirmer', 'confirmee']).execute();
  }

  /** L'accord. Chaque choix porte l'empreinte affichée à l'écran : si la lettre a changé depuis, elle n'est pas confirmée. */
  async confirmer(choix: readonly { lettre: string; empreinte: string }[]): Promise<{ confirmees: number; changees: number }> {
    this.personne();
    // Tout lire d'abord : une lettre disparue entre-temps ne laisse pas la moitié confirmée sans le dire.
    const lues = [];
    for (const c of choix) lues.push({ lettre: await this.lettre(c.lettre), vue: c.empreinte });
    let confirmees = 0;
    for (const { lettre, vue } of lues) {
      if (empreinte(lettre) !== vue) continue;
      const r = await this.o.base.updateTable('lettres').set({ etat: 'confirmee', empreinte_confirmee: vue, confirmee: this.o.horloge(), erreur: '' })
        .where('compte_id', '=', this.compteId).where('id', '=', lettre.id).where('etat', '=', 'a_confirmer')
        // Le texte relu est bien celui qui est en base au moment d'écrire.
        .where('corps', '=', lettre.corps).where('objet', '=', lettre.objet).where('destinataire', '=', lettre.destinataire).where('expediteur', '=', lettre.expediteur).where('reponse_a', '=', lettre.reponse_a)
        .executeTakeFirst();
      confirmees += Number(r.numUpdatedRows);
    }
    if (confirmees) await this.noter('envois confirmés', String(confirmees));
    return { confirmees, changees: choix.length - confirmees };
  }
  /** Écarter une lettre pas partie, refusée comprise. Une première lettre écartée libère la société. */
  async ecarter(id: string): Promise<void> {
    this.preparer();
    const lettre = await this.lettre(id);
    const agent = this.acteur.genre === 'agent';
    const ecartee = await this.o.base.transaction().execute(async (t) => {
      await this.verrouiller(t);
      // Seul le choix de la personne est durable.
      const r = await t.updateTable('lettres').set({ etat: agent ? 'annulee' : 'ecartee', empreinte_confirmee: null }).where('compte_id', '=', this.compteId).where('id', '=', id)
        .where('etat', 'in', agent ? ['a_confirmer'] : ['a_confirmer', 'confirmee', 'refusee']).executeTakeFirst();
      // Déjà écartée : une autre lettre a pu la remplacer, supprimer la demande l'emporterait.
      if (!Number(r.numUpdatedRows)) return false;
      // Une lettre refusée a pu être refaite : la demande reste tant qu'une autre attend.
      if (lettre.genre === 'demande' && !(await this.lettres({ demande: lettre.demande_id, etats: VIVANTES }, t)).length) await t.deleteFrom('demandes').where('compte_id', '=', this.compteId).where('id', '=', lettre.demande_id).where('etat', '=', 'brouillon').execute();
      await this.noter('lettre écartée', '', t);
      return true;
    });
    if (ecartee) return;
    const { etat } = await this.lettre(id);
    if (etat === 'annulee' || etat === 'ecartee') return;
    if (agent && etat === 'confirmee') throw new Interdit();
    throw new Souci('dejaPartie', 409);
  }
  /** Après une restauration, la personne a trouvé cette lettre dans ses envois : partie, donc jamais préparée de nouveau. */
  async dejaPartie(id: string): Promise<void> {
    this.personne();
    if (!(await this.preferences()).revue) throw new Souci('plusDeDoute', 409);
    const lettre = await this.lettre(id);
    // La date exacte est perdue : l'accord est ce qui s'en approche le plus.
    const debut = lettre.confirmee ?? this.o.horloge();
    await this.o.base.transaction().execute(async (t) => {
      await this.verrouiller(t);
      const r = await t.updateTable('lettres').set({ etat: 'partie', empreinte_confirmee: null, debut })
        .where('compte_id', '=', this.compteId).where('id', '=', id).where('etat', 'in', ['a_confirmer', 'confirmee']).executeTakeFirst();
      if (!Number(r.numUpdatedRows)) return;
      await marquerPartie(t, { ...lettre, debut });
      await this.noter('lettre retrouvée dans les envois', '', t);
    });
  }
  /** Envoi incertain : la personne a regardé ses messages envoyés et tranche. */
  async trancher(id: string, partie: boolean): Promise<void> {
    this.personne();
    const lettre = await this.lettre(id);
    if (lettre.etat !== 'a_verifier') throw new Souci('plusDeDoute', 409);
    await this.o.base.transaction().execute(async (t) => {
      const r = await t.updateTable('lettres').set(partie ? { etat: 'partie' } : { etat: 'a_confirmer', empreinte_confirmee: null, debut: null })
        .where('compte_id', '=', this.compteId).where('id', '=', id).where('etat', '=', 'a_verifier').executeTakeFirst();
      if (partie && Number(r.numUpdatedRows)) await marquerPartie(t, { ...lettre, debut: lettre.debut ?? this.o.horloge() });
      await this.noter('envoi incertain tranché', partie ? 'partie' : 'pas partie', t);
    });
  }

  /** Les réponses ne se lisent plus depuis plus d'un jour. */
  async boiteSourde(): Promise<boolean> {
    return await this.o.transport.sourde?.(this.compteId, this.o.horloge()) ?? false;
  }
  /** Les demandes sans réponse après un mois : une relance est préparée, à confirmer comme le reste. */
  async preparerRelances(): Promise<number> {
    this.preparer();
    // La lettre dirait « je n'ai pas reçu de réponse » alors que nous ne lisons plus la boîte.
    if (await this.boiteSourde()) return 0;
    let faites = 0;
    for (const demande of await this.demandes()) {
      if (demande.etat !== 'envoyee' && demande.etat !== 'recue') continue;
      const lettres = await this.lettres({ demande: demande.id });
      // Écartée par la personne : la tâche quotidienne s'y tient, une demande explicite la refait.
      if (lettres.some((l) => l.genre === 'relance' && l.etat !== 'annulee' && (l.etat !== 'ecartee' || this.acteur.genre === 'service'))) continue;
      if (!demande.envoyee || demande.envoyee + DELAI > this.o.horloge()) continue;
      try {
        if (await this.ecrire(demande, 'relance')) faites++;
      } catch (e) {
        if (!(e instanceof Souci)) throw e; // une société disparue de la liste ne bloque pas les autres
      }
    }
    if (faites) await this.noter('relances préparées', String(faites));
    return faites;
  }
  /** Pas de réponse après un mois et aucune relance en route : écartée ou refusée, elle peut se refaire. */
  async peutRelancer(demande: Demande): Promise<boolean> {
    if (demande.etat !== 'envoyee' && demande.etat !== 'recue') return false;
    if (!demande.envoyee || demande.envoyee + DELAI > this.o.horloge() || await this.boiteSourde()) return false;
    return !(await this.lettres({ demande: demande.id, etats: [...VIVANTES, 'partie'] })).some((l) => l.genre === 'relance');
  }
  /** La lettre revenue sans être remise : la dernière partie, si un avis de non-remise l'a suivie. */
  async aRenvoyer(demande: Demande): Promise<Lettre | null> {
    if (demande.etat !== 'a_agir') return null;
    const avis = (await this.reponses(demande.id))[0];
    if (avis?.genre !== 'rebond') return null;
    const derniere = (await this.lettres({ demande: demande.id, etats: ['partie'] })).sort((a, b) => (b.debut ?? 0) - (a.debut ?? 0))[0];
    // Une heure de marge : la date de l'avis vient d'une autre horloge. Plus vieux, il visait une autre lettre.
    return derniere && avis.recu >= (derniere.debut ?? 0) - 3600 ? derniere : null;
  }
  /** La personne la refait, à l'adresse connue aujourd'hui, et la confirmera comme les autres. */
  async renvoyer(demandeId: string): Promise<boolean> {
    this.personne();
    const demande = await this.demande(demandeId);
    const lettre = await this.aRenvoyer(demande);
    if (!lettre) throw new Souci('rienARenvoyer', 409);
    const motif = (await this.reponses(demande.id)).find((r) => MOTIFS.includes(r.genre))?.genre as Motif | undefined;
    const avant = lettre.genre === 'demande' ? { etat: 'brouillon' as const, envoyee: null } : { etat: lettre.genre === 'relance' ? 'envoyee' as const : 'recue' as const };
    await this.o.base.transaction().execute(async (t) => {
      await this.verrouiller(t);
      await t.updateTable('lettres').set({ etat: 'refusee', erreur: '' }).where('compte_id', '=', this.compteId).where('id', '=', lettre.id).where('etat', '=', 'partie').execute();
      await t.updateTable('demandes').set(avant).where('compte_id', '=', this.compteId).where('id', '=', demande.id).where('etat', '=', 'a_agir').execute();
      await this.noter('lettre non remise', '', t);
    });
    return this.ecrire({ ...demande, ...avant }, lettre.genre, motif);
  }
  /** Une relance partie depuis un mois sans effet, ou un refus : la personne peut aller plus loin. */
  async peutEscalader(demande: Demande): Promise<boolean> {
    if (demande.etat === 'close' || demande.etat === 'brouillon') return false;
    // Un message jamais arrivé n'est ni un refus ni un silence : la société ne sait encore rien.
    if (demande.etat === 'a_agir') return (await this.reponses(demande.id))[0]?.genre !== 'rebond';
    return (await this.lettres({ demande: demande.id })).some((l) => l.genre === 'relance' && l.etat === 'partie' && (l.debut ?? 0) + DELAI <= this.o.horloge());
  }
  async preparerSuite(demandeId: string, genre: 'relance' | 'reponse' | 'preuves' | 'dernier_avis', motif?: Motif): Promise<boolean> {
    this.preparer();
    const demande = await this.demande(demandeId);
    if (genre === 'relance' && !(await this.peutRelancer(demande))) throw new Souci('relanceImpossible');
    if (genre === 'preuves' && !(demande.etat === 'close' && demande.issue !== 'abandon')) throw new Souci('preuvesTropTot');
    if (genre === 'dernier_avis' && !(await this.peutEscalader(demande))) throw new Souci('avisTropTot');
    if (genre === 'reponse' && demande.etat === 'brouillon') throw new Souci('pasEncorePartie');
    if (genre === 'reponse' && !motif) throw new Souci('aQuoiRepondre');
    return this.ecrire(demande, genre, motif);
  }
  /** La personne a lu elle-même la réponse et dit ce qu'elle vaut. */
  async classer(demandeId: string, genre: GenreReponse | 'abandon'): Promise<void> {
    this.personne();
    const { demande, s } = await this.o.base.transaction().execute(async (t) => {
      await this.verrouiller(t);
      const demande = await this.demande(demandeId, t);
      if (demande.etat === 'brouillon') throw new Souci('pasEncorePartie');
      const s: Suite = genre === 'abandon' ? { etat: 'close', issue: 'abandon' } : suite(demande.etat === 'close' ? 'recue' : demande.etat, genre);
      await this.passer(demande, s, t);
      return { demande, s };
    });
    await this.repondre(demande, s);
    await this.noter('réponse classée', genre);
  }
  private async passer(demande: Demande, s: Suite, t: Transaction<Tables>): Promise<void> {
    const close = s.etat === 'close';
    await t.updateTable('demandes').set({ etat: s.etat, issue: close ? s.issue ?? demande.issue : null, cloturee: close ? demande.cloturee ?? this.o.horloge() : null })
      .where('compte_id', '=', this.compteId).where('id', '=', demande.id).execute();
    if (close) for (const l of await this.lettres({ demande: demande.id, etats: ['a_confirmer', 'confirmee'] }, t)) if (l.genre !== 'preuves') await this.annuler(l, t);
  }
  /** Prépare la réponse toute faite, si elle existe. Un échec ici ne perd rien : la personne peut la redemander. */
  private async repondre(demande: Demande, s: Suite): Promise<void> {
    if (!s.repondre) return;
    try { await this.ecrire(demande, 'reponse', s.repondre); } catch (e) { if (!(e instanceof Souci)) throw e; }
  }

  // Réponses
  reponses(demande?: string): Promise<Reponse[]> {
    let q = this.o.base.selectFrom('reponses').selectAll().where('compte_id', '=', this.compteId);
    if (demande) q = q.where('demande_id', '=', demande);
    return q.orderBy('recu', 'desc').orderBy('id').execute();
  }
  async marquerLue(id: string): Promise<void> {
    this.personne();
    await this.o.base.updateTable('reponses').set({ lue: 1 }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
  }
  /**
   * Range un courrier reçu. Son contenu n'est qu'une donnée : il change au plus l'état de la demande à laquelle il répond.
   * Un message qui ne vient pas de la société ne la clôt jamais : la personne le lira.
   */
  async recevoir(courrier: CourrierRecu, lire: (texte: string) => GenreReponse): Promise<'rangee' | 'deja' | 'inconnue'> {
    if (this.acteur.genre !== 'service') throw new Interdit();
    const visee = await this.rattacher(courrier);
    if (!visee) return 'inconnue';
    const courtier = this.o.catalogue.trouver(visee.courtier);
    const domaine = courrier.de.split('@').pop()?.toLowerCase() ?? '';
    const connus = [...(courtier?.domaines ?? []), courtier?.courriel?.split('@')[1] ?? ''].filter(Boolean);
    const lu = lire(courrier.texte);
    const deLaSociete = connus.some((d) => domaine === d || domaine.endsWith('.' + d));
    const genre: GenreReponse = deLaSociete || lu === 'rebond' ? lu : 'autre';
    // Ensemble ou pas du tout : une réponse rangée sans son effet serait perdue, car on ne la relira pas.
    const effet = await this.o.base.transaction().execute(async (t) => {
      await this.verrouiller(t);
      const ajoutee = await t.insertInto('reponses').values({
        id: nouvelId(), compte_id: this.compteId, demande_id: visee.id, message_id: courrier.messageId, de: courrier.de.slice(0, 320), objet: courrier.objet.slice(0, 500), texte: courrier.texte.slice(0, 20_000), genre, recu: courrier.recu,
      }).onConflict((c) => c.columns(['compte_id', 'message_id']).doNothing()).returning('id').executeTakeFirst();
      if (!ajoutee) return null;
      if (deLaSociete || genre === 'rebond') await this.leverDoute(visee.id, courrier.references, t);
      // Relue sous le verrou : la personne a pu classer la demande pendant ce temps.
      const demande = await this.demande(visee.id, t);
      const s = suite(demande.etat, genre);
      if (demande.etat !== 'brouillon') await this.passer(demande, s, t);
      return { demande, s };
    });
    if (!effet) return 'deja';
    if (effet.demande.etat !== 'brouillon') await this.repondre(effet.demande, effet.s);
    await this.noter('réponse reçue', genre);
    return 'rangee';
  }
  /** On répond à une lettre « à vérifier » : c'est donc qu'elle est partie. Sans cela, elle pourrait repartir. */
  private async leverDoute(demandeId: string, references: readonly string[], t: Transaction<Tables>): Promise<void> {
    const levees = await t.updateTable('lettres').set({ etat: 'partie', erreur: '' }).where('compte_id', '=', this.compteId).where('demande_id', '=', demandeId).where('etat', '=', 'a_verifier')
      .where((e) => e.or([e('genre', '=', 'demande'), ...(references.length ? [e('message_id', 'in', references.slice(0, 50))] : [])])).returningAll().execute();
    for (const l of levees) {
      await marquerPartie(t, l);
      await this.noter('envoi incertain tranché', 'une réponse est arrivée', t);
    }
  }
  private async rattacher(courrier: CourrierRecu): Promise<Demande | undefined> {
    const refs = courrier.references.slice(0, 50);
    if (refs.length) {
      const lettre = await this.o.base.selectFrom('lettres').select('demande_id').where('compte_id', '=', this.compteId).where('message_id', 'in', refs).where('etat', 'in', PARTIES).executeTakeFirst();
      if (lettre) return this.demande(lettre.demande_id);
    }
    const mots = new Set([courrier.objet, ...courrier.a].join(' ').toUpperCase().match(/\b[A-Z2-9]{8}\b/g) ?? []);
    const demande = mots.size ? (await this.demandes()).find((d) => mots.has(d.ref)) : undefined;
    // Un brouillon n'a pas de réponse, sauf si sa lettre est peut-être partie.
    if (demande?.etat === 'brouillon' && !(await this.lettres({ demande: demande.id, etats: ['a_verifier'] })).length) return undefined;
    return demande;
  }

  // Notes de terrain : ce qu'un agent ou la personne apprend sur une société. Elles restent dans l'espace.
  notes(courtier: string) {
    return this.o.base.selectFrom('notes').selectAll().where('compte_id', '=', this.compteId).where('courtier', '=', courtier).orderBy('cree', 'desc').execute();
  }
  async ajouterNote(courtier: string, texte: string): Promise<void> {
    this.preparer();
    this.courtier(courtier);
    const propre = texte.trim().slice(0, 1000);
    if (!propre) throw new Souci('noteVide');
    const { n } = await this.o.base.selectFrom('notes').select((e) => e.fn.countAll<number>().as('n')).where('compte_id', '=', this.compteId).executeTakeFirstOrThrow();
    if (Number(n) >= 1000) throw new Souci('tropDeNotes');
    await this.o.base.insertInto('notes').values({ id: nouvelId(), compte_id: this.compteId, courtier, texte: propre, auteur: this.acteur.genre === 'agent' ? this.acteur.nom : 'vous', cree: this.o.horloge() }).execute();
  }

  journal(limite = 100) {
    return this.o.base.selectFrom('journal').selectAll().where('compte_id', '=', this.compteId).orderBy('quand', 'desc').orderBy('id').limit(limite).execute();
  }
  async supprimerTout(): Promise<void> {
    this.personne();
    await this.o.base.deleteFrom('comptes').where('id', '=', this.compteId).execute();
  }
}

/** Une lettre vient de partir : la demande avance. Partagé avec la file d'envoi. */
export async function marquerPartie(t: Transaction<Tables>, lettre: Pick<Lettre, 'compte_id' | 'demande_id' | 'genre' | 'debut'>): Promise<void> {
  if (lettre.genre !== 'demande') return;
  await t.updateTable('demandes').set({ etat: 'envoyee', envoyee: lettre.debut }).where('compte_id', '=', lettre.compte_id).where('id', '=', lettre.demande_id).where('etat', '=', 'brouillon').execute();
}
