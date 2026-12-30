/** Ce qu'on accepte dans les données, à l'import comme au chargement. */
import { z } from 'zod';
import { EUROPE } from './pays.js';

// Ni balise ni caractère de contrôle : ces textes finissent dans des pages et des lettres.
const INTERDIT = /[<>\p{Cc}\p{Cf}\u2028\u2029]/u;
export const texte = (max: number) => z.string().min(1).max(max).refine((v) => !INTERDIT.test(v), 'balise ou caractère de contrôle').refine((v) => v.trim() === v, 'espaces en bordure');

function adresseWeb(v: string, protocoles: readonly string[]): boolean {
  if (/[\s<>"\\\p{Cc}\p{Cf}]/u.test(v)) return false;
  const u = URL.parse(v);
  return u !== null && protocoles.includes(u.protocol) && u.hostname.includes('.') && !u.username && !u.password;
}
export const url = z.string().max(500).refine((v) => adresseWeb(v, ['https:', 'http:']), 'adresse web http(s) attendue');
export const urlSure = z.string().max(500).refine((v) => adresseWeb(v, ['https:']), 'adresse web https attendue');
export const courriel = z.email().max(200);
export const domaine = z.string().max(200).regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);
export const jour = z.iso.date();

export const courtier = z.strictObject({
  id: z.string().max(120).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  nom: texte(200),
  site: url,
  domaines: z.array(domaine).max(10),
  courriel: courriel.optional(),
  formulaire: url.optional(),
  pays: z.array(z.enum(EUROPE)).min(1),
  langue: z.enum(['fr', 'en']),
  genre: z.string().regex(/^[a-z-]{1,30}$/),
  source: url,
  verifie: jour,
}).refine((c) => c.courriel !== undefined || c.formulaire !== undefined, 'ni courriel ni formulaire');

export const OBSTACLES_CLES = ['piece_identite', 'formulaire_oblige', 'lien_a_confirmer', 'compte_oblige', 'donnees_publiques', 'pas_responsable', 'identifiant_publicitaire', 'reapparition', 'silence', 'refus', 'hors_europe', 'page_cachee', 'paiement', 'reponse_automatique', 'autre'] as const;

export const fiche = z.strictObject({
  domaines: z.array(domaine).min(1).max(20),
  demarche: z.array(texte(240)).max(20),
  obstacles: z.array(z.enum(OBSTACLES_CLES)),
  remarque: z.union([z.literal(''), texte(600)]),
  sources: z.array(z.strictObject({ url: urlSure, genre: z.enum(['officiel', 'presse', 'guide', 'forum', 'autorite']), lu_le: jour })).min(1).max(20),
});
export const sanction = z.strictObject({ domaines: z.array(domaine).max(20), societe: texte(200).optional(), autorite: texte(100), date: jour, motif: texte(500), source: urlSure, deliberation: urlSure.optional() });
export const adresse = z.strictObject({ domaine, nom: texte(200), lignes: z.array(texte(200)).min(1).max(12), source: url });

/** L'en-tête de chaque fichier importé : d'où ça vient et sous quelle licence. */
const entete = { source: texte(300), commit: texte(100), licence: texte(100), auteur: texte(200) };
export const fichierCourtiers = z.strictObject({ ...entete, courtiers: z.array(courtier) });
export const fichierFiches = z.strictObject({ ...entete, fiches: z.array(fiche) });
export const fichierSanctions = z.strictObject({ ...entete, sanctions: z.array(sanction) });
export const fichierAdresses = z.strictObject({ ...entete, adresses: z.array(adresse) });
