import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Base } from './base/ouvrir.js';
import type { Outils } from './coeur/espace.js';
import { File, Repere } from './coeur/file.js';
import type { Catalogue, Redacteur, Transport } from './coeur/types.js';
import type { Config } from './config.js';
import { horloge as horlogeSysteme, type Horloge } from './horloge.js';
import { creerIdentite } from './identite/identite.js';
import { PRESENCE } from './identite/jetons.js';
import { creerInterne } from './interne.js';
import { creerPlanificateur, type Relever } from './taches.js';
import { creerWeb } from './web/app.js';
import type { SourceFuites } from './suivi/fuites.js';
import type { Moteur } from './suivi/moteur.js';
import type { Fiches, Messagerie } from './web/types.js';

export interface Pieces {
  config: Config;
  base: Base;
  catalogue: Catalogue;
  rediger: Redacteur;
  transport: Transport;
  messagerie: Messagerie;
  fiche: Fiches;
  relever: Relever;
  fuites: SourceFuites;
  /** Le moteur de « Mes adresses » ; sans lui, on ne fait que noter les adresses. */
  moteur?: Moteur | undefined;
  mcp?: ((outils: Outils, fuites: SourceFuites, souci: (e: unknown) => void) => (requete: Request) => Response | Promise<Response>) | undefined;
  horloge?: Horloge | undefined;
  journaliser?: ((message: string) => void) | undefined;
}

/**
 * Assemble tout. La base doit être migrée. La file reprend ici, avant que quoi que ce soit puisse partir :
 * le planificateur ne démarre qu'ensuite, par `planificateur.demarrer()`.
 */
export async function creerApplication(p: Pieces) {
  const horloge = p.horloge ?? horlogeSysteme;
  const journaliser = p.journaliser ?? ((message: string) => console.log(message));
  const { config, base } = p;
  const erreurs = new Map<string, number>();
  const souci = (origine: string, e: unknown) => {
    erreurs.set(origine, (erreurs.get(origine) ?? 0) + 1);
    // Ni message ni pile : ils peuvent citer une adresse ou le texte d'une lettre.
    journaliser(`erreur (${origine}) : ${e instanceof Error ? e.name : 'inconnue'} ${(e as NodeJS.ErrnoException | null)?.code ?? ''}`);
  };

  const outils: Outils = { base, catalogue: p.catalogue, rediger: p.rediger, transport: p.transport, horloge, mandat: config.TRANSPORT === 'expediteur_unique' ? config.MANDATAIRE : undefined, plafond: config.PLAFOND };
  mkdirSync(config.DONNEES, { recursive: true });
  const file = new File({ base, transport: p.transport, horloge, repere: new Repere(join(config.DONNEES, 'repere')), plafond: config.PLAFOND, plafondGlobal: config.PLAFOND_GLOBAL, presence: config.OIDC_EMETTEUR ? PRESENCE : undefined, souci: (e) => souci('envoi', e) });
  if (await file.reprendre()) journaliser('La base est plus ancienne que le dernier envoi : tous les envois attendent une relecture.');

  const identite = await creerIdentite({ base, config, horloge, journaliser });
  await identite.amorcer();
  const app = creerWeb({ config, base, outils, identite, messagerie: p.messagerie, fiche: p.fiche, fuites: p.fuites, moteur: p.moteur }, { journaliser, mcp: p.mcp?.(outils, p.fuites, (e) => souci('mcp', e)) });
  const planificateur = creerPlanificateur({ base, outils, file, relever: p.relever, actif: config.PLANIFICATEUR, souci });
  return { app, interne: creerInterne(base, planificateur, erreurs), file, identite, outils, planificateur, arreter: () => planificateur.arreter() };
}
