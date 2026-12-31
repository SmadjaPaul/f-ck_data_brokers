import { afterAll, describe, expect, it } from 'vitest';
import type { Moteur } from '../src/suivi/moteur.js';
import { masquer, valeurSure } from '../src/suivi/sondes.js';
import { banc } from './banc.js';

const moteur = (trouvailles: { titre: string; lien: string; source: string }[] = [{ titre: 'Compte sur Exemple', lien: 'https://exemple.test/profil/ana', source: 'holehe' }]): Moteur & { appels: string[] } => {
  const appels: string[] = [];
  return { nom: 'faux', appels, async sonder(sorte, valeur) { appels.push(`${sorte}:${valeur}`); return trouvailles; } };
};

describe('Mes adresses', () => {
  it('une valeur mal formée est refusée, une bonne est mise en forme ; le journal ne garde qu’une valeur abrégée', () => {
    expect(valeurSure('courriel', ' Ana@Example.ORG ')).toBe('ana@example.org');
    expect(valeurSure('telephone', '06 12 34 56 78')).toBe('0612345678');
    for (const [s, v] of [['courriel', 'pas-une-adresse'], ['domaine', 'localhost'], ['pseudo', 'a'], ['telephone', 'abc']] as const) expect(() => valeurSure(s, v), v).toThrow();
    expect(masquer('courriel', 'ana@example.org')).toBe('a…@example.org');
    expect(masquer('telephone', '0612345678')).toBe('061…78');
    expect(masquer('pseudo', 'ab')).toBe('…');
  });

  it('l’administration lit le journal des recherches : qui, quand, valeur masquée ; une personne ne le lit pas', async () => {
    const b = await banc({}, { moteur: moteur() });
    afterAll(() => b.fermer());
    const ana = await b.entrer({ sub: 'a1', name: 'Ana Exemple' });
    await ana.n.faire('/adresses/ajouter', { sorte: 'courriel', valeur: 'neuve@example.org', miens: '1' });
    const [ligne] = await b.base.selectFrom('identifiants').selectAll().execute();
    await ana.n.faire(`/adresses/${ligne!.id}/chercher`);
    const chef = await b.entrer({ sub: 'c1', name: 'Chef Exemple', groups: ['chefs'] });
    const page = await chef.n.lire('/admin');
    expect(page).toContain('Ana Exemple');
    expect(page).toContain('n…@example.org');
    expect(page).not.toContain('neuve@example.org');
    expect((await ana.n.aller('/admin')).status).not.toBe(200);
  });

  it('ajouter, chercher, retrouver les traces chez soi seulement, retirer', async () => {
    const m = moteur();
    const b = await banc({}, { moteur: m });
    afterAll(() => b.fermer());
    const { n } = await b.entrer({ sub: 'a1', name: 'Ana Exemple' });
    await n.faire('/adresses/ajouter', { sorte: 'courriel', valeur: 'neuve@example.org', libelle: 'ancienne', miens: '1' });
    const [ligne] = await b.base.selectFrom('identifiants').selectAll().execute();
    expect(ligne).toMatchObject({ sorte: 'courriel', valeur: 'neuve@example.org' });
    expect(await n.lire('/adresses')).toContain('neuve@example.org');
    await n.faire('/adresses/ajouter', { sorte: 'courriel', valeur: 'NEUVE@example.org', miens: '1' });
    expect(await b.base.selectFrom('identifiants').selectAll().execute()).toHaveLength(1);

    await n.faire(`/adresses/${ligne!.id}/chercher`);
    expect(m.appels).toEqual(['courriel:neuve@example.org']);
    expect(await n.lire('/traces')).toContain('Compte sur Exemple');
    const journal = await b.base.selectFrom('journal').select(['action', 'detail']).where('action', '=', 'recherche faite').execute();
    expect(journal).toHaveLength(1);
    expect(journal[0]!.detail).toContain('n…@example.org');
    expect(journal[0]!.detail).not.toContain('neuve@');

    const autre = await b.entrer({ sub: 'a2', name: 'Bob Exemple' });
    expect(await autre.n.lire('/traces')).not.toContain('Compte sur Exemple');
    expect(await autre.n.lire('/adresses')).not.toContain('neuve@example.org');
    await expect(autre.n.faire(`/adresses/${ligne!.id}/retirer`)).rejects.toThrow(/404/);
    expect(await b.base.selectFrom('identifiants').selectAll().execute()).toHaveLength(1);

    await n.faire(`/adresses/${ligne!.id}/retirer`);
    expect(await b.base.selectFrom('identifiants').selectAll().execute()).toHaveLength(0);
  });

  it('le plafond par jour tient, même quand le moteur plante, et se relâche le lendemain', async () => {
    const m: Moteur = { nom: 'casse', async sonder() { throw new Error('panne'); } };
    const b = await banc({ SONDES_PAR_JOUR: '2' }, { moteur: m });
    afterAll(() => b.fermer());
    const { n } = await b.entrer({ sub: 'p1', name: 'Pia Exemple' });
    await n.faire('/adresses/ajouter', { sorte: 'pseudo', valeur: 'piapia', miens: '1' });
    const [{ id }] = await b.base.selectFrom('identifiants').select('id').execute() as [{ id: string }];
    for (let i = 0; i < 3; i++) await n.faire(`/adresses/${id}/chercher`).catch(() => undefined);
    expect(await b.base.selectFrom('journal').select('id').where('action', '=', 'recherche faite').execute()).toHaveLength(2);
    b.temps.t += 86_401;
    await n.faire(`/adresses/${id}/chercher`).catch(() => undefined);
    expect(await b.base.selectFrom('journal').select('id').where('action', '=', 'recherche faite').execute()).toHaveLength(3);
  });

  it('sans la case « c’est à moi », rien n’est noté', async () => {
    const b = await banc({}, { moteur: moteur() });
    afterAll(() => b.fermer());
    const { n } = await b.entrer({ sub: 'm1', name: 'Mia Exemple' });
    await expect(n.faire('/adresses/ajouter', { sorte: 'courriel', valeur: 'tiers@example.org' })).rejects.toThrow(/Cochez/);
    expect(await b.base.selectFrom('identifiants').selectAll().execute()).toHaveLength(0);
    await n.faire('/adresses/ajouter', { sorte: 'courriel', valeur: 'moi@example.org', miens: '1' });
    const j = await b.base.selectFrom('journal').select('detail').where('action', '=', 'adresse ajoutée').execute();
    expect(j[0]!.detail).toContain('déclaré comme sien');
  });

  it('un lien hostile venu du moteur n’entre pas dans les traces', async () => {
    const m = moteur([
      { titre: 'x', lien: 'javascript:alert(1)', source: 's' },
      { titre: 'y', lien: 'data:text/html,<b>', source: 's' },
      { titre: 'bon', lien: 'https://exemple.test/p', source: 's' },
    ]);
    const b = await banc({}, { moteur: m });
    afterAll(() => b.fermer());
    const { n } = await b.entrer({ sub: 'h1', name: 'Hugo Exemple' });
    await n.faire('/adresses/ajouter', { sorte: 'pseudo', valeur: 'hugohugo', miens: '1' });
    const [{ id }] = await b.base.selectFrom('identifiants').select('id').execute() as [{ id: string }];
    await n.faire(`/adresses/${id}/chercher`);
    const liens = (await b.base.selectFrom('traces').select('lien').execute()).map((r) => r.lien);
    expect(liens).toEqual(['https://exemple.test/p']);
  });

  it('un domaine ou un numéro se note mais ne se cherche pas, sans entamer le plafond', async () => {
    const m = moteur();
    const b = await banc({}, { moteur: m });
    afterAll(() => b.fermer());
    const { n } = await b.entrer({ sub: 'd1', name: 'Dan Exemple' });
    await n.faire('/adresses/ajouter', { sorte: 'domaine', valeur: 'monsite.example', miens: '1' });
    const [{ id }] = await b.base.selectFrom('identifiants').select('id').execute() as [{ id: string }];
    expect(await n.lire('/adresses')).not.toContain(`/adresses/${id}/chercher`);
    await expect(n.faire(`/adresses/${id}/chercher`)).rejects.toThrow(/400/);
    expect(m.appels).toEqual([]);
    expect(await b.base.selectFrom('journal').select('id').where('action', '=', 'recherche faite').execute()).toHaveLength(0);
  });
});
