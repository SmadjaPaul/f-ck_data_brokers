import { describe, expect, it } from 'vitest';
import { Espace } from '../src/coeur/espace.js';
import { DELAI } from '../src/coeur/espace.js';
import { creerPlanificateur, CONSERVATION_RECHERCHES, RYTHMES, type Tache } from '../src/taches.js';
import { JOUR } from '../src/horloge.js';
import { banc, installer } from './banc.js';
import { catalogue, COURTIERS, fausseSource, monde } from './outils.js';

describe('parcours complet', () => {
  it('préparer tout, confirmer, envoyer, recevoir, relancer : chaque envoi confirmé par la personne', async () => {
    // La relève est fausse : elle rend une réponse de la première société contactée.
    let courrier: { references: string[]; de: string } | null = null;
    const b = await banc({}, {
      relever: async (outils) => {
        const { id } = await b.base.selectFrom('comptes').select('id').executeTakeFirstOrThrow();
        if (courrier) await new Espace(outils, id, { genre: 'service' }).recevoir({ messageId: '<r@x.example>', objet: 'Re', texte: 'Bien reçu <b>ici</b>', a: [], recu: 1, automatique: false, ...courrier }, () => 'recue');
      },
    });
    const { n } = await b.entrer({ sub: 'a' });
    await n.faire('/profil', { nom: 'Ana Exemple', courriels: 'ana@example.org', pays: 'FR', ville: '', codePostal: '' });
    await n.faire('/messagerie', { adresse: 'ana@example.org', motDePasse: 'x', preset: 'tls' });
    expect(b.messagerie.boites.values().next().value).toMatchObject({ smtpHote: 'smtp.example.org', imapHote: 'imap.example.org', smtpPort: 465, identifiant: 'ana@example.org' });
    await n.faire('/demandes/preparer-tout');
    const attendues = Math.min(catalogue.pour('FR').length, b.config.PLAFOND);
    const confirmer = async () => {
      const page = await n.lire('/envois');
      const ids = [...page.matchAll(/name="lettre" value="([^"]+)"/g)].map((m) => m[1]!);
      await n.faire('/envois/confirmer', { lettre: ids, ...Object.fromEntries(ids.map((i) => [`e-${i}`, new RegExp(`name="e-${i}" value="([^"]+)"`).exec(page)![1]!])) });
      return ids.length;
    };
    const { planificateur } = b.application;
    await planificateur.passer('envoi');
    expect(b.transport.partis).toHaveLength(0);
    expect(await confirmer()).toBe(COURTIERS.length);
    await planificateur.passer('envoi');
    expect(b.transport.partis).toHaveLength(attendues);

    const premiere = b.transport.partis[0]!;
    courrier = { references: [premiere.messageId], de: premiere.destinataire };
    await planificateur.passer('releve');
    const d = (await b.base.selectFrom('demandes').selectAll().where('etat', '=', 'recue').execute())[0]!;
    const page = await n.lire(`/demandes/${d.id}`);
    expect(page).toContain('Bien reçu &lt;b&gt;ici&lt;/b&gt;');
    expect(await n.lire('/')).toContain(`href="/demandes/${d.id}"`);

    b.temps.t += DELAI;
    await b.entrer({ sub: 'a' }, n);
    await planificateur.passer('relances');
    const avant = b.transport.partis.length;
    await planificateur.passer('envoi');
    // Celles que le plafond retenait partent ; aucune relance sans accord.
    expect(b.transport.partis.slice(avant).filter((e) => e.objet.startsWith('relance'))).toHaveLength(0);
    expect((await b.base.selectFrom('lettres').select('genre').where('etat', '=', 'a_confirmer').execute()).map((l) => l.genre)).toContain('relance');
    expect(await confirmer()).toBeGreaterThan(0);
    await planificateur.passer('envoi');
    expect(b.transport.partis.some((e) => e.objet.startsWith('relance'))).toBe(true);
    await b.fermer();
  });
});

describe('tâches', () => {
  it('l’erreur d’une personne n’arrête pas les autres ; les comptes suspendus sont laissés', async () => {
    const m = await monde();
    for (const id of ['a', 'b', 'c']) await m.personne(id);
    await m.base.updateTable('comptes').set({ etat: 'suspendu' }).where('id', '=', 'c').execute();
    const vus: string[] = []; const soucis: Tache[] = [];
    const p = creerPlanificateur({ base: m.base, outils: m.outils, file: m.file(), actif: false, souci: (t) => soucis.push(t), relever: async (_, souci) => { souci(new Error('boîte')); } });
    // La panne de « a » n'empêche pas les relances de « b ».
    for (const id of ['a', 'b', 'c']) await m.comme(id, { genre: 'personne' }).preparerDemandes([COURTIERS[0]!.id]);
    await m.base.updateTable('lettres').set({ etat: 'partie' }).execute();
    await m.base.updateTable('demandes').set({ etat: 'envoyee', envoyee: m.temps.t }).execute();
    m.temps.t += DELAI;
    const { rediger } = m.outils;
    m.outils.rediger = (genre, c) => { const nom = c.profil.nom.at(-1)!; if (nom === 'a') throw new Error('texte'); vus.push(nom); return rediger(genre, c); };
    for (const tache of Object.keys(RYTHMES) as Tache[]) await p.passer(tache);
    expect(soucis).toEqual(['releve', 'relances']);
    expect(vus).toEqual(['b']);
    // Le journal des recherches se purge à trois ans ; les autres lignes du journal restent.
    const ancien = m.outils.horloge() - CONSERVATION_RECHERCHES - 1;
    for (const [id, action, quand] of [['p1', 'recherche faite', ancien], ['p2', 'recherche faite', m.outils.horloge()], ['p4', 'recherche faite', m.outils.horloge() - 30 * JOUR], ['p3', 'compte déclaré', ancien]] as const) {
      await m.base.insertInto('journal').values({ id, compte_id: 'a', quand, acteur: 'test', action, detail: '' }).execute();
    }
    await p.passer('purge');
    expect((await m.base.selectFrom('journal').select('id').where('id', 'in', ['p1', 'p2', 'p3', 'p4']).orderBy('id').execute()).map((r) => r.id)).toEqual(['p2', 'p3', 'p4']);
    p.demarrer(); // PLANIFICATEUR=0 : rien n'est armé
    await p.arreter();
    await m.base.destroy();
  });
});

describe('démarrage', () => {
  it('une lettre restée en cours passe à vérifier avant tout envoi', async () => {
    const b = await banc();
    const { n } = await b.entrer({ sub: 'a' });
    await installer(n, 'Ana Exemple', [COURTIERS[0]!.id]);
    await b.base.updateTable('lettres').set({ etat: 'en_cours' }).execute();
    const { creerApplication } = await import('../src/application.js');
    const relance = await creerApplication({
      config: b.config, base: b.base, catalogue, transport: b.transport, messagerie: b.messagerie, rediger: () => ({ objet: '', corps: '' }), fiche: () => null, fuites: fausseSource, relever: async () => {}, journaliser: () => {},
    });
    expect((await b.base.selectFrom('lettres').select('etat').execute()).map((l) => l.etat)).toEqual(['a_verifier']);
    await relance.arreter();
    await b.fermer();
  });
});
