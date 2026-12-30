import { copyFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ouvrir } from '../src/base/ouvrir.js';
import { empreinte } from '../src/coeur/empreinte.js';
import { File, Repere } from '../src/coeur/file.js';
import { restaurer, sauvegarder } from '../src/outils/sauvegarde.js';
import { courtier, monde, toutConfirmer } from './outils.js';

const dossier = () => mkdtempSync(join(tmpdir(), 'copie-'));

describe.skipIf(process.env['TEST_POSTGRES'])('sauvegarde SQLite', () => {
  it('restaurer une copie plus ancienne ne fait rien repartir : le repère reste, la garde joue', async () => {
    const m = await monde(); const a = await m.personne('a');
    const chemin = join(dossier(), 'repere');
    const file = (base = m.base) => new File({ base, transport: m.transport, horloge: () => m.temps.t, repere: new Repere(chemin), plafond: 20, plafondGlobal: 200 });
    expect(await file().reprendre()).toBe(false); // le premier démarrage, avant toute lettre
    await a.preparerDemandes([courtier(0).id]); await toutConfirmer(a);

    const copie = join(dossier(), 'copie.db');
    await sauvegarder(m.url, copie); // à chaud, avant l'envoi
    expect(statSync(copie).mode & 0o077).toBe(0);
    expect(await file().vider()).toBe(1);

    await expect(restaurer(m.url, copie)).rejects.toThrow(/arrêtez/);
    await m.base.destroy();
    const repere = readFileSync(chemin, 'utf8');
    const avant = await restaurer(m.url, copie);
    expect(existsSync(avant!)).toBe(true);
    expect(readFileSync(chemin, 'utf8')).toBe(repere);

    const base = ouvrir(m.url);
    try {
      expect(await file(base).reprendre()).toBe(true);
      expect(await file(base).vider()).toBe(0);
      expect(m.transport.partis).toHaveLength(1);
    } finally { await base.destroy(); }
  });

  // La copie date d'avant le premier envoi : le compteur vaut zéro des deux côtés, les nombres seuls ne disent rien.
  it('rien ne repart sans relecture, quel que soit le repère trouvé à côté de la base restaurée', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([courtier(0).id, courtier(1).id]); await toutConfirmer(a);
    const copie = join(dossier(), 'copie.db');
    await sauvegarder(m.url, copie);
    // Volume rendu tel quel (copie posée à la main), repère perdu, neuf ou en avance ; et la commande sur une machine neuve.
    const cas = [
      ['main', null], ['main', 2], ['commande', null], ['commande', 0], ['commande', 2],
    ] as const;
    for (const [voie, repere] of cas) {
      const d = dossier(); const fichier = join(d, 'service.db');
      if (voie === 'main') copyFileSync(copie, fichier);
      else await restaurer(`sqlite:${fichier}`, copie);
      if (repere !== null) new Repere(join(d, 'repere')).ecrire(repere);
      const base = ouvrir(`sqlite:${fichier}`);
      try {
        const file = new File({ base, transport: m.transport, horloge: () => m.temps.t, repere: new Repere(join(d, 'repere')), plafond: 20, plafondGlobal: 200 });
        await file.reprendre();
        expect(await file.vider(), `${voie} ${repere}`).toBe(0);
      } finally { await base.destroy(); }
    }
    expect(m.transport.partis).toHaveLength(0);
  });

  it('une lettre retrouvée dans les envois est notée partie, et n’est jamais préparée de nouveau', async () => {
    const m = await monde(); const a = await m.personne('a');
    const societes = [courtier(0).id, courtier(1).id];
    await a.preparerDemandes(societes);
    const [confirmee, aConfirmer] = await a.lettres();
    await a.confirmer([{ lettre: confirmee!.id, empreinte: empreinte(confirmee!) }]);
    await expect(a.dejaPartie(confirmee!.id)).rejects.toThrow(); // hors d'une relecture, seul le service dit « partie »
    await m.base.insertInto('reglages').values({ compte_id: 'a', cle: 'revue', valeur: 'true' }).execute();
    for (const l of [confirmee!, aConfirmer!]) await a.dejaPartie(l.id);
    await a.finirRevue();
    expect((await a.lettres()).map((l) => l.etat)).toEqual(['partie', 'partie']);
    expect((await a.demandes()).map((d) => [d.etat, d.envoyee])).toEqual(societes.map(() => ['envoyee', m.temps.t]));
    expect(await a.preparerDemandes(societes)).toBe(0);
    expect(await m.file().vider()).toBe(0);
  });

  it('refuse d’écraser une sauvegarde, ou de restaurer n’importe quoi', async () => {
    const m = await monde();
    const copie = join(dossier(), 'copie.db');
    await sauvegarder(m.url, copie);
    await expect(sauvegarder(m.url, copie)).rejects.toThrow();
    await m.base.destroy();
    const faux = join(dossier(), 'faux.db');
    writeFileSync(faux, 'pas une base');
    for (const mauvais of [faux, join(dossier(), 'absent.db')]) await expect(restaurer(m.url, mauvais)).rejects.toThrow();
    const base = ouvrir(m.url);
    try { await base.selectFrom('comptes').selectAll().execute(); } finally { await base.destroy(); }
  });

  it('PostgreSQL : renvoie vers ses outils', async () => {
    await expect(sauvegarder('postgres://localhost/x', join(dossier(), 'x'))).rejects.toThrow(/pg_dump/);
  });
});
