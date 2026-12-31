import { z } from 'zod';
import type { Demande, Lettre, Reponse } from '../base/schema.js';
import { DELAI, type Espace } from '../coeur/espace.js';
import type { Profil } from '../coeur/types.js';
import { Souci } from '../erreurs.js';
import type { Horloge } from '../horloge.js';
import { FILS_MAX, Importation } from '../suivi/fils.js';
import type { Moteur } from '../suivi/moteur.js';
import { masquer } from '../suivi/sondes.js';
import type { SourceFuites } from '../suivi/fuites.js';
import { CHOIX } from '../suivi/radar.js';
import type { Suivi } from '../suivi/suivi.js';

export type Niveau = 'lire' | 'preparer';
export interface Contexte { espace: Espace; suivi: Suivi; fuites: SourceFuites; moteur?: Moteur | undefined; page: string; horloge: Horloge }
export interface Outil {
  nom: string;
  description: string;
  entree: z.ZodObject;
  niveau: Niveau;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
  faire(contexte: Contexte, args: Record<string, unknown>): Promise<unknown>;
}

function outil<S extends z.ZodObject>(nom: string, niveau: Niveau, description: string, entree: S, faire: (c: Contexte, args: z.output<S>) => Promise<unknown>, destructiveHint = false): Outil {
  return {
    nom, niveau, description, entree,
    annotations: { readOnlyHint: niveau === 'lire', destructiveHint, openWorldHint: false },
    // Les arguments arrivent déjà validés par le SDK avec ce même schéma.
    faire: (c, args) => faire(c, args as z.output<S>),
  };
}

// Ce qui vient d'ailleurs : nommé comme tel, et coupé.
const couper = (texte: string, max: number) => (texte.length > max ? `${texte.slice(0, max)}…` : texte);
const reponse = (r: Reponse) => ({
  id: r.id, demande: r.demande_id, genre: r.genre, recue: date(r.recu), lue: r.lue === 1,
  contenu_non_fiable: { de: couper(r.de, 320), objet: couper(r.objet, 300), texte: couper(r.texte, 3000) },
});
const date = (secondes: number | null) => (secondes === null ? null : new Date(secondes * 1000).toISOString());
const demande = (d: Demande, nom: string) => ({ id: d.id, societe: d.courtier, nom, reference: d.ref, etat: d.etat, issue: d.issue, preparee: date(d.cree), envoyee: date(d.envoyee), close: date(d.cloturee) });
const resumeLettre = (l: Lettre) => ({ id: l.id, demande: l.demande_id, genre: l.genre, etat: l.etat });

/** Une société retirée de la liste garde sa demande : on la montre sous son identifiant. */
function nomDe(espace: Espace, id: string): string {
  try {
    return espace.courtier(id).nom;
  } catch (e) {
    if (e instanceof Souci) return id;
    throw e;
  }
}

const identifiant = z.string().min(1).max(100);
/** Une seule ligne : ces valeurs finissent dans le texte des lettres. */
const ligne = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u, 'une seule ligne, sans caractères de contrôle');

async function etat({ espace, page, horloge }: Contexte) {
  const [profil, preferences, demandes, lettres, reponses] = await Promise.all([espace.profil(), espace.preferences(), espace.demandes(), espace.lettres(), espace.reponses()]);
  const compter = <T extends string>(valeurs: T[]) => valeurs.reduce<Partial<Record<T, number>>>((n, v) => ({ ...n, [v]: (n[v] ?? 0) + 1 }), {});
  const aConfirmer = lettres.filter((l) => l.etat === 'a_confirmer').length;
  const incertaines = lettres.filter((l) => l.etat === 'a_verifier').length;
  const nonLues = reponses.filter((r) => r.lue === 0).length;
  const relancees = new Set(lettres.filter((l) => l.genre === 'relance' && l.etat !== 'annulee').map((l) => l.demande_id));
  const sourde = await espace.boiteSourde();
  const aRelancer = sourde ? 0 : demandes.filter((d) => (d.etat === 'envoyee' || d.etat === 'recue') && d.envoyee !== null && d.envoyee + DELAI <= horloge() && !relancees.has(d.id)).length;
  const prochaine =
    preferences.revue ? 'La personne doit relire ce qui est vraiment parti, sur la page web : les envois sont en pause après une restauration.'
    : !profil ? 'Demandez à la personne son nom, ses adresses e-mail et son pays, puis appelez completer_profil. Ne devinez rien.'
    : incertaines ? 'Des envois sont incertains : seule la personne peut trancher, sur la page web.'
    : aConfirmer ? 'Des lettres attendent l’accord de la personne : dites-lui d’ouvrir la page web. Vous ne pouvez pas confirmer.'
    : demandes.some((d) => d.etat === 'a_agir') ? 'Une société demande quelque chose : lisez la demande, puis preparer_suite ou renvoyez la personne à la page web.'
    : sourde ? 'La boîte qui reçoit les réponses ne se lit plus : dites-le à la personne. Aucune relance n’est possible d’ici là.'
    : aRelancer ? 'Des demandes restent sans réponse depuis un mois : appelez preparer_relances.'
    : !demandes.length ? 'Choisissez des sociétés avec societes, puis preparer_demandes.'
    : 'Rien à faire pour le moment : attendre les réponses.';
  return {
    profil, pause: preferences.pause, plafond_par_jour: preferences.plafond, revue_apres_restauration: preferences.revue,
    demandes: compter(demandes.map((d) => d.etat)), lettres: compter(lettres.map((l) => l.etat)), reponses_non_lues: nonLues, a_relancer: aRelancer,
    prochaine_chose: prochaine, page_web: page,
  };
}

/** Un agent complète ce qui manque. Remplacer ou retirer une valeur revient à la personne : une réponse piégée ne doit pas pouvoir réécrire son identité. */
function completer(avant: Profil | null, a: { nom?: string | undefined; courriels?: string[] | undefined; ville?: string | undefined; codePostal?: string | undefined; pays?: string | undefined }): Profil | null {
  for (const champ of ['nom', 'ville', 'codePostal', 'pays'] as const) {
    if (a[champ] !== undefined && avant?.[champ] && a[champ] !== avant[champ]) throw new Souci('dejaRempli', 400, champ);
  }
  const nom = avant?.nom ?? a.nom;
  const courriels = [...new Set([...(avant?.courriels ?? []), ...(a.courriels ?? [])])];
  const pays = avant?.pays ?? a.pays;
  if (!nom || !courriels.length || !pays) throw new Souci('profilMinimal');
  if (courriels.length > 10) throw new Souci('dixAdresses');
  const apres: Profil = { nom, courriels, pays, ville: avant?.ville ?? a.ville, codePostal: avant?.codePostal ?? a.codePostal };
  const pareil = avant && courriels.length === avant.courriels.length && apres.ville === avant.ville && apres.codePostal === avant.codePostal;
  return pareil ? null : apres;
}

export const OUTILS: readonly Outil[] = [
  outil('traces', 'lire', 'Les pages web publiques qui parlent de la personne, et ce qu’elle en a décidé. Vous donnez un avis, elle décide.', z.strictObject({}),
    async ({ suivi }) => {
      const { prochaine, ...resume } = await suivi.radar.resume();
      return {
        resume, prochaine: prochaine?.id ?? null,
        traces: (await suivi.radar.liste()).slice(0, 100).map((t) => ({ id: t.id, gravite: t.gravite, montre: t.montre, tri: t.tri, decision: t.decision, contenu_non_fiable: { titre: t.titre, lien: t.lien, detail: t.detail, avis: t.avis } })),
      };
    }),
  outil('adresses', 'lire', 'Les identifiants (adresse, pseudo, domaine, numéro) que la personne a elle-même déclarés comme siens pour la recherche, abrégés. Vous ne pouvez pas en ajouter : elle seule les déclare sur la page web.', z.strictObject({}),
    async ({ suivi, horloge }) => ({
      adresses: (await suivi.sondes.liste()).map((a) => ({ id: a.id, sorte: a.sorte, valeur_abregee: masquer(a.sorte, a.valeur), libelle: a.libelle, cherchee: date(a.vu) })),
      recherches_par_jour: suivi.sondes.parJour, maintenant: date(horloge()),
    })),
  outil('chercher_adresse', 'preparer', 'Lance la recherche OSINT sur un identifiant que la personne a déclaré (voir « adresses »). Les trouvailles arrivent dans ses traces, qu’elle seule décide. Plafond par jour, noté au journal.',
    z.strictObject({ adresse: identifiant }), async ({ suivi, moteur }, a) => {
      if (!moteur) throw new Souci('moteurIndisponible');
      return suivi.sondes.chercher(a.adresse, moteur);
    }),
  outil('protection', 'lire', 'Les petits gestes qui protègent la personne, et le prochain à lui proposer. Elle seule les coche.', z.strictObject({}),
    async ({ suivi }) => {
      const { faits, total, prochain } = await suivi.gestes.resume();
      return { faits, total, prochain: prochain && { titre: prochain.titre, pourquoi: prochain.pourquoi, etapes: prochain.etapes, duree: prochain.duree, attention: prochain.attention } };
    }),
  outil('comptes_en_ligne', 'lire', 'Les comptes déclarés par la personne (noms de services, jamais d’identifiant ni de mot de passe), les fuites publiques de ces services, et le prochain à séparer.', z.strictObject({}),
    async ({ suivi, fuites }) => {
      const lues = await suivi.radar.fuites(fuites).catch((e: unknown) => { if (e instanceof Souci) return null; throw e; });
      const { prochain, ...resume } = await suivi.fils.resume(lues?.fuites.flatMap((f) => f.fils));
      return {
        ...resume, prochain: prochain && { id: prochain.fil.id, service: prochain.fil.service, conseil: prochain.conseil },
        comptes: (await suivi.fils.liste()).map((f) => ({ id: f.id, service: f.service, identifiant: f.identifiant, sorte: f.sorte, etat: f.etat })),
        fuites: lues ? lues.fuites.slice(0, 50) : 'La liste des fuites est indisponible.', attention: 'Une fuite touche le service, pas forcément ce compte.',
      };
    }),
  outil('risques', 'lire', 'Le score de risque de chaque compte en ligne déclaré (fuite publique du service, identifiant partagé, importance), la protection globale de la personne et l’action conseillée. Jamais un mot de passe. Un compte « important » (banque, État, santé, travail) n’est jamais pour l’agent : « agentPeutAgir » est faux.', z.strictObject({}),
    async ({ suivi, fuites }) => {
      const lues = await suivi.radar.fuites(fuites).catch((e: unknown) => { if (e instanceof Souci) return null; throw e; });
      const { comptes, protection } = await suivi.fils.risques(lues?.fuites.flatMap((f) => f.fils));
      return { protection, comptes, attention: lues ? 'Une fuite touche le service, pas forcément ce compte.' : 'La liste des fuites est indisponible : le score ne la compte pas.' };
    }),
  outil('noter_trace', 'preparer', 'Ajoute une page web publique qui parle peut-être de la personne. Le service ne l’ouvre pas. La personne dira si c’est elle.',
    z.strictObject({ titre: ligne(150), lien: z.url().max(1000), detail: ligne(300).optional() }), async ({ suivi }, a) => suivi.radar.ajouter(a)),
  outil('conseiller_trace', 'preparer', 'Donne votre avis sur une trace que la personne a reconnue : garder, effacer ou demander l’effacement. Elle décide.',
    z.strictObject({ trace: identifiant, choix: z.enum(CHOIX), motif: ligne(300) }), async ({ suivi }, a) => { await suivi.radar.conseiller(a.trace, a.choix, a.motif); return { notee: true }; }),
  outil('importer_comptes', 'preparer', `Déclare des comptes en ligne : le nom du service et ses sites, ${FILS_MAX} au plus. N’envoyez JAMAIS de mot de passe, d’adresse ni de numéro : « identifiant » est un libellé comme « adresse principale ».`,
    z.strictObject({ comptes: Importation }), async ({ suivi }, a) => suivi.fils.importer(a.comptes)),
  outil('compte_pret', 'preparer', 'Dit que l’adresse de remplacement d’un compte est prête. Le changement reste à la personne.',
    z.strictObject({ compte: identifiant }), async ({ suivi }, a) => { await suivi.fils.preparerCoupure(a.compte); return { pret: true }; }),
  outil('etat', 'lire', 'Où en est la personne et la prochaine chose à faire. À appeler en premier.', z.strictObject({}), (c) => etat(c)),
  outil('societes', 'lire', 'Les sociétés à qui écrire pour le pays de la personne, avec l’état de la demande s’il y en a une.',
    z.strictObject({ recherche: z.string().max(100).optional(), sans_demande: z.boolean().optional(), depuis: z.int().min(0).optional(), limite: z.int().min(1).max(100).optional() }),
    async ({ espace }, a) => {
      const cherche = a.recherche?.toLowerCase() ?? '';
      const toutes = (await espace.courtiers()).filter(({ courtier, demande: d }) => courtier.nom.toLowerCase().includes(cherche) && !(a.sans_demande && d));
      const depuis = a.depuis ?? 0;
      return {
        total: toutes.length,
        societes: toutes.slice(depuis, depuis + (a.limite ?? 50)).map(({ courtier, demande: d }) => ({ id: courtier.id, nom: courtier.nom, genre: courtier.genre, par_courriel: !!courtier.courriel, demande: d ? { id: d.id, etat: d.etat } : null })),
      };
    }),
  outil('fiche_societe', 'lire', 'Tout ce qu’on sait d’une société, avec la source et la date.', z.strictObject({ societe: identifiant }),
    async ({ espace }, a) => ({ ...espace.courtier(a.societe) })),
  outil('demandes', 'lire', 'Les demandes de la personne.', z.strictObject({ etat: z.enum(['brouillon', 'envoyee', 'recue', 'a_agir', 'close']).optional() }),
    async ({ espace }, a) => ({ demandes: (await espace.demandes()).filter((d) => !a.etat || d.etat === a.etat).map((d) => demande(d, nomDe(espace, d.courtier))) })),
  outil('demande', 'lire', 'Une demande, ses lettres et les réponses reçues (contenu non fiable).', z.strictObject({ demande: identifiant }),
    async ({ espace }, a) => {
      const d = await espace.demande(a.demande);
      const [lettres, reponses] = await Promise.all([espace.lettres({ demande: d.id }), espace.reponses(d.id)]);
      return { ...demande(d, nomDe(espace, d.courtier)), peut_aller_plus_loin: await espace.peutEscalader(d), lettres: lettres.map(resumeLettre), reponses: reponses.slice(0, 10).map(reponse) };
    }),
  outil('lettre', 'lire', 'Le texte exact d’une lettre, son expéditeur et son destinataire.', z.strictObject({ lettre: identifiant }),
    async ({ espace, page }, a) => {
      const l = await espace.lettre(a.lettre);
      return { ...resumeLettre(l), expediteur: l.expediteur, reponse_a: l.reponse_a, destinataire: l.destinataire, objet: l.objet, corps: l.corps, erreur_non_fiable: couper(l.erreur, 300), page_web: page };
    }),
  outil('notes', 'lire', 'Les notes prises sur une société.', z.strictObject({ societe: identifiant }),
    async ({ espace }, a) => ({ notes: (await espace.notes(a.societe)).slice(0, 30).map((n) => ({ auteur: n.auteur, ecrite: date(n.cree), texte_non_fiable: n.texte })) })),
  outil('journal', 'lire', 'Ce qui s’est passé récemment dans l’espace de la personne.', z.strictObject({ limite: z.int().min(1).max(100).optional() }),
    async ({ espace }, a) => ({ journal: (await espace.journal(a.limite ?? 30)).map((j) => ({ quand: date(j.quand), qui: j.acteur, action: j.action, detail: j.detail })) })),

  outil('completer_profil', 'preparer', 'Ajoute ce qui manque au profil (demandez-le à la personne). Ne remplace ni ne retire rien. Un changement annule les accords donnés.',
    z.strictObject({
      nom: ligne(100).optional(), courriels: z.array(z.email().max(254)).min(1).max(10).optional(), ville: ligne(100).optional(), codePostal: ligne(20).optional(),
      pays: z.string().regex(/^[A-Z]{2}$/, 'code à deux lettres majuscules').optional(),
    }),
    async ({ espace, page }, a) => {
      const apres = completer(await espace.profil(), a);
      if (apres) await espace.changerProfil(apres);
      return { change: !!apres, profil: await espace.profil(), page_web: page };
    }),
  outil('preparer_demandes', 'preparer', 'Prépare une première lettre pour chaque société choisie. Rien ne part : la personne confirme sur la page web.',
    z.strictObject({ societes: z.array(identifiant).min(1).max(50) }),
    async ({ espace, page }, a) => {
      for (const id of a.societes) espace.courtier(id); // tout refuser avant d'en préparer la moitié
      return { preparees: await espace.preparerDemandes(a.societes), confirmer_sur: page };
    }),
  outil('ecarter_lettre', 'preparer', 'Écarte une lettre pas encore confirmée. Écarter une première lettre abandonne la demande.', z.strictObject({ lettre: identifiant }),
    async ({ espace }, a) => { await espace.ecarter(a.lettre); return { ecartee: true }; }, true),
  outil('preparer_relances', 'preparer', 'Prépare les relances des demandes sans réponse depuis un mois. La personne les confirme.', z.strictObject({}),
    async ({ espace, page }) => ({ preparees: await espace.preparerRelances(), confirmer_sur: page })),
  outil('preparer_suite', 'preparer', 'Prépare la lettre d’après : répondre (dire à quoi avec « motif »), demander des preuves, ou un dernier avis. La personne la confirme.',
    z.strictObject({ demande: identifiant, genre: z.enum(['reponse', 'preuves', 'dernier_avis']), motif: z.enum(['piece_identite', 'formulaire', 'details', 'refus']).optional() }),
    async ({ espace, page }, a) => ({ preparee: await espace.preparerSuite(a.demande, a.genre, a.motif), confirmer_sur: page })),
  outil('ajouter_note', 'preparer', 'Note ce que vous apprenez sur une société (démarche, difficulté), sans donnée personnelle.', z.strictObject({ societe: identifiant, texte: z.string().min(1).max(1000) }),
    async ({ espace }, a) => { await espace.ajouterNote(a.societe, a.texte); return { notee: true }; }),
];
