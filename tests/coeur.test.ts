import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { empreinte } from '../src/coeur/empreinte.js';
import { DELAI } from '../src/coeur/espace.js';
import { GENRES_REPONSE, type CourrierRecu, type GenreReponse, type Verdict } from '../src/coeur/types.js';
import { JOUR } from '../src/horloge.js';
import { courtier, monde, toutConfirmer } from './outils.js';

const S = (n: number) => courtier(n).id;
const courrier = (plus: Partial<CourrierRecu>): CourrierRecu => ({ messageId: '<r1@societe0.example>', de: 'dpo@societe0.example', objet: 'Re', texte: 'x', references: [], a: [], recu: 1, automatique: false, ...plus });

describe('confirmation', () => {
  it('rien ne part sans accord', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0), S(1)]);
    expect(await m.file().vider()).toBe(0);
    await toutConfirmer(a);
    expect(await m.file().vider()).toBe(2);
    expect(m.transport.partis).toHaveLength(2);
    expect((await a.demandes()).map((d) => d.etat)).toEqual(['envoyee', 'envoyee']);
    expect(await m.file().vider()).toBe(0);
  });
  it('changer n’importe quel champ scellé annule l’accord', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]);
    await fc.assert(fc.asyncProperty(fc.constantFrom('expediteur', 'reponse_a', 'destinataire', 'objet', 'corps'), fc.string({ minLength: 1 }).filter((s) => !s.includes('\0')), async (champ, ajout) => {
      await toutConfirmer(a);
      const [avant] = await a.lettres();
      expect(avant!.etat).toBe('confirmee');
      await m.base.updateTable('lettres').set({ [champ]: avant![champ] + ajout }).execute();
      expect(await m.file().vider()).toBe(0);
      expect((await a.lettres())[0]!.etat).toBe('a_confirmer');
      await m.base.updateTable('lettres').set({ [champ]: avant![champ] }).execute();
    }), { numRuns: 25 });
    expect(m.transport.partis).toHaveLength(0);
  });
  it('l’écran affichait un autre texte : pas d’accord', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]);
    const [l] = await a.lettres(); const vue = empreinte(l!);
    await a.changerProfil({ nom: 'Autre', courriels: ['a@example.org'], pays: 'FR' });
    expect(await a.confirmer([{ lettre: l!.id, empreinte: vue }])).toEqual({ confirmees: 0, changees: 1 });
  });
  it('changer de profil ou d’expéditeur fait tomber l’accord', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]);
    await toutConfirmer(a);
    m.transport.expediteur = 'autre';
    expect(await m.file().vider()).toBe(0);
    expect((await a.lettres())[0]!.etat).toBe('a_confirmer');
    await a.reecrire(); await toutConfirmer(a);
    expect(await m.file().vider()).toBe(1);
    expect(m.transport.partis[0]!.expediteur).toContain('autre');
  });
});

describe('envoi sans doublon', () => {
  const incertains: [string, Verdict | (() => Verdict)][] = [['réponse perdue', { etat: 'incertain', erreur: 'coupure' }], ['exception', () => { throw new Error('boum'); }]];
  it.each(incertains)('%s : jamais renvoyée seule, la personne tranche', async (_, verdict) => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a);
    m.transport.verdict = verdict;
    await m.file().vider();
    m.transport.verdict = { etat: 'partie' };
    await m.file().vider(); await m.file().reprendre(); await m.file().vider();
    expect(m.transport.partis).toHaveLength(0);
    const [l] = await a.lettres();
    expect(l!.etat).toBe('a_verifier');
    await a.trancher(l!.id, true);
    expect((await a.demandes())[0]!.etat).toBe('envoyee');
    await expect(a.trancher(l!.id, false)).rejects.toThrow();
  });
  it('arrêt brutal après la réservation : au redémarrage, à vérifier', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0), S(1)]); await toutConfirmer(a);
    m.transport.verdict = () => new Promise<Verdict>(() => {}); // le processus meurt ici
    void m.file().vider();
    await expect.poll(async () => (await a.lettres()).map((l) => l.etat).sort()).toEqual(['confirmee', 'en_cours']);
    m.transport.verdict = { etat: 'partie' };
    const f = m.file();
    expect(await f.reprendre()).toBe(false);
    await f.vider();
    expect((await a.lettres()).map((l) => l.etat).sort()).toEqual(['a_verifier', 'partie']);
    expect(m.transport.partis).toHaveLength(1);
  });
  it('deux files en même temps : une seule lettre part', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0), S(1), S(2)]); await toutConfirmer(a);
    await Promise.all([m.file().vider(), m.file().vider(), m.file().vider()]);
    expect(new Set(m.transport.partis.map((p) => p.messageId)).size).toBe(3);
    expect(m.transport.partis).toHaveLength(3);
  });
  it('refus temporaire : réessai plus tard ; refus définitif : non', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a);
    m.transport.verdict = { etat: 'plus_tard', erreur: '451' };
    await m.file().vider();
    m.transport.verdict = { etat: 'refusee', erreur: '550' };
    expect(await m.file().vider()).toBe(0);
    m.temps.t += 3600;
    expect(await m.file().vider()).toBe(1);
    expect((await a.lettres())[0]!.etat).toBe('refusee');
  });
  it('plafonds par personne, global, et équité', async () => {
    const m = await monde({ plafond: 3, plafondGlobal: 5 });
    const [a, b] = [await m.personne('a'), await m.personne('b')];
    for (const e of [a, b]) { await e.preparerDemandes([0, 1, 2, 3, 4].map(S)); await toutConfirmer(e); }
    await m.file().vider();
    const par = (id: string) => m.transport.partis.filter((p) => p.expediteur.includes(`.${id}@`)).length;
    expect([par('a'), par('b')].sort()).toEqual([2, 3]);
    m.temps.t += JOUR + 1;
    await m.file().vider();
    expect(m.transport.partis).toHaveLength(10);
  });
  it('compte suspendu ou en pause : rien ne part', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a);
    await a.changerPreferences({ pause: true });
    expect(await m.file().vider()).toBe(0);
    await a.changerPreferences({ pause: false });
    await m.base.updateTable('comptes').set({ etat: 'suspendu' }).execute();
    expect(await m.file().vider()).toBe(0);
  });
  it('base restaurée depuis une copie ancienne : tout attend une revue', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0)]); await toutConfirmer(a); await m.file().vider();
    expect(await m.file().reprendre()).toBe(false);
    // La copie datait d'avant l'envoi.
    await m.base.updateTable('globaux').set({ valeur: '0' }).execute();
    await m.base.updateTable('lettres').set({ etat: 'confirmee', debut: null }).execute();
    expect(await m.file().reprendre()).toBe(true);
    expect(await m.file().vider()).toBe(0);
    await a.finirRevue();
    expect(await m.file().vider()).toBe(1);
  });
});

describe('isolation et droits', () => {
  it('une personne n’atteint rien chez une autre', async () => {
    const m = await monde(); const [a, b] = [await m.personne('a'), await m.personne('b')];
    await a.preparerDemandes([S(0)]);
    const [l] = await a.lettres(); const [d] = await a.demandes();
    expect(await b.lettres()).toEqual([]); expect(await b.demandes()).toEqual([]);
    await expect(b.lettre(l!.id)).rejects.toThrow(); await expect(b.demande(d!.id)).rejects.toThrow();
    await expect(b.confirmer([{ lettre: l!.id, empreinte: empreinte(l!) }])).rejects.toThrow();
    await expect(b.ecarter(l!.id)).rejects.toThrow(); await expect(b.classer(d!.id, 'effacee')).rejects.toThrow();
    await b.supprimerTout();
    expect(await a.lettres()).toHaveLength(1);
    await a.supprimerTout();
    expect(await m.base.selectFrom('lettres').selectAll().execute()).toEqual([]);
  });
  it('un agent prépare et ne décide jamais', async () => {
    const m = await monde(); await m.personne('a');
    const agent = m.comme('a', { genre: 'agent', nom: 'robot', niveau: 'preparer' });
    expect(await agent.preparerDemandes([S(0)])).toBe(1);
    const [l] = await agent.lettres(); const [d] = await agent.demandes();
    for (const essai of [() => agent.confirmer([{ lettre: l!.id, empreinte: empreinte(l!) }]), () => agent.trancher(l!.id, true), () => agent.classer(d!.id, 'effacee'), () => agent.changerPreferences({ pause: false }), () => agent.finirRevue(), () => agent.supprimerTout(), () => agent.recevoir(courrier({}), () => 'effacee')]) await expect(essai()).rejects.toThrow();
    const lecteur = m.comme('a', { genre: 'agent', nom: 'robot', niveau: 'lire' });
    for (const essai of [() => lecteur.preparerDemandes([S(1)]), () => lecteur.ecarter(l!.id), () => lecteur.preparerRelances(), () => lecteur.ajouterNote(S(0), 'x')]) await expect(essai()).rejects.toThrow();
  });
});

describe('réponses et suites', () => {
  async function partie() {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([S(0), S(1)]); await toutConfirmer(a); await m.file().vider();
    const lettres = await a.lettres();
    return { m, a, service: m.comme('a', { genre: 'service' }), l: lettres.find((x) => x.destinataire.includes('societe0'))! };
  }
  it('rattachée par en-tête ou par référence, une seule fois', async () => {
    const { a, service, l } = await partie();
    const c = courrier({ references: [l.message_id] });
    expect(await service.recevoir(c, () => 'recue')).toBe('rangee');
    expect(await service.recevoir(c, () => 'recue')).toBe('deja');
    const ref = (await a.demande(l.demande_id)).ref;
    expect(await service.recevoir(courrier({ messageId: '<2>', objet: `Re: ${ref}` }), () => 'effacee')).toBe('rangee');
    expect((await a.demande(l.demande_id)).issue).toBe('effacee');
    expect(await service.recevoir(courrier({ messageId: '<3>' }), () => 'effacee')).toBe('inconnue');
  });
  it('un brouillon resté sans lettre est repris', async () => {
    const m = await monde();
    const a = await m.personne('a');
    await a.preparerDemandes([S(0)]);
    await m.base.deleteFrom('lettres').execute();
    expect(await a.preparerDemandes([S(0)])).toBe(1);
    expect(await a.preparerDemandes([S(0)])).toBe(0);
  });
  it('un arrêt au milieu ne perd pas la réponse : elle est rangée avec son effet, ou relue', async () => {
    const { m, a, service, l } = await partie();
    const c = courrier({ references: [l.message_id] });
    // La base refuse l'effet : rien ne doit rester de la réponse.
    await m.base.schema.alterTable('demandes').renameColumn('issue', 'cassee').execute();
    await expect(service.recevoir(c, () => 'effacee')).rejects.toThrow();
    await m.base.schema.alterTable('demandes').renameColumn('cassee', 'issue').execute();
    expect(await a.reponses()).toEqual([]);
    expect(await service.recevoir(c, () => 'effacee')).toBe('rangee');
    expect((await a.demande(l.demande_id)).etat).toBe('close');
  });
  it('un inconnu ne clôt jamais une demande, quoi qu’il écrive', async () => {
    const { a, service, l } = await partie();
    for (const [i, genre] of GENRES_REPONSE.filter((g) => g !== 'rebond').entries()) {
      for (const de of ['dpo@pirate.example', 'dpo@societe0.example.pirate.example', 'dpo@fauxsociete0.example']) await service.recevoir(courrier({ messageId: `<${i}${de}>`, de, references: [l.message_id] }), () => genre);
    }
    expect((await a.demande(l.demande_id)).etat).toBe('envoyee');
    expect(await a.lettres({ etats: ['a_confirmer', 'confirmee'] })).toEqual([]);
  });
  it('aucune réponse, d’aucun genre, ne fait partir une lettre', async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.constantFrom(...GENRES_REPONSE), { maxLength: 6 }), async (genres: GenreReponse[]) => {
      const { m, service, l } = await partie();
      for (const [i, g] of genres.entries()) await service.recevoir(courrier({ messageId: `<${i}>`, references: [l.message_id] }), () => g);
      await m.file().vider();
      expect(m.transport.partis).toHaveLength(2);
    }), { numRuns: 10 });
  });
  it('relance après un mois, confirmée comme le reste, une seule fois', async () => {
    const { m, a, service } = await partie();
    expect(await service.preparerRelances()).toBe(0);
    m.temps.t += DELAI;
    expect(await service.preparerRelances()).toBe(2);
    expect(await service.preparerRelances()).toBe(0);
    await m.file().vider(); expect(m.transport.partis).toHaveLength(2);
    await toutConfirmer(a); await m.file().vider(); expect(m.transport.partis).toHaveLength(4);
    const [d] = await a.demandes();
    expect(await a.peutEscalader(d!)).toBe(false);
    m.temps.t += DELAI;
    expect(await service.preparerRelances()).toBe(0);
    expect(await a.peutEscalader(d!)).toBe(true);
    expect(await a.preparerSuite(d!.id, 'dernier_avis')).toBe(true);
  });
});

describe('brouillon sans lettre', () => {
  it('sans messagerie puis avec : la demande se prépare ; une lettre refusée aussi', async () => {
    const m = await monde(); const a = await m.personne('a');
    const identite = m.transport.identite.bind(m.transport);
    m.transport.identite = async () => null as never;
    await expect(a.preparerDemandes([S(0)])).rejects.toThrow();
    m.transport.identite = identite;
    expect(await a.preparerDemandes([S(0)])).toBe(1);
    expect(await a.preparerDemandes([S(0)])).toBe(0);
    await toutConfirmer(a);
    m.transport.verdict = { etat: 'refusee', erreur: 'non' };
    await m.file().vider();
    expect(await a.preparerDemandes([S(0)])).toBe(1);
    expect(await a.demandes()).toHaveLength(1);
  });
});
