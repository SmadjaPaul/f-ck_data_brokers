/**
 * Les fuites connues : le catalogue PUBLIC de Have I Been Pwned (la liste des fuites, pas les personnes touchées).
 * Aucune adresse ne part d'ici. Ses conditions demandent de citer la source avec un lien (CC BY 4.0).
 */
import { z } from 'zod';
import { Souci } from '../erreurs.js';
import { JOUR, type Horloge } from '../horloge.js';
import { fr } from '../langues/fr/index.js';
import { propre } from './commun.js';

export const URL_CATALOGUE = 'https://haveibeenpwned.com/api/v3/breaches';
export const ATTRIBUTION = { texte: fr.suivi.fuites.attribution, lien: 'https://haveibeenpwned.com' } as const;

export interface Fuite {
  nom: string;
  titre: string;
  domaine: string;
  date: string;
  donnees: string[];
  gravite: 1 | 2 | 3;
  conseils: string[];
  lien: string;
}
export interface SourceFuites {
  readonly attribution: { texte: string; lien: string };
  catalogue(): Promise<Fuite[]>;
}

const { categories: NOMS, conseils: CONSEILS } = fr.suivi.fuites;
/** Ce que chaque catégorie de Have I Been Pwned pèse ; son nom est dans les catalogues de `langues`. */
export const GRAVITE_CATEGORIE: Record<keyof typeof NOMS, 1 | 2 | 3> = {
  'passwords': 3, 'password hints': 3, 'security questions and answers': 3, 'auth tokens': 3, 'credit cards': 3, 'partial credit card data': 2, 'bank account numbers': 3,
  'government issued ids': 3, 'passport numbers': 3, 'social security numbers': 3, 'personal health data': 3, 'private messages': 3,
  'physical addresses': 2, 'phone numbers': 2, 'dates of birth': 2, 'geographic locations': 2, 'purchases': 2,
  'email addresses': 1, 'names': 1, 'usernames': 1, 'ip addresses': 1, 'genders': 1, 'employers': 1, 'job titles': 1,
};
const connue = (c: string): c is keyof typeof NOMS => Object.hasOwn(NOMS, c);

function conseils(classes: readonly string[]): string[] {
  const a = (...c: (keyof typeof NOMS)[]) => c.some((x) => classes.includes(x));
  const dits: string[] = [];
  if (a('passwords', 'password hints', 'security questions and answers', 'auth tokens')) dits.push(CONSEILS.changer, CONSEILS.double);
  if (a('credit cards', 'partial credit card data', 'bank account numbers')) dits.push(CONSEILS.banque);
  if (a('government issued ids', 'passport numbers', 'social security numbers')) dits.push(CONSEILS.identite);
  if (a('phone numbers', 'physical addresses', 'dates of birth')) dits.push(CONSEILS.appels);
  return dits.length ? dits : [CONSEILS.hameconnage];
}

const Catalogue = z.array(z.object({
  Name: z.string().regex(/^[\w.-]{1,100}$/),
  Title: z.string(),
  Domain: z.string().nullish(),
  BreachDate: z.string().nullish(),
  DataClasses: z.array(z.string()).nullish(),
  IsFabricated: z.boolean().nullish(),
  IsSpamList: z.boolean().nullish(),
})).max(20_000);

function lire(brut: unknown): Fuite[] {
  const lu = Catalogue.safeParse(brut);
  if (!lu.success) throw new Error('réponse inattendue');
  // Une liste fabriquée ou un fichier de prospection ne dit rien d'un compte chez ce site.
  return lu.data.filter((f) => !f.IsFabricated && !f.IsSpamList).map((f) => {
    const classes = (f.DataClasses ?? []).map((c) => c.toLowerCase());
    return {
      nom: f.Name,
      titre: propre(f.Title, 120),
      domaine: propre(f.Domain ?? '', 100).toLowerCase(),
      date: propre(f.BreachDate ?? '', 10),
      donnees: classes.map((c) => (connue(c) ? NOMS[c] : propre(c, 60))),
      gravite: classes.reduce<1 | 2 | 3>((g, c) => Math.max(g, connue(c) ? GRAVITE_CATEGORIE[c] : 1) as 1 | 2 | 3, 1),
      conseils: conseils(classes),
      lien: `https://haveibeenpwned.com/Breach/${encodeURIComponent(f.Name)}`,
    };
  });
}

/** La vraie récupération. Les tests en injectent une autre. */
export async function chercherCatalogue(url: string = URL_CATALOGUE): Promise<unknown> {
  const reponse = await fetch(url, { headers: { 'user-agent': 'chasse-aux-fantomes' }, redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (!reponse.ok) throw new Error(`erreur ${reponse.status}`);
  return reponse.json();
}

/** Le catalogue change peu : un appel par jour au plus. */
export class CatalogueHibp implements SourceFuites {
  readonly attribution = ATTRIBUTION;
  private garde?: { fuites: Fuite[]; quand: number };
  constructor(private readonly chercher: () => Promise<unknown>, private readonly horloge: Horloge) {}

  async catalogue(): Promise<Fuite[]> {
    if (this.garde && this.horloge() - this.garde.quand < JOUR) return this.garde.fuites;
    try {
      this.garde = { fuites: lire(await this.chercher()), quand: this.horloge() };
    } catch {
      // Une panne n'est pas une bonne nouvelle : on le dit, on ne rend pas une liste vide.
      throw new Souci('fuitesIndisponibles', 409);
    }
    return this.garde.fuites;
  }
}
