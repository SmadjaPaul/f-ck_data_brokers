import { createServer } from 'node:http';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Acteur } from '../src/coeur/espace.js';
import type { Profil } from '../src/coeur/types.js';
import { Interdit, Souci } from '../src/erreurs.js';
import { ATTRIBUTION, CatalogueHibp, chercherCatalogue } from '../src/suivi/fuites.js';
import { CONSEILS, deviner, IDENTIFIANTS, pseudonyme, SORTES } from '../src/suivi/fils.js';
import { GESTES, NIVEAUX, RANGS } from '../src/suivi/gestes.js';
import { gravite, INDICES, lettrePage, recherches, TRACES_MAX } from '../src/suivi/radar.js';
import { Suivi } from '../src/suivi/suivi.js';
import { monde } from './outils.js';

const profil: Profil = { nom: 'Camille Exemple', courriels: ['camille@example.org'], ville: 'Ville Témoin', pays: 'FR' };
/** Un catalogue inventé, au format de celui de Have I Been Pwned. */
const fausseFuite = (n: string, plus: object = {}) => ({ Name: n, Title: n, Domain: `${n.toLowerCase()}.example`, BreachDate: '2025-01-01', DataClasses: ['Passwords', 'Email addresses'], ...plus });

async function deux() {
  const m = await monde();
  await m.personne('a');
  await m.personne('b');
  const de = (id: string, acteur: Acteur = { genre: 'personne' }) => new Suivi(m.base, id, acteur, m.outils.horloge);
  return { m, de };
}
const agent = (niveau: 'lire' | 'preparer'): Acteur => ({ genre: 'agent', nom: 'robot', niveau });

/** Toutes les méthodes qui écrivent, et qui les a le droit : « preparer » (personne, agent), « personne », « agent ». */
const ecritures: Record<string, { droit: 'preparer' | 'personne' | 'agent'; faire: (s: Suivi, ids: { trace: string; fil: string }) => Promise<unknown> }> = {
  'radar.ajouter': { droit: 'preparer', faire: (s) => s.radar.ajouter({ titre: 'Page', lien: 'https://autre.example/x' }) },
  'radar.trier': { droit: 'personne', faire: (s, i) => s.radar.trier(i.trace, 'moi') },
  'radar.conseiller': { droit: 'agent', faire: (s, i) => s.radar.conseiller(i.trace, 'demander', 'Elle montre votre rue.') },
  'radar.decider': { droit: 'personne', faire: (s, i) => s.radar.decider(i.trace, 'effacer') },
  'radar.retirer': { droit: 'personne', faire: (s, i) => s.radar.retirer(i.trace) },
  'gestes.cocher': { droit: 'personne', faire: (s) => s.gestes.cocher(GESTES[0]!.cle) },
  'gestes.decocher': { droit: 'personne', faire: (s) => s.gestes.decocher(GESTES[0]!.cle) },
  'fils.declarer': { droit: 'preparer', faire: (s) => s.fils.declarer({ service: 'Autre service' }) },
  'fils.importer': { droit: 'preparer', faire: (s) => s.fils.importer([{ nom: 'Encore un', sites: [] }]) },
  'fils.preparerCoupure': { droit: 'preparer', faire: (s, i) => s.fils.preparerCoupure(i.fil) },
  'fils.couper': { droit: 'personne', faire: (s, i) => s.fils.couper(i.fil) },
  'fils.relier': { droit: 'personne', faire: (s, i) => s.fils.relier(i.fil) },
  'fils.corriger': { droit: 'personne', faire: (s, i) => s.fils.corriger(i.fil, { sorte: 'libre' }) },
  'fils.retirer': { droit: 'personne', faire: (s, i) => s.fils.retirer(i.fil) },
  'fils.controlerMots': { droit: 'personne', faire: (s) => s.fils.controlerMots([{ n: 'Autre', s: 'autre.example', m: ['faible'] }]) },
};

async function garni() {
  const t = await deux();
  const a = t.de('a');
  const { id: trace } = await a.radar.ajouter({ titre: 'Annuaire', lien: 'https://site.example/a', detail: 'mon adresse postale' });
  await a.radar.trier(trace, 'moi');
  const { id: fil } = await a.fils.declarer({ service: 'Boutique', identifiant: 'adresse principale', sites: ['boutique.example'] });
  await a.gestes.cocher(GESTES[1]!.cle);
  return { ...t, a, ids: { trace, fil } };
}
const etat = async (s: Suivi) => ({ traces: await s.radar.liste(), fils: await s.fils.liste(), gestes: await s.gestes.tableau() });

describe('méthodes', () => {
  it('la liste des écritures du test est complète', async () => {
    const { a } = await garni();
    const lectures = ['liste', 'trace', 'fil', 'tableau', 'resume', 'prochain', 'fuites', 'vue', 'vus', 'changer', 'risques'];
    for (const [nom, partie] of Object.entries({ radar: a.radar, gestes: a.gestes, fils: a.fils })) {
      for (const methode of Object.getOwnPropertyNames(Object.getPrototypeOf(partie))) {
        if (methode !== 'constructor' && !lectures.includes(methode)) expect(ecritures).toHaveProperty([`${nom}.${methode}`]);
      }
    }
  });
  it('les droits : un agent ne décide rien, un agent qui regarde n’écrit rien', async () => {
    for (const [nom, { droit, faire }] of Object.entries(ecritures)) {
      const { de, a, ids } = await garni();
      const avant = await etat(a);
      const refuses: Acteur[] = [agent('lire')];
      if (droit === 'personne') refuses.push(agent('preparer'), { genre: 'service' });
      if (droit === 'agent') refuses.push({ genre: 'personne' }, { genre: 'service' });
      for (const acteur of refuses) await expect(faire(de('a', acteur), ids), nom).rejects.toThrow(Interdit);
      expect(await etat(a), nom).toEqual(avant);
      await faire(droit === 'personne' ? a : de('a', agent('preparer')), ids);
    }
  });
  it('chacun chez soi : l’autre compte ne voit rien et ne change rien', async () => {
    const { de, a, ids } = await garni();
    const avant = await etat(a);
    const b = de('b');
    expect(await b.radar.liste()).toEqual([]);
    expect(await b.fils.liste()).toEqual([]);
    expect((await b.gestes.resume()).faits).toBe(0);
    expect(await b.fils.prochain()).toBeNull();
    expect((await b.radar.resume()).total).toBe(0);
    await expect(b.radar.trace(ids.trace)).rejects.toThrow(Souci);
    await expect(b.fils.fil(ids.fil)).rejects.toThrow(Souci);
    const source = new CatalogueHibp(async () => [fausseFuite('Boutique')], () => 1);
    expect((await b.radar.fuites(source)).fuites).toEqual([]);
    for (const [nom, { droit, faire }] of Object.entries(ecritures)) {
      // Les écritures sans identifiant créent chez b ; les autres ne trouvent rien.
      await faire(droit === 'agent' ? de('b', agent('preparer')) : b, ids).catch((e: unknown) => expect(e, nom).toBeInstanceOf(Souci));
      expect(await etat(a), nom).toEqual(avant);
    }
  });
  it('le journal nomme qui a écrit, sans recopier les données', async () => {
    const { m, de } = await garni();
    await de('a', agent('preparer')).radar.ajouter({ titre: 'Titre secret', lien: 'https://secret.example/' });
    const journal = await m.base.selectFrom('journal').selectAll().where('compte_id', '=', 'a').execute();
    expect(journal.map((j) => j.acteur)).toContain('agent : robot');
    expect(JSON.stringify(journal)).not.toMatch(/secret|Annuaire|Boutique/);
  });
});

describe('radar', () => {
  it('les recherches sont des liens https où le texte reste du texte', () => {
    void fc.assert(fc.property(fc.string({ unit: 'binary' }), fc.string({ unit: 'binary' }), (nom, ville) => {
      for (const r of recherches({ ...profil, nom, ville }, [nom])) {
        const url = new URL(r.url);
        expect(url.protocol).toBe('https:');
        expect(url.hostname).toMatch(/\.(com|fr|gouv\.fr)$/);
      }
    }), { numRuns: 100 });
    expect(recherches(profil, ['pseudo_1']).every((r) => r.nom && /Camille|Exemple|pseudo_1|camille/i.test(decodeURIComponent(r.url)))).toBe(true);
  });
  it('liens et textes hostiles', async () => {
    const { de } = await deux();
    const a = de('a');
    for (const lien of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://u:p@site.example/', 'https://site.example/a b', 'https://localhost/', 'https://', '//site.example', `https://site.example/${'a'.repeat(2000)}`]) {
      await expect(a.radar.ajouter({ titre: 't', lien }), lien).rejects.toThrow(Souci);
    }
    const texte = fc.string({ unit: 'binary', maxLength: 500 });
    await fc.assert(fc.asyncProperty(texte, texte, texte, async (titre, detail, lien) => {
      await a.radar.ajouter({ titre, detail, lien: `https://site.example/${encodeURIComponent(lien.toWellFormed()).slice(0, 200)}`, source: titre }).catch((e: unknown) => expect(e).toBeInstanceOf(Souci));
    }), { numRuns: 30 });
    for (const t of await a.radar.liste()) expect(`${t.titre}${t.detail}${t.source}`).not.toMatch(/\p{Cc}/u);
  });
  it('dédoublonne, et la liste a une fin', async () => {
    const { m, de } = await deux();
    const a = de('a');
    const un = await a.radar.ajouter({ titre: 't', lien: 'https://site.example/p#haut' });
    expect(await a.radar.ajouter({ titre: 'autre', lien: 'https://SITE.example/p', source: 'ailleurs' })).toEqual({ id: un.id, nouvelle: false });
    await m.base.insertInto('traces').values(Array.from({ length: TRACES_MAX - 1 }, (_, i) => ({ id: `t${i}`, compte_id: 'a', source: 's', titre: 't', lien: `https://site.example/${i}`, detail: '', gravite: 1, cree: 1 }))).execute();
    await expect(a.radar.ajouter({ titre: 't', lien: 'https://site.example/en-trop' })).rejects.toThrow(Souci);
  });
  it('trier, conseiller, décider', async () => {
    const { de } = await deux();
    const a = de('a');
    const robot = de('a', agent('preparer'));
    const { id } = await robot.radar.ajouter({ titre: 'Fiche', lien: 'https://site.example/f' });
    await expect(robot.radar.conseiller(id, 'demander', 'motif')).rejects.toThrow(Souci);
    await expect(a.radar.decider(id, 'demander')).rejects.toThrow(Souci);
    await a.radar.trier(id, 'moi');
    for (const motif of ['', 'voir https://piege.example', 'écrire à x@example.org', 'a'.repeat(400)]) await expect(robot.radar.conseiller(id, 'demander', motif)).rejects.toThrow(Souci);
    await robot.radar.conseiller(id, 'demander', 'Elle montre votre rue.');
    expect((await a.radar.trace(id)).avis).toMatchObject({ choix: 'demander', agent: 'robot' });
    expect((await a.radar.resume()).aDecider).toBe(1);
    await a.radar.decider(id, 'demander');
    expect((await a.radar.resume()).aFaire).toBe(1);
    await expect(robot.radar.conseiller(id, 'garder', 'non')).rejects.toThrow(Souci);
    await a.radar.trier(id, 'homonyme');
    expect(await a.radar.trace(id)).toMatchObject({ decision: '', avis: null });
    expect((await a.radar.resume()).homonymes).toBe(1);
  });
  it('la gravité suit ce que la page montre', () => {
    const exemples = ['Domicile : 12 rue des Essais', 'mon numéro de téléphone', 'né le 1er mai', 'photos de mes enfants', 'un jugement du tribunal', 'une photo', 'mon employeur'];
    for (const indice of INDICES) expect(exemples.some((e) => gravite(e) === indice.gravite && indice.motif.test(e.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase())), indice.nom).toBe(true);
    expect(gravite('une page')).toBe(1);
  });
  it('la lettre à une page donne le lien, le nom et le déréférencement', () => {
    const l = lettrePage(profil, { titre: 'Fiche', lien: 'https://site.example/f', detail: 'mon téléphone' });
    for (const attendu of [profil.nom, 'https://site.example/f', 'téléphone']) expect(l.corps).toContain(attendu);
    expect(l.corps).not.toContain(profil.courriels[0]);
    expect(l.dereferencement.lien).toMatch(/^https:\/\//);
  });
});

describe('fuites', () => {
  it('seuls les services déclarés, avec l’attribution ; listes fabriquées écartées', async () => {
    const { de } = await deux();
    const a = de('a');
    let appels = 0;
    const temps = { t: 1_800_000_000 };
    const source = new CatalogueHibp(async () => { appels++; return [fausseFuite('Boutique'), fausseFuite('Ailleurs'), fausseFuite('Forum', { Domain: 'discussions.example' }), fausseFuite('Magasin', { IsSpamList: true })]; }, () => temps.t);
    expect((await a.radar.fuites(source)).fuites).toEqual([]);
    expect(appels).toBe(0);
    const { id: boutique } = await a.fils.declarer({ service: 'boutique' });
    const { id: forum } = await a.fils.declarer({ service: 'Le coin', sites: ['https://www.discussions.example/moi?x=1'] });
    await a.fils.declarer({ service: 'Magasin' });
    const lu = await a.radar.fuites(source);
    expect(lu.attribution).toEqual(ATTRIBUTION);
    expect(lu.fuites.map((f) => [f.nom, f.fils])).toEqual(expect.arrayContaining([['Boutique', [boutique]], ['Forum', [forum]]]));
    expect(lu.fuites).toHaveLength(2);
    expect(lu.fuites[0]!.gravite).toBe(3);
    await a.radar.fuites(source);
    expect(appels).toBe(1);
  });
  it('une panne ou une réponse inattendue n’est pas « rien trouvé »', async () => {
    const reponses: (() => Promise<unknown>)[] = [async () => { throw new Error('coupure'); }, async () => null, async () => ({}), async () => [{ Name: '../x' }], async () => 'non'];
    for (const chercher of reponses) await expect(new CatalogueHibp(chercher, () => 1).catalogue()).rejects.toThrow(Souci);
  });
  it('la récupération lit un serveur, ici factice, sans adresse e-mail dans la demande', async () => {
    const vues: string[] = [];
    const serveur = createServer((req, res) => {
      vues.push(req.url ?? '');
      res.writeHead(req.url === '/panne' ? 429 : 200, { 'content-type': 'application/json' }).end(JSON.stringify([fausseFuite('Boutique')]));
    });
    await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(serveur.address() as { port: number }).port}`;
    try {
      expect(await new CatalogueHibp(() => chercherCatalogue(`${url}/liste`), () => 1).catalogue()).toHaveLength(1);
      await expect(chercherCatalogue(`${url}/panne`)).rejects.toThrow();
      expect(vues.join()).not.toContain('@');
    } finally {
      serveur.close();
    }
  });
});

describe('gestes', () => {
  it('les données : clés uniques, chaque niveau servi, sources et liens', () => {
    expect(new Set(GESTES.map((g) => g.cle)).size).toBe(GESTES.length);
    for (const n of NIVEAUX) expect(GESTES.some((g) => g.niveau === n.numero)).toBe(true);
    for (const g of GESTES) expect(g.liens.length + g.source.length).toBeGreaterThan(0);
    expect(JSON.stringify(GESTES)).not.toMatch(/simplelogin|addy\.io|relay\.firefox|duckduckgo|proton/i);
  });
  it('on avance geste après geste, jusqu’au dernier rang', async () => {
    const { de } = await deux();
    const a = de('a');
    const rangs: string[] = [(await a.gestes.resume()).rang];
    for (let r = await a.gestes.resume(); r.prochain; r = await a.gestes.resume()) {
      await a.gestes.cocher(r.prochain.cle);
      await a.gestes.cocher(r.prochain.cle);
      rangs.push((await a.gestes.resume()).rang);
    }
    expect(await a.gestes.resume()).toMatchObject({ faits: GESTES.length, total: GESTES.length });
    expect(rangs[0]).toBe(RANGS[0]);
    expect(rangs.at(-1)).toBe(RANGS.at(-1));
    expect(rangs.map((r) => RANGS.indexOf(r))).toEqual([...rangs].map((r) => RANGS.indexOf(r)).sort((x, y) => x - y));
    await a.gestes.decocher(GESTES[0]!.cle);
    expect((await a.gestes.resume()).prochain?.cle).toBe(GESTES[0]!.cle);
    await expect(a.gestes.cocher('inconnu')).rejects.toThrow(Souci);
    const lien = 'https://guide.example/alias';
    const tous = (await a.gestes.tableau(lien)).flatMap((n) => n.gestes);
    expect(tous.filter((g) => g.liens[0]?.url === lien).map((g) => g.cle)).toEqual(GESTES.filter((g) => g.guide_alias).map((g) => g.cle));
  });
});

describe('fils', () => {
  const secrets = ['moi@example.org', 'moi arobase example', 'S3cret!pass', 'Xk9Qp2Lm7', 'abcdef123456', 'jeton0123456789abcdefghij', '06 12 34 56 78', 'https://site.example/?mdp=1', 'a'.repeat(80)];
  it('ni adresse, ni numéro, ni mot de passe', async () => {
    const { m, de } = await deux();
    const a = de('a');
    for (const s of secrets) {
      await expect(a.fils.declarer({ service: s }), s).rejects.toThrow(Souci);
      await expect(a.fils.declarer({ service: 'Service', identifiant: s }), s).rejects.toThrow(Souci);
    }
    for (const identifiant of IDENTIFIANTS) await a.fils.declarer({ service: identifiant.replace('mon ', 'x '), identifiant });
    await a.fils.declarer({ service: 'Banque', sites: ['https://moi:motdepasse@banque.example/compte?jeton=abc', 'androidapp://x', 'n’importe quoi'] });
    const garde = JSON.stringify(await m.base.selectFrom('fils').selectAll().execute());
    expect(garde).toContain('banque.example');
    expect(garde).not.toMatch(/motdepasse|jeton|compte\?|androidapp/);
  });
  it('import : schéma fermé, rien de l’envoi n’est recopié dans l’erreur', async () => {
    const { de } = await deux();
    const robot = de('a', agent('preparer'));
    const bon = { ref: 'r1', nom: 'Boutique', sites: ['boutique.example'] };
    const hostiles: unknown[] = [null, 'x', {}, [1], [{ ...bon, password: 'S3cret!pass' }], [{ ...bon, notes: '' }], [{ nom: 'x' }], Array.from({ length: 600 }, () => bon)];
    for (const h of hostiles) {
      const e = await robot.fils.importer(h).then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(Souci);
      expect((e as Error).message).not.toMatch(/S3cret|password/);
    }
    expect(await robot.fils.liste()).toEqual([]);
    const bilan = await robot.fils.importer([bon, { ref: 'r2', nom: 'BOUTIQUE', sites: [] }, { ref: 'r3', nom: 'moi@example.org', sites: [] }]);
    expect(bilan).toMatchObject({ ajoutes: 1, connus: 1, refuses: [{ rang: 2, ref: 'r3' }] });
    await fc.assert(fc.asyncProperty(fc.string({ unit: 'binary', maxLength: 100 }), fc.array(fc.string({ unit: 'binary' }), { maxLength: 6 }), async (nom, sites) => {
      await robot.fils.importer([{ nom, sites, identifiant: nom }]);
    }), { numRuns: 30 });
    for (const f of await robot.fils.liste()) expect(`${f.service}${f.identifiant}${f.sites}`).not.toMatch(/@|\/|\p{Cc}/u);
  });
  it('relié, prêt, coupé ; l’important n’est ni proposé ni touché par un agent', async () => {
    const { de } = await deux();
    const a = de('a');
    const robot = de('a', agent('preparer'));
    const banque = await robot.fils.declarer({ service: 'Ma Banque', sorte: 'libre', identifiant: 'adresse principale' });
    expect((await a.fils.fil(banque.id)).sorte).toBe('important');
    await expect(robot.fils.preparerCoupure(banque.id)).rejects.toThrow(Interdit);
    expect(await a.fils.prochain([banque.id])).toBeNull();
    const seul = await a.fils.declarer({ service: 'Jeu', identifiant: 'mon pseudo habituel' });
    const x = await a.fils.declarer({ service: 'Achats un', identifiant: 'adresse principale' });
    await a.fils.declarer({ service: 'Achats deux', identifiant: 'adresse principale' });
    expect((await a.fils.prochain())!.fil.identifiant).toBe('adresse principale');
    expect((await a.fils.prochain([seul.id]))!.fil.id).toBe(seul.id);
    await robot.fils.preparerCoupure(x.id);
    expect((await a.fils.prochain([seul.id]))!.fil.id).toBe(x.id);
    await a.fils.couper(x.id);
    await expect(robot.fils.preparerCoupure(x.id)).rejects.toThrow(Souci);
    expect(await a.fils.resume()).toMatchObject({ total: 4, coupes: 1, importants: 1 });
    await a.fils.relier(x.id);
    expect((await a.fils.fil(x.id)).etat).toBe('relie');
  });
  it('jamais de faux nom conseillé pour ce qui est sensible', () => {
    for (const nom of ['banque', 'impots.gouv.fr', 'ameli', 'mutuelle', 'France Travail', 'Assurance', 'Doctolib']) expect(deviner(nom), nom).toBe('important');
    for (const sorte of SORTES) expect(CONSEILS[sorte].includes('emprunt')).toBe(sorte === 'libre');
    for (let i = 0; i < 200; i++) {
      const p = pseudonyme();
      expect(p.pseudo).toMatch(/^[a-z0-9]+$/);
      for (const mot of ['banque', 'État', 'santé', 'travail', 'livré']) expect(p.rappel).toContain(mot);
    }
  });
});

describe('contrôle des mots de passe', () => {
  it('les drapeaux arrivent, les comptes inconnus s’ajoutent, un champ de trop fait tout refuser', async () => {
    const { de } = await deux();
    const s = de('a');
    await s.fils.declarer({ service: 'Boutique', sites: ['boutique.example'] });
    const bilan = await s.fils.controlerMots([{ n: 'La boutique', s: 'boutique.example', m: ['expose'] }, { n: 'Nouveau', s: 'nouveau.example', m: [] }, { n: 'a@b.example', s: '', m: [] }]);
    expect(bilan).toEqual({ vus: 2, ajoutes: 1, refuses: 1 });
    const liste = await s.fils.liste();
    expect(liste.find((f) => f.service === 'Boutique')).toMatchObject({ mots: 'expose' });
    expect(liste.find((f) => f.service === 'Nouveau')).toMatchObject({ mots: '', sites: 'nouveau.example' });
    await expect(s.fils.controlerMots([{ n: 'X', s: 'x.example', m: [], mot: 'secret' }])).rejects.toThrow(Souci);
    expect((await s.fils.liste()).length).toBe(2);
    const r = await s.fils.risques();
    expect(r.comptes.find((c) => c.service === 'Boutique')).toMatchObject({ raisons: ['mot_de_passe_expose'], action: 'changer_mot_de_passe' });
    expect(JSON.stringify(await de('a').fils.liste())).not.toMatch(/secret/);
  });
});
