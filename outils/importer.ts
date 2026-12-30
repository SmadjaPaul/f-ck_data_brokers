/**
 * Reprend les données d'un dépôt de référence (l'ancien outil Python) dans src/courtiers/donnees/.
 *
 *   npx tsx outils/importer.ts /chemin/du/depot [--initial]
 *
 * --initial réécrit aussi propres.json, qui sinon n'est jamais touché : il se tient à la main.
 * Une société n'entre que si une source montre qu'elle traite des données dans un pays européen.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { Courtier } from '../src/coeur/types.js';
import { EEE, EUROPE } from '../src/courtiers/pays.js';
import * as s from '../src/courtiers/schema.js';

const MOTEUR = 'src/fuck_data_brokers/data';
const SERVICE = 'service/src/famille/donnees';

// Ce qu'on lit. Les champs en trop sont ignorés ; les valeurs sont vérifiées à la sortie.
const chaine = z.string().max(2000);
const Brut = z.object({ name: chaine, email: chaine.default(''), website: chaine.default(''), rights_url: chaine.default(''), only: z.array(chaine).default([]), same_as: chaine.optional() });
const Liste = z.object({ brokers: z.record(z.string(), Brut) });
const Revus = z.object({
  brokers: z.array(z.object({ name: chaine, evidence: chaine, checked: chaine })),
  dead: z.record(z.string(), z.unknown()).default({}),
  found: z.record(z.string(), z.object({ name: chaine.optional(), email: chaine.optional(), rights_url: chaine.optional(), preferred: z.boolean().optional(), preferred_page: z.boolean().optional() })).default({}),
  same: z.record(z.string(), z.object({ as: chaine })).default({}),
  left_out: z.record(z.string(), z.object({ also: z.array(chaine).default([]) })).default({}),
});
const Marches = z.object({
  reviewed: chaine,
  providers: z.record(z.string(), z.object({ name: chaine, sources: z.array(z.object({ markets: z.array(chaine).default([]), url: chaine.default('') })) })),
  withheld: z.record(z.string(), z.unknown()).default({}),
});
const Genres = z.object({ types: z.record(z.string(), chaine) });
const Europe = z.object({ courtiers: z.array(z.object({
  cle: chaine, nom: chaine, site: chaine, source: chaine, verifie_le: chaine, genre: chaine, langue: chaine.optional(), page_droits: chaine.optional(),
  courriel: z.object({ boite: chaine, domaine: chaine }).nullable().optional(), lieux: z.array(chaine),
})) });

/** Des domaines que beaucoup de sociétés partagent : un courrier qui en vient ne prouve rien sur l'expéditeur. */
const PARTAGES = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'protonmail.com', 'proton.me', 'icloud.com', 'onetrust.com', 'linkedin.com', 'facebook.com', 'google.com', 'github.com', 'wordpress.com', 'wixsite.com', 'zendesk.com', 'typeform.com', 'jotform.com'];
const partage = (d: string): boolean => PARTAGES.some((p) => d === p || d.endsWith('.' + p));
/** Des boîtes qui ne sont pas faites pour ces demandes. */
const MAUVAISES_BOITES = ['sales', 'accounting', 'billing', 'marketingtechnology'];

const lire = <T>(depot: string, chemin: string, schema: z.ZodType<T>): T => schema.parse(JSON.parse(readFileSync(join(depot, chemin), 'utf8')));

function web(brut: string): string | undefined {
  const v = brut.trim().replace(/[;,.]+$/, '');
  const complet = v && !/^[a-z][a-z0-9+.-]*:/i.test(v) ? `https://${v}` : v;
  return s.url.safeParse(complet).success ? complet : undefined;
}
const hote = (adresse: string): string => new URL(adresse).hostname.toLowerCase().replace(/^www\./, '');
const domainesDe = (site: string, courriel: string | undefined): string[] =>
  [...new Set([hote(site), ...(courriel ? [courriel.split('@')[1]!] : [])])].filter((d) => !partage(d) && s.domaine.safeParse(d).success).sort();

function paysDe(lieux: readonly string[]): string[] {
  const codes: Record<string, readonly string[]> = { eu: EEE, uk: ['GB'], switzerland: ['CH'], france: ['FR'] };
  return [...new Set(lieux.flatMap((l) => codes[l] ?? []))].sort();
}

export interface Ecarts { sansPreuve: number; doublons: number; refusees: string[] }

/** Vérifie une société normalisée ; une entrée douteuse est nommée et laissée de côté. */
function garder(c: Courtier, ecarts: Ecarts): Courtier[] {
  const lu = s.courtier.safeParse(c);
  if (lu.success) return [lu.data];
  // Le nom est montré échappé : il vient d'un fichier qu'on n'a pas écrit.
  ecarts.refusees.push(`${JSON.stringify(c.nom.slice(0, 80))} : ${lu.error.issues.map((i) => i.path.join('.') || i.message).join(', ')}`);
  return [];
}

/** Les sociétés de la liste d'origine qui travaillent en français sans domaine en .fr : la liste tenue par l'ancien service. */
function francophones(depot: string): string[] {
  const lu = /FRANCOPHONES = frozenset\('''([^']*)'''/.exec(readFileSync(join(depot, 'service/src/famille/adaptateur.py'), 'utf8'));
  if (!lu) throw new Error('La liste des sociétés francophones est introuvable dans adaptateur.py.');
  return lu[1]!.split(/\s+/).filter(Boolean);
}

/** Les sociétés du moteur dont une source prouve un pays européen. */
function duMoteur(depot: string, ecarts: Ecarts): Courtier[] {
  const francaises = francophones(depot);
  const francophone = (domaines: readonly string[]): boolean => domaines.some((d) => d.endsWith('.fr') || francaises.some((f) => d === f || d.endsWith('.' + f)));
  const { brokers } = lire(depot, `${MOTEUR}/brokers.json`, Liste);
  const revus = lire(depot, `${MOTEUR}/more_brokers.json`, Revus);
  const marches = lire(depot, `${MOTEUR}/batch_markets.json`, Marches);
  const genres = lire(depot, `${MOTEUR}/broker_types.json`, Genres).types;
  const parNom = new Map(revus.brokers.map((b) => [b.name, b]));
  const exclus = new Set([...Object.keys(revus.left_out), ...Object.values(revus.left_out).flatMap((e) => e.also), ...Object.keys(marches.withheld)]);
  const mortes = new Set(Object.keys(revus.dead).map((a) => a.toLowerCase()));
  const vivante = (a: string): string => {
    const v = a.trim().toLowerCase();
    return s.courriel.safeParse(v).success && !mortes.has(v) && !MAUVAISES_BOITES.includes(v.split('@')[0]!) ? v : '';
  };
  const double = (cle: string): string | undefined => revus.same[cle]?.as ?? brokers[cle]?.same_as;

  const sorties: Courtier[] = [];
  for (const [id, b] of Object.entries(brokers).sort(([a], [z2]) => (a < z2 ? -1 : 1))) {
    if (exclus.has(id)) continue;
    if (double(id) !== undefined) continue; // seconde inscription d’une même société
    const revu = parNom.get(b.name);
    const marche = marches.providers[id];
    const liens = new Map<string, string>();
    if (marche?.name === b.name) {
      for (const source of marche.sources) {
        const lien = web(source.url);
        if (!lien?.startsWith('https://')) continue;
        for (const p of source.markets) if ((EUROPE as readonly string[]).includes(p) && !liens.has(p)) liens.set(p, lien);
      }
    }
    let pays = [...liens.keys()].sort();
    let source = liens.get('FR') ?? liens.get(pays[0] ?? '');
    if (!pays.length && revu) {
      const lien = web(revu.evidence);
      if (lien?.startsWith('https://')) [pays, source] = [paysDe(b.only), lien];
    }
    if (!pays.length || !source) { ecarts.sansPreuve++; continue; }

    // L'adresse : la sienne si elle vit, sinon celle d'une autre inscription, sinon celle relevée sur ses pages.
    let courriel = vivante(b.email) || Object.entries(brokers).filter(([k]) => double(k) === id).map(([, v]) => vivante(v.email)).find(Boolean) || '';
    let formulaire = web(b.rights_url);
    const releve = revus.found[id];
    if (releve?.preferred_page) formulaire = web(releve.rights_url ?? '') ?? formulaire;
    else if (releve && (!courriel || releve.preferred)) {
      const trouve = vivante(releve.email ?? '');
      if (trouve || releve.preferred) courriel = trouve;
      formulaire = web(releve.rights_url ?? '') ?? formulaire;
    }
    const site = web(b.website) ?? formulaire ?? source;
    sorties.push(...garder({
      id, nom: b.name.replace(/\s+/g, ' ').trim(), site, domaines: domainesDe(site, courriel || undefined),
      ...(courriel ? { courriel } : {}), ...(formulaire ? { formulaire } : {}),
      pays, langue: francophone([hote(site), ...(courriel ? [courriel.split('@')[1]!] : [])]) ? 'fr' : 'en', genre: genres[id] ?? 'unsorted', source, verifie: revu?.checked ?? marches.reviewed,
    }, ecarts));
  }
  return sorties;
}

/** Nos sociétés françaises et européennes, relevées à la main sur leurs pages officielles. */
function deNous(depot: string, ecarts: Ecarts): Courtier[] {
  return lire(depot, `${SERVICE}/courtiers_europe.json`, Europe).courtiers.flatMap((f) => {
    const courriel = f.courriel ? `${f.courriel.boite}@${f.courriel.domaine}`.toLowerCase() : undefined;
    const site = web(f.site) ?? f.site;
    const formulaire = web(f.page_droits ?? '');
    return garder({
      id: `eur-${f.cle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`, nom: f.nom, site,
      domaines: web(f.site) ? domainesDe(site, courriel) : [], ...(courriel ? { courriel } : {}), ...(formulaire ? { formulaire } : {}),
      pays: paysDe(f.lieux), langue: f.langue === 'fr' ? 'fr' : 'en', genre: f.genre, source: f.source, verifie: f.verifie_le,
    }, ecarts);
  });
}

/** Une société par courriel et par site. Les nôtres gagnent ; entre importées, celle qui couvre la France, et les pays s'ajoutent. */
function dedoublonner(importees: readonly Courtier[], propres: readonly Courtier[], ecarts: Ecarts): Courtier[] {
  const cles = (c: Courtier): string[] => [...(c.courriel ? [c.courriel] : []), ...(partage(hote(c.site)) ? [] : [hote(c.site)])];
  const prises = new Set(propres.flatMap(cles));
  const gardees = new Map<string, Courtier>();
  const sorties: Courtier[] = [];
  const ordre = [...importees].sort((a, b) => Number(b.pays.includes('FR')) - Number(a.pays.includes('FR')) || Number(!!b.courriel) - Number(!!a.courriel) || (a.id < b.id ? -1 : 1));
  for (const c of ordre) {
    if (cles(c).some((k) => prises.has(k)) || propres.some((p) => p.id === c.id)) { ecarts.doublons++; continue; }
    const jumelle = cles(c).map((k) => gardees.get(k)).find(Boolean);
    if (jumelle) {
      ecarts.doublons++;
      jumelle.pays = [...new Set([...jumelle.pays, ...c.pays])].sort();
      jumelle.domaines = [...new Set([...jumelle.domaines, ...c.domaines])].sort().slice(0, 10);
      for (const k of cles(c)) gardees.set(k, jumelle);
      continue;
    }
    const copie = { ...c };
    for (const k of cles(c)) gardees.set(k, copie);
    sorties.push(copie);
  }
  return sorties;
}

const trier = <T>(liste: readonly T[], cle: (t: T) => string): T[] => [...liste].sort((a, b) => (cle(a) < cle(b) ? -1 : cle(a) > cle(b) ? 1 : 0));

function commit(depot: string): string {
  try {
    return execFileSync('git', ['-C', depot, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'inconnu';
  }
}

export function importer(depot: string, propresExistants?: readonly Courtier[]) {
  const ecarts: Ecarts = { sansPreuve: 0, doublons: 0, refusees: [] };
  const propres = propresExistants ?? trier(deNous(depot, ecarts), (c) => c.id);

  const postales = lire(depot, `${SERVICE}/adresses_postales.json`, z.object({ credit: chaine, licence: chaine, adresses: z.record(z.string(), z.object({ nom: chaine, lignes: z.array(chaine), source: chaine })) }));
  const importes = trier(dedoublonner(duMoteur(depot, ecarts), propres, ecarts), (c) => c.id);

  const entete = { source: 'fuck_data_brokers, https://github.com/gary23w/f-ck_data_brokers', commit: commit(depot), licence: 'MIT', auteur: 'The fuck_data_brokers contributors' };
  const valider = <T>(schema: z.ZodType<T>, liste: readonly unknown[], quoi: string): T[] => liste.flatMap((x) => {
    const lu = schema.safeParse(x);
    if (lu.success) return [lu.data];
    ecarts.refusees.push(`${quoi} : ${lu.error.issues.map((i) => i.path.join('.') || i.message).join(', ')}`);
    return [];
  });
  const bloc = z.object({ fiches: z.array(z.record(z.string(), z.unknown())) });
  const fiches = lire(depot, `${SERVICE}/fiches.json`, bloc).fiches
    .map((f) => ({ domaines: f['domaines'], demarche: f['demarche'], obstacles: f['obstacles'], remarque: f['remarque'] ?? '', sources: f['sources'] }));
  const sanctions = lire(depot, `${SERVICE}/sanctions.json`, z.object({ sanctions: z.array(z.unknown()) })).sanctions;
  const adresses = Object.entries(postales.adresses).map(([domaine, a]) => ({ domaine, ...a }));

  return {
    propres: { ...entete, courtiers: [...propres] },
    importes: { ...entete, courtiers: importes },
    fiches: { ...entete, fiches: trier(valider(s.fiche, fiches, 'fiche'), (f) => f.domaines[0]!) },
    sanctions: { ...entete, sanctions: trier(valider(s.sanction, sanctions, 'sanction'), (x) => `${x.date} ${x.domaines[0] ?? x.societe ?? ''}`) },
    adresses: { ...entete, source: postales.credit, commit: entete.commit, licence: postales.licence, auteur: 'Datenanfragen.de e. V. et ses contributeurs', adresses: trier(valider(s.adresse, adresses, 'adresse postale'), (a) => a.domaine) },
    ecarts,
  };
}

/** Ce qui change entre deux imports. Un contact modifié mérite un regard : c'est là que part une lettre. */
export function differences(avant: readonly Courtier[], apres: readonly Courtier[]) {
  const anciens = new Map(avant.map((c) => [c.id, c]));
  const neufs = new Set(apres.map((c) => c.id));
  return {
    ajouts: apres.filter((c) => !anciens.has(c.id)).map((c) => `${c.id} (${c.nom})`),
    retraits: avant.filter((c) => !neufs.has(c.id)).map((c) => `${c.id} (${c.nom})`),
    contacts: apres.flatMap((c) => {
      const a = anciens.get(c.id);
      return a ? (['courriel', 'formulaire'] as const).filter((k) => a[k] !== c[k]).map((k) => `${c.id} : ${k} ${a[k] ?? '(aucun)'} → ${c[k] ?? '(aucun)'}`) : [];
    }),
  };
}

function lancer(args: readonly string[]): void {
  const depot = args.find((a) => !a.startsWith('--'));
  if (!depot) throw new Error('Usage : npx tsx outils/importer.ts /chemin/du/depot [--initial]');
  const sortie = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'courtiers', 'donnees');
  mkdirSync(sortie, { recursive: true });
  const ancien = (nom: string): Courtier[] | undefined => {
    const chemin = join(sortie, nom);
    return existsSync(chemin) ? s.fichierCourtiers.parse(JSON.parse(readFileSync(chemin, 'utf8'))).courtiers : undefined;
  };
  const initial = args.includes('--initial');
  const gardes = initial ? undefined : ancien('propres.json');
  const resultat = importer(resolve(depot), gardes);
  const { ecarts, ...fichiers } = resultat;
  for (const [nom, avant] of [['importes', ancien('importes.json')], ['propres', ancien('propres.json')]] as const) {
    if (nom === 'propres' && gardes) continue;
    const d = differences(avant ?? [], resultat[nom].courtiers);
    console.log(`\n${nom}.json : ${resultat[nom].courtiers.length} sociétés, ${d.ajouts.length} ajouts, ${d.retraits.length} retraits`);
    if (avant) for (const l of [...d.ajouts.map((x) => `  + ${x}`), ...d.retraits.map((x) => `  - ${x}`)]) console.log(l);
    if (d.contacts.length) console.log(`\n!!! CONTACTS MODIFIÉS (à vérifier) !!!\n${d.contacts.map((x) => `  ! ${x}`).join('\n')}`);
  }
  console.log(`\nSans preuve d’un pays européen : ${ecarts.sansPreuve} sociétés non importées. Doublons : ${ecarts.doublons}.`);
  if (ecarts.refusees.length) console.log(`Refusées : ${ecarts.refusees.length}\n${ecarts.refusees.map((r) => `  ${r}`).join('\n')}`);
  for (const [nom, contenu] of Object.entries(fichiers)) {
    if (nom === 'propres' && gardes) continue;
    writeFileSync(join(sortie, `${nom}.json`), JSON.stringify(contenu, null, 1) + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) lancer(process.argv.slice(2));
