import type { Demande, Lettre } from '../base/schema.js';
import { redire, type Textes } from '../langues/index.js';

export interface Etat { mot: string; ton: '' | 'p-bien' | 'p-ambre'; phrase: string; pas: 0 | 1 | 2 }

/** Où en est un fantôme, dit simplement. */
export function etatDemande(d: Demande, lettres: readonly Lettre[], { mots }: Textes): Etat {
  const a = (etat: Lettre['etat']) => lettres.some((l) => l.demande_id === d.id && l.etat === etat);
  const e = mots.etats;
  switch (d.etat) {
    case 'brouillon':
      if (a('a_verifier')) return { ...e.aVerifier, ton: 'p-ambre', pas: 0 };
      if (a('a_confirmer')) return { ...e.aConfirmer, ton: 'p-ambre', pas: 0 };
      if (a('confirmee') || a('en_cours')) return { ...e.prete, ton: '', pas: 0 };
      if (a('refusee')) return { ...e.refusee, ton: 'p-ambre', pas: 0 };
      return { ...e.repere, ton: '', pas: 0 };
    case 'envoyee': return { ...e.envoyee, ton: '', pas: 1 };
    case 'recue': return { ...e.recue, ton: '', pas: 1 };
    case 'a_agir': return { ...e.coriace, ton: 'p-ambre', pas: 1 };
    case 'close': return { mot: mots.issue[d.issue ?? 'abandon'], ton: d.issue === 'abandon' ? '' : 'p-bien', phrase: d.issue === 'abandon' ? e.abandon : e.reglee, pas: 2 };
  }
}
export const attrape = (d: Demande): boolean => d.etat === 'close' && d.issue !== 'abandon';

/** Pourquoi une lettre ne part pas. Le code du serveur, variable, est remis après coup. */
export function direErreur(textes: Textes, erreur: string): string {
  const code = / \(code \d+\)/.exec(erreur)?.[0] ?? '';
  const dit = redire(textes, (t) => t.mots.erreursEnvoi, erreur.replace(code, ''));
  return code ? dit.replace('.', `${code}.`) : dit;
}

/** Seules les adresses web deviennent des liens. */
export const lienSur = (u: string | undefined): string | undefined => (u && /^https?:\/\//i.test(u) ? u : undefined);

export const PAYS = ['FR', 'BE', 'CH', 'LU', 'DE', 'AT', 'ES', 'IT', 'NL', 'PT', 'IE', 'PL', 'SE', 'DK', 'GB', 'CA', 'US'] as const;
