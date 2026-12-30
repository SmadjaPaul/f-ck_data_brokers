import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import tls from 'node:tls';
import { serve, type ServerType } from '@hono/node-server';
import { creerApplication } from './application.js';
import { assembler } from './assemblage.js';
import { migrer, ouvrir } from './base/ouvrir.js';
import { ConfigInvalide, lireConfig } from './config.js';

async function demarrer(): Promise<void> {
  const config = lireConfig();
  // Une autorité privée vaut aussi pour l'annuaire.
  if (config.CA_PRIVEE) tls.setDefaultCACertificates?.([...tls.getCACertificates('default'), config.CA_PRIVEE]);
  if (config.DATABASE_URL.startsWith('sqlite:')) mkdirSync(dirname(config.DATABASE_URL.slice('sqlite:'.length).replace(/^\/\/(?=\/)/, '')), { recursive: true });
  const base = ouvrir(config.DATABASE_URL, config.CA_PRIVEE);
  await migrer(base);
  const application = await creerApplication({ config, base, ...assembler() });

  const serveurs: ServerType[] = [
    serve({ fetch: application.app.fetch, port: config.PORT, hostname: config.HOTE }),
    serve({ fetch: application.interne.fetch, port: config.PORT_INTERNE, hostname: config.HOTE }),
  ];
  application.planificateur.demarrer();
  console.log(`Prêt sur le port ${config.PORT}.`);

  let arret = false;
  const arreter = async () => {
    if (arret) return;
    arret = true;
    const fermes = serveurs.map((s) => new Promise<void>((fini) => { s.close(() => fini()); }));
    await application.arreter();
    await Promise.all(fermes);
    await base.destroy();
    process.exit(0);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void arreter());
}

demarrer().catch((e: unknown) => {
  console.error(e instanceof ConfigInvalide ? `Réglages invalides :\n${e.message}` : e);
  process.exit(1);
});
