import type { EtatDemande, GenreReponse, Issue, Motif } from './types.js';

export interface Suite {
  etat: EtatDemande;
  issue?: Issue;
  /** Une lettre toute faite existe pour répondre. Elle sera préparée, jamais envoyée sans accord. */
  repondre?: Motif;
}

/** Ce qu'une réponse change à une demande. Une demande close le reste : un second message ne la rouvre pas. */
export function suite(etat: EtatDemande, genre: GenreReponse): Suite {
  if (etat === 'close') return { etat };
  switch (genre) {
    case 'effacee': case 'rien': case 'opposee': return { etat: 'close', issue: genre };
    case 'recue': return { etat: etat === 'a_agir' ? 'a_agir' : 'recue' };
    case 'piece_identite': case 'formulaire': case 'details': case 'refus': return { etat: 'a_agir', repondre: genre };
    case 'lien': case 'rebond': return { etat: 'a_agir' };
    case 'autre': return { etat };
  }
}
