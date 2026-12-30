import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lireConfig, VARIABLES } from '../src/config.js';

const exemple = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');

describe('.env.example', () => {
  it('liste chaque réglage, et rien d’autre', () => {
    const noms = [...exemple.matchAll(/^(?:# )?([A-Z][A-Z_]+)=/gm)].map((l) => l[1]!);
    expect(noms.filter((n) => !n.endsWith('_FICHIER')).sort()).toEqual([...VARIABLES].sort());
  });
  it('rempli de la clé seule, il suffit à démarrer', () => {
    const env = Object.fromEntries([...exemple.matchAll(/^([A-Z_]+)=(.*)$/gm)].map((l) => [l[1]!, l[2]!]));
    expect(() => lireConfig({ ...env, CLE: 'x'.repeat(32) })).not.toThrow();
  });
});
