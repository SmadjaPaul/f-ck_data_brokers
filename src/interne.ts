import { Hono } from 'hono';
import type { Base } from './base/ouvrir.js';
import type { Planificateur, Tache } from './taches.js';

/** Le port interne : santé et mesures. Des totaux seulement, jamais un nom, une adresse ni un identifiant. */
export function creerInterne(base: Base, planificateur: Planificateur, erreurs: Map<string, number>): Hono {
  const app = new Hono();
  app.get('/healthz', (c) => c.text('ok'));
  app.get('/readyz', async (c) => {
    try {
      await base.selectFrom('globaux').select('cle').limit(1).execute();
      return c.text('ok');
    } catch {
      return c.text('base injoignable', 503);
    }
  });
  app.get('/metrics', async (c) => {
    const lignes: string[] = [];
    const serie = (nom: string, type: 'gauge' | 'counter', etiquette: string, valeurs: Iterable<[string, number]>) => {
      lignes.push(`# TYPE fantomes_${nom} ${type}`);
      for (const [v, n] of valeurs) lignes.push(`fantomes_${nom}{${etiquette}="${v}"} ${n}`);
    };
    for (const table of ['comptes', 'demandes', 'lettres'] as const) {
      const comptes = await base.selectFrom(table).select((e) => ['etat', e.fn.countAll().as('n')]).groupBy('etat').execute();
      serie(table, 'gauge', 'etat', comptes.map((l) => [String(l.etat), Number(l.n)]));
    }
    serie('derniere_passe_secondes', 'gauge', 'tache', [...planificateur.derniere] as [Tache, number][]);
    serie('erreurs_total', 'counter', 'origine', erreurs);
    return c.text(lignes.join('\n') + '\n', 200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
  });
  return app;
}
