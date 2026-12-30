import { afterEach, describe, expect, it } from 'vitest';
import { Espace } from '../src/coeur/espace.js';
import { etatReleve, type Boite } from '../src/transport/boite.js';
import { creerTransport } from '../src/transport/index.js';
import { compterNonRattaches, relever, type OutilsReleve } from '../src/transport/releve.js';
import { courtier, monde, toutConfirmer } from './outils.js';
import { config, essai, fauxImap, fauxSmtp, HOTE } from './serveurs.js';

const ouverts: { fermer(): void }[] = [];
afterEach(() => { ouverts.splice(0).forEach((s) => s.fermer()); });
const S = courtier(0);

const mail = (plus: Record<string, string>, corps = 'Vos données ont été supprimées.') =>
  Object.entries({ From: `dpo@${S.domaines[0]}`, To: 'moi@famille.example', Subject: 'Re', ...plus }).map(([k, v]) => `${k}: ${v}`).join('\r\n') + `\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${corps}\r\n`;

const liaison = (nom: string) => ({ expediteur: `${nom}@famille.example`, smtp: { hote: HOTE, port: 465, utilisateur: nom, motDePasse: 'secret-app' }, imap: { hote: HOTE, port: 993, utilisateur: nom, motDePasse: 'secret-app' } });

/** Le monde du cœur, avec le vrai transport. */
async function branche(env: Record<string, string> = {}) {
  const m = await monde();
  const smtp = await fauxSmtp();
  const imap = await fauxImap([{ uid: 3, brut: mail({ 'Message-ID': '<vieux@x.example>' }, 'Courrier personnel d’avant.') }]);
  ouverts.push(smtp, imap);
  const transport = creerTransport({ base: m.base, config: config(env), essai: essai({ smtp: smtp.port, imap: imap.port }) });
  const outils = { ...m.outils, transport };
  const lances: string[] = [];
  const personne = async (id: string) => {
    await m.personne(id);
    if (!transport.adresseCommune) await transport.relier(id, liaison(id));
    const espace = new Espace(outils, id, { genre: 'personne' });
    await espace.preparerDemandes([S.id]);
    await toutConfirmer(espace);
    // Parties, sans passer par le serveur.
    await m.base.updateTable('lettres').set({ etat: 'partie' }).where('compte_id', '=', id).execute();
    await m.base.updateTable('demandes').set({ etat: 'envoyee', envoyee: m.temps.t }).where('compte_id', '=', id).execute();
    lances.push(id);
    const [lettre] = await espace.lettres();
    const [demande] = await espace.demandes();
    return { espace, lettre: lettre!, demande: demande! };
  };
  const releve = (plus: Partial<OutilsReleve> = {}) => relever({ outils, transport, ...plus });
  return { m, imap, transport, personne, releve };
}

describe('boîte personnelle (ImapFlow contre un faux serveur)', () => {
  it('seuls les nouveaux messages, rangés chez la personne, sans rien marquer', async () => {
    const b = await branche();
    const a = await b.personne('a');
    b.imap.messages.push({ uid: 4, brut: mail({ 'Message-ID': '<r1@x.example>', 'In-Reply-To': a.lettre.message_id }) });
    b.imap.messages.push({ uid: 5, brut: mail({ From: 'ami@example.org', 'Message-ID': '<perso@example.org>' }, 'Déjeuner ?') });
    expect(await b.releve()).toEqual({ lus: 2, ranges: 1, nonRattaches: 0, echecs: 0 });
    expect((await a.espace.demandes())[0]).toMatchObject({ etat: 'close', issue: 'effacee' });
    expect((await a.espace.reponses()).map((r) => r.message_id)).toEqual(['<r1@x.example>']);
    expect(await b.releve()).toMatchObject({ lus: 0 });
    expect(b.imap.commandes.filter((c) => /STORE|EXPUNGE|DELETE|MOVE|COPY| SELECT /i.test(c))).toEqual([]);
    expect(b.imap.commandes.some((c) => /BODY\.PEEK/i.test(c))).toBe(true);
    expect(await compterNonRattaches(b.m.base)).toBe(0);
  });
  it('borné par passage, et reprend où il en était', async () => {
    const b = await branche();
    const a = await b.personne('a');
    for (let uid = 4; uid < 9; uid++) b.imap.messages.push({ uid, brut: mail({ 'Message-ID': `<${uid}@x.example>`, 'In-Reply-To': a.lettre.message_id }, 'Nous avons bien reçu votre demande.') });
    expect((await b.releve({ parPassage: 3 })).lus).toBe(3);
    expect((await b.releve({ parPassage: 3 })).lus).toBe(2);
    expect(await a.espace.reponses()).toHaveLength(5);
  });
  it('nouveau mot de passe pour la même boîte : les réponses arrivées pendant la panne sont lues ; pour une autre, non', async () => {
    for (const meme of [true, false]) {
      const b = await branche();
      const a = await b.personne('a');
      await b.m.base.updateTable('lettres').set({ etat: 'confirmee', erreur: 'panne', pas_avant: b.m.temps.t + 999 }).execute();
      b.imap.messages.push({ uid: 4, brut: mail({ 'Message-ID': '<panne@x.example>', Subject: a.demande.ref }) });
      const l = liaison('a');
      if (!meme) await b.m.base.deleteFrom('secrets').execute();
      await b.transport.relier('a', l);
      // La boîte répond : ce qu'elle retenait repart sans attendre.
      expect((await a.espace.lettres())[0]).toMatchObject({ erreur: '', pas_avant: 0 });
      expect((await b.releve()).lus).toBe(meme ? 1 : 0);
    }
  });
  it('une réponse automatique ne refuse rien', async () => {
    const b = await branche();
    const a = await b.personne('a');
    b.imap.messages.push({ uid: 4, brut: mail({ 'Message-ID': '<abs@x.example>', 'In-Reply-To': a.lettre.message_id, 'Auto-Submitted': 'auto-replied' }, 'We are unable to process your request.') });
    await b.releve();
    expect((await a.espace.reponses())[0]!.genre).toBe('recue');
  });
  it('l’échec d’une personne n’arrête pas les autres', async () => {
    const b = await branche();
    const [a, autre] = [await b.personne('a'), await b.personne('b')];
    const boite = (reponse: string): Boite => ({ ouvrir: async () => ({ uidvalidity: '7', prochain: 10 }), uids: async () => [9], lire: async () => ({ brut: Buffer.from(reponse), recu: 1 }), fermer: async () => {} });
    const bilan = await b.releve({ ouvrirBoite: async (acces) => {
      if (acces.utilisateur === 'a') throw new Error('panne');
      return boite(mail({ 'Message-ID': '<r@x.example>', 'In-Reply-To': autre.lettre.message_id }));
    } });
    expect(bilan).toMatchObject({ echecs: 1, ranges: 1 });
    expect(await a.espace.reponses()).toEqual([]);
    expect(await autre.espace.reponses()).toHaveLength(1);
  });
});

describe('curseur', () => {
  /** Une boîte en mémoire qui note ce qu’on lui demande. */
  function memoire() {
    const etat = { uidvalidity: '1', prochain: 100, uids: [] as number[], demandes: [] as [number, Date | undefined][] };
    const boite: Boite = {
      ouvrir: async () => ({ uidvalidity: etat.uidvalidity, prochain: etat.prochain }),
      uids: async (apres, depuis) => { etat.demandes.push([apres, depuis]); return etat.uids.filter((u) => u > apres); },
      lire: async () => null, fermer: async () => {},
    };
    return { etat, ouvrirBoite: async () => boite };
  }
  it('première fois ou boîte renumérotée : le dernier mois seulement ; ensuite, la suite', async () => {
    const b = await branche();
    await b.personne('a');
    await etatReleve(b.m.base, 'a').effacer();
    const { etat, ouvrirBoite } = memoire();
    const passer = async () => { await b.releve({ ouvrirBoite }); return etat.demandes.at(-1)!; };
    const mois = new Date((b.m.temps.t - 31 * 86_400) * 1000);
    expect(await passer()).toEqual([0, mois]); // jamais lue
    expect(await passer()).toEqual([99, undefined]); // rien de neuf : le curseur est au bout
    etat.prochain = 50; // il ne recule pas
    await passer();
    expect((await etatReleve(b.m.base, 'a').lire())!.uid).toBe(99);
    etat.uids = [101, 104];
    await passer();
    expect((await etatReleve(b.m.base, 'a').lire())!.uid).toBe(104); // un message disparu avance quand même
    etat.uidvalidity = '2';
    etat.uids = [];
    expect(await passer()).toEqual([0, mois]);
    await etatReleve(b.m.base, 'a').effacer();
    expect(await etatReleve(b.m.base, 'a').lire()).toBeNull();
  });
  it('la boîte est refermée, même après une panne', async () => {
    const b = await branche();
    await b.personne('a');
    let fermees = 0;
    const boite: Boite = { ouvrir: async () => { throw new Error('panne'); }, uids: async () => [], lire: async () => null, fermer: async () => { fermees++; } };
    expect(await b.releve({ ouvrirBoite: async () => boite })).toMatchObject({ echecs: 1 });
    expect(fermees).toBe(1);
  });
  it('sans accès, la boîte n’est pas ouverte', async () => {
    const b = await branche();
    await b.personne('a');
    await b.m.base.updateTable('secrets').set({ chiffre: 'illisible' }).execute();
    expect(await b.releve({ ouvrirBoite: async () => { throw new Error('ouverte'); } })).toMatchObject({ echecs: 0 });
  });
  it('seul un refus automatique est adouci', async () => {
    const b = await branche();
    const a = await b.personne('a');
    let uid = 3;
    for (const automatique of [false, true]) for (const genre of ['effacee', 'refus'] as const) {
      b.imap.messages.push({ uid: ++uid, brut: mail({ 'Message-ID': `<${uid}@x.example>`, 'In-Reply-To': a.lettre.message_id, ...(automatique ? { 'Auto-Submitted': 'auto-replied' } : {}) }) });
      await b.releve({ lire: () => genre });
      const lue = (await a.espace.reponses()).find((r) => r.message_id === `<${uid}@x.example>`)!;
      expect(lue.genre).toBe(automatique && genre === 'refus' ? 'recue' : genre);
    }
  });
});

describe('boîte commune', () => {
  const env = { TRANSPORT: 'expediteur_unique', MANDATAIRE: 'Maison Exemple', EXPEDITEUR: 'service@famille.example', SMTP_HOTE: HOTE, SMTP_UTILISATEUR: 'service', SMTP_MOT_DE_PASSE: 'secret-app', IMAP_HOTE: HOTE };
  it('chacun reçoit le sien ; le reste est seulement compté', async () => {
    const b = await branche(env);
    const [a, autre] = [await b.personne('a'), await b.personne('b')];
    let uid = 3;
    const arrive = (entetes: Record<string, string>) => b.imap.messages.push({ uid: ++uid, brut: mail({ 'Message-ID': `<${uid}@x.example>`, ...entetes }) });
    arrive({ To: `service+${a.demande.ref.toLowerCase()}@famille.example` });
    arrive({ 'In-Reply-To': autre.lettre.message_id });
    arrive({ To: 'service@famille.example' });
    // Deux indices, deux personnes : à personne.
    arrive({ 'In-Reply-To': `${a.lettre.message_id} ${autre.lettre.message_id}` });
    arrive({ To: `service+${a.demande.ref}@ailleurs.example` });
    arrive({ To: `autre+${a.demande.ref}@famille.example` });
    // La référence dans l'objet suffit, quelle que soit la casse.
    arrive({ To: 'service@famille.example', Subject: `Re: ${a.demande.ref.toLowerCase()}` });
    expect(await b.releve()).toMatchObject({ ranges: 3, nonRattaches: 5 }); // avec le vieux message
    expect((await a.espace.reponses()).map((r) => r.message_id).sort()).toEqual(['<10@x.example>', '<4@x.example>']);
    expect((await autre.espace.reponses()).map((r) => r.message_id)).toEqual(['<5@x.example>']);
    expect(await compterNonRattaches(b.m.base)).toBe(5);
    // Aucun contenu gardé.
    expect(Object.keys((await b.m.base.selectFrom('non_rattaches').selectAll().executeTakeFirstOrThrow())).sort()).toEqual(['id', 'recu']);
    expect((await b.releve()).lus).toBe(0);
  });
  it('boîte en panne : la personne le sait et aucune relance ne part à tort ; tout reprend avec la lecture', async () => {
    const b = await branche(env);
    const { espace } = await b.personne('a');
    const panne = () => b.releve({ ouvrirBoite: () => Promise.reject(new Error('muette')) });
    b.m.temps.t += 40 * 86_400;
    await panne();
    // Une coupure courte n'inquiète personne.
    expect(await espace.boiteSourde()).toBe(false);
    b.m.temps.t += 2 * 86_400;
    await panne();
    expect(await espace.boiteSourde()).toBe(true);
    expect(await espace.preparerRelances()).toBe(0);
    await b.releve();
    expect(await espace.boiteSourde()).toBe(false);
    expect(await espace.preparerRelances()).toBe(1);
  });
});
