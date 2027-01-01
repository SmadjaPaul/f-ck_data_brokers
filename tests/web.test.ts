import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inviter } from '../src/identite/invitations.js';
import { creer, lister } from '../src/identite/jetons.js';
import { LANGUES, type Langue } from '../src/langues/index.js';
import { ACTIONS, PAGES } from '../src/web/app.js';
import { Suivi } from '../src/suivi/suivi.js';
import { banc, installer, ORIGINE, type Banc } from './banc.js';
import { calculerProtection } from '../src/web/maison.js';
import { toutEtranger } from '../src/web/societes.js';
import { courtier } from './outils.js';

const S = (n: number) => courtier(n).id;
const MARQUE = 'SECRET-DE-A';
// Isolation, CSRF, échappement et gestes : dans chaque langue.
describe.each(Object.keys(LANGUES) as Langue[])('en %s', (langue) => {
  type Navigateur = ReturnType<Banc['navigateur']>;

  let b: Banc, a: Navigateur, autre: Navigateur, chef: Navigateur;
  let idA: string;
  /** Tout ce qui, chez A, a un identifiant qu'on pourrait deviner. */
  const aElle: Record<string, string> = {};

  beforeAll(async () => {
    b = await banc();
    b.navigateurs.langue = langue;
    ({ n: a, id: idA } = await b.entrer({ sub: 'a', name: 'Alice Exemple', email: 'alice@example.org' }));
    ({ n: autre } = await b.entrer({ sub: 'b', name: 'Bruno Exemple' }));
    ({ n: chef } = await b.entrer({ sub: 'c', name: 'Chef Exemple', groups: ['chefs'] }));
    await installer(a, `${MARQUE} Alice`, [S(1), S(2)]);
    await installer(autre, 'Bruno Exemple', [S(3)]);
    await a.faire(`/societes/${S(1)}/notes`, { texte: `${MARQUE} note` });
    const demandes = await b.base.selectFrom('demandes').selectAll().where('compte_id', '=', idA).execute();
    const lettres = await b.base.selectFrom('lettres').selectAll().where('compte_id', '=', idA).execute();
    aElle['demandes'] = demandes[0]!.id;
    aElle['lettres'] = lettres[0]!.id;
    aElle['agents'] = (await creer(b.base, () => b.temps.t, idA, `${MARQUE} agent`)).id;
    aElle['comptes'] = idA;
    const suivi = new Suivi(b.base, idA, { genre: 'personne' }, () => b.temps.t);
    aElle['traces'] = (await suivi.radar.ajouter({ titre: `${MARQUE} page`, lien: 'https://annuaire.example/a' })).id;
    aElle['fils'] = (await suivi.fils.declarer({ service: 'Forum exemple', identifiant: 'SECRET' })).id;
  });
  afterAll(() => b.fermer());

  /** L'identifiant de A que ce chemin attend. */
  function chez(chemin: string): string {
    const cible = Object.keys(aElle).find((k) => chemin.startsWith(`/${k}/`) || chemin.startsWith(`/admin/${k}/`));
    return chemin.replace(':id', cible ? aElle[cible]! : S(1));
  }
  /** L'état de tout ce qui est à A : un geste venu d'ailleurs ne doit rien y changer. */
  async function photo(): Promise<string> {
    const tables = ['demandes', 'lettres', 'reponses', 'notes', 'jetons', 'reglages', 'traces', 'fils', 'gestes'] as const;
    const lignes = await Promise.all(tables.map((t) => b.base.selectFrom(t).selectAll().where('compte_id', '=', idA).execute()));
    const compte = await b.base.selectFrom('comptes').select(['nom', 'etat', 'role']).where('id', '=', idA).execute();
    return JSON.stringify([...lignes, compte].map((l) => l.map((x) => JSON.stringify({ ...x, vu: 0, verrou: 0 })).sort()));
  }

  describe('chacun chez soi', () => {
    it('toutes les pages répondent, avec les en-têtes de sécurité', async () => {
      for (const page of PAGES) {
        const chemin = chez(page.chemin);
        const r = await (page.qui === 'admin' ? chef : a).aller(chemin);
        const attendu = page.si && !page.si({ config: b.config, identite: b.application.identite } as never) ? 404 : 200;
        expect(r.status, chemin).toBe(attendu);
        expect(r.headers.get('content-security-policy'), chemin).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
        // Deux pages ont du JavaScript, et lui seul : la clé d'accès, et le contrôle des mots de passe (lui seul joint le service des fuites).
        const regle = r.headers.get('content-security-policy')!;
        if (page.chemin === '/fils') { expect(regle).toContain("script-src 'self'"); expect(regle).toContain('https://api.pwnedpasswords.com'); } else expect(regle, chemin).not.toContain('script-src');
        // Rien n'est gardé, et aucun intermédiaire ne réécrit la page : une adresse masquée ne serait plus celle qu'on confirme.
        expect(r.headers.get('cache-control')!.split(', ').sort()).toEqual(['no-store', 'no-transform']);
        expect(r.headers.get('referrer-policy')).toBe('same-origin');
        expect(r.headers.get('x-content-type-options')).toBe('nosniff');
        const texte = await r.text();
        expect(texte, chemin).toContain(`<html lang="${langue}">`);
        expect(texte.replace('<script type="module" src="/statique/mots.js"></script>', ''), chemin).not.toContain('<script');
        expect(texte, chemin).not.toContain('style="');
      }
    });
    it('sans session, rien', async () => {
      const n = b.navigateur();
      for (const page of PAGES) expect((await n.aller(chez(page.chemin))).headers.get('location'), page.chemin).toBe('/connexion');
      for (const action of ACTIONS) expect((await n.envoyer(chez(action.chemin), {}, { csrf: 'x' })).status, action.chemin).toBe(403);
      expect((await n.aller('/bienvenue')).status).toBe(200);
    });
    it('une autre personne ne voit rien et ne change rien, sur aucune route', async () => {
      const avant = await photo();
      // La personne ordinaire, puis l'administrateur : son rôle n'ouvre le contenu de personne.
      for (const intrus of [autre, chef]) {
        for (const page of PAGES) {
          const r = await intrus.aller(chez(page.chemin));
          expect(await r.text(), page.chemin).not.toContain(`${MARQUE} `);
          if (page.qui === 'admin' && intrus === autre) expect(r.status, page.chemin).toBe(404);
          if (/^\/demandes\/:id/.test(page.chemin)) expect(r.status, page.chemin).toBe(404);
        }
      }
      for (const action of ACTIONS) {
        const chemin = chez(action.chemin);
        if (/^\/(demandes|lettres|agents|cles)\/:id/.test(action.chemin)) {
          const r = await autre.envoyer(chemin, { genre: 'effacee', partie: '1', lettre: aElle['lettres']! });
          expect([403, 404, 409], chemin).toContain(r.status);
        }
        if (action.qui === 'admin') expect((await autre.envoyer(chemin, { oui: '1', nom: 'x' })).status, chemin).toBe(404);
      }
      const lettre = await b.base.selectFrom('lettres').selectAll().where('id', '=', aElle['lettres']!).executeTakeFirstOrThrow();
      expect((await autre.envoyer('/envois/confirmer', { lettre: lettre.id, [`e-${lettre.id}`]: 'x' })).status).toBe(404);
      expect(await photo()).toBe(avant);
    });
    it('l’administration ne montre aucun contenu', async () => {
      const texte = await chef.lire('/admin');
      expect(texte).toContain('Alice');
      for (const n of [1, 2, 3]) expect(texte).not.toContain(courtier(n).nom);
      for (const l of await b.base.selectFrom('lettres').select(['objet', 'destinataire']).execute()) {
        expect(texte).not.toContain(l.objet);
        expect(texte).not.toContain(l.destinataire);
      }
    });
  });

  describe('CSRF et Origin', () => {
    it('tous les gestes les exigent', async () => {
      const jetonAutre = await autre.csrf();
      const avant = await photo();
      for (const action of ACTIONS) {
        const chemin = chez(action.chemin);
        const n = action.qui === 'admin' ? chef : a;
        for (const faux of [{ origine: null }, { origine: 'null' }, { origine: 'https://ailleurs.example' }, { csrf: '' }, { csrf: 'x' }, { csrf: jetonAutre }]) {
          expect((await n.envoyer(chemin, { oui: '1', pause: '1' }, faux)).status, `${chemin} ${JSON.stringify(faux)}`).toBe(403);
        }
      }
      expect(await photo()).toBe(avant);
      expect((await a.aller('/api/auth/sign-out', { method: 'POST', headers: { origin: ORIGINE } })).status).toBe(404);
    });
    it('seules les portes de connexion prévues sont ouvertes', async () => {
      for (const chemin of ['/api/auth/get-session', '/api/auth/list-sessions', '/api/auth/sign-up/email', '/api/auth/passkey/list-user-passkeys', '/api/auth/delete-user', '/api/auth/sign-in/social']) {
        for (const method of ['GET', 'POST']) expect((await a.aller(chemin, { method, headers: { origin: ORIGINE } })).status, chemin).toBe(404);
      }
    });
  });

  describe('échappement', () => {
    it('aucune donnée hostile ne devient du HTML', async () => {
      const mal = '"><img src=x onerror=alert(1)></textarea></pre><script>alert(2)</script>';
      const { n, id } = await b.entrer({ sub: 'mal', name: mal.slice(0, 80), email: `${mal}@example.org` });
      await installer(n, mal, [S(4)]);
      await n.faire(`/societes/${S(4)}/notes`, { texte: mal });
      await creer(b.base, () => b.temps.t, id, mal);
      const demande = await b.base.selectFrom('demandes').selectAll().where('compte_id', '=', id).executeTakeFirstOrThrow();
      await b.base.updateTable('lettres').set({ corps: mal, objet: mal, expediteur: mal, destinataire: mal, reponse_a: mal, erreur: mal }).where('compte_id', '=', id).execute();
      await b.base.updateTable('demandes').set({ etat: 'a_agir' }).where('id', '=', demande.id).execute();
      await b.base.insertInto('reponses').values({ id: 'r-mal', compte_id: id, demande_id: demande.id, message_id: '<m>', de: mal, objet: mal, texte: mal, genre: 'refus', recu: b.temps.t }).execute();
      await b.base.insertInto('journal').values({ id: 'j-mal', compte_id: id, quand: b.temps.t, acteur: mal, action: mal, detail: mal }).execute();
      const suivi = new Suivi(b.base, id, { genre: 'personne' }, () => b.temps.t);
      const trace = await suivi.radar.ajouter({ titre: mal, lien: 'https://annuaire.example/"><script>', detail: mal });
      await suivi.radar.trier(trace.id, 'moi');
      await suivi.radar.decider(trace.id, 'demander');
      const pages = PAGES.filter((p) => p.qui === 'personne' && p.chemin !== '/messagerie').map((p) => p.chemin.replace(':id', p.chemin.startsWith('/demandes/') ? demande.id : p.chemin.startsWith('/traces/') ? trace.id : S(4)));
      for (const chemin of [...pages, '/messagerie']) {
        const texte = (await n.lire(chemin)).replace('<script type="module" src="/statique/mots.js"></script>', '');
        expect(texte, chemin).not.toContain('<script');
        expect(texte, chemin).not.toContain('<img src=x');
      }
      for (const etat of ['a_verifier', 'confirmee'] as const) {
        await b.base.updateTable('lettres').set({ etat }).where('compte_id', '=', id).execute();
        for (const chemin of ['/verifier', '/envois']) expect(await n.lire(chemin)).not.toContain('<img src=x');
      }
      const admin = await chef.lire('/admin');
      expect(admin).not.toContain('<img src=x');
    });
  });

  describe('les gestes', () => {
    it('confirmer envoie ce qui a été lu, rien d’autre', async () => {
      const { n, id } = await b.entrer({ sub: 'd', name: 'Dora Exemple' });
      await installer(n, 'Dora Exemple', [S(5), S(6)]);
      const lus = () => n.lire('/envois');
      const champs = (page: string) => {
        const ids = [...page.matchAll(/name="lettre" value="([^"]+)"/g)].map((m) => m[1]!);
        return { lettre: ids, ...Object.fromEntries(ids.map((i) => [`e-${i}`, new RegExp(`name="e-${i}" value="([^"]+)"`).exec(page)![1]!])) };
      };
      const page = await lus();
      await n.faire('/profil', { nom: 'Dora Changée', courriels: 'dora@example.org', pays: 'FR', ville: '', codePostal: '' });
      await n.faire('/envois/confirmer', champs(page));
      expect(await b.application.file.vider()).toBe(0);
      const avant = b.transport.partis.length;
      await n.faire('/envois/confirmer', champs(await lus()));
      expect(await b.application.file.vider()).toBe(2);
      const partis = b.transport.partis.slice(avant);
      expect(partis.every((e) => e.corps.includes('Dora Changée') && e.expediteur.includes(id))).toBe(true);
    });
    it('envoi incertain, réponse, classement, preuves, restauration et pause', async () => {
      const { n, id } = await b.entrer({ sub: 'e', name: 'Elio Exemple' });
      await installer(n, 'Elio Exemple', [S(7)]);
      const [l] = await b.base.selectFrom('lettres').selectAll().where('compte_id', '=', id).execute();
      await b.base.updateTable('lettres').set({ etat: 'a_verifier' }).where('id', '=', l!.id).execute();
      expect(await n.lire('/')).toContain('href="/verifier"');
      await n.faire(`/lettres/${l!.id}/trancher`, { partie: '1' });
      const d = await b.base.selectFrom('demandes').selectAll().where('compte_id', '=', id).executeTakeFirstOrThrow();
      expect(d.etat).toBe('envoyee');
      await n.faire(`/demandes/${d.id}/classer`, { genre: 'effacee' });
      await n.faire(`/demandes/${d.id}/suite`, { genre: 'preuves' });
      expect(await n.lire('/envois')).toContain('name="lettre"');
      await n.faire('/reglages/pause', { pause: '1' });
      expect(await n.lire('/')).toContain(LANGUES[langue].maison.enPause);
      await b.base.insertInto('reglages').values({ compte_id: id, cle: 'revue', valeur: 'true' }).execute();
      expect(await n.lire('/')).toContain('href="/revue"');
      // « Je l'ai trouvée » note la lettre partie et ramène à la relecture.
      const trouvee = /action="(\/lettres\/[^"]+\/deja-partie)"/.exec(await n.lire('/revue'))![1]!;
      expect(await n.faire(trouvee)).not.toContain(trouvee);
      await n.faire('/revue/finir');
      expect(await n.lire('/')).not.toContain('href="/revue"');
    });
    it('le jeton d’un agent n’est montré qu’une fois, et se coupe', async () => {
      const page = await a.faire('/agents', { nom: 'Claude', niveau: 'preparer' });
      const secret = /ft_[\w-]+/.exec(page)![0];
      expect(await a.lire('/agents')).not.toContain(secret);
      const jetons = await lister(b.base, () => b.temps.t, idA);
      const neuf = jetons.find((j) => j.nom === 'Claude')!;
      await a.faire(`/agents/${neuf.id}/couper`);
      expect((await lister(b.base, () => b.temps.t, idA)).map((j) => j.id)).not.toContain(neuf.id);
    });
    it('expéditeur unique : pas de messagerie', async () => {
      const seul = await banc({ TRANSPORT: 'expediteur_unique', MANDATAIRE: 'Maison Exemple', EXPEDITEUR: 'service@example.org', SMTP_HOTE: 'smtp.example.org', SMTP_UTILISATEUR: 'u', SMTP_MOT_DE_PASSE: 'p' });
      seul.navigateurs.langue = langue;
      const { n } = await seul.entrer({ sub: 'a' });
      expect((await n.aller('/messagerie')).status).toBe(404);
      expect((await n.envoyer('/messagerie', { adresse: 'a@example.org', motDePasse: 'x' })).status).toBe(404);
      expect(await n.lire('/plus')).not.toContain('/messagerie');
      await seul.fermer();
    });
    it('un doute sur un envoi : chacun cherche là où la lettre serait', async () => {
      for (const mode of ['boite_personnelle', 'expediteur_unique']) {
        const m = await banc({ TRANSPORT: mode, MANDATAIRE: 'Maison Exemple', EXPEDITEUR: 'service@example.org', SMTP_HOTE: 'smtp.example.org', SMTP_UTILISATEUR: 'u', SMTP_MOT_DE_PASSE: 'p' });
        m.navigateurs.langue = langue;
        const { n, id } = await m.entrer({ sub: 'a' });
        await n.faire('/profil', { nom: 'Ana Exemple', courriels: 'ana@example.org', pays: 'FR', ville: '', codePostal: '' });
        await m.messagerie.relier(id, {} as never);
        await n.faire('/demandes/preparer', { societe: [S(0)] });
        await m.base.updateTable('lettres').set({ etat: 'a_verifier' }).execute();
        await m.base.insertInto('reglages').values({ compte_id: id, cle: 'revue', valeur: 'true' }).execute();
        // Personne ne retrouve dans ses « envoyés » une lettre partie de l'adresse commune.
        for (const chemin of ['/verifier', '/revue']) expect(/«\senvoyés\s»|“Sent” folder/.test(await n.lire(chemin)), `${mode} ${chemin}`).toBe(mode === 'boite_personnelle');
        await m.fermer();
      }
    });
    it('le port interne ne dit rien de personne', async () => {
      const i = b.application.interne;
      for (const chemin of ['/healthz', '/readyz']) expect((await i.request(chemin)).status).toBe(200);
      const texte = await (await i.request('/metrics')).text();
      expect(texte).toMatch(/fantomes_comptes\{etat="actif"\} \d+/);
      for (const { id, nom, courriel } of await b.base.selectFrom('comptes').selectAll().execute()) {
        for (const x of [id, nom, courriel].filter(Boolean)) expect(texte).not.toContain(x);
      }
      expect((await a.aller('/metrics')).status).toBe(404);
    });
  });

  describe('invitations (mode annuaire)', () => {
    it('ne servent à rien', async () => {
      const secret = await inviter(b.base, () => b.temps.t, { nom: 'x', role: 'admin' });
      expect((await b.enregistrerCle(secret)).statut).toBe(404);
    });
  });
});

describe('la maison reste ouverte', () => {
  it('une société retirée de la liste, ou une lettre bloquée, est dite simplement', async () => {
    const b = await banc();
    const { n } = await b.entrer({ sub: 'a' });
    await installer(n, 'Ana Exemple', [S(0)]);
    await b.base.updateTable('lettres').set({ etat: 'confirmee', erreur: 'Mot de passe refusé.' }).execute();
    expect(await n.lire('/')).toContain('Mot de passe refusé.');
    await b.base.updateTable('lettres').set({ etat: 'partie', erreur: '' }).execute();
    await b.base.updateTable('demandes').set({ etat: 'a_agir', courtier: 'societe-disparue' }).execute();
    const r = await n.aller('/');
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('societe-disparue');
    await b.fermer();
  });
  it('l’accueil donne un score de protection, avec ses points et le geste qui en rapporte', async () => {
    const b = await banc();
    const { n } = await b.entrer({ sub: 'sc' });
    await installer(n, 'Ana Exemple', [S(0)]);
    const html = await n.lire('/');
    expect(html).toMatch(/Protection<\/strong> \d+ sur 100/);
    expect(html).toContain('Mise en route');
    expect(html).toContain('Gestes de prévention');
    await b.fermer();
  });
  it('le score reste entre 0 et 100, axe par axe, même avec des doublons ou rien du tout', () => {
    const tout0 = calculerProtection({ profil: false, boite: false, demandes: 0, restantes: 0, attrapes: 0, faits: 0, total: 0 });
    expect(tout0.total).toBe(0);
    const trop = calculerProtection({ profil: true, boite: true, demandes: 3, restantes: 0, attrapes: 9, faits: 7, total: 5 });
    for (const a of trop.axes) expect(a.points, a.cle).toBeLessThanOrEqual(a.max);
    expect(trop.total).toBe(100);
  });
  it('le lot hors de France ne se dit que s’il ne reste rien en français', () => {
    expect(toutEtranger('FR', [{ langue: 'en' }, { langue: 'en' }])).toBe(true);
    expect(toutEtranger('FR', [{ langue: 'fr' }, { langue: 'en' }])).toBe(false);
    expect(toutEtranger('', [{ langue: 'en' }])).toBe(false);
    expect(toutEtranger('FR', [])).toBe(false);
  });
});
