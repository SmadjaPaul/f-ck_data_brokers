import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { differences, importer } from '../outils/importer.js';

const societe = (n: string, plus: object = {}) => ({ name: n, email: `dpo@${n}.example`, website: `https://${n}.example`, rights_url: '', ...plus });

/** Un petit dépôt de référence inventé. */
function depot(brokers: Record<string, ReturnType<typeof societe>>, europe: object[] = []): string {
  const racine = mkdtempSync(join(tmpdir(), 'reference-'));
  const ecrire = (chemin: string, contenu: unknown) => {
    mkdirSync(dirname(join(racine, chemin)), { recursive: true });
    writeFileSync(join(racine, chemin), typeof contenu === 'string' ? contenu : JSON.stringify(contenu));
  };
  const moteur = 'src/fuck_data_brokers/data';
  const service = 'service/src/famille';
  ecrire(`${moteur}/brokers.json`, { brokers });
  ecrire(`${moteur}/more_brokers.json`, { brokers: [] });
  ecrire(`${moteur}/batch_markets.json`, { reviewed: '2026-01-01', providers: Object.fromEntries(Object.entries(brokers).filter(([k]) => !k.startsWith('sans-')).map(([k, b]) => [k, { name: b.name, sources: [{ markets: ['FR', 'US'], url: 'https://preuve.example/page' }] }])) });
  ecrire(`${moteur}/broker_types.json`, { types: {} });
  ecrire(`${service}/adaptateur.py`, "FRANCOPHONES = frozenset('''franco.example'''.split())");
  ecrire(`${service}/donnees/courtiers_europe.json`, { courtiers: europe });
  ecrire(`${service}/donnees/fiches.json`, { fiches: [{ domaines: ['a.example'], demarche: ['<script>'], obstacles: [], sources: [] }] });
  ecrire(`${service}/donnees/sanctions.json`, { sanctions: [{ domaines: ['a.example'], autorite: 'X', date: 'hier', motif: 'm', source: 'javascript:alert(1)' }] });
  ecrire(`${service}/donnees/adresses_postales.json`, { credit: 'c', licence: 'l', adresses: { 'a.example': { nom: 'A\u0000', lignes: ['1'], source: 'https://a.example' } } });
  return racine;
}

describe('import', () => {
  it('donne le même résultat quel que soit l’ordre des entrées', () => {
    const entrees = [['more-a', societe('a')], ['more-b', societe('b')], ['more-franco', societe('franco')]] as const;
    const un = importer(depot(Object.fromEntries(entrees)));
    const deux = importer(depot(Object.fromEntries([...entrees].reverse())));
    expect(un.importes).toEqual(deux.importes);
    expect(un.importes.courtiers.map((c) => c.id)).toEqual(['more-a', 'more-b', 'more-franco']);
    expect(un.importes.courtiers.map((c) => c.langue)).toEqual(['en', 'en', 'fr']);
  });
  it('laisse de côté les sociétés sans pays européen prouvé, et les doublons : les nôtres gagnent', () => {
    const nous = { cle: 'A', nom: 'La nôtre', site: 'https://a.example', source: 'https://a.example/p', verifie_le: '2026-01-01', genre: 'marketing', langue: 'fr', courriel: { boite: 'dpo', domaine: 'a.example' }, lieux: ['france'] };
    const r = importer(depot({ 'more-a': societe('a'), 'more-b': societe('b'), 'more-c': societe('c', { email: 'dpo@b.example' }), 'sans-preuve': societe('d') }, [nous]));
    expect(r.propres.courtiers.map((c) => c.id)).toEqual(['eur-a']);
    expect(r.importes.courtiers.map((c) => c.id)).toEqual(['more-b']);
    expect(r.ecarts).toMatchObject({ sansPreuve: 1, doublons: 2 });
  });
  it('refuse les entrées hostiles', () => {
    const hostiles = [
      societe('a', { name: 'Balise <img src=x>' }), societe('b', { name: 'Retour\u0007' }), societe('c', { name: 'x'.repeat(500) }),
      societe('d', { email: 'pas une adresse\r\nBcc: x@example.org', rights_url: 'javascript:alert(1)' }),
      societe('e', { email: '', rights_url: 'data:text/html,x' }), societe('f', { email: '', rights_url: 'https://user:secret@f.example/' }),
    ];
    const r = importer(depot(Object.fromEntries(hostiles.map((h, i) => [`more-${i}`, h]))));
    expect(r.importes.courtiers).toEqual([]);
    expect([r.fiches.fiches, r.sanctions.sanctions, r.adresses.adresses]).toEqual([[], [], []]);
    expect(r.ecarts.refusees.length).toBeGreaterThanOrEqual(hostiles.length);
  });
  it('met en évidence un contact qui change', () => {
    const avant = importer(depot({ 'more-a': societe('a'), 'more-b': societe('b') })).importes.courtiers;
    const apres = importer(depot({ 'more-a': societe('a', { email: 'autre@a.example' }) })).importes.courtiers;
    const d = differences(avant, apres);
    expect(d.retraits).toHaveLength(1);
    expect(d.contacts.join()).toContain('autre@a.example');
  });
});
