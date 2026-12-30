/** brouillon → envoyee → recue → close, ou « a_agir » quand la société bloque. */
export type EtatDemande = 'brouillon' | 'envoyee' | 'recue' | 'a_agir' | 'close';
export type Issue = 'effacee' | 'rien' | 'opposee' | 'abandon';

export const GENRES_LETTRE = ['demande', 'relance', 'reponse', 'preuves', 'dernier_avis'] as const;
export type GenreLettre = (typeof GENRES_LETTRE)[number];

/**
 * a_confirmer → confirmee → en_cours → partie.
 * « ecartee » : la personne n'en veut pas, la tâche quotidienne ne la refait pas. « annulee » : le service l'a retirée.
 * « a_verifier » : le serveur s'est tu en plein envoi. Personne ne renvoie seul une telle lettre.
 */
export type EtatLettre = 'a_confirmer' | 'confirmee' | 'en_cours' | 'partie' | 'a_verifier' | 'refusee' | 'annulee' | 'ecartee';

export const GENRES_REPONSE = ['effacee', 'rien', 'opposee', 'recue', 'piece_identite', 'formulaire', 'lien', 'details', 'refus', 'rebond', 'autre'] as const;
export type GenreReponse = (typeof GENRES_REPONSE)[number];
/** Ce à quoi une lettre toute faite sait répondre. */
export type Motif = Extract<GenreReponse, 'piece_identite' | 'formulaire' | 'details' | 'refus'>;

export interface Profil {
  nom: string;
  courriels: string[];
  ville?: string | undefined;
  codePostal?: string | undefined;
  /** Code ISO à deux lettres. */
  pays: string;
}

export interface Courtier {
  id: string;
  nom: string;
  site: string;
  domaines: string[];
  courriel?: string | undefined;
  formulaire?: string | undefined;
  /** Codes ISO des pays dont une source montre que la société traite les données. */
  pays: string[];
  langue: 'fr' | 'en';
  genre: string;
  source: string;
  verifie: string;
}

export interface Texte { objet: string; corps: string }
export interface Contexte {
  profil: Profil;
  courtier: Courtier;
  ref: string;
  maintenant: number;
  /** Quand la première lettre est partie, et son objet. */
  envoyee?: number | undefined;
  objetInitial?: string | undefined;
  motif?: Motif | undefined;
  issue?: Issue | null | undefined;
  /** L'adresse d'envoi est celle du service : le nom de qui écrit au nom de la personne. */
  mandat?: string | undefined;
}
export type Redacteur = (genre: GenreLettre, contexte: Contexte) => Texte;

export interface Catalogue {
  trouver(id: string): Courtier | undefined;
  /** Les sociétés à qui écrire pour une personne de ce pays : celles dont une source le justifie. */
  pour(pays: string): Courtier[];
}

export interface Envoi {
  expediteur: string;
  reponseA: string;
  destinataire: string;
  objet: string;
  corps: string;
  messageId: string;
  enReponseA?: string | undefined;
}
/**
 * partie : le serveur a accepté. refusee : il a refusé pour de bon. plus_tard : rien n'est parti, on peut réessayer.
 * incertain : le doute existe. Dans le doute, toujours « incertain ».
 */
export type Verdict = { etat: 'partie' } | { etat: 'refusee' | 'plus_tard' | 'incertain'; erreur: string };
export interface Transport {
  /** L'adresse d'où part la lettre et celle où revient la réponse. null : messagerie pas encore reliée. */
  identite(compteId: string, ref: string): Promise<{ expediteur: string; reponseA: string } | null>;
  envoyer(compteId: string, envoi: Envoi): Promise<Verdict>;
  /** Vrai quand les réponses de cette personne ne se lisent plus depuis plus d'un jour. */
  sourde?(compteId: string, maintenant: number): Promise<boolean>;
}

export interface CourrierRecu {
  messageId: string;
  de: string;
  objet: string;
  texte: string;
  /** In-Reply-To et References. */
  references: string[];
  /** Destinataires, pour reconnaître une sous-adresse. */
  a: string[];
  recu: number;
  automatique: boolean;
}
