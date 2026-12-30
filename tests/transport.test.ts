import PostalMime from 'postal-mime';
import { afterEach, describe, expect, it } from 'vitest';
import type { Envoi, Verdict } from '../src/coeur/types.js';
import { Souci } from '../src/erreurs.js';
import { Coffre } from '../src/transport/coffre.js';
import { creerTransport } from '../src/transport/index.js';
import { baseDuTest, monde } from './outils.js';
import { config, essai, fauxImap, fauxSmtp, HOTE, type Scenario } from './serveurs.js';

const ouverts: { fermer(): void }[] = [];
afterEach(() => { ouverts.splice(0).forEach((s) => s.fermer()); });
async function smtp(...a: Parameters<typeof fauxSmtp>) { const s = await fauxSmtp(...a); ouverts.push(s); return s; }
async function imap(...a: Parameters<typeof fauxImap>) { const s = await fauxImap(...a); ouverts.push(s); return s; }

const envoi: Envoi = { expediteur: 'moi@famille.example', reponseA: 'moi@famille.example', destinataire: 'dpo@societe.example', objet: 'Demande d’effacement', corps: 'Bonjour.\n.\nUne ligne avec un point seul.', messageId: '<abc123@famille.example>', enReponseA: '<avant@famille.example>' };
const boite = (plus: object = {}, port = 465) => ({ expediteur: 'moi@famille.example', smtp: { hote: HOTE, port, utilisateur: 'moi', motDePasse: 'secret-app' }, imap: { hote: HOTE, port: 993, utilisateur: 'moi', motDePasse: 'secret-app' }, ...plus });
const commun = { TRANSPORT: 'expediteur_unique', MANDATAIRE: 'Maison Exemple', EXPEDITEUR: 'service@famille.example', SMTP_HOTE: HOTE, SMTP_UTILISATEUR: 'service', SMTP_MOT_DE_PASSE: 'secret-app', IMAP_HOTE: HOTE };

async function envoyer(scenario: Scenario, mode: 'tls' | 'starttls' | 'clair' = 'tls', delai = 2000, groupe = false) {
  const s = await smtp(scenario, mode, groupe);
  const { base } = await baseDuTest();
  const t = creerTransport({ base, config: config({ ...commun, ...(mode === 'tls' ? {} : { SMTP_PORT: '587' }) }), essai: essai({ smtp: s.port }, delai) });
  return { s, verdict: await t.envoyer('a', envoi) };
}

describe('verdict SMTP', () => {
  const cas: [string, Scenario, Verdict['etat']][] = [
    ['tout va bien', {}, 'partie'],
    ['coupure après l’acceptation', { apres: 'coupe' }, 'partie'],
    ['coupure à la connexion', { banniere: 'coupe' }, 'plus_tard'],
    ['serveur muet', { banniere: 'silence' }, 'plus_tard'],
    ['service indisponible', { banniere: '421 plus tard' }, 'plus_tard'],
    ['coupure au salut', { ehlo: 'coupe' }, 'plus_tard'],
    ['coupure à l’identification', { auth: 'coupe' }, 'plus_tard'],
    ['mot de passe refusé', { auth: '535 5.7.8 non' }, 'plus_tard'],
    ['coupure à MAIL', { mail: 'coupe' }, 'plus_tard'],
    ['expéditeur refusé', { mail: '550 non' }, 'refusee'],
    ['coupure à RCPT', { rcpt: 'coupe' }, 'plus_tard'],
    ['destinataire : plus tard', { rcpt: '451 plus tard' }, 'plus_tard'],
    ['destinataire : jamais', { rcpt: '550 inconnu' }, 'refusee'],
    ['coupure à DATA', { data: 'coupe' }, 'plus_tard'],
    ['DATA : plus tard', { data: '451 plus tard' }, 'plus_tard'],
    ['DATA : jamais', { data: '554 non' }, 'refusee'],
    ['coupure pendant le contenu', { contenu: 'coupe' }, 'incertain'],
    ['coupure après le contenu', { fin: 'coupe' }, 'incertain'],
    ['silence après le contenu', { fin: 'silence' }, 'incertain'],
    ['réponse incompréhensible', { fin: 'n’importe quoi' }, 'incertain'],
    ['contenu : plus tard', { fin: '451 plus tard' }, 'plus_tard'],
    ['contenu : refusé', { fin: '554 pourriel' }, 'refusee'],
    // Les bornes des familles de codes.
    ...(['mail', 'rcpt', 'data', 'fin'] as const).map((etape): [string, Scenario, Verdict['etat']] => [`${etape} : 500`, { [etape]: '500 non' }, 'refusee']),
    ['contenu : 400', { fin: '400 plus tard' }, 'plus_tard'],
    // Un refus d’identification, où qu’il tombe, est un réglage à corriger, pas un refus de la lettre.
    ...[530, 534, 535, 538].flatMap((code) => (['mail', 'rcpt'] as const).map((etape): [string, Scenario, Verdict['etat']] => [`${etape} : ${code}`, { [etape]: `${code} identifiez-vous` }, 'plus_tard'])),
  ];
  // Commande par commande, puis groupées (PIPELINING), comme le font la plupart des serveurs.
  describe.each([false, true])('groupées : %s', (groupe) => {
    it.each(cas)('%s', async (_, scenario, attendu) => {
      const { s, verdict } = await envoyer(scenario, 'tls', 600, groupe);
      expect(verdict.etat).toBe(attendu);
      if (attendu === 'partie') expect(s.recus).toHaveLength(1);
    });
  });

  it('la session se ferme proprement, et un mot de passe refusé se distingue d’une panne', async () => {
    const { s } = await envoyer({});
    await expect.poll(() => s.commandes).toContain('QUIT');
    const erreur = async (scenario: Scenario) => { const { verdict } = await envoyer(scenario); return verdict.etat === 'partie' ? '' : verdict.erreur; };
    expect(await erreur({ auth: '535 non' })).not.toBe(await erreur({ banniere: '535 non' }));
  });
  it('texte brut, identifiants imposés, un point seul ne coupe rien', async () => {
    const { s } = await envoyer({});
    const [m] = s.recus;
    expect(m).toContain(`Message-ID: ${envoi.messageId}`);
    expect(m).toContain(`In-Reply-To: ${envoi.enReponseA}`);
    expect(m).toContain(`References: ${envoi.enReponseA}`);
    expect(m).toContain('Content-Type: text/plain');
    expect(m).not.toMatch(/text\/html|multipart/);
    expect(m).toContain('avec un point seul');
  });
  it('STARTTLS obligatoire : sans lui, ni mot de passe ni lettre', async () => {
    expect((await envoyer({}, 'starttls')).verdict.etat).toBe('partie');
    const { s, verdict } = await envoyer({}, 'clair');
    expect(verdict.etat).toBe('plus_tard');
    expect(s.commandes.filter((c) => /^(AUTH|MAIL)/i.test(c))).toEqual([]);
  });
  it('certificat d’une autorité inconnue : rien ne part', async () => {
    const s = await smtp();
    const { base } = await baseDuTest();
    const t = creerTransport({ base, config: { ...config(commun), CA_PRIVEE: undefined }, essai: essai({ smtp: s.port }) });
    expect((await t.envoyer('a', envoi)).etat).toBe('plus_tard');
    expect(s.commandes).toEqual([]);
  });
  it('certificat d’un autre nom : rien ne part', async () => {
    const s = await smtp();
    const { base } = await baseDuTest();
    const t = creerTransport({ base, config: config({ ...commun, SMTP_HOTE: 'autre.example' }), essai: essai({ smtp: s.port }) });
    expect((await t.envoyer('a', envoi)).etat).toBe('plus_tard');
    expect(s.commandes).toEqual([]);
  });
  it('un saut de ligne dans une adresse ne passe pas', async () => {
    const { base } = await baseDuTest();
    const t = creerTransport({ base, config: config(commun) });
    for (const champ of ['destinataire', 'expediteur', 'reponseA'] as const) expect((await t.envoyer('a', { ...envoi, [champ]: 'a@b.example>\r\nRCPT TO:<c@d.example' })).etat).toBe('refusee');
  });
});

describe('boîte personnelle', () => {
  async function relie() {
    const m = await monde();
    await m.personne('a');
    await m.personne('b');
    const [s, i] = [await smtp(), await imap([{ uid: 41, brut: 'Subject: ancien\r\n\r\nx' }])];
    const t = creerTransport({ base: m.base, config: config(), essai: essai({ smtp: s.port, imap: i.port }) });
    return { m, s, i, t };
  }
  it('relier teste, chiffre, et l’état ne montre aucun secret', async () => {
    const { m, s, i, t } = await relie();
    expect(await t.identite('a', 'ABCDEFGH')).toBeNull();
    await t.relier('a', boite());
    expect(await t.identite('a', 'ABCDEFGH')).toEqual({ expediteur: 'moi@famille.example', reponseA: 'moi@famille.example' });
    expect(JSON.stringify(await t.etat('a'))).not.toContain('secret-app');
    expect(JSON.stringify(await m.base.selectFrom('secrets').selectAll().execute())).not.toContain('secret-app');
    expect(await t.comptesRelies()).toEqual(['a']);
    expect((await t.envoyer('a', envoi)).etat).toBe('partie');
    expect(s.recus).toHaveLength(1);
    // Ouverte en lecture seule.
    expect(i.commandes.some((c) => / SELECT /i.test(c))).toBe(false);
    expect(await t.etat('b')).toMatchObject({ reliee: false });
    expect((await t.envoyer('b', envoi)).etat).toBe('plus_tard');
    await t.delier('a');
    expect(await t.identite('a', 'ABCDEFGH')).toBeNull();
  });
  it('mauvais mot de passe, port interdit, hôte interne : rien n’est enregistré', async () => {
    const { m, i, s, t } = await relie();
    const b = boite();
    for (const essaiRate of [{ ...b, imap: { ...b.imap, motDePasse: 'faux' } }, boite({}, 25), { ...b, expediteur: 'pas une adresse' }, { ...b, imap: { ...b.imap, port: 143 } }, null]) {
      await expect(t.relier('a', essaiRate)).rejects.toThrow();
    }
    // Sans le passe-droit des tests, un nom qui mène à la machine est refusé, même listé par l'administrateur : ce n'est pas lui qui le donne.
    const strict = creerTransport({ base: m.base, config: config({ HOTES_INTERNES_AUTORISES: `smtp:${HOTE},imap:${HOTE}` }), essai: { resoudre: async () => ['10.1.2.3'], port: (type) => (type === 'smtp' ? s.port : i.port) } });
    await expect(strict.relier('a', b)).rejects.toThrow('pas autorisée');
    // Pareil pour la réception seule : le serveur d'envoi, lui, passe.
    const imapInterne = creerTransport({ base: m.base, config: config({ HOTES_INTERNES_AUTORISES: 'imap:interne.example' }), essai: { resoudre: async (h) => [h === HOTE ? '127.0.0.1' : '10.1.2.3'], permettre: (a) => a === '127.0.0.1', port: (type) => (type === 'smtp' ? s.port : i.port) } });
    await expect(imapInterne.relier('a', { ...b, imap: { ...b.imap, hote: 'interne.example' } })).rejects.toThrow('pas autorisée');
    expect(await m.base.selectFrom('secrets').selectAll().execute()).toEqual([]);
  });
  it('un secret déplacé d’un compte à l’autre, ou une autre clé, ne se déchiffre pas', async () => {
    const { m, t } = await relie();
    await t.relier('a', boite());
    const ligne = await m.base.selectFrom('secrets').selectAll().executeTakeFirstOrThrow();
    await m.base.insertInto('secrets').values({ ...ligne, compte_id: 'b' }).execute();
    expect(await t.identite('b', 'ABCDEFGH')).toBeNull();
    await m.base.insertInto('secrets').values({ ...ligne, nom: 'autre' }).execute();
    const coffre = new Coffre(m.base, config().CLE);
    expect(await coffre.lire('a', 'autre')).toBeNull();
    expect(await coffre.lire('a', ligne.nom)).toContain('secret-app');
    expect(await new Coffre(m.base, 'x'.repeat(40)).lire('a', ligne.nom)).toBeNull();
  });
});

describe('relier et lire les réglages', () => {
  it('chaque échec dit quoi corriger, sans répéter la valeur', async () => {
    const m = await monde(); await m.personne('a');
    const [s, i] = [await smtp(), await imap()];
    const t = creerTransport({ base: m.base, config: config(), essai: essai({ smtp: s.port, imap: i.port }) });
    const b = boite();
    const echec = async (v: unknown) => {
      const e: unknown = await t.relier('a', v).then(() => null, (x: unknown) => x);
      expect(e).toBeInstanceOf(Souci);
      return (e as Souci).message;
    };
    const incomplet = await echec({ ...b, smtp: { ...b.smtp, motDePasse: 12345 } });
    expect(incomplet).toContain('smtp motDePasse');
    expect(incomplet).not.toContain('12345');
    await echec({ ...b, smtp: { ...b.smtp, hote: '  ' } });
    const lectureRatee = await echec({ ...b, imap: { ...b.imap, motDePasse: 'faux-secret' } });
    const ferme = creerTransport({ base: m.base, config: config(), essai: essai({ smtp: (await smtp({ auth: '535 non' })).port }) });
    const envoiRate = await ferme.relier('a', { ...b, smtp: { ...b.smtp, motDePasse: 'faux-secret' } }).then(() => '', (e: unknown) => (e as Souci).message);
    expect(envoiRate).not.toBe('');
    expect(envoiRate).not.toBe(lectureRatee);
    for (const texte of [envoiRate, lectureRatee]) expect(texte).not.toContain('faux-secret');
  });
  it('le nom du serveur est gardé en minuscules ; l’état dit tout sauf les mots de passe', async () => {
    const m = await monde(); await m.personne('a');
    const [s, i] = [await smtp(), await imap()];
    const t = creerTransport({ base: m.base, config: config(), essai: essai({ smtp: s.port, imap: i.port }) });
    const b = boite();
    await t.relier('a', { ...b, smtp: { ...b.smtp, hote: ` ${HOTE.toUpperCase()} ` }, imap: { ...b.imap, hote: HOTE.toUpperCase() } });
    await expect.poll(() => s.commandes).toContain('QUIT');
    await expect.poll(() => i.commandes.some((c) => /LOGOUT/i.test(c))).toBe(true);
    const sans = { hote: HOTE, utilisateur: 'moi' };
    expect(await t.etat('a')).toEqual({ mode: t.mode, reliee: true, expediteur: b.expediteur, smtp: { ...sans, port: 465 }, imap: { ...sans, port: 993 } });
    expect(await t.accesImap('a')).toMatchObject({ parAdmin: false, hote: HOTE });
    expect(await t.accesImap(null)).toBeNull();
    expect(await t.accesImap('b')).toBeNull();
  });
  it('adresse commune : la configuration fait foi, ses serveurs internes aussi', async () => {
    const m = await monde(); await m.personne('a');
    const s = await smtp();
    const interne = { resoudre: async () => ['10.1.2.3', '127.0.0.1'], permettre: (a: string) => a === '127.0.0.1', port: () => s.port };
    const avecListe = creerTransport({ base: m.base, config: config({ ...commun, HOTES_INTERNES_AUTORISES: `smtp:${HOTE}` }), essai: { ...interne, resoudre: async () => ['127.0.0.1', '10.1.2.3'] } });
    expect((await avecListe.envoyer('a', envoi)).etat).toBe('partie');
    const sansListe = creerTransport({ base: m.base, config: config(commun), essai: { ...interne, resoudre: async () => ['127.0.0.1', '10.1.2.3'] } });
    expect((await sansListe.envoyer('a', envoi)).etat).toBe('plus_tard');
    expect(await avecListe.etat('a')).toEqual({ mode: avecListe.mode, reliee: true, expediteur: commun.EXPEDITEUR });
    await expect(avecListe.relier('a', boite())).rejects.toMatchObject({ statut: 409 });
    expect(await avecListe.accesImap(null)).toMatchObject({ hote: HOTE, parAdmin: true, utilisateur: commun.SMTP_UTILISATEUR });
    expect(await avecListe.accesImap('a')).toBeNull();
    const sansImap = creerTransport({ base: m.base, config: config({ ...commun, IMAP_HOTE: '' }) });
    expect(await sansImap.accesImap(null)).toBeNull();
  });
});

describe('adresse commune', () => {
  it('sous-adresse par demande, l’expéditeur confirmé et rien d’autre, rien à relier', async () => {
    const m = await monde();
    await m.personne('a');
    const s = await smtp();
    const t = creerTransport({ base: m.base, config: config(commun), essai: essai({ smtp: s.port }) });
    expect(await t.identite('a', 'ABCDEFGH')).toEqual({ expediteur: 'service@famille.example', reponseA: 'service+ABCDEFGH@famille.example' });
    await expect(t.relier('a', boite())).rejects.toThrow();
    await t.envoyer('a', { ...envoi, expediteur: 'service@famille.example' });
    const { from } = await PostalMime.parse(s.recus[0]!);
    expect(from).toMatchObject({ address: 'service@famille.example', name: '' });
  });
});
