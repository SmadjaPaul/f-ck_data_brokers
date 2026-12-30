/** Protéger la maison : une liste fermée de petits gestes. Seule la personne les coche. */
import { z } from 'zod';
import { Souci } from '../erreurs.js';
import { fr } from '../langues/fr/index.js';
import { Porte } from './commun.js';
import donnees from './donnees/gestes.json' with { type: 'json' };

const { niveaux, rangs, guideAlias: GUIDE } = fr.suivi.bouclier;
export const NIVEAUX = ([1, 2, 3] as const).map((numero) => ({ numero, nom: niveaux[numero] }));
/** Du premier geste au dernier : le titre gagné suit la part accomplie. */
export const RANGS = [rangs.hantee, rangs.apprenti, rangs.chasseur, rangs.maitre, rangs.sans] as const;

const Https = z.url({ protocol: /^https$/ });
export const Geste = z.strictObject({
  cle: z.string().regex(/^[a-z0-9-]+$/),
  niveau: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  titre: z.string().min(1),
  pourquoi: z.string().min(1),
  etapes: z.array(z.string().min(1)).min(1).max(5),
  duree: z.string().min(1),
  attention: z.string().optional(),
  /** Le geste renvoie au guide des alias de l'installation, s'il y en a un. */
  guide_alias: z.boolean().optional(),
  liens: z.array(z.strictObject({ nom: z.string().min(1), url: Https })),
  source: z.string().min(1),
  verifie_le: z.iso.date(),
});
export type Geste = z.infer<typeof Geste>;
// Dans l'ordre où on les propose.
export const GESTES: readonly Geste[] = z.array(Geste).parse(donnees).sort((a, b) => a.niveau - b.niveau);

export type GesteVu = Geste & { fait: number | null };

export class Gestes extends Porte {
  private async vus(guideAlias?: string): Promise<GesteVu[]> {
    const faits = new Map((await this.base.selectFrom('gestes').select(['geste', 'fait']).where('compte_id', '=', this.compteId).execute()).map((g) => [g.geste, g.fait]));
    return GESTES.map((g) => ({
      ...g,
      liens: g.guide_alias && guideAlias ? [{ nom: GUIDE, url: guideAlias }, ...g.liens] : g.liens,
      fait: faits.get(g.cle) ?? null,
    }));
  }
  async tableau(guideAlias?: string): Promise<{ numero: number; nom: string; faits: number; gestes: GesteVu[] }[]> {
    const vus = await this.vus(guideAlias);
    return NIVEAUX.map((n) => {
      const siens = vus.filter((g) => g.niveau === n.numero);
      return { ...n, faits: siens.filter((g) => g.fait !== null).length, gestes: siens };
    });
  }
  private async changer(cle: string, fait: boolean): Promise<void> {
    this.personne();
    if (!GESTES.some((g) => g.cle === cle)) throw new Souci('gesteInconnu', 404);
    if (fait) {
      await this.base.insertInto('gestes').values({ compte_id: this.compteId, geste: cle, fait: this.horloge() }).onConflict((c) => c.columns(['compte_id', 'geste']).doNothing()).execute();
    } else {
      await this.base.deleteFrom('gestes').where('compte_id', '=', this.compteId).where('geste', '=', cle).execute();
    }
    await this.noter(fait ? 'geste coché' : 'geste décoché', cle);
  }
  cocher(cle: string): Promise<void> { return this.changer(cle, true); }
  decocher(cle: string): Promise<void> { return this.changer(cle, false); }

  async resume(): Promise<{ faits: number; total: number; rang: string; prochain: GesteVu | null }> {
    const vus = await this.vus();
    const faits = vus.filter((g) => g.fait !== null).length;
    // Le premier rang tant que rien n'est fait, le dernier seulement quand tout l'est.
    const rang = !faits ? 0 : faits === vus.length ? RANGS.length - 1 : 1 + Math.floor((faits / vus.length) * (RANGS.length - 2));
    return { faits, total: vus.length, rang: RANGS[rang]!, prochain: vus.find((g) => g.fait === null) ?? null };
  }
}
