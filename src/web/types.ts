import type { Base } from '../base/ouvrir.js';
import type { Compte } from '../base/schema.js';
import type { Espace, Outils } from '../coeur/espace.js';
import type { Config } from '../config.js';
import type { Identite } from '../identite/identite.js';
import type { Siege } from '../lettres/index.js';
import type { SourceFuites } from '../suivi/fuites.js';
import type { Moteur } from '../suivi/moteur.js';
import type { Suivi } from '../suivi/suivi.js';
import type { Child } from 'hono/jsx';
import type { Langue, Textes } from '../langues/index.js';

export interface ValeursMessagerie {
  adresse: string;
  /** Souvent l'adresse elle-même. */
  identifiant: string;
  motDePasse: string;
  smtpHote: string;
  smtpPort: number;
  imapHote: string;
  imapPort: number;
}
/** Ce que le web attend du module qui garde la boîte de chacun. */
export interface Messagerie {
  /** Essaie puis enregistre. Lève un `Souci` à montrer tel quel si la boîte refuse. */
  relier(compteId: string, valeurs: ValeursMessagerie): Promise<void>;
  delier(compteId: string): Promise<void>;
  etat(compteId: string): Promise<{ reliee: boolean; adresse?: string | undefined; probleme?: string | undefined }>;
}
/** Comment s'y prendre avec une société. */
export interface Fiche { demarche: string[]; obstacles: string[]; remarque?: string | undefined; sources: string[]; siege?: Siege | undefined }
export type Fiches = (courtier: string, langue?: Langue) => Fiche | null;

export interface Dependances {
  config: Config;
  base: Base;
  outils: Outils;
  identite: Identite;
  messagerie: Messagerie;
  fiche: Fiches;
  fuites: SourceFuites;
  moteur?: Moteur | undefined;
}

/** Ce qu'on dit à la personne après un geste, une seule fois. */
export interface Flash { texte: string; secret?: { titre: string; valeur: string } | undefined }

export interface Visite {
  d: Dependances;
  langue: Langue;
  /** Les textes dans la langue de la personne. */
  t: Textes;
  compte: Compte;
  espace: Espace;
  suivi: Suivi;
  param(nom: string): string;
  champ(nom: string): string;
  champs(nom: string): string[];
  dire(texte: string, secret?: Flash['secret']): void;
  /** Les cookies à poser avec la réponse. */
  cookies(valeurs: string[]): void;
  entetes: Headers;
}

export type Onglet = 'maison' | 'fantomes' | 'courrier' | 'plus';
export interface Vue { titre: string; onglet: Onglet; corps: Child; script?: 'mots' }
export type Qui = 'personne' | 'admin';
interface Route { chemin: string; qui: Qui; si?: (d: Dependances) => boolean }
export interface Page extends Route { rendre(v: Visite): Promise<Vue> }
/** `faire` rend le chemin où aller ensuite : toujours une redirection après un POST. */
export interface Action extends Route { faire(v: Visite): Promise<string> }
