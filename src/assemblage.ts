import { readFileSync } from 'node:fs';
import type { Pieces } from './application.js';
import type { Base } from './base/ouvrir.js';
import type { Config } from './config.js';
import { catalogue, fiche } from './courtiers/catalogue.js';
import { horloge as horlogeSysteme, type Horloge } from './horloge.js';
import { PRESENCE, verifier, verifierPasserelle } from './identite/jetons.js';
import { Espace } from './coeur/espace.js';
import { jourDit, LANGUES, type Langue } from './langues/index.js';
import { rediger } from './lettres/index.js';
import { creerMcp } from './mcp/index.js';
import { CatalogueHibp, chercherCatalogue } from './suivi/fuites.js';
import { moteurHttp } from './suivi/moteur.js';
import { Suivi } from './suivi/suivi.js';
import { creerTransport, type OutilsTransport } from './transport/index.js';
import { relever } from './transport/releve.js';
import type { Fiche } from './web/types.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

/** Relie les modules réels. Les tests en remplacent un ou plusieurs. */
export function assembler({ config, base, horloge = horlogeSysteme, essai }: { config: Config; base: Base; horloge?: Horloge; essai?: OutilsTransport['essai'] }): Pieces {
  const transport = creerTransport({ base, config, ...(essai ? { essai } : {}) });
  return {
    config, base, horloge, catalogue, rediger, transport,
    messagerie: {
      relier: (id, v) => transport.relier(id, {
        expediteur: v.adresse,
        smtp: { hote: v.smtpHote, port: v.smtpPort, utilisateur: v.identifiant, motDePasse: v.motDePasse },
        imap: { hote: v.imapHote, port: v.imapPort, utilisateur: v.identifiant, motDePasse: v.motDePasse },
      }),
      delier: transport.delier,
      etat: async (id) => {
        const e = await transport.etat(id);
        return { reliee: e.reliee, adresse: e.expediteur };
      },
    },
    fiche: ficheWeb,
    fuites: new CatalogueHibp(() => chercherCatalogue(), horloge),
    moteur: config.SONDE_URL ? moteurHttp(config.SONDE_URL, config.SONDE_CLE, 'OpenOSINT') : undefined,
    relever: async (outils, souci) => { await relever({ outils, transport, souci }); },
    mcp: (outils, fuites, souci) => creerMcp({
      espacePour: (id, acteur) => new Espace(outils, id, acteur),
      suiviPour: (id, acteur) => new Suivi(base, id, acteur, horloge, config.SONDES_PAR_JOUR),
      verifierJeton: async (secret) => {
        const presence = config.OIDC_EMETTEUR ? PRESENCE : undefined;
        return await verifier(base, horloge, secret, presence) ?? (config.PASSERELLE_GRAINE ? verifierPasserelle(base, horloge, secret, config.PASSERELLE_GRAINE, presence) : null);
      },
      moteur: config.SONDE_URL ? moteurHttp(config.SONDE_URL, config.SONDE_CLE, 'OpenOSINT') : undefined,
      fuites, url: config.URL_PUBLIQUE, version, horloge, signaler: souci,
    }),
  };
}

function ficheWeb(id: string, langue: Langue = 'fr'): Fiche | null {
  const t = LANGUES[langue].fantomes;
  const f = fiche(id);
  return f && {
    demarche: f.demarche,
    obstacles: [
      ...f.obstacles.map((o) => t.obstacles[o.cle as keyof typeof t.obstacles]).map((o) => t.obstacle(o.nom, o.parade, o.loi ?? '')),
      ...f.sanctions.map((s) => t.sanction(s.autorite, jourDit(LANGUES[langue], s.date), s.motif)),
    ],
    remarque: f.remarque || undefined,
    sources: [...f.sources.map((s) => s.url), ...f.sanctions.map((s) => s.source)],
    siege: f.adressePostale,
  };
}
