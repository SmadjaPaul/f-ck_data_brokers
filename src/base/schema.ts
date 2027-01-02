import type { Generated, Selectable } from 'kysely';
import type { EtatDemande, EtatLettre, GenreLettre, GenreReponse, Issue } from '../coeur/types.js';

export interface TableComptes {
  id: string;
  nom: string;
  courriel: string;
  role: 'personne' | 'admin';
  etat: Generated<'actif' | 'suspendu'>;
  cree: number;
  vu: number;
  /** Incrémenté pour verrouiller la ligne : même effet sur SQLite et PostgreSQL. */
  verrou: Generated<number>;
}
export interface TableReglages { compte_id: string; cle: string; valeur: string }
/** Lue par le seul module `transport`. */
export interface TableSecrets { compte_id: string; nom: string; chiffre: string }
export interface TableDemandes {
  id: string;
  compte_id: string;
  courtier: string;
  ref: string;
  etat: EtatDemande;
  issue: Issue | null;
  cree: number;
  envoyee: number | null;
  cloturee: number | null;
}
export interface TableLettres {
  id: string;
  compte_id: string;
  demande_id: string;
  genre: GenreLettre;
  expediteur: string;
  reponse_a: string;
  destinataire: string;
  objet: string;
  corps: string;
  message_id: string;
  en_reponse_a: string | null;
  etat: EtatLettre;
  empreinte_confirmee: string | null;
  cree: number;
  confirmee: number | null;
  pas_avant: Generated<number>;
  debut: number | null;
  fin: number | null;
  erreur: Generated<string>;
}
export interface TableReponses {
  id: string;
  compte_id: string;
  demande_id: string | null;
  message_id: string;
  de: string;
  objet: string;
  texte: string;
  genre: GenreReponse;
  recu: number;
  lue: Generated<number>;
}
export interface TableJournal { id: string; compte_id: string; quand: number; acteur: string; action: string; detail: string }
export interface TableNotes { id: string; compte_id: string; courtier: string; texte: string; auteur: string; cree: number }
export interface TableTraces {
  id: string;
  compte_id: string;
  source: string;
  titre: string;
  lien: string;
  detail: string;
  gravite: number;
  /** La personne trie : elle seule sait si c'est bien elle. */
  tri: Generated<'' | 'moi' | 'homonyme'>;
  /** Vide, ou en JSON : le choix conseillé par un agent, son motif et son nom. */
  avis: Generated<string>;
  decision: Generated<'' | 'garder' | 'effacer' | 'demander' | 'fait'>;
  cree: number;
}
export type SorteIdentifiant = 'courriel' | 'pseudo' | 'domaine' | 'telephone';
export interface TableIdentifiants { compte_id: string; id: string; sorte: SorteIdentifiant; valeur: string; libelle: string; cree: number; vu: number | null }
export interface TableGestes { compte_id: string; geste: string; fait: number }
/** « important » : banque, État, santé, travail. */
export type SorteFil = 'important' | 'achats' | 'libre';
export interface TableFils {
  id: string;
  compte_id: string;
  service: string;
  identifiant: string;
  /** Les domaines du service, séparés par des espaces. */
  sites: Generated<string>;
  sorte: Generated<SorteFil>;
  etat: Generated<'relie' | 'pret' | 'coupe'>;
  /** Ce qu'un contrôle des mots de passe a trouvé, séparé par des espaces : expose, reutilise, faible. Jamais un mot de passe. */
  mots: Generated<string>;
  mots_le: number | null;
  cree: number;
}
export interface TableJetons {
  id: string;
  compte_id: string;
  nom: string;
  empreinte: string;
  niveau: 'lire' | 'preparer';
  cree: number;
  expire: number;
  vu: number | null;
}
export interface TableInvitations { id: string; empreinte: string; nom: string; role: 'personne' | 'admin'; cree: number; expire: number; prise: number | null; compte_id: Generated<string | null> }
export interface TableGlobaux { cle: string; valeur: string }
/** Un courrier de la boîte commune que personne ne peut réclamer : une empreinte, aucun contenu. */
export interface TableNonRattaches { id: string; recu: number }

/** Tout ce qui appartient à une personne porte `compte_id`. */
export interface Tables {
  comptes: TableComptes;
  reglages: TableReglages;
  secrets: TableSecrets;
  demandes: TableDemandes;
  lettres: TableLettres;
  reponses: TableReponses;
  journal: TableJournal;
  notes: TableNotes;
  traces: TableTraces;
  identifiants: TableIdentifiants;
  gestes: TableGestes;
  fils: TableFils;
  jetons: TableJetons;
  invitations: TableInvitations;
  globaux: TableGlobaux;
  non_rattaches: TableNonRattaches;
}
export type Compte = Selectable<TableComptes>;
export type Demande = Selectable<TableDemandes>;
export type Lettre = Selectable<TableLettres>;
export type Reponse = Selectable<TableReponses>;
export type Trace = Selectable<TableTraces>;
export type Fil = Selectable<TableFils>;
export type Identifiant = Selectable<TableIdentifiants>;
