import { soucis } from './langues/fr/soucis.js';

export type CodeSouci = keyof typeof soucis;
type Statut = 400 | 403 | 404 | 409 | 429;
/** Le code, puis le statut, puis les paramètres que son message attend. */
type Arguments = {
  [C in CodeSouci]: (typeof soucis)[C] extends (...p: infer P) => string ? [code: C, statut: Statut, ...params: P] : [code: C, statut?: Statut];
}[CodeSouci];

export const direSouci = (catalogue: typeof soucis, code: CodeSouci, params: readonly unknown[]): string => {
  const m: string | ((...p: never[]) => string) = catalogue[code];
  return typeof m === 'function' ? m(...(params as never[])) : m;
};

/**
 * Un problème à montrer à la personne. `code` et `params` permettent de le redire dans sa langue ;
 * `message` reste en français. Tout autre type d'erreur reste dans les journaux.
 */
export class Souci extends Error {
  readonly code: CodeSouci;
  readonly statut: Statut;
  readonly params: readonly unknown[];
  constructor(...[code, statut = 400, ...params]: Arguments) {
    super(direSouci(soucis, code, params));
    this.code = code;
    this.statut = statut;
    this.params = params;
  }
}
export class Interdit extends Souci {
  constructor(code: 'reservePersonne' | 'agentRegarde' | 'compteImportant' | 'avisDAgent' = 'reservePersonne') {
    super(code, 403);
  }
}
