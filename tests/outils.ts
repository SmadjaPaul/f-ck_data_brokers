import type { Fuite, SourceFuites } from '../src/suivi/fuites.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { onTestFinished } from 'vitest';
import { migrer, ouvrir, type Base } from '../src/base/ouvrir.js';
import { Espace, type Acteur, type Outils } from '../src/coeur/espace.js';
import { empreinte } from '../src/coeur/empreinte.js';
import { File, Repere } from '../src/coeur/file.js';
import type { Catalogue, Courtier, Envoi, Transport, Verdict } from '../src/coeur/types.js';

/** Des sociétés inventées. Les tests ne dépendent jamais des vraies données. */
export const courtier = (n: number, plus: Partial<Courtier> = {}): Courtier => ({
  id: `societe-${n}`, nom: `Société ${n}`, site: `https://societe${n}.example`, domaines: [`societe${n}.example`], courriel: `dpo@societe${n}.example`, pays: ['FR'], langue: 'fr', genre: 'marketing', source: 'https://societe.example', verifie: '2026-01-01', ...plus,
});
export const COURTIERS = Array.from({ length: 30 }, (_, i) => courtier(i));
export const catalogue: Catalogue = { trouver: (id) => COURTIERS.find((c) => c.id === id), pour: (pays) => COURTIERS.filter((c) => c.pays.includes(pays)) };

export class FauxTransport implements Transport {
  partis: Envoi[] = [];
  verdict: Verdict | (() => Verdict | Promise<Verdict>) = { etat: 'partie' };
  expediteur = 'moi';
  async identite(compte: string, ref: string) { return { expediteur: `${this.expediteur}.${compte}@famille.example`, reponseA: `reponses+${ref}@famille.example` }; }
  async envoyer(_: string, envoi: Envoi) {
    const v = typeof this.verdict === 'function' ? await this.verdict() : this.verdict;
    if (v.etat === 'partie') this.partis.push(envoi);
    return v;
  }
}

const adresse = (serveur: string, nom: string) => { const u = new URL(serveur); u.pathname = '/' + nom; return u.toString(); };
async function creer(serveur: string, modele?: string): Promise<string> {
  const nom = `${process.env['MARQUE_ESSAI'] ?? 'essai'}_${Math.random().toString(36).slice(2)}`;
  const client = new pg.Client({ connectionString: serveur });
  await client.connect();
  try { await client.query(`CREATE DATABASE ${nom}${modele ? ` TEMPLATE ${modele}` : ''}`); } finally { await client.end(); }
  return nom;
}
/** Une base PostgreSQL migrée une fois par fichier de tests, puis copiée : rejouer les migrations à chaque base est trop lent. */
let modele: Promise<string> | undefined;
async function preparerModele(serveur: string): Promise<string> {
  const nom = await creer(serveur);
  const base = ouvrir(adresse(serveur, nom));
  try { await migrer(base); } finally { await base.destroy(); }
  return nom;
}
/** SQLite, ou PostgreSQL si TEST_POSTGRES est posé : une base neuve à chaque appel. */
export async function baseNeuve(): Promise<{ base: Base; url: string }> {
  const serveur = process.env['TEST_POSTGRES'];
  if (serveur) {
    const url = adresse(serveur, await creer(serveur, await (modele ??= preparerModele(serveur))));
    return { base: ouvrir(url), url };
  }
  const url = `sqlite:${join(mkdtempSync(join(tmpdir(), 'fantomes-')), 'service.db')}`;
  const base = ouvrir(url);
  await migrer(base);
  return { base, url };
}

/** La base d'un seul test : fermée à sa fin, sinon les connexions s'accumulent sur PostgreSQL. */
export async function baseDuTest(): Promise<{ base: Base; url: string }> {
  const neuve = await baseNeuve();
  onTestFinished(() => neuve.base.destroy());
  return neuve;
}

export async function monde(plus: Partial<{ plafond: number; plafondGlobal: number }> = {}) {
  const { base, url } = await baseDuTest();
  const temps = { t: 1_800_000_000 };
  const transport = new FauxTransport();
  const outils: Outils = { base, catalogue, transport, horloge: () => temps.t, plafond: plus.plafond ?? 20, rediger: (genre, c) => ({ objet: `${genre} [${c.ref}]`, corps: `${genre} de ${c.profil.nom} à ${c.courtier.nom} ${c.motif ?? ''}` }) };
  const chemin = join(mkdtempSync(join(tmpdir(), 'repere-')), 'repere');
  const repere = new Repere(chemin);
  const file = () => new File({ base, transport, horloge: () => temps.t, repere, plafond: plus.plafond ?? 20, plafondGlobal: plus.plafondGlobal ?? 200 });
  const personne = async (id: string) => {
    await base.insertInto('comptes').values({ id, nom: `Personne ${id}`, courriel: `${id}@example.org`, role: 'personne', cree: temps.t, vu: temps.t }).execute();
    const espace = new Espace(outils, id, { genre: 'personne' });
    await espace.changerProfil({ nom: `Personne ${id}`, courriels: [`${id}@example.org`], pays: 'FR' });
    return espace;
  };
  const comme = (id: string, acteur: Acteur) => new Espace(outils, id, acteur);
  return { base, url, temps, transport, outils, repere, chemin, file, personne, comme };
}
export const FUITE: Fuite = { nom: 'Fuite', titre: 'Forum exemple', domaine: 'forum.example', date: '2025-01-01', donnees: ['mots de passe'], gravite: 3, conseils: ['Changez-le.'], lien: 'https://fuites.example/Fuite' };
export const fausseSource: SourceFuites = { attribution: { texte: 'Fausses fuites', lien: 'https://fuites.example' }, catalogue: async () => [FUITE] };
export async function toutConfirmer(e: Espace): Promise<void> {
  await e.confirmer((await e.lettres({ etats: ['a_confirmer'] })).map((l) => ({ lettre: l.id, empreinte: empreinte(l) })));
}
