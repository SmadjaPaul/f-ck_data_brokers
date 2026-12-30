import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

/** Chaque lancement range ses dossiers et ses bases sous sa propre marque, puis les efface : sinon ils finissent par remplir le disque. */
export default function menage(): () => Promise<void> {
  const marque = `essai_${process.pid}_${Date.now().toString(36)}`;
  const dossier = mkdtempSync(join(tmpdir(), 'essais-'));
  process.env['TMPDIR'] = dossier;
  process.env['MARQUE_ESSAI'] = marque;
  return async () => {
    rmSync(dossier, { recursive: true, force: true });
    const serveur = process.env['TEST_POSTGRES'];
    if (!serveur) return;
    const client = new pg.Client({ connectionString: serveur });
    await client.connect();
    try {
      const { rows } = await client.query<{ datname: string }>('SELECT datname FROM pg_database WHERE starts_with(datname, $1)', [`${marque}_`]);
      for (const { datname } of rows) await client.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
    } finally { await client.end(); }
  };
}
