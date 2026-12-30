/*
 * Essai dans un vrai navigateur, hors de la suite npm : il lui faut Playwright et Chromium, installés à part.
 *   npx tsx outils/navigateur.ts [dossier-des-captures] [langue : fr par défaut, en…]
 * Clé d'accès de bout en bout (authentificateur virtuel), connexion par un faux annuaire, puis chaque écran.
 */
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { creer } from '../src/identite/jetons.js';
import { estLangue, LANGUES } from '../src/langues/index.js';
import { banc, type Banc } from '../tests/banc.js';
import { COURTIERS } from '../tests/outils.js';

// Le peu de Playwright qui sert ici : la bibliothèque n'est pas une dépendance du projet.
interface Page {
  goto(u: string): Promise<unknown>; url(): string; content(): Promise<string>;
  click(s: string): Promise<void>; fill(s: string, v: string): Promise<void>; check(s: string): Promise<void>;
  waitForURL(u: string | RegExp): Promise<void>; waitForSelector(s: string): Promise<unknown>; waitForLoadState(): Promise<void>;
  screenshot(o: { path: string; fullPage?: boolean }): Promise<unknown>;
  setViewportSize(v: { width: number; height: number }): Promise<void>; emulateMedia(o: { colorScheme: 'light' | 'dark' }): Promise<void>;
  evaluate<T>(f: string): Promise<T>;
  on(e: 'console', f: (m: { type(): string; text(): string }) => void): void;
}
interface Contexte { newPage(): Promise<Page>; newCDPSession(p: Page): Promise<{ send(m: string, p?: object): Promise<unknown> }> }
interface Navigateur { newContext(o?: object): Promise<Contexte>; close(): Promise<void> }
const { chromium } = createRequire(import.meta.url)('playwright') as { chromium: { launch(o?: object): Promise<Navigateur> } };

const [captures, langue = 'fr'] = process.argv.slice(2);
if (!estLangue(langue)) throw new Error(`langue inconnue : ${langue}`);
const t = LANGUES[langue];
/** Les apostrophes droites sont échappées dans la page. */
const contient = async (page: Page, texte: string) => (await page.content()).replaceAll('&#39;', "'").includes(texte);
const portLibre = () => new Promise<number>((ok) => { const s = createServer(); s.listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });
const exiger = (vrai: boolean, quoi: string) => { if (!vrai) throw new Error(`raté : ${quoi}`); console.log(`ok  ${quoi}`); };

async function servir(env: Record<string, string>): Promise<{ b: Banc; url: string; fermer: () => Promise<void> }> {
  const port = await portLibre();
  const url = `http://localhost:${port}`;
  const b = await banc({ ...env, URL_PUBLIQUE: url });
  const serveur = serve({ fetch: b.application.app.fetch, port });
  return { b, url, fermer: async () => { serveur.close(); (serveur as { closeAllConnections?: () => void }).closeAllConnections?.(); await b.fermer(); } };
}

const navigateur = await chromium.launch();
const erreurs: string[] = [];
async function ouvrir(): Promise<{ contexte: Contexte; page: Page }> {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 }, locale: t.commun.locale });
  const page = await contexte.newPage();
  page.on('console', (m) => { if (m.type() === 'error') erreurs.push(`${page.url()} : ${m.text()}`); });
  return { contexte, page };
}

/** Chaque écran, aux deux largeurs et dans les deux thèmes. Vérifie au passage la largeur et la taille des cibles. */
async function photographier(page: Page, url: string, nom: string, chemin: string): Promise<void> {
  await page.goto(url + chemin);
  await page.setViewportSize({ width: 360, height: 780 });
  const debord = await page.evaluate<number>('document.documentElement.scrollWidth - window.innerWidth');
  if (debord > 0) erreurs.push(`${chemin} : déborde de ${debord}px à 360`);
  const petites = await page.evaluate<string[]>(`[...document.querySelectorAll('a.bouton, button, summary, nav a, .menu a, .fiche, main p > a:only-child, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, label.case')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 43.5 || r.width < 43.5); }).map((e) => e.tagName + ' ' + e.textContent.trim().slice(0, 30))`);
  if (petites.length) erreurs.push(`${chemin} : cibles trop petites : ${petites.join(' | ')}`);
  if (!captures) return;
  for (const largeur of [360, 390]) {
    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: largeur, height: largeur === 360 ? 780 : 844 });
      await page.emulateMedia({ colorScheme: theme });
      await page.screenshot({ path: join(captures, `${nom}-${largeur}-${theme === 'light' ? 'clair' : 'sombre'}.png`), fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

if (captures) mkdirSync(captures, { recursive: true });
try {
  // 1. Clé d'accès : premier administrateur, invitation, reconnexion.
  const cles = await servir({ PASSKEY: '1' });
  const chef = await ouvrir();
  const cdp = await chef.contexte.newCDPSession(chef.page);
  const authentificateur = async (session: typeof cdp) => {
    await session.send('WebAuthn.enable');
    await session.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  };
  await authentificateur(cdp);
  const lien = cles.b.journal.map((m) => /(http\S+\/cle#[\w-]+)/.exec(m)?.[1]).find(Boolean)!;
  await chef.page.goto(lien);
  exiger(!chef.page.url().includes('#'), 'le code quitte la barre d’adresse');
  await photographier(chef.page, cles.url, 'cle', '/cle');
  await chef.page.goto(lien);
  await chef.page.click('[data-geste=creer]');
  await chef.page.waitForURL(cles.url + '/');
  exiger(await contient(chef.page, t.maison.profil.titre), 'premier administrateur créé avec une clé');
  await chef.page.goto(cles.url + '/admin');
  await chef.page.fill('#nom', 'Camille Exemple');
  await chef.page.click('form[action="/admin/inviter"] button');
  await chef.page.waitForSelector('pre.copier');
  const invitation = /http:[^<\s]+\/cle#[\w-]+/.exec(await chef.page.content())![0];
  await photographier(chef.page, cles.url, 'admin', '/admin');
  await chef.page.goto(cles.url + '/plus');
  await chef.page.click('form[action="/deconnexion"] button');
  await chef.page.waitForURL(cles.url + '/bienvenue');
  await photographier(chef.page, cles.url, 'bienvenue', '/bienvenue');
  await chef.page.goto(cles.url + '/cle');
  await chef.page.click('[data-geste=entrer]');
  await chef.page.waitForURL(cles.url + '/');
  exiger(true, 'reconnexion avec la clé');
  await chef.page.goto(cles.url + '/cle');
  // Un second appareil : une seconde clé sur le même authentificateur serait refusée.
  await cdp.send('WebAuthn.disable');
  await authentificateur(cdp);
  await chef.page.click('[data-geste=ajouter]');
  await chef.page.waitForURL(cles.url + '/reglages');
  exiger(await contient(chef.page, t.reglages.retirer), 'seconde clé ajoutée');
  const invitee = await ouvrir();
  await authentificateur(await invitee.contexte.newCDPSession(invitee.page));
  await invitee.page.goto(invitation);
  await invitee.page.click('[data-geste=creer]');
  await invitee.page.waitForURL(cles.url + '/');
  exiger((await invitee.page.content()).includes('Camille Exemple'), 'invitation utilisée');
  for (const p of [chef.page, invitee.page]) await p.waitForLoadState();
  await cles.fermer();

  // 2. Annuaire, puis le parcours complet avec de faux envois.
  const s = await servir({});
  const { page } = await ouvrir();
  s.b.annuaire.etat.membre = { sub: 'camille', name: 'Camille Exemple', email: 'camille@example.org', groups: ['famille', 'chefs'] };
  await page.goto(s.url + '/connexion');
  await page.waitForURL(s.url + '/');
  exiger((await page.content()).includes('Camille Exemple'), 'connexion par l’annuaire, dans un vrai navigateur');
  await photographier(page, s.url, '01-maison-neuve', '/');
  await page.goto(s.url + '/profil');
  await page.fill('#nom', 'Camille Exemple');
  await page.fill('#ville', 'Exempleville');
  await photographier(page, s.url, '02-profil', '/profil');
  await page.goto(s.url + '/profil');
  await page.fill('#nom', 'Camille Exemple');
  await page.click('form[action="/profil"] button');
  await page.waitForURL(s.url + '/');
  exiger(await contient(page, t.reglages.profil.enregistre), 'formulaire accepté (Origin et jeton d’un vrai navigateur)');
  await photographier(page, s.url, '03-messagerie', '/messagerie');
  await page.goto(s.url + '/messagerie');
  await page.fill('#motDePasse', 'mot de passe');
  await page.click('form[action="/messagerie"] button');
  await page.waitForURL(s.url + '/');
  await photographier(page, s.url, '04-maison-fantomes', '/');
  await photographier(page, s.url, '05-fantomes-avant', '/demandes');
  await page.goto(s.url + '/demandes');
  await page.click('form[action="/demandes/preparer-tout"] button');
  await page.waitForURL(s.url + '/envois');
  await photographier(page, s.url, '06-relire', '/envois');
  await page.goto(s.url + '/envois');
  await page.click('form[action="/envois/confirmer"] > button');
  await page.waitForURL(s.url + '/');
  await s.b.application.file.vider(100);
  exiger(s.b.transport.partis.length > 0, 'des lettres confirmées sont parties (faux transport)');

  const id = (await s.b.base.selectFrom('comptes').select('id').executeTakeFirstOrThrow()).id;
  const demandes = await s.b.base.selectFrom('demandes').selectAll().where('etat', '=', 'envoyee').orderBy('cree').orderBy('id').execute();
  const repondre = async (i: number, genre: 'effacee' | 'refus', texte: string) => {
    const d = demandes[i]!;
    const societe = COURTIERS.find((c) => c.id === d.courtier)!;
    const { Espace } = await import('../src/coeur/espace.js');
    await new Espace(s.b.application.outils, id, { genre: 'service' }).recevoir({ messageId: `<${i}@x.example>`, de: societe.courriel!, objet: `Re: ${d.ref}`, texte, references: [], a: [], recu: s.b.temps.t, automatique: false }, () => genre);
  };
  await repondre(0, 'effacee', 'Vos données sont effacées.');
  await repondre(1, 'refus', 'Nous refusons.\nhttps://societe.example/un-tres-long-lien-qui-ne-doit-pas-deborder-de-la-page-sur-un-petit-telephone');
  await repondre(2, 'effacee', 'Fait.');
  await s.b.base.updateTable('lettres').set({ etat: 'a_verifier' }).where('demande_id', '=', demandes[3]!.id).execute();
  await creer(s.b.base, () => s.b.temps.t, id, 'Claude');
  await photographier(page, s.url, '07-maison-en-chasse', '/');
  await photographier(page, s.url, '08-fantomes', '/demandes');
  await photographier(page, s.url, '09-demande-coriace', `/demandes/${demandes[1]!.id}`);
  await photographier(page, s.url, '10-demande-attrapee', `/demandes/${demandes[0]!.id}`);
  await photographier(page, s.url, '11-courrier', '/envois');
  await photographier(page, s.url, '12-verifier', '/verifier');
  await photographier(page, s.url, '13-societe', `/societes/${demandes[0]!.courtier}`);
  await photographier(page, s.url, '14-plus', '/plus');
  await photographier(page, s.url, '15-reglages', '/reglages');
  await photographier(page, s.url, '16-agents', '/agents');
  const { Suivi } = await import('../src/suivi/suivi.js');
  const suivi = new Suivi(s.b.base, id, { genre: 'personne' }, () => s.b.temps.t);
  const trace = await suivi.radar.ajouter({ titre: 'Ma fiche dans un vieil annuaire', lien: 'https://annuaire.example/camille', detail: 'adresse postale et téléphone' });
  await photographier(page, s.url, '20-trace-a-trier', `/traces/${trace.id}`);
  await suivi.radar.trier(trace.id, 'moi');
  await suivi.radar.decider(trace.id, 'demander');
  for (const service of ['Forum exemple', 'Boutique exemple', 'Banque exemple']) await suivi.fils.declarer({ service, identifiant: 'adresse principale' });
  await photographier(page, s.url, '21-traces', '/traces');
  await photographier(page, s.url, '22-trace-lettre', `/traces/${trace.id}`);
  await photographier(page, s.url, '23-bouclier', '/bouclier');
  await photographier(page, s.url, '24-comptes', '/fils');
  await photographier(page, s.url, '25-dossier', `/demandes/${demandes[1]!.id}/dossier`);
  await s.b.base.insertInto('reglages').values({ compte_id: id, cle: 'revue', valeur: 'true' }).execute();
  await s.b.base.updateTable('lettres').set({ etat: 'confirmee' }).where('demande_id', '=', demandes[4]!.id).execute();
  await photographier(page, s.url, '17-revue', '/revue');
  await photographier(page, s.url, '18-refus', '/refus');
  await s.fermer();
} finally {
  await navigateur.close();
}
// La page de refus répond 403 : Chromium le note, c'est voulu.
const vraies = erreurs.filter((e) => !(e.includes('/refus') && e.includes('403')));
if (vraies.length) { console.error(vraies.join('\n')); process.exit(1); }
console.log('Tout est passé.');
