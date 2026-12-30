import { describe, expect, it } from 'vitest';
import { catalogue, fiche, RACCOURCIS } from '../src/courtiers/catalogue.js';
import { EUROPE } from '../src/courtiers/pays.js';

const tous = [...new Map(EUROPE.flatMap((p) => catalogue.pour(p)).map((c) => [c.id, c])).values()];

describe('catalogue livré', () => {
  it('chaque société a une source, une date, un moyen de la joindre et un identifiant unique', () => {
    expect(tous.length).toBeGreaterThan(0);
    for (const c of tous) {
      expect(c.source).toMatch(/^https?:\/\//);
      expect(c.verifie).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(c.courriel ?? c.formulaire).toBeTruthy();
      expect(c.pays.length).toBeGreaterThan(0);
      expect(catalogue.trouver(c.id)).toBe(c);
    }
  });
  it('un courriel ne sert qu’à une société', () => {
    const courriels = tous.flatMap((c) => (c.courriel ? [c.courriel] : []));
    expect(new Set(courriels).size).toBe(courriels.length);
  });
  it('pour un pays, seulement les sociétés qui le couvrent', () => {
    for (const pays of EUROPE) for (const c of catalogue.pour(pays)) expect(c.pays).toContain(pays);
    expect(catalogue.pour('US')).toEqual([]);
  });
  it('les fiches se lisent et les raccourcis existent', () => {
    expect(fiche('inconnue')).toBeNull();
    const fiches = tous.map((c) => fiche(c.id)).filter((f) => f !== null);
    expect(fiches.length).toBeGreaterThan(0);
    for (const f of fiches) for (const o of f.obstacles) expect(o.parade).toBeTruthy();
    for (const id of RACCOURCIS) expect(catalogue.trouver(id)?.pays).toContain('FR');
  });
});
