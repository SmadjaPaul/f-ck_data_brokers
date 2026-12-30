/** Les gestes de prévention sont écrits en français dans `suivi/donnees/gestes.json` : rien à redire ici. */
export interface GesteTraduit { titre: string; pourquoi: string; etapes: string[]; duree: string; attention?: string; liens: string[]; source: string }
export const gestes: Record<string, GesteTraduit> = {};
