import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Lettre } from '../src/base/schema.js';
import { suite } from '../src/coeur/cycle.js';
import { empreinte, nouvelId } from '../src/coeur/empreinte.js';
import { DELAI, Espace } from '../src/coeur/espace.js';
import { File, Repere } from '../src/coeur/file.js';
import { GENRES_REPONSE, type Contexte, type CourrierRecu, type Courtier, type EtatDemande, type GenreReponse, type Motif, type Verdict } from '../src/coeur/types.js';
import { Interdit, Souci } from '../src/erreurs.js';
import { courtier, monde, toutConfirmer } from './outils.js';

const S = (n: number) => courtier(n).id;
const ETATS: EtatDemande[] = ['brouillon', 'envoyee', 'recue', 'a_agir', 'close'];
const FINALES: GenreReponse[] = ['effacee', 'rien', 'opposee'];
const MOTIFS: Motif[] = ['piece_identite', 'formulaire', 'details', 'refus'];
const courrier = (plus: Partial<CourrierRecu>): CourrierRecu => ({ messageId: `<${nouvelId()}@x.example>`, de: 'dpo@societe0.example', objet: 'Re', texte: 'x', references: [], a: [], recu: 1, automatique: false, ...plus });

type Monde = Awaited<ReturnType<typeof monde>>;
/** La liste des sociétés change sous les pieds : une société disparaît ou perd son adresse. */
function changerListe(m: Monde, f: (c: Courtier) => Courtier | undefined): void {
  const avant = m.outils.catalogue;
  m.outils.catalogue = { trouver: (id) => { const c = avant.trouver(id); return c && f(c); }, pour: (pays) => avant.pour(pays) };
}
/** Une personne dont la demande à la société 0 est partie. */
async function partie(n = 1) {
  const m = await monde();
  const contextes: Contexte[] = [];
  const rediger = m.outils.rediger;
  m.outils.rediger = (genre, c) => { contextes.push(c); return rediger(genre, c); };
  const a = await m.personne('a');
  await a.preparerDemandes(Array.from({ length: n }, (_, i) => S(i)));
  await toutConfirmer(a);
  await m.file().vider();
  const service = m.comme('a', { genre: 'service' });
  const premiere = (await a.lettres()).find((l) => l.destinataire.includes('societe0.'))!;
  const demande = () => a.demande(premiere.demande_id);
  const recevoir = (genre: GenreReponse, plus: Partial<CourrierRecu> = {}) => service.recevoir(courrier({ references: [premiere.message_id], ...plus }), () => genre);
  return { m, a, service, premiere, demande, recevoir, contextes };
}
const enAttente = (e: Espace) => e.lettres({ etats: ['a_confirmer'] });

describe('ce qu’une réponse change', () => {
  it('pour chaque état et chaque genre', () => {
    for (const etat of ETATS) for (const genre of GENRES_REPONSE) {
      const s = suite(etat, genre);
      if (etat === 'close') expect(s).toEqual({ etat });
      else if (FINALES.includes(genre)) expect(s).toEqual({ etat: 'close', issue: genre });
      else if (genre === 'autre') expect(s).toEqual({ etat });
      else if (genre === 'recue') expect(s).toEqual({ etat: etat === 'a_agir' ? 'a_agir' : 'recue' });
      else expect(s).toEqual({ etat: 'a_agir', ...(MOTIFS.includes(genre as Motif) ? { repondre: genre } : {}) });
    }
  });
});

describe('droits', () => {
  type Droit = 'lire' | 'preparer' | 'personne' | 'service';
  /** Toute méthode d'Espace est rangée ici : une nouvelle doit dire qui peut l'appeler. */
  const DROITS: Record<string, Droit> = {
    compte: 'lire', profil: 'lire', preferences: 'lire', courtiers: 'lire', courtier: 'lire', demandes: 'lire', demande: 'lire', lettres: 'lire', lettre: 'lire', peutEscalader: 'lire', peutRelancer: 'lire', aRenvoyer: 'lire', reponses: 'lire', notes: 'lire', journal: 'lire', langue: 'lire', boiteSourde: 'lire',
    changerProfil: 'preparer', preparerDemandes: 'preparer', reecrire: 'preparer', ecarter: 'preparer', preparerRelances: 'preparer', preparerSuite: 'preparer', ajouterNote: 'preparer',
    changerLangue: 'personne', changerPreferences: 'personne', finirRevue: 'personne', dejaPartie: 'personne', confirmer: 'personne', trancher: 'personne', classer: 'personne', marquerLue: 'personne', supprimerTout: 'personne', renvoyer: 'personne',
    recevoir: 'service',
  };
  const INTERNES = ['constructor', 'personne', 'preparer', 'noter', 'reglage', 'regler', 'ecrire', 'verrouiller', 'annuler', 'passer', 'repondre', 'rattacher', 'leverDoute'];

  it('chaque méthode refuse qui n’y a pas droit, sans rien changer', async () => {
    expect(Object.getOwnPropertyNames(Espace.prototype).filter((n) => !INTERNES.includes(n)).sort()).toEqual(Object.keys(DROITS).sort());
    const { m, a, premiere } = await partie();
    const args: Record<string, unknown[]> = {
      changerProfil: [{ nom: 'X', courriels: ['x@example.org'], pays: 'FR' }], preparerDemandes: [[S(1)]], ecarter: [premiere.id], preparerSuite: [premiere.demande_id, 'reponse', 'refus'], ajouterNote: [S(0), 'x'],
      changerPreferences: [{ pause: true }], confirmer: [[]], trancher: [premiere.id, true], dejaPartie: [premiere.id], renvoyer: [premiere.demande_id], classer: [premiere.demande_id, 'effacee'], marquerLue: ['x'], recevoir: [courrier({}), () => 'effacee'],
    };
    const etat = async () => Promise.all((['demandes', 'lettres', 'reglages', 'notes', 'journal', 'comptes'] as const).map((t) => m.base.selectFrom(t).selectAll().execute()));
    const avant = await etat();
    const acteurs = [
      { e: m.comme('a', { genre: 'agent', nom: 'robot', niveau: 'lire' }), interdits: ['preparer', 'personne', 'service'] },
      { e: m.comme('a', { genre: 'agent', nom: 'robot', niveau: 'preparer' }), interdits: ['personne', 'service'] },
      { e: m.comme('a', { genre: 'service' }), interdits: ['personne'] },
      { e: a, interdits: ['service'] },
    ];
    for (const { e, interdits } of acteurs) for (const [nom, droit] of Object.entries(DROITS)) {
      if (!interdits.includes(droit)) continue;
      const methode = (e as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>)[nom]!;
      await expect(methode.apply(e, args[nom] ?? []), nom).rejects.toThrow(Interdit);
    }
    expect(await etat()).toEqual(avant);
  });

  it('un agent peut écarter un brouillon, pas une lettre que la personne a confirmée', async () => {
    const m = await monde(); const a = await m.personne('a');
    const agent = m.comme('a', { genre: 'agent', nom: 'robot', niveau: 'preparer' });
    await agent.preparerDemandes([S(0), S(1)]);
    const [l1, l2] = await a.lettres();
    await a.confirmer([{ lettre: l1!.id, empreinte: empreinte(l1!) }]);
    await expect(agent.ecarter(l1!.id)).rejects.toThrow(Interdit);
    await agent.ecarter(l2!.id);
    await a.ecarter(l1!.id);
    await agent.preparerDemandes([S(0)]);
    expect((await a.demandes()).map((d) => d.courtier)).toEqual([S(0)]);
    expect((await a.journal()).filter((j) => j.acteur === 'agent : robot').length).toBeGreaterThan(1);
  });
});

describe('refus et limites', () => {
  const souci = async (p: Promise<unknown>, statut: number) => {
    const e: unknown = await p.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(Souci);
    expect((e as Souci).statut).toBe(statut);
  };
  it('ce qui n’existe pas est dit, jamais une erreur interne', async () => {
    const m = await monde(); const a = await m.personne('a'); const fantome = m.comme('personne', { genre: 'personne' });
    for (const p of [() => a.lettre('x'), () => a.demande('x'), async () => a.courtier('x'), () => fantome.compte(), () => a.ajouterNote('x', 'y')]) await souci(p(), 404);
    expect((await a.compte()).id).toBe('a');
  });
  it('préparer sans profil, sans messagerie ou sans adresse connue : un souci, et rien', async () => {
    const m = await monde(); const a = await m.personne('a');
    const sansProfil = m.comme('inconnu', { genre: 'personne' });
    await souci(sansProfil.preparerDemandes([S(0)]), 400);
    await sansProfil.reecrire();
    changerListe(m, (c) => (c.id === S(1) ? { ...c, courriel: undefined } : c));
    expect(await a.preparerDemandes([S(1)])).toBe(0);
    expect(await a.demandes()).toEqual([]);
    expect((await a.journal()).map((j) => j.action)).toEqual(['profil modifié']);
  });
  it('une suite impossible est un souci', async () => {
    const { m, a, premiere } = await partie();
    const suivre = () => a.preparerSuite(premiere.demande_id, 'reponse', 'refus');
    await souci(a.preparerSuite(premiere.demande_id, 'reponse'), 400);
    const identite = m.transport.identite.bind(m.transport);
    m.transport.identite = async () => null as never;
    await souci(suivre(), 400);
    await souci(a.preparerDemandes([S(1)]), 400);
    expect(await a.demandes()).toHaveLength(1);
    m.transport.identite = identite;
    await m.base.deleteFrom('reglages').execute();
    await souci(suivre(), 400);
    await a.changerProfil({ nom: 'A', courriels: ['a@example.org'], pays: 'FR' });
    changerListe(m, (c) => ({ ...c, courriel: undefined }));
    await souci(suivre(), 400);
    await a.classer(premiere.demande_id, 'refus'); // la réponse toute faite attendra, le classement reste
    expect((await a.demande(premiere.demande_id)).etat).toBe('a_agir');
  });
  it('une panne de rédaction n’est pas avalée', async () => {
    const { m, a, premiere } = await partie();
    m.outils.rediger = () => { throw new TypeError('panne'); };
    await expect(a.classer(premiere.demande_id, 'refus')).rejects.toThrow(TypeError);
  });
  it('les réglages restent dans leurs bornes', async () => {
    const m = await monde({ plafond: 7 }); const a = await m.personne('a');
    expect(await a.preferences()).toEqual({ pause: false, plafond: 7, revue: false });
    await a.changerPreferences({ plafond: 3 });
    await a.changerPreferences({ pause: true });
    expect((await a.preferences()).plafond).toBe(3);
    await fc.assert(fc.asyncProperty(fc.double({ min: -100, max: 100, noNaN: true }), async (n) => {
      await a.changerPreferences({ plafond: n });
      expect(await a.preferences()).toMatchObject({ pause: true, plafond: Math.max(1, Math.min(Math.trunc(n), 7)) });
    }), { numRuns: 25 });
    await a.changerPreferences({ pause: false });
    expect((await a.preferences()).pause).toBe(false);
  });
  it('les notes sont bornées, en nombre et en taille', async () => {
    const m = await monde(); const a = await m.personne('a');
    await souci(a.ajouterNote(S(0), '  '), 400);
    await a.ajouterNote(S(0), ` ${'x'.repeat(5000)} `);
    const [note] = await a.notes(S(0));
    expect(note).toMatchObject({ texte: 'x'.repeat(1000), auteur: 'vous' });
    await m.base.insertInto('notes').values(Array.from({ length: 998 }, () => ({ ...note!, id: nouvelId() }))).execute();
    await m.comme('a', { genre: 'agent', nom: 'robot', niveau: 'preparer' }).ajouterNote(S(0), 'y');
    expect((await a.notes(S(0))).some((n) => n.auteur === 'robot')).toBe(true);
    await souci(a.ajouterNote(S(0), 'z'), 400);
  });
  it('ce qui vient d’un courrier est coupé avant d’être rangé', async () => {
    const { a, recevoir } = await partie();
    const long = 'x'.repeat(50_000);
    await recevoir('autre', { de: `${long}@societe0.example`, objet: long, texte: long });
    const [r] = await a.reponses();
    for (const champ of [r!.de, r!.objet, r!.texte]) expect(champ.length).toBeLessThan(long.length);
  });
});

describe('confirmer et écarter', () => {
  it('le compte des confirmées et des changées est juste, le journal ne note que du fait', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0), S(1), S(2)]);
    const actions = async () => (await a.journal()).length;
    const lettres = await a.lettres();
    const n = await actions();
    expect(await a.confirmer(lettres.map((l) => ({ lettre: l.id, empreinte: 'fausse' })))).toEqual({ confirmees: 0, changees: 3 });
    expect(await a.preparerRelances()).toBe(0);
    expect(await actions()).toBe(n);
    expect(await a.confirmer(lettres.map((l, i) => ({ lettre: l.id, empreinte: i ? empreinte(l) : 'fausse' })))).toEqual({ confirmees: 2, changees: 1 });
    expect(await actions()).toBe(n + 1);
  });
  it('une lettre déjà partie ne s’écarte plus', async () => {
    const { a, premiere } = await partie();
    await expect(a.ecarter(premiere.id)).rejects.toMatchObject({ statut: 409 });
    expect((await a.lettre(premiere.id)).etat).toBe('partie');
  });
  it('envoi incertain : « pas partie » ne fait pas avancer la demande, « partie » la date du départ', async () => {
    for (const est of [true, false]) {
      const m = await monde(); const a = await m.personne('a');
      await a.preparerDemandes([S(0)]); await toutConfirmer(a);
      m.transport.verdict = { etat: 'incertain', erreur: 'coupure' };
      await m.file().vider();
      const [l] = await a.lettres();
      const depart = m.temps.t;
      m.temps.t += 1000;
      await a.trancher(l!.id, est);
      expect((await a.lettres())[0]!.etat).toBe(est ? 'partie' : 'a_confirmer');
      expect((await a.demandes())[0]).toMatchObject(est ? { etat: 'envoyee', envoyee: depart } : { etat: 'brouillon', envoyee: null });
    }
  });
});

describe('réécrire', () => {
  it('sans rien changer, l’accord reste', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a);
    await a.reecrire();
    expect((await a.lettres())[0]!.etat).toBe('confirmee');
  });
  it('société disparue, sans adresse, ou messagerie coupée : la lettre est annulée', async () => {
    const changements: ((m: Monde) => void)[] = [
      (m) => changerListe(m, () => undefined), (m) => changerListe(m, (c) => ({ ...c, courriel: undefined })), (m) => { m.transport.identite = async () => null as never; },
    ];
    for (const changer of changements) {
      const m = await monde(); const a = await m.personne('a');
      await a.preparerDemandes([S(0)]); await toutConfirmer(a);
      changer(m);
      await a.reecrire();
      expect((await a.lettres())[0]!.etat).toBe('annulee');
    }
  });
  it('une réponse toute faite est annulée, les autres lettres gardent leur contexte', async () => {
    const { m, a, premiere, demande, recevoir, contextes } = await partie();
    m.temps.t += DELAI;
    await a.preparerRelances();
    await recevoir('refus');
    const suivantes = await enAttente(a);
    expect(suivantes.map((l) => l.genre).sort()).toEqual(['relance', 'reponse']);
    for (const l of suivantes) expect(l.en_reponse_a).toBe(premiere.message_id);
    expect(premiere.en_reponse_a).toBeNull();
    const envoyee = (await demande()).envoyee;
    expect(contextes.at(-1)).toMatchObject({ envoyee, objetInitial: premiere.objet, motif: 'refus' });
    contextes.length = 0;
    await a.changerProfil({ nom: 'Autre', courriels: ['a@example.org'], pays: 'FR' });
    expect(contextes).toHaveLength(1);
    expect(contextes[0]).toMatchObject({ envoyee, objetInitial: premiere.objet });
    expect((await enAttente(a)).map((l) => l.genre)).toEqual(['relance']);
    await toutConfirmer(a); await m.file().vider();
    expect(m.transport.partis.at(-1)!.enReponseA).toBe(premiere.message_id);
    expect(m.transport.partis[0]!.enReponseA).toBeUndefined();
  });
});

describe('relances et suites', () => {
  it('chaque demande garde son propre fil', async () => {
    const { m, a, contextes } = await partie(4);
    m.temps.t += DELAI;
    await a.preparerRelances();
    contextes.length = 0;
    await a.changerProfil({ nom: 'Autre', courriels: ['a@example.org'], pays: 'FR' });
    expect(contextes).toHaveLength(4);
    for (const c of contextes) expect(c.objetInitial).toContain(c.ref);
  });
  it('clore ou relancer une demande ne touche pas les autres', async () => {
    const { m, a, premiere } = await partie(2);
    const autre = (await a.demandes()).find((d) => d.id !== premiere.demande_id)!;
    m.temps.t += DELAI;
    await a.preparerRelances();
    const [mienne] = (await enAttente(a)).filter((l) => l.demande_id === premiere.demande_id);
    await a.confirmer([{ lettre: mienne!.id, empreinte: empreinte(mienne!) }]);
    await m.file().vider();
    m.temps.t += DELAI;
    expect(await a.peutEscalader(await a.demande(premiere.demande_id))).toBe(true);
    expect(await a.peutEscalader(autre)).toBe(false);
    await a.classer(premiere.demande_id, 'effacee');
    expect(await a.peutEscalader(await a.demande(premiere.demande_id))).toBe(false);
    expect((await enAttente(a)).map((l) => l.demande_id)).toEqual([autre.id]);
  });
  it('une relance pour toute demande sans suite, reçue comprise ; écartée, elle se redemande', async () => {
    const { m, a, recevoir } = await partie(4);
    await recevoir('recue');
    const recue = (await a.lettres()).find((l) => l.destinataire.includes('societe0.'))!.demande_id;
    const [d1, d2] = (await a.demandes()).filter((d) => d.id !== recue);
    await a.classer(d1!.id, 'lien');
    await a.classer(d2!.id, 'effacee');
    m.temps.t += DELAI;
    const notes = (await a.journal()).length;
    expect(await a.preparerRelances()).toBe(2);
    expect(await a.journal()).toHaveLength(notes + 1);
    await a.ecarter((await enAttente(a))[0]!.id);
    expect(await a.demandes()).toHaveLength(4);
    expect(await a.preparerRelances()).toBe(1);
  });
  it('une première lettre refaite ne cite pas la précédente', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a);
    m.transport.verdict = { etat: 'refusee', erreur: 'non' };
    await m.file().vider();
    await a.preparerDemandes([S(0)]);
    expect((await a.lettres()).map((l) => l.en_reponse_a)).toEqual([null, null]);
  });
  it('sans profil, les sociétés se voient quand même', async () => {
    const m = await monde();
    expect((await m.comme('a', { genre: 'personne' }).courtiers()).length).toBeGreaterThan(0);
  });
  it('une société disparue ne bloque pas les relances des autres', async () => {
    const { m, a } = await partie(2);
    changerListe(m, (c) => (c.id === S(0) ? undefined : c));
    m.temps.t += DELAI;
    expect(await a.preparerRelances()).toBe(1);
  });
  it('aller plus loin selon l’état', async () => {
    const { m, a, demande } = await partie();
    const attendu = async (escalade: boolean, preuves: boolean) => {
      const d = await demande();
      expect(await a.peutEscalader(d), d.etat).toBe(escalade);
      for (const [genre, permis] of [['dernier_avis', escalade], ['preuves', preuves]] as const) {
        const essai = a.preparerSuite(d.id, genre);
        if (permis) await essai; else await expect(essai, `${genre} ${d.etat}`).rejects.toThrow(Souci);
      }
    };
    await attendu(false, false);
    m.temps.t += DELAI;
    await attendu(false, false); // le temps seul ne suffit pas
    await a.preparerRelances(); await toutConfirmer(a); // confirmée, pas partie
    await attendu(false, false);
    await a.classer((await demande()).id, 'refus');
    await a.classer((await demande()).id, 'recue'); // un accusé ne lève pas un blocage
    await attendu(true, false);
    await a.classer((await demande()).id, 'abandon');
    expect(await demande()).toMatchObject({ etat: 'close', issue: 'abandon' });
    await attendu(false, false);
    await a.classer((await demande()).id, 'effacee');
    await attendu(false, true);
    expect(await a.peutEscalader({ ...(await demande()), etat: 'brouillon' })).toBe(false);
  });
  it('classer : la personne a le dernier mot, la réponse toute faite est préparée', async () => {
    for (const genre of GENRES_REPONSE) {
      const { a, demande } = await partie();
      await a.classer((await demande()).id, 'effacee');
      await a.classer((await demande()).id, genre);
      const s = suite('recue', genre);
      expect(await demande(), genre).toMatchObject({ etat: s.etat, issue: s.issue ?? null });
      expect((await enAttente(a)).map((l) => l.genre), genre).toEqual(s.repondre ? ['reponse'] : []);
    }
  });
  it('clore annule ce qui attendait, sauf la demande de preuves ; la date de clôture ne bouge pas', async () => {
    const { m, a, demande } = await partie();
    const id = (await demande()).id;
    await a.classer(id, 'refus');
    await a.classer(id, 'effacee');
    expect((await enAttente(a))).toEqual([]);
    const { cloturee } = await demande();
    expect(cloturee).toBe(m.temps.t);
    await a.preparerSuite(id, 'preuves');
    m.temps.t += 1000;
    await a.classer(id, 'rien');
    expect((await demande()).cloturee).toBe(cloturee);
    expect((await enAttente(a)).map((l) => l.genre)).toEqual(['preuves']);
  });
  it('une demande pas encore partie ne se classe pas ; seule la réponse de la société lève le doute d’un envoi incertain', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a);
    const [d] = await a.demandes();
    await expect(a.classer(d!.id, 'effacee')).rejects.toThrow(Souci);
    const service = m.comme('a', { genre: 'service' });
    expect(await service.recevoir(courrier({ objet: d!.ref }), () => 'effacee')).toBe('inconnue');
    m.transport.verdict = { etat: 'incertain', erreur: 'coupure' };
    await m.file().vider();
    const [l] = await a.lettres();
    const repondre = (de: string) => service.recevoir(courrier({ references: [l!.message_id], de }), () => 'refus');
    expect(await repondre('x@pirate.example')).toBe('rangee');
    expect((await a.lettre(l!.id)).etat).toBe('a_verifier');
    expect((await a.demandes())[0]!.etat).toBe('brouillon');
    expect(await repondre('dpo@societe0.example')).toBe('rangee');
    expect((await a.lettre(l!.id)).etat).toBe('partie');
    expect((await a.demandes())[0]!.etat).toBe('a_agir');
  });
});

describe('courriers', () => {
  it('la société, ses sous-domaines et un rebond comptent', async () => {
    for (const [de, genre] of [['x@societe0.example', 'effacee'], ['x@courrier.societe0.example', 'effacee'], ['X@SOCIETE0.EXAMPLE', 'effacee'], ['postmaster@relais.example', 'rebond']] as const) {
      const { demande, recevoir } = await partie();
      await recevoir(genre, { de });
      expect((await demande()).etat, de).toBe(suite('envoyee', genre).etat);
    }
  });
  it('sans domaine connu, son adresse fait foi ; disparue ou sans adresse, un inconnu ne clôt rien', async () => {
    const connue = await partie();
    changerListe(connue.m, (c) => ({ ...c, domaines: [] }));
    await connue.recevoir('effacee');
    expect((await connue.demande()).etat).toBe('close');
    for (const f of [() => undefined, (c: Courtier) => ({ ...c, courriel: undefined })]) {
      const p = await partie();
      changerListe(p.m, f);
      for (const de of ['x@pirate.example.', 'x@', 'pirate']) expect(await p.recevoir('effacee', { de })).toBe('rangee');
      expect((await p.demande()).etat).toBe('envoyee');
    }
  });
  it('les réponses se lisent par demande et se marquent', async () => {
    const { a, recevoir, premiere } = await partie(2);
    await recevoir('autre');
    expect(await a.reponses('x')).toEqual([]);
    const [r] = await a.reponses(premiere.demande_id);
    expect(r!.lue).toBe(0);
    await a.marquerLue(r!.id);
    expect((await a.reponses())[0]!.lue).toBe(1);
  });
  it('chaque société est montrée avec sa demande, et elle seule', async () => {
    const { a } = await partie(3);
    for (const { courtier: c, demande } of await a.courtiers()) expect(demande?.courtier).toBe([S(0), S(1), S(2)].includes(c.id) ? c.id : undefined);
  });
});

describe('file d’envoi', () => {
  async function pretes(parPersonne: number[], plus: Parameters<typeof monde>[0] = {}) {
    const m = await monde(plus);
    for (const [i, n] of parPersonne.entries()) {
      const e = await m.personne(`p${i}`);
      await e.preparerDemandes(Array.from({ length: n }, (_, k) => S(k)));
      await toutConfirmer(e);
      m.temps.t++; // les premiers inscrits ont confirmé les premiers
    }
    const par = () => parPersonne.map((_, i) => m.transport.partis.filter((p) => p.expediteur.includes(`.p${i}@`)).length);
    return { m, par };
  }
  const lettres = (m: Monde): Promise<Lettre[]> => m.base.selectFrom('lettres').selectAll().execute();

  it('au plus le nombre demandé, chacun son tour', async () => {
    const seul = await pretes([5]);
    const file = seul.m.file();
    for (const max of [1, 3]) expect(await file.vider(max)).toBe(max);
    expect(seul.par()).toEqual([4]);
    const autre = await pretes([5, 1]);
    await autre.m.file().vider(2);
    expect(autre.par()).toEqual([1, 1]);
    const trois = await pretes([4, 4, 4]);
    await trois.m.file().vider(7);
    expect(trois.par().sort()).toEqual([2, 2, 3]);
  });
  it('un passage à la fois', async () => {
    const { m } = await pretes([3]);
    const file = m.file();
    expect(await Promise.all([file.vider(), file.vider()])).toEqual([3, 0]);
    expect(await file.vider()).toBe(0);
  });
  it('la messagerie cassée de l’un ne bloque pas les autres', async () => {
    const { m, par } = await pretes([1, 1]);
    const identite = m.transport.identite.bind(m.transport);
    m.transport.identite = async (c, ref) => { if (c === 'p0') throw new Error('cassée'); return identite(c, ref); };
    const soucis: unknown[] = [];
    const file = (souci?: (e: unknown) => void) => new File({ base: m.base, transport: m.transport, horloge: m.outils.horloge, repere: m.repere, plafond: 20, plafondGlobal: 200, ...(souci ? { souci } : {}) });
    expect(await file((e) => soucis.push(e)).vider()).toBe(1);
    expect(soucis).toHaveLength(1);
    expect(await file().vider()).toBe(0);
    expect(par()).toEqual([0, 1]);
  });
  it('chaque verdict laisse la lettre dans son état, avec une erreur bornée', async () => {
    const erreur = 'e'.repeat(5000);
    const cas: [Verdict | (() => Verdict), string, string][] = [
      [{ etat: 'partie' }, 'partie', ''], [{ etat: 'refusee', erreur }, 'refusee', erreur], [{ etat: 'plus_tard', erreur }, 'confirmee', erreur], [{ etat: 'incertain', erreur }, 'a_verifier', erreur],
      [() => { throw new RangeError('secret'); }, 'a_verifier', 'RangeError'], [() => { throw 'texte' as unknown; }, 'a_verifier', 'erreur inconnue'],
    ];
    for (const [verdict, etat, dit] of cas) {
      const { m } = await pretes([1]);
      m.transport.verdict = verdict;
      await m.file().vider();
      const [l] = await lettres(m);
      expect(l!.etat).toBe(etat);
      expect(dit.startsWith(l!.erreur)).toBe(true);
      expect(l!.erreur.length).toBeLessThan(erreur.length);
      if (dit) expect(l!.erreur).not.toBe('');
    }
  });
  it('l’adresse de réponse qui change annule l’accord', async () => {
    const { m } = await pretes([1]);
    const identite = m.transport.identite.bind(m.transport);
    m.transport.identite = async (c, ref) => ({ ...(await identite(c, ref)), reponseA: 'autre@famille.example' });
    expect(await m.file().vider()).toBe(0);
    expect((await lettres(m))[0]!.etat).toBe('a_confirmer');
  });
  it('le plafond choisi par la personne l’emporte s’il est plus bas', async () => {
    const { m } = await pretes([4], { plafond: 3 });
    await m.comme('p0', { genre: 'personne' }).changerPreferences({ plafond: 2 });
    expect(await m.file().vider()).toBe(2);
    await m.base.updateTable('reglages').set({ valeur: '50' }).where('cle', '=', 'plafond').execute();
    expect(await m.file().vider()).toBe(1);
  });
  it('au démarrage, le repère hors de la base et le compteur sont confrontés', async () => {
    for (const connu of [0, 2, 5]) for (const repere of [null, 0, 2, 5]) {
      const { m } = await pretes([1]);
      await m.base.insertInto('globaux').values({ cle: 'envois', valeur: String(connu) }).execute();
      if (repere !== null) m.repere.ecrire(repere);
      // pretes() laisse une lettre dans la base : sans repère, on ne sait pas si elle est déjà partie.
      const ancienne = repere === null || repere > connu;
      expect(await m.file().reprendre(), `${connu} ${repere}`).toBe(ancienne);
      expect((await m.comme('p0', { genre: 'personne' }).preferences()).revue).toBe(ancienne);
      const n = ancienne ? Math.max(connu, repere ?? 0) : connu;
      expect((await m.base.selectFrom('globaux').select('valeur').executeTakeFirstOrThrow()).valeur).toBe(String(n));
      expect(m.repere.lire()).toBe(repere ?? (ancienne ? n : 0));
      if (ancienne) expect(m.repere.lire()).toBe(n);
      expect(await m.file().reprendre()).toBe(ancienne && m.repere.lire()! > n);
    }
  });
  it('un repère illisible arrête tout ; un repère abîmé ne vaut rien', () => {
    const dossier = mkdtempSync(join(tmpdir(), 'repere-'));
    expect(() => new Repere(dossier).lire()).toThrow();
    writeFileSync(join(dossier, 'r'), 'abîmé');
    expect(new Repere(join(dossier, 'r')).lire()).toBeNull();
  });
});
