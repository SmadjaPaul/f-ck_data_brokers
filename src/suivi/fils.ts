/**
 * Couper les fils : les comptes en ligne qui partagent un identifiant. On ne garde ni adresse, ni numéro, ni mot de passe :
 * un nom de service, ses domaines, et un libellé choisi (« adresse principale », « alias »).
 */
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Fil, SorteFil } from '../base/schema.js';
import { nouvelId } from '../coeur/empreinte.js';
import { Interdit, Souci } from '../erreurs.js';
import { fr } from '../langues/fr/index.js';
import { plat, Porte, propre } from './commun.js';
import { DRAPEAUX_MOTS, risques as calculerRisques } from './risque.js';

/** Dans l'ordre où on propose de couper. « important » n'est jamais proposé. */
export const SORTES: readonly SorteFil[] = ['libre', 'achats', 'important'];
type Textes = typeof fr.suivi.fils;
const TEXTES: Textes = fr.suivi.fils;
export const CONSEILS = TEXTES.conseils;
const { principale, autre, alias, numero, pseudo: habituel } = TEXTES.identifiants;
export const IDENTIFIANTS = [principale, autre, alias, numero, habituel] as const;
const A_PRECISER = TEXTES.aPreciser;
export const FILS_MAX = 500;
/** Ces libellés ne disent pas que deux comptes partagent la même adresse. */
export const NEUTRES: readonly string[] = [A_PRECISER, alias];

/** Devinée d'après le nom et les domaines. Dans le doute entre deux, la plus prudente. */
export function deviner(texte: string): SorteFil {
  const t = plat(texte);
  if (/banque|bank|credit|caisse|paypal|impot|gouv|ameli|assur|mutuelle|sante|doctolib|medec|medical|pharma|hopital|\bcaf\b|urssaf|retraite|travail|emploi|employeur|salaire|notaire|insur|health|employ|salary|payroll|pension|\btax|\bgov/.test(t)) return 'important';
  return /forum|\bjeux?\b|game|newsletter|lettre d|blog/.test(t) ? 'libre' : 'achats';
}

/** Une adresse, un numéro ou un mot de passe tapés par erreur. Un mot de passe fait de mots ordinaires passe : rien ne le distingue. */
function suspect(texte: string): boolean {
  return /@|:\/\/|\barobase\b/i.test(texte) || (texte.match(/\d/g)?.length ?? 0) > 4
    || texte.split(' ').some((m) => m.length > 24 || (m.length >= 12 && /\p{L}/u.test(m) && /\d/.test(m)) || (m.length >= 8 && /\p{Ll}/u.test(m) && /\p{Lu}/u.test(m) && /\d/.test(m)));
}
function nomSur(texte: string): string {
  const nom = propre(texte, 61);
  if (!nom || nom.length > 60 || suspect(nom)) throw new Souci('nomService');
  return nom;
}
function identifiantSur(texte: string | undefined): string {
  const libelle = propre(texte ?? '', 41);
  if (!libelle) return A_PRECISER;
  if (libelle.length > 40 || suspect(libelle) || !/^[\p{L}\p{M}\p{N} '’()-]+$/u.test(libelle)) {
    throw new Souci('libelle');
  }
  return libelle;
}
/** Du site on ne garde que le domaine : le chemin, les paramètres et les identifiants d'une URL sont jetés. */
function domaines(sites: readonly string[]): string {
  const gardes = new Set<string>();
  for (const site of sites) {
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(site.trim()) ? site.trim() : `https://${site.trim()}`;
    if (!URL.canParse(url) || !/^https?:/i.test(url)) continue;
    const hote = new URL(url).hostname.replace(/^www\./, '');
    if (hote.includes('.') && hote.length <= 100) gardes.add(hote);
  }
  return [...gardes].slice(0, 5).join(' ');
}

/** Ce qu'un agent peut envoyer, et rien d'autre : un champ inconnu fait tout refuser. */
export const Importation = z.array(z.strictObject({
  ref: z.string().max(100).optional(),
  nom: z.string().max(200),
  sites: z.array(z.string().max(2000)).max(50),
  identifiant: z.string().max(200).optional(),
})).max(FILS_MAX);

/** Ce que le navigateur envoie après avoir lu l'export du gestionnaire : un nom, un domaine et des drapeaux. Pas de mot de passe, pas d'identifiant. */
export const ControleMots = z.array(z.strictObject({
  n: z.string().max(200),
  s: z.string().max(100),
  m: z.array(z.enum(DRAPEAUX_MOTS)).max(DRAPEAUX_MOTS.length),
})).max(FILS_MAX);

export const RAPPEL_PSEUDO = TEXTES.rappel;
/** Des choses et des bêtes, jamais le nom d'une vraie personne. */
export function pseudonyme(textes: Textes = TEXTES): { affiche: string; pseudo: string; rappel: string } {
  const [choses, teintes] = [textes.choses.split(' '), textes.teintes.split(' ')];
  const chose = choses[randomInt(choses.length)]!;
  const teinte = teintes[randomInt(teintes.length)]!;
  const affiche = textes.nomEmprunt(chose, teinte);
  return { affiche, pseudo: `${plat(affiche).replace(/[^a-z0-9]/g, '')}${randomInt(100, 1000)}`, rappel: textes.rappel };
}

export interface Declaration { service: string; identifiant?: string | undefined; sites?: readonly string[] | undefined; sorte?: SorteFil | undefined }
export interface Prochain { fil: Fil; partages: number; fuite: boolean; conseil: string }

export class Fils extends Porte {
  async liste(): Promise<Fil[]> {
    const fils = await this.base.selectFrom('fils').selectAll().where('compte_id', '=', this.compteId).orderBy('cree').orderBy('id').execute();
    return fils.sort((a, b) => a.service.localeCompare(b.service, 'fr'));
  }
  async fil(id: string): Promise<Fil> {
    const fil = await this.base.selectFrom('fils').selectAll().where('compte_id', '=', this.compteId).where('id', '=', id).executeTakeFirst();
    if (!fil) throw new Souci('filInconnu', 404);
    return fil;
  }

  /** Une ligne par service. Un service déjà là n'est pas modifié. */
  async declarer(d: Declaration): Promise<{ id: string; nouveau: boolean }> {
    this.preparer();
    if (d.sorte !== undefined && !SORTES.includes(d.sorte)) throw new Souci('sorteInconnue');
    const service = nomSur(d.service);
    const identifiant = identifiantSur(d.identifiant);
    const sites = domaines(d.sites ?? []);
    const devinee = deviner(`${service} ${sites}`);
    // Un agent ne peut pas rendre ordinaire un compte qui a l'air important.
    const sorte = this.acteur.genre !== 'personne' && devinee === 'important' ? devinee : d.sorte ?? devinee;
    return this.verrouille(async (t) => {
      const connus = await t.selectFrom('fils').select(['id', 'service']).where('compte_id', '=', this.compteId).execute();
      const deja = connus.find((f) => plat(f.service) === plat(service));
      if (deja) return { id: deja.id, nouveau: false };
      if (connus.length >= FILS_MAX) throw new Souci('comptesPleins', 429, FILS_MAX);
      const id = nouvelId();
      await t.insertInto('fils').values({ id, compte_id: this.compteId, service, identifiant, sites, sorte, cree: this.horloge() }).execute();
      await this.noter('compte déclaré', '', t);
      return { id, nouveau: true };
    });
  }

  /** `ref` sert à l'agent à s'y retrouver : elle lui est rendue, jamais gardée. */
  async importer(liste: unknown): Promise<{ ajoutes: number; connus: number; refuses: { rang: number; ref?: string; raison: string }[] }> {
    this.preparer();
    const lu = Importation.safeParse(liste);
    // Sans les détails de Zod : ils peuvent citer ce qui a été envoyé.
    if (!lu.success) throw new Souci('listeRefusee', 400, FILS_MAX);
    const bilan = { ajoutes: 0, connus: 0, refuses: [] as { rang: number; ref?: string; raison: string }[] };
    for (const [rang, e] of lu.data.entries()) {
      try {
        const { nouveau } = await this.declarer({ service: e.nom, sites: e.sites, identifiant: e.identifiant });
        bilan[nouveau ? 'ajoutes' : 'connus']++;
      } catch (erreur) {
        if (!(erreur instanceof Souci)) throw erreur;
        bilan.refuses.push({ rang, ...(e.ref === undefined ? {} : { ref: e.ref }), raison: erreur.message });
      }
    }
    return bilan;
  }

  /**
   * Le contrôle des mots de passe : un compte connu (même domaine ou même nom) reçoit ses drapeaux, un compte inconnu est ajouté.
   * Chaque passage remplace les drapeaux des comptes qu'il cite ; les autres ne bougent pas.
   */
  async controlerMots(liste: unknown): Promise<{ vus: number; ajoutes: number; refuses: number }> {
    this.personne();
    const lu = ControleMots.safeParse(liste);
    if (!lu.success) throw new Souci('listeRefusee', 400, FILS_MAX);
    const bilan = { vus: 0, ajoutes: 0, refuses: 0 };
    const maintenant = this.horloge();
    for (const e of lu.data) {
      try {
        const connus = await this.liste();
        const domaine = domaines([e.s]);
        let fil = connus.find((f) => (domaine !== '' && f.sites.split(' ').includes(domaine)) || plat(f.service) === plat(e.n));
        if (!fil) {
          const { id, nouveau } = await this.declarer({ service: e.n, sites: domaine ? [domaine] : [] });
          if (nouveau) bilan.ajoutes++;
          fil = await this.fil(id);
        }
        await this.base.updateTable('fils').set({ mots: e.m.join(' '), mots_le: maintenant }).where('compte_id', '=', this.compteId).where('id', '=', fil.id).execute();
        bilan.vus++;
      } catch (erreur) {
        if (!(erreur instanceof Souci)) throw erreur;
        bilan.refuses++;
      }
    }
    await this.noter('mots de passe contrôlés', `${bilan.vus} comptes`);
    return bilan;
  }

  private async changer(id: string, valeurs: Partial<Pick<Fil, 'etat' | 'sorte' | 'identifiant'>>, action: string): Promise<void> {
    await this.base.updateTable('fils').set(valeurs).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter(action);
  }
  /** Le remplacement est prêt : un agent peut le dire, sauf pour un compte important. */
  async preparerCoupure(id: string): Promise<void> {
    this.preparer();
    const fil = await this.fil(id);
    if (this.acteur.genre === 'agent' && fil.sorte === 'important') throw new Interdit('compteImportant');
    if (fil.etat !== 'relie') throw new Souci('plusAPreparer', 409);
    await this.changer(id, { etat: 'pret' }, 'fil prêt à couper');
  }
  async couper(id: string): Promise<void> {
    this.personne();
    await this.fil(id);
    await this.changer(id, { etat: 'coupe' }, 'fil coupé');
  }
  async relier(id: string): Promise<void> {
    this.personne();
    await this.fil(id);
    await this.changer(id, { etat: 'relie' }, 'fil remis');
  }
  async corriger(id: string, v: { sorte?: SorteFil | undefined; identifiant?: string | undefined }): Promise<void> {
    this.personne();
    await this.fil(id);
    if (v.sorte !== undefined && !SORTES.includes(v.sorte)) throw new Souci('sorteInconnue');
    const valeurs = { ...(v.sorte === undefined ? {} : { sorte: v.sorte }), ...(v.identifiant === undefined ? {} : { identifiant: identifiantSur(v.identifiant) }) };
    if (Object.keys(valeurs).length) await this.changer(id, valeurs, 'compte corrigé');
  }
  async retirer(id: string): Promise<void> {
    this.personne();
    await this.fil(id);
    await this.base.deleteFrom('fils').where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('compte retiré');
  }

  /**
   * Le seul compte à traiter maintenant : ce qui est prêt, puis ce qui a fuité, puis l'identifiant le plus partagé.
   * `touches` : les fils visés par une fuite connue, rendus par le radar.
   */
  async prochain(touches: readonly string[] = []): Promise<Prochain | null> {
    const relies = (await this.liste()).filter((f) => f.etat !== 'coupe');
    const partages = (f: Fil) => (f.identifiant === A_PRECISER || f.identifiant === alias ? 1 : relies.filter((x) => plat(x.identifiant) === plat(f.identifiant)).length);
    const fuite = (f: Fil) => touches.includes(f.id);
    const [fil] = relies.filter((f) => f.sorte !== 'important').sort((a, b) =>
      Number(b.etat === 'pret') - Number(a.etat === 'pret') || Number(fuite(b)) - Number(fuite(a)) || partages(b) - partages(a) || SORTES.indexOf(a.sorte) - SORTES.indexOf(b.sorte));
    return fil ? { fil, partages: partages(fil), fuite: fuite(fil), conseil: CONSEILS[fil.sorte] } : null;
  }

  /** Le score de chaque compte et la protection de la personne, avec les raisons. Jamais un mot de passe. */
  async risques(touches: readonly string[] = []): Promise<ReturnType<typeof calculerRisques>> {
    return calculerRisques(await this.liste(), touches, NEUTRES);
  }

  async resume(touches: readonly string[] = []): Promise<{ total: number; coupes: number; prets: number; importants: number; identifiants: { identifiant: string; comptes: number }[]; prochain: Prochain | null }> {
    const fils = await this.liste();
    const identifiants = new Map<string, number>();
    for (const f of fils) if (f.etat !== 'coupe') identifiants.set(f.identifiant, (identifiants.get(f.identifiant) ?? 0) + 1);
    return {
      total: fils.length, coupes: fils.filter((f) => f.etat === 'coupe').length, prets: fils.filter((f) => f.etat === 'pret').length,
      importants: fils.filter((f) => f.sorte === 'important' && f.etat !== 'coupe').length,
      identifiants: [...identifiants].map(([identifiant, comptes]) => ({ identifiant, comptes })).sort((a, b) => b.comptes - a.comptes),
      prochain: await this.prochain(touches),
    };
  }
}
