import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Souci } from '../src/erreurs.js';
import { DUREE_INVITATION, inviter, lireInvitation, prendreInvitation } from '../src/identite/invitations.js';
import { creer, DUREE_JETON, lister, retirer, verifier, type Niveau } from '../src/identite/jetons.js';
import { JOUR } from '../src/horloge.js';
import { plat, Porte, propre } from '../src/suivi/commun.js';
import { Coffre } from '../src/transport/coffre.js';
import { monde } from './outils.js';

async function chez() {
  const m = await monde();
  await m.personne('a');
  return { ...m, heure: () => m.temps.t };
}
const actions = async (m: Awaited<ReturnType<typeof chez>>) => (await m.base.selectFrom('journal').select(['acteur', 'action', 'detail']).orderBy('quand').execute()).filter((l) => !l.action.startsWith('profil'));

describe('jetons', () => {
  it('le nom tient sur une ligne, borné ; ni vide ni niveau inventé', async () => {
    const m = await chez();
    for (const nom of ['', ' \n\t ', '\u0000\u200B']) await expect(creer(m.base, m.heure, 'a', nom)).rejects.toThrow(Souci);
    await expect(creer(m.base, m.heure, 'a', 'x', 'tout' as Niveau)).rejects.toThrow(Souci);
    await creer(m.base, m.heure, 'a', `  un\u0000\u0001robot ${'x'.repeat(500)}`);
    const [j] = await lister(m.base, m.heure, 'a');
    expect(j!.nom).toMatch(/^un robot x+$/);
    expect(j!.nom.length).toBeLessThan(100);
  });
  it('un nombre borné de jetons valides ; chaque ajout et chaque coupure au journal', async () => {
    const m = await chez();
    let faits = 0;
    while (await creer(m.base, m.heure, 'a', 'robot').then(() => true, (e: unknown) => { expect(e).toBeInstanceOf(Souci); return false; })) expect(++faits).toBeLessThan(100);
    expect(await lister(m.base, m.heure, 'a')).toHaveLength(faits);
    const [premier] = await lister(m.base, m.heure, 'a');
    await retirer(m.base, m.heure, 'a', premier!.id);
    await creer(m.base, m.heure, 'a', 'robot'); // une place s'est libérée
    const notes = await actions(m);
    expect(notes).toHaveLength(faits + 2);
    for (const n of notes) expect(n).toMatchObject({ acteur: 'personne', detail: 'robot' });
    expect(new Set(notes.map((n) => n.action)).size).toBe(2);
    m.temps.t += DUREE_JETON; // les périmés ne comptent plus
    await creer(m.base, m.heure, 'a', 'robot');
  });
  it('valable des semaines, pas un instant de plus que prévu', async () => {
    const m = await chez();
    const { secret, expire } = await creer(m.base, m.heure, 'a', 'robot');
    expect(expire).toBe(m.temps.t + DUREE_JETON);
    expect(DUREE_JETON).toBeGreaterThan(30 * JOUR);
    m.temps.t = expire - 1;
    expect(await verifier(m.base, m.heure, secret)).not.toBeNull();
    expect((await lister(m.base, m.heure, 'a'))[0]!.vu).toBe(m.temps.t);
    m.temps.t = expire;
    expect(await verifier(m.base, m.heure, secret)).toBeNull();
  });
});

describe('invitations', () => {
  it('une seule prise, avant l’échéance', async () => {
    const m = await chez();
    expect(DUREE_INVITATION).toBeGreaterThan(JOUR);
    const lien = () => inviter(m.base, m.heure, { nom: 'Invitée', role: 'personne' });
    const [un, deux] = [await lien(), await lien()];
    m.temps.t += DUREE_INVITATION - 1;
    expect(await lireInvitation(m.base, m.heure, un)).toMatchObject({ nom: 'Invitée', compte_id: null });
    expect(await prendreInvitation(m.base, m.heure, un)).toBeDefined();
    for (const f of [lireInvitation, prendreInvitation]) expect(await f(m.base, m.heure, un)).toBeUndefined();
    m.temps.t += 1;
    for (const f of [lireInvitation, prendreInvitation]) expect(await f(m.base, m.heure, deux)).toBeUndefined();
  });
});

describe('coffre', () => {
  it('rend ce qu’on a écrit ; une valeur abîmée ou d’un autre format ne rend rien', async () => {
    const m = await chez();
    const coffre = new Coffre(m.base, 'k'.repeat(40));
    await fc.assert(fc.asyncProperty(fc.string({ unit: 'grapheme' }), async (valeur) => {
      await coffre.ecrire('a', 'n', valeur);
      expect(await coffre.lire('a', 'n')).toBe(valeur);
    }), { numRuns: 20 });
    const { chiffre } = await m.base.selectFrom('secrets').selectAll().executeTakeFirstOrThrow();
    for (const abime of [chiffre.replace('v1.', 'v2.'), chiffre.slice(0, 20), 'v1.', '']) {
      await m.base.updateTable('secrets').set({ chiffre: abime }).execute();
      expect(await coffre.lire('a', 'n'), abime).toBeNull();
    }
    await coffre.effacer('a', 'n');
    expect(await coffre.lire('a', 'n')).toBeNull();
  });
});

describe('texte venu de l’extérieur', () => {
  it('propre : une ligne, sans caractère de contrôle, borné', async () => {
    await fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 60 }), fc.integer({ min: 0, max: 30 }), (texte, max) => {
      const p = propre(texte, max);
      expect(p.length).toBeLessThanOrEqual(max);
      expect(p).not.toMatch(/\p{C}|\s\s|^\s/u);
      expect(propre(texte, 1000)).toBe(propre(texte, 1000).trim());
    }));
    expect(propre('a \n\t\u0000 b', 10)).toBe('a b');
    expect(plat('Éléonore')).toBe('eleonore');
  });
});

describe('porte', () => {
  class Essai extends Porte {
    ecrire() { return this.verrouille((t) => this.noter('essai', 'x'.repeat(1000), t)); }
  }
  it('signe qui agit, borne le détail, et refuse un compte disparu', async () => {
    const m = await chez();
    await new Essai(m.base, 'a', { genre: 'personne' }, m.heure).ecrire();
    await new Essai(m.base, 'a', { genre: 'agent', nom: 'robot', niveau: 'lire' }, m.heure).ecrire();
    const notes = await actions(m);
    expect(notes.map((n) => n.acteur).sort()).toEqual(['agent : robot', 'personne']);
    for (const n of notes) expect(n.detail.length).toBeLessThan(1000);
    await expect(new Essai(m.base, 'parti', { genre: 'personne' }, m.heure).ecrire()).rejects.toMatchObject({ statut: 404 });
  });
});
