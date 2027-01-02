/**
 * Un score de risque par compte en ligne, et un score de protection pour la personne.
 * Il ne lit que ce qu'on sait déjà : fuite publique du service, identifiant partagé, importance du service,
 * et les drapeaux d'un contrôle des mots de passe fait dans le navigateur (exposé, réutilisé, faible).
 * Jamais un mot de passe, jamais une adresse. Une aide au tri, pas un jugement.
 */
import type { Fil } from '../base/schema.js';
import { plat } from './commun.js';

export type Niveau = 'critique' | 'eleve' | 'moyen' | 'faible';
export type Action = 'changer_mot_de_passe' | 'separer_identifiant' | 'surveiller';

export interface RisqueCompte {
  id: string;
  service: string;
  sorte: Fil['sorte'];
  score: number;
  niveau: Niveau;
  /** Ce qui pèse, dans l'ordre : de quoi expliquer le score à la personne. */
  raisons: string[];
  action: Action;
  /** Un agent ne touche jamais un compte « important » : banque, État, santé, travail. La personne le fait elle-même. */
  agentPeutAgir: boolean;
}

/** `score` : 100 = bien protégé. `niveauDeRisque` : le contraire (« faible » = peu de risque), pour ne pas être lu comme « mal protégé ». */
export interface Protection { score: number | null; niveauDeRisque: Niveau | null; comptes: number; critiques: number }

const POIDS = { fuite: 45, partage3: 20, partage2: 10, important: 10, expose: 45, reutilise: 25, faible: 15 } as const;
export const DRAPEAUX_MOTS = ['expose', 'reutilise', 'faible'] as const;
export type DrapeauMots = (typeof DRAPEAUX_MOTS)[number];
const niveauDe = (s: number): Niveau => (s >= 70 ? 'critique' : s >= 40 ? 'eleve' : s >= 20 ? 'moyen' : 'faible');

/** `neutres` : les libellés qui ne disent rien (« à préciser », « alias »). `touches` : les identifiants des comptes dont le service a une fuite publique connue. Un compte coupé n'est pas compté. */
export function risques(fils: readonly Fil[], touches: readonly string[] = [], neutres: readonly string[] = []): { comptes: RisqueCompte[]; protection: Protection } {
  const actifs = fils.filter((f) => f.etat !== 'coupe');
  const partage = (f: Fil) => actifs.filter((x) => plat(x.identifiant) === plat(f.identifiant)).length;
  const comptes = actifs.map((f): RisqueCompte => {
    const raisons: string[] = [];
    let score = 0;
    const fuite = touches.includes(f.id);
    if (fuite) { score += POIDS.fuite; raisons.push('fuite'); }
    const mots = DRAPEAUX_MOTS.filter((d) => f.mots.split(' ').includes(d));
    for (const d of mots) { score += POIDS[d]; raisons.push(`mot_de_passe_${d}`); }
    const n = neutres.includes(f.identifiant) ? 1 : partage(f);
    if (n >= 3) { score += POIDS.partage3; raisons.push('identifiant_partage'); } else if (n === 2) { score += POIDS.partage2; raisons.push('identifiant_partage'); }
    if (f.sorte === 'important') { score += POIDS.important; raisons.push('service_important'); }
    score = Math.min(100, score);
    const action: Action = fuite || mots.length ? 'changer_mot_de_passe' : raisons.includes('identifiant_partage') ? 'separer_identifiant' : 'surveiller';
    return { id: f.id, service: f.service, sorte: f.sorte, score, niveau: niveauDe(score), raisons, action, agentPeutAgir: f.sorte !== 'important' };
  }).sort((a, b) => b.score - a.score || a.service.localeCompare(b.service, 'fr') || a.id.localeCompare(b.id));
  if (comptes.length === 0) return { comptes, protection: { score: null, niveauDeRisque: null, comptes: 0, critiques: 0 } };
  const pire = comptes[0]!.score;
  const moyenne = comptes.reduce((s, c) => s + c.score, 0) / comptes.length;
  const protection = 100 - Math.round(Math.min(100, 0.6 * pire + 0.4 * moyenne));
  return { comptes, protection: { score: protection, niveauDeRisque: niveauDe(100 - protection), comptes: comptes.length, critiques: comptes.filter((c) => c.niveau === 'critique').length } };
}
