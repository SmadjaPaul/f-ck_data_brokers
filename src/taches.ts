import type { Base } from './base/ouvrir.js';
import { Espace, type Outils } from './coeur/espace.js';
import type { File } from './coeur/file.js';

/** Lit la boîte d'une personne et range ce qui concerne ses demandes par `espace.recevoir`. */
export type Relever = (compteId: string, espace: Espace) => Promise<unknown>;

export interface OutilsTaches { base: Base; outils: Outils; file: File; relever: Relever; actif: boolean; souci: (tache: Tache, e: unknown) => void }
export type Tache = 'envoi' | 'releve' | 'relances';
export const RYTHMES: Record<Tache, number> = { envoi: 60, releve: 15 * 60, relances: 86_400 };

/** Une boucle par tâche, jamais deux passes en même temps. L'erreur d'une personne n'arrête pas les autres. */
export function creerPlanificateur(o: OutilsTaches) {
  const minuteries = new Map<Tache, NodeJS.Timeout>();
  const enCours = new Set<Promise<void>>();
  const derniere = new Map<Tache, number>();
  let arrete = false;

  async function pourChacun(tache: Tache, faire: (espace: Espace, compteId: string) => Promise<unknown>): Promise<void> {
    const comptes = await o.base.selectFrom('comptes').select('id').where('etat', '=', 'actif').orderBy('id').execute();
    for (const { id } of comptes) {
      if (arrete) return;
      try { await faire(new Espace(o.outils, id, { genre: 'service' }), id); } catch (e) { o.souci(tache, e); }
    }
  }
  const passes: Record<Tache, () => Promise<unknown>> = {
    envoi: () => o.file.vider(),
    releve: () => pourChacun('releve', (espace, id) => o.relever(id, espace)),
    relances: () => pourChacun('relances', (espace) => espace.preparerRelances()),
  };

  async function passer(tache: Tache): Promise<void> {
    try {
      await passes[tache]();
      derniere.set(tache, o.outils.horloge());
    } catch (e) { o.souci(tache, e); }
  }
  function planifier(tache: Tache, dans: number): void {
    if (arrete) return;
    minuteries.set(tache, setTimeout(() => {
      const passe = passer(tache).finally(() => { enCours.delete(passe); planifier(tache, RYTHMES[tache]); });
      enCours.add(passe);
    }, dans * 1000));
  }

  return {
    passer,
    derniere,
    demarrer(): void {
      if (!o.actif) return;
      for (const [i, tache] of (Object.keys(RYTHMES) as Tache[]).entries()) planifier(tache, 5 + i * 5);
    },
    /** Attend la fin de la lettre en cours : on ne coupe pas un envoi au milieu. */
    async arreter(): Promise<void> {
      arrete = true;
      for (const m of minuteries.values()) clearTimeout(m);
      await Promise.all(enCours);
    },
  };
}
export type Planificateur = ReturnType<typeof creerPlanificateur>;
