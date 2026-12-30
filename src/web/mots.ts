import type { Demande, Lettre } from '../base/schema.js';
import type { GenreLettre, GenreReponse, Issue } from '../coeur/types.js';

export const GENRE_LETTRE: Record<GenreLettre, string> = { demande: 'Demande', relance: 'Relance', reponse: 'Réponse', preuves: 'Demande de preuves', dernier_avis: 'Dernier avis' };
export const GENRE_REPONSE: Record<GenreReponse, string> = {
  effacee: 'Elle a effacé mes données', rien: 'Elle n’a rien sur moi', opposee: 'Elle a noté mon opposition', recue: 'Elle a seulement accusé réception',
  piece_identite: 'Elle demande une pièce d’identité', formulaire: 'Elle renvoie vers un formulaire', lien: 'Elle demande de cliquer un lien',
  details: 'Elle demande des précisions', refus: 'Elle refuse', rebond: 'Mon message n’est pas arrivé', autre: 'Autre chose',
};
const ISSUE: Record<Issue, string> = { effacee: 'Attrapé', rien: 'Rien chez eux', opposee: 'Opposition notée', abandon: 'Laissé filer' };

export interface Etat { mot: string; ton: '' | 'p-bien' | 'p-ambre'; phrase: string; pas: 0 | 1 | 2 }

/** Où en est un fantôme, dit simplement. */
export function etatDemande(d: Demande, lettres: readonly Lettre[]): Etat {
  const a = (etat: Lettre['etat']) => lettres.some((l) => l.demande_id === d.id && l.etat === etat);
  switch (d.etat) {
    case 'brouillon':
      if (a('a_verifier')) return { mot: 'À vérifier', ton: 'p-ambre', phrase: 'La lettre est peut-être partie. À vous de vérifier.', pas: 0 };
      if (a('a_confirmer')) return { mot: 'À confirmer', ton: 'p-ambre', phrase: 'La lettre attend votre accord.', pas: 0 };
      if (a('confirmee') || a('en_cours')) return { mot: 'Prête à partir', ton: '', phrase: 'La lettre part bientôt.', pas: 0 };
      if (a('refusee')) return { mot: 'Refusée', ton: 'p-ambre', phrase: 'Le serveur a refusé la lettre.', pas: 0 };
      return { mot: 'Repéré', ton: '', phrase: 'Aucune lettre en attente.', pas: 0 };
    case 'envoyee': return { mot: 'En chasse', ton: '', phrase: 'La lettre est partie. La société a un mois pour répondre.', pas: 1 };
    case 'recue': return { mot: 'En chasse', ton: '', phrase: 'La société a bien reçu la demande.', pas: 1 };
    case 'a_agir': return { mot: 'Coriace', ton: 'p-ambre', phrase: 'La société fait des manières. À vous de jouer.', pas: 1 };
    case 'close': return { mot: ISSUE[d.issue ?? 'abandon'], ton: d.issue === 'abandon' ? '' : 'p-bien', phrase: d.issue === 'abandon' ? 'Vous avez laissé tomber celui-ci.' : 'C’est réglé. Bien joué.', pas: 2 };
  }
}
export const attrape = (d: Demande): boolean => d.etat === 'close' && d.issue !== 'abandon';

const format = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
export const jour = (t: number): string => format.format(t * 1000);
export const pluriel = (n: number, un: string, des: string): string => `${n} ${n > 1 ? des : un}`;
/** Seules les adresses web deviennent des liens. */
export const lienSur = (u: string | undefined): string | undefined => (u && /^https?:\/\//i.test(u) ? u : undefined);

export const PAYS: [string, string][] = [
  ['FR', 'France'], ['BE', 'Belgique'], ['CH', 'Suisse'], ['LU', 'Luxembourg'], ['DE', 'Allemagne'], ['AT', 'Autriche'], ['ES', 'Espagne'], ['IT', 'Italie'],
  ['NL', 'Pays-Bas'], ['PT', 'Portugal'], ['IE', 'Irlande'], ['PL', 'Pologne'], ['SE', 'Suède'], ['DK', 'Danemark'], ['GB', 'Royaume-Uni'], ['CA', 'Canada'], ['US', 'États-Unis'],
];
