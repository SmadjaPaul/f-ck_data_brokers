import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { creer } from '../src/identite/jetons.js';
import { choisirLangue, LANGUES, redire, type Langue } from '../src/langues/index.js';
import { GESTES } from '../src/suivi/gestes.js';
import { Suivi } from '../src/suivi/suivi.js';
import { PAGES } from '../src/web/app.js';
import { banc, installer, type Banc } from './banc.js';
import { courtier } from './outils.js';

const autres = (Object.keys(LANGUES) as Langue[]).filter((l) => l !== 'fr');

/** Chaque texte d'un catalogue avec son chemin. Une fonction est appelée avec des repères, pour voir ce qu'elle reprend. */
function feuilles(x: unknown, chemin = ''): { chemin: string; texte: string; params: number }[] {
  if (typeof x === 'string') return [{ chemin, texte: x, params: 0 }];
  if (typeof x === 'function') {
    const rendu = (x as (...a: string[]) => unknown)(...Array.from({ length: x.length }, (_, i) => `§${i}§`));
    return [{ chemin, texte: String(rendu), params: x.length }];
  }
  return Object.entries(x as object).flatMap(([cle, v]) => feuilles(v, `${chemin}.${cle}`));
}
const reperes = (t: string) => [...new Set(t.match(/§\d+§/g) ?? [])].sort();

describe('les catalogues', () => {
  it.each(autres)('%s : mêmes clés que le français, mêmes paramètres', (langue) => {
    // Les gestes traduits sont comparés aux données, plus bas. Les nombres s'accordent sans être toujours repris.
    const de = (l: Langue) => feuilles({ ...LANGUES[l], gestes: {} });
    const [fr, autre] = [de('fr'), new Map(de(langue).map((f) => [f.chemin, f]))];
    expect([...autre.keys()].sort()).toEqual(fr.map((f) => f.chemin).sort());
    for (const f of fr) {
      const a = autre.get(f.chemin)!;
      expect(a.params, f.chemin).toBe(f.params);
      if (f.chemin !== '.maison.attrapes') expect(reperes(a.texte), f.chemin).toEqual(reperes(f.texte));
    }
  });
  it.each(autres)('%s : chaque geste de prévention est traduit, étape par étape', (langue) => {
    const traduits = LANGUES[langue].gestes;
    expect(Object.keys(traduits).sort()).toEqual(GESTES.map((g) => g.cle).sort());
    for (const g of GESTES) {
      const t = traduits[g.cle]!;
      expect([t.etapes.length, t.liens.length, !!t.attention], g.cle).toEqual([g.etapes.length, g.liens.length, !!g.attention]);
    }
  });
  it('tout ce que le service écrit au journal a sa traduction', () => {
    const { journal, journalDetail } = LANGUES.fr.mots;
    const connus = new Set([...Object.keys(journal), ...Object.values(journalDetail)]);
    const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    const lignes = sources.flatMap((f) => readFileSync(`src/${f}`, 'utf8').split('\n').filter((l) => /\bnoter\(/.test(l)));
    // Les actions sont des phrases : elles ont toutes un espace.
    const ecrites = lignes.flatMap((l) => [...l.matchAll(/'([^']*)'/g)].map((m) => m[1]!)).filter((x) => x.includes(' ') && !x.includes('$') && !x.startsWith('agent : '));
    expect(ecrites.length).toBeGreaterThan(20);
    expect(ecrites.filter((a) => !connus.has(a))).toEqual([]);
  });
  it('chaque raison d’un envoi bloqué a sa traduction', () => {
    const connues = new Set(Object.values(LANGUES.fr.mots.erreursEnvoi));
    const code = ['coeur/file.ts', 'transport/index.ts', 'transport/smtp.ts'].map((f) => readFileSync(`src/${f}`, 'utf8')).join('\n');
    const ecrites = [...code.matchAll(/erreur: (['`])(.*?)\1/g)].map((m) => m[2]!.replace('${dit}', '')).filter((x) => x.includes(' ') && x !== 'erreur inconnue');
    expect(ecrites.length).toBeGreaterThan(5);
    expect(ecrites.filter((x) => !connues.has(x))).toEqual([]);
  });
  it('la langue suit le navigateur, sinon le français', () => {
    expect(choisirLangue(undefined)).toBe('fr');
    expect(choisirLangue('de-DE, es;q=0.9')).toBe('fr');
    expect(choisirLangue('en-GB,en;q=0.9,fr;q=0.8')).toBe('en');
    expect(choisirLangue('de, fr;q=0.5, en;q=0.8')).toBe('en');
    expect(choisirLangue('en;q=0, fr;q=0.1')).toBe('fr');
  });
  it('un texte écrit ailleurs se retrouve ; un texte inconnu reste tel quel', () => {
    const table = (t: (typeof LANGUES)['fr']) => t.mots.journal;
    expect(redire(LANGUES.en, table, 'profil modifié')).toBe(LANGUES.en.mots.journal['profil modifié']);
    expect(redire(LANGUES.en, table, 'jamais écrit')).toBe('jamais écrit');
  });
});

/** Le texte que voit la personne, sans les blocs marqués comme écrits dans une autre langue (lettres, fiches des sociétés). */
function visible(html: string, langue: Langue): string {
  let page = html.replace(/^[\s\S]*?<body>/, '');
  for (const autre of Object.keys(LANGUES).filter((l) => l !== langue)) {
    page = page.replace(new RegExp(`<(\\w+)[^>]*\\slang="${autre}"[^>]*>[\\s\\S]*?</\\1>`, 'g'), ' ');
  }
  const attributs = [...page.matchAll(/(?:placeholder|aria-label|alt|title|data-[a-z]+)="([^"]*)"/g)].map((m) => m[1]);
  return [page.replace(/<[^>]+>/g, '\n'), ...attributs].join('\n').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
/** Les morceaux de phrase propres au français : ce qu'une page dans une autre langue ne doit jamais montrer. */
function francais(langue: Langue): string[] {
  const gestes = GESTES.flatMap((g) => [g.titre, g.pourquoi, ...g.etapes, g.duree, g.attention ?? '', g.source, ...g.liens.map((l) => l.nom)]);
  const de = (l: Langue) => feuilles({ ...LANGUES[l], gestes: {} }).flatMap((f) => f.texte.split(/§\d+§/));
  // Ce que la langue dit elle-même, gestes compris, n'est pas du français oublié.
  const la = [...de(langue), ...feuilles(LANGUES[langue].gestes).map((f) => f.texte)].join('\n').toLowerCase();
  return [...new Set([...de('fr'), ...gestes].map((t) => t.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')))]
    // Trop court pour être reconnu, ou commun aux deux langues (noms propres, « Messages », « photo »…).
    .filter((t) => t.length > 2 && !new RegExp(`(?<!\\p{L})${t.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').test(la));
}
const contient = (page: string, t: string) => new RegExp(`(?<!\\p{L})${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').test(page);

describe.each(autres)('les écrans en %s', (langue) => {
  let b: Banc, n: ReturnType<Banc['navigateur']>, id: string;
  const chemins: string[] = [];
  beforeAll(async () => {
    b = await banc();
    b.navigateurs.langue = langue;
    b.transport.expediteur = 'sender';
    ({ n, id } = await b.entrer({ sub: 'a', name: 'Alex Sample', email: 'alex@example.org', groups: ['chefs'] }));
    await b.entrer({ sub: 'b', name: 'Sam Sample' });
    await installer(n, 'Alex Sample', [0, 1, 2, 3, 4].map((i) => courtier(i).id));
    const demandes = await b.base.selectFrom('demandes').selectAll().orderBy('courtier').execute();
    const lettre = (i: number) => b.base.selectFrom('lettres').selectAll().where('demande_id', '=', demandes[i]!.id).executeTakeFirstOrThrow();
    // Un peu de tout : attrapée, coriace, à vérifier, prête, à confirmer ; des réponses, des notes, un agent, des traces, des comptes.
    await b.base.updateTable('lettres').set({ etat: 'partie', debut: b.temps.t }).where('demande_id', 'in', [demandes[0]!.id, demandes[1]!.id]).execute();
    await b.base.updateTable('demandes').set({ etat: 'close', issue: 'effacee', envoyee: b.temps.t }).where('id', '=', demandes[0]!.id).execute();
    await b.base.updateTable('demandes').set({ etat: 'a_agir', envoyee: b.temps.t }).where('id', '=', demandes[1]!.id).execute();
    await b.base.updateTable('lettres').set({ etat: 'a_verifier', debut: b.temps.t }).where('id', '=', (await lettre(2)).id).execute();
    await b.base.updateTable('lettres').set({ etat: 'confirmee' }).where('id', '=', (await lettre(3)).id).execute();
    await b.base.insertInto('reponses').values({ id: 'r1', compte_id: id, demande_id: demandes[1]!.id, message_id: '<m>', de: 'dpo@societe1.example', objet: 'Re', texte: 'Hello', genre: 'refus', recu: b.temps.t }).execute();
    await n.faire(`/societes/${courtier(0).id}/notes`, { texte: 'A note' });
    await n.faire('/agents', { nom: 'Robot', niveau: 'preparer' });
    await creer(b.base, () => b.temps.t, id, 'Robot two');
    const suivi = new Suivi(b.base, id, { genre: 'personne' }, () => b.temps.t);
    const trace = await suivi.radar.ajouter({ titre: 'Old listing', lien: 'https://directory.example/a', detail: 'home address and phone' });
    await suivi.radar.ajouter({ titre: 'Another page', lien: 'https://directory.example/b' });
    await suivi.radar.trier(trace.id, 'moi');
    await suivi.radar.decider(trace.id, 'demander');
    await suivi.fils.declarer({ service: 'Forum exemple', identifiant: 'adresse principale' });
    await suivi.fils.declarer({ service: 'Example bank' });
    await suivi.gestes.cocher(GESTES[0]!.cle);
    const ids: Record<string, string> = { '/demandes/:id': demandes[1]!.id, '/demandes/:id/dossier': demandes[1]!.id, '/traces/:id': trace.id, '/societes/:id': courtier(0).id };
    chemins.push(...PAGES.map((p) => p.chemin.replace(':id', ids[p.chemin]!)), `/demandes/${demandes[0]!.id}`, '/bienvenue', '/refus', '/nulle-part');
  });
  afterAll(() => b.fermer());

  it('aucun texte français, sur aucune page', async () => {
    const interdits = francais(langue);
    expect(interdits.length).toBeGreaterThan(200);
    for (const revue of ['false', 'true']) {
      await b.base.insertInto('reglages').values({ compte_id: id, cle: 'revue', valeur: revue }).onConflict((c) => c.columns(['compte_id', 'cle']).doUpdateSet({ valeur: revue })).execute();
      for (const chemin of chemins) {
        const page = visible(await n.lire(chemin), langue);
        expect(interdits.filter((t) => contient(page, t)), chemin).toEqual([]);
      }
    }
  });
  it('les gestes et les refus répondent aussi dans la langue', async () => {
    const interdits = francais(langue);
    const envois: [string, Record<string, string>][] = [['/demandes/preparer', {}], ['/envois/confirmer', {}], ['/profil', { nom: '' }], ['/fils/declarer', { service: 'a@example.org' }], ['/traces/ajouter', { lien: 'x' }], ['/reglages/plafond', { plafond: 'x' }], ['/reglages/pause', { pause: '1' }], ['/demandes/inconnue/lu', {}]];
    for (const [chemin, champs] of envois) {
      const r = await n.envoyer(chemin, champs);
      const page = visible(await (r.status === 303 ? await n.aller(r.headers.get('location')!) : r).text(), langue);
      expect(interdits.filter((t) => contient(page, t)), chemin).toEqual([]);
    }
  });
  it('le choix des réglages passe avant le navigateur ; les lettres gardent la langue de la société', async () => {
    expect(await n.lire('/')).toContain(`<html lang="${langue}">`);
    await n.faire('/reglages/langue', { langue: 'fr' });
    expect(await n.lire('/')).toContain('<html lang="fr">');
    expect((await n.envoyer('/reglages/langue', { langue: 'xx' })).status).toBe(400);
    // Le même choix vaut dans un navigateur qui demande autre chose, et pour les pages d'erreur.
    b.navigateurs.langue = 'de';
    expect(await (await n.aller('/reglages')).text()).toContain('<html lang="fr">');
    await n.faire('/reglages/langue', { langue });
    expect((await (await n.envoyer('/reglages/plafond', { plafond: 'x' })).text())).toContain(`<html lang="${langue}">`);
    b.navigateurs.langue = langue;
    expect(await n.lire('/envois')).toContain(LANGUES[langue].courrier.aideLangue);
    const dossier = chemins.find((c) => c.endsWith('/dossier'))!;
    // Société francophone, personne en France : les deux documents restent en français, chronologie comprise.
    expect((await n.lire(dossier)).match(/<pre class="copier" lang="fr">/g)).toHaveLength(2);
  });
});

describe('la page de clé d’accès', () => {
  it.each(Object.keys(LANGUES) as Langue[])('%s : le script reçoit ses textes du serveur', async (langue) => {
    const b = await banc({ PASSKEY: '1' });
    b.navigateurs.langue = langue;
    const page = await b.navigateur().lire('/cle');
    const t = LANGUES[langue].commun.cle;
    for (const texte of [t.attente, t.annule, t.echec, t.incompatible]) expect(page).toContain(texte.replace(/'/g, '&#39;'));
    await b.fermer();
  });
});
