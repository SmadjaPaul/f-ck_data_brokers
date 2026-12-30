/**
 * Les fuites connues : le catalogue PUBLIC de Have I Been Pwned (la liste des fuites, pas les personnes touchées).
 * Aucune adresse ne part d'ici. Ses conditions demandent de citer la source avec un lien (CC BY 4.0).
 */
import { z } from 'zod';
import { Souci } from '../erreurs.js';
import { JOUR, type Horloge } from '../horloge.js';
import { propre } from './commun.js';

export const URL_CATALOGUE = 'https://haveibeenpwned.com/api/v3/breaches';
export const ATTRIBUTION = { texte: 'Liste des fuites : Have I Been Pwned', lien: 'https://haveibeenpwned.com' } as const;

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

const CATEGORIES: Record<string, [string, 1 | 2 | 3]> = {
  passwords: ['mots de passe', 3], 'password hints': ['indices de mot de passe', 3], 'security questions and answers': ['questions secrètes', 3], 'auth tokens': ['jetons de connexion', 3],
  'credit cards': ['cartes bancaires', 3], 'partial credit card data': ['données partielles de carte', 2], 'bank account numbers': ['comptes bancaires', 3], 'government issued ids': ['pièces d’identité', 3],
  'passport numbers': ['numéros de passeport', 3], 'social security numbers': ['numéros de sécurité sociale', 3], 'personal health data': ['données de santé', 3], 'private messages': ['messages privés', 3],
  'physical addresses': ['adresses postales', 2], 'phone numbers': ['numéros de téléphone', 2], 'dates of birth': ['dates de naissance', 2], 'geographic locations': ['lieux', 2], purchases: ['achats', 2],
  'email addresses': ['adresses e-mail', 1], names: ['noms', 1], usernames: ['pseudos', 1], 'ip addresses': ['adresses IP', 1], genders: ['genre', 1], employers: ['employeurs', 1], 'job titles': ['métiers', 1],
};

function conseils(classes: readonly string[]): string[] {
  const a = (...c: string[]) => c.some((x) => classes.includes(x));
  const dits: string[] = [];
  if (a('passwords', 'password hints', 'security questions and answers', 'auth tokens')) dits.push('Changez le mot de passe de ce site, et partout où vous avez utilisé le même.', 'Activez la double authentification.');
  if (a('credit cards', 'partial credit card data', 'bank account numbers')) dits.push('Surveillez vos relevés et prévenez votre banque au moindre débit inconnu.');
  if (a('government issued ids', 'passport numbers', 'social security numbers')) dits.push('Méfiez-vous d’un compte ou d’un crédit ouvert à votre nom. En cas de doute, portez plainte.');
  if (a('phone numbers', 'physical addresses', 'dates of birth')) dits.push('Attendez-vous à des appels ou messages qui connaissent vos informations. Passez par le numéro officiel.');
  return dits.length ? dits : ['Attendez-vous à plus d’hameçonnage : n’ouvrez pas les liens reçus, allez sur le site vous-même.'];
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
      donnees: classes.map((c) => CATEGORIES[c]?.[0] ?? propre(c, 60)),
      gravite: classes.reduce<1 | 2 | 3>((g, c) => Math.max(g, CATEGORIES[c]?.[1] ?? 1) as 1 | 2 | 3, 1),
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
      throw new Souci('La liste des fuites est indisponible pour le moment. Cela ne veut pas dire que tout va bien.', 409);
    }
    return this.garde.fuites;
  }
}
