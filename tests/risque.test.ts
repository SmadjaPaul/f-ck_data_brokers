import { describe, expect, it } from 'vitest';
import type { Fil } from '../src/base/schema.js';
import { risques } from '../src/suivi/risque.js';

const fil = (id: string, service: string, identifiant: string, sorte: Fil['sorte'] = 'achats', etat: Fil['etat'] = 'relie'): Fil =>
  ({ id, compte_id: 'c', service, identifiant, sites: '', sorte, etat, cree: 1 });

describe('risque des comptes', () => {
  it('sans compte : pas de score inventé', () => {
    expect(risques([]).protection).toEqual({ score: null, niveauDeRisque: null, comptes: 0, critiques: 0 });
  });

  it('une fuite pèse plus qu’un identifiant partagé ; un compte coupé ne compte pas ; les libellés neutres ne font pas un partage', () => {
    const fils = [fil('a', 'Boutique', 'adresse principale'), fil('b', 'Forum', 'adresse principale', 'libre'), fil('c', 'Jeux', 'adresse principale', 'libre'),
      fil('d', 'Ancien', 'adresse principale', 'libre', 'coupe'), fil('e', 'Seul', 'à préciser'), fil('f', 'Autre', 'à préciser')];
    const { comptes } = risques(fils, ['a'], ['à préciser']);
    expect(comptes.map((c) => c.id).sort()).toEqual(['a', 'b', 'c', 'e', 'f']);
    expect(comptes[0]!.id).toBe('a');
    const a = comptes.find((c) => c.id === 'a')!;
    expect(a).toMatchObject({ score: 65, niveau: 'eleve', action: 'changer_mot_de_passe', raisons: ['fuite', 'identifiant_partage'] });
    expect(comptes.find((c) => c.id === 'b')).toMatchObject({ score: 20, action: 'separer_identifiant' });
    expect(comptes.find((c) => c.id === 'e')).toMatchObject({ score: 0, action: 'surveiller', raisons: [] });
    expect(comptes.some((c) => c.id === 'd')).toBe(false);
  });

  it('un compte important n’est jamais pour l’agent, et la protection baisse quand le pire compte empire', () => {
    const banque = fil('x', 'Banque', 'adresse principale', 'important');
    const sain = risques([fil('y', 'Forum', 'alias', 'libre')], [], ['alias']).protection.score;
    const touche = risques([banque, fil('y', 'Forum', 'alias', 'libre')], ['x'], ['alias']);
    expect(touche.comptes[0]).toMatchObject({ id: 'x', agentPeutAgir: false, score: 55, action: 'changer_mot_de_passe' });
    expect(sain).toBe(100);
    expect(touche.protection.score!).toBeLessThan(sain!);
    expect(risques([fil('y', 'Forum', 'alias', 'libre')], [], ['alias']).protection).toMatchObject({ score: 100, niveauDeRisque: 'faible' });
    expect(touche.protection.score!).toBeGreaterThanOrEqual(0);
  });
});
