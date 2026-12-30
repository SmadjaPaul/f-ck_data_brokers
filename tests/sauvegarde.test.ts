import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ouvrir } from '../src/base/ouvrir.js';
import { File, Repere } from '../src/coeur/file.js';
import { restaurer, sauvegarder } from '../src/outils/sauvegarde.js';
import { courtier, monde, toutConfirmer } from './outils.js';

const dossier = () => mkdtempSync(join(tmpdir(), 'copie-'));

describe.skipIf(process.env['TEST_POSTGRES'])('sauvegarde SQLite', () => {
  it('restaurer une copie plus ancienne ne fait rien repartir : le repère reste, la garde joue', async () => {
    const m = await monde(); const a = await m.personne('a');
    await a.preparerDemandes([courtier(0).id]); await toutConfirmer(a);
    const chemin = join(dossier(), 'repere');
    const file = (base = m.base) => new File({ base, transport: m.transport, horloge: () => m.temps.t, repere: new Repere(chemin), plafond: 20, plafondGlobal: 200 });
    expect(await file().reprendre()).toBe(false);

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
