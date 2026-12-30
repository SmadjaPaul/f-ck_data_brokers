import { describe, expect, it } from 'vitest';
import type { Espace } from '../src/coeur/espace.js';
import { DELAI } from '../src/coeur/espace.js';
import { creerPlanificateur, RYTHMES, type Tache } from '../src/taches.js';
import { banc, installer } from './banc.js';
import { catalogue, COURTIERS, monde } from './outils.js';

describe('parcours complet', () => {
  it('préparer tout, confirmer, envoyer, recevoir, relancer : chaque envoi confirmé par la personne', async () => {
    // La relève est fausse : elle rend une réponse de la première société contactée.
    let courrier: { references: string[]; de: string } | null = null;
    const b = await banc({}, {
      relever: async (_: string, espace: Espace) => {
        if (courrier) await espace.recevoir({ messageId: '<r@x.example>', objet: 'Re', texte: 'Bien reçu <b>ici</b>', a: [], recu: 1, automatique: false, ...courrier }, () => 'recue');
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
    const p = creerPlanificateur({ base: m.base, outils: m.outils, file: m.file(), actif: false, souci: (t) => soucis.push(t), relever: async (id) => { vus.push(id); if (id === 'a') throw new Error('boîte'); } });
    for (const tache of Object.keys(RYTHMES) as Tache[]) await p.passer(tache);
    expect(vus).toEqual(['a', 'b']);
    expect(soucis).toEqual(['releve']);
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
      config: b.config, base: b.base, catalogue, transport: b.transport, messagerie: b.messagerie, rediger: () => ({ objet: '', corps: '' }), fiche: () => null, relever: async () => {}, journaliser: () => {},
    });
    expect((await b.base.selectFrom('lettres').select('etat').execute()).map((l) => l.etat)).toEqual(['a_verifier']);
    await relance.arreter();
    await b.fermer();
  });
});
