/**
 * Les textes de l'interface. Le français fait foi : sa forme est le type `Textes`,
 * et une clé qui manque dans une autre langue empêche de compiler.
 */
import { en } from './en/index.js';
import { fr } from './fr/index.js';

export type Textes = typeof fr;
/** La première est celle par défaut. Ajouter une langue : son dossier, son import et son nom ici. */
export const LANGUES = { fr, en } satisfies Record<string, Textes>;
export type Langue = keyof typeof LANGUES;

export const estLangue = (x: unknown): x is Langue => typeof x === 'string' && Object.hasOwn(LANGUES, x);

/** D'après l'en-tête Accept-Language : la langue connue qui a le plus grand poids, sinon le français. */
export function choisirLangue(accept: string | undefined): Langue {
  const voulues = (accept ?? '').slice(0, 500).split(',').map((bout) => {
    const [nom = '', ...options] = bout.trim().toLowerCase().split(';');
    const q = options.map((o) => /^\s*q=([\d.]+)$/.exec(o)?.[1]).find(Boolean);
    return { code: nom.split('-')[0]!, poids: q === undefined ? 1 : Number(q) };
  });
  return voulues.filter((v) => v.poids > 0).sort((a, b) => b.poids - a.poids).map((v) => v.code).find(estLangue) ?? 'fr';
}

/**
 * Un texte écrit en français ailleurs dans le service (ou gardé en base), redit dans la langue voulue :
 * on le retrouve dans le catalogue français. Un texte inconnu reste tel quel.
 */
export function redire(textes: Textes, table: (t: Textes) => Readonly<Record<string, string>>, texte: string): string {
  const cle = Object.entries(table(fr)).find(([, valeur]) => valeur === texte)?.[0];
  return cle === undefined ? texte : table(textes)[cle] ?? texte;
}

const dates = new Map<string, Intl.DateTimeFormat>();
/** `t` en secondes. */
export function jour(textes: Textes, t: number): string {
  const { locale } = textes.commun;
  if (!dates.has(locale)) dates.set(locale, new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }));
  return dates.get(locale)!.format(t * 1000);
}
/** Une date écrite « AAAA-MM-JJ » dans les données, dite comme les autres. À midi : aucun fuseau ne change le jour. */
export const jourDit = (textes: Textes, date: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? jour(textes, Date.parse(`${date}T12:00:00Z`) / 1000) : date);
export const nomPays = (textes: Textes, code: string): string => new Intl.DisplayNames(textes.commun.locale, { type: 'region' }).of(code) ?? code;
