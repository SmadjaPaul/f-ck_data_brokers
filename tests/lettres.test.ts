import { describe, expect, it } from 'vitest';
import { GENRES_LETTRE, type Contexte, type Motif } from '../src/coeur/types.js';
import { formulaire, miseEnDemeure, plainte, rediger } from '../src/lettres/index.js';
import { courtier } from './outils.js';

const MOTIFS: (Motif | undefined)[] = [undefined, 'piece_identite', 'formulaire', 'details', 'refus'];
const LANGUES = ['fr', 'en'] as const;
const NOM = 'Camille Exemple';

const contexte = (plus: Partial<Contexte> = {}, langue: 'fr' | 'en' = 'fr'): Contexte => ({
  profil: { nom: NOM, courriels: ['camille@example.org', 'c.exemple@example.org'], ville: 'Ville', codePostal: '00000', pays: 'FR' },
  courtier: courtier(1, { langue }), ref: 'ABCD2345', maintenant: 1_800_000_000, envoyee: 1_796_000_000, ...plus,
});

function sain(texte: string, ref: string) {
  expect(texte).toContain(ref);
  expect(texte).not.toMatch(/undefined|null|NaN|\[object/);
}

describe('lettres', () => {
  it('chaque genre, langue, motif et mandat donne une lettre complète', () => {
    for (const genre of GENRES_LETTRE) for (const langue of LANGUES) for (const motif of MOTIFS) for (const mandat of ['Maison Exemple', undefined]) {
      for (const plus of [{}, { envoyee: undefined, issue: 'rien' as const }, { issue: 'opposee' as const, objetInitial: 'Objet [ABCD2345]' }]) {
        const c = contexte({ motif, mandat, ...plus }, langue);
        const { objet, corps } = rediger(genre, c);
        sain(objet, `[${c.ref}]`);
        sain(corps, c.ref);
        expect(corps.endsWith(NOM)).toBe(true);
        if (genre === 'demande') expect(corps).toContain(c.courtier.nom);
        else expect(objet.startsWith('Re: ')).toBe(true);
        expect(corps === rediger(genre, { ...c, mandat: mandat ? undefined : 'Maison Exemple' }).corps).toBe(false);
        const paragraphe = corps.split('\n\n').find((b) => b.includes('Maison Exemple'));
        // Un mandat dit qui le donne, qui le reçoit et envers qui.
        if (mandat) for (const partie of [NOM, mandat, c.courtier.nom]) expect(paragraphe).toContain(partie);
        else expect(paragraphe).toBeUndefined();
      }
    }
  });
  it('personne ne se donne mandat à soi-même, quelle que soit l’écriture du nom', () => {
    for (const genre of GENRES_LETTRE) for (const langue of LANGUES) {
      const profil = { ...contexte().profil, nom: 'Zoé Exemple-Martin' };
      const lettre = (mandat: string) => rediger(genre, contexte({ profil, mandat }, langue)).corps;
      for (const soi of ['Zoé Exemple-Martin', 'ZOE  EXEMPLE MARTIN', 'Exemple-Martin Zoé']) {
        expect(lettre(soi)).not.toMatch(/mandat|authoris/i);
        // L'adresse commune reste réservée à ces demandes, même pour qui la tient.
        expect(lettre(soi)).toMatch(/adresse est réservée|address is reserved/);
      }
      for (const autre of ['Zoé Exemple', 'Léo Exemple-Martin']) expect(lettre(autre)).toMatch(/mandat|authoris/i);
    }
  });
  it('une lettre confirmée des jours après sa préparation dit encore vrai', () => {
    for (const genre of GENRES_LETTRE) for (const langue of LANGUES) for (const motif of MOTIFS) {
      const c = contexte({ motif }, langue);
      for (const jours of [1, 10, 90]) expect(rediger(genre, { ...c, maintenant: c.maintenant + jours * 86_400 }), genre).toEqual(rediger(genre, c));
    }
  });
  it('la réponse reprend l’objet de la première lettre', () => {
    for (const langue of LANGUES) {
      const premier = rediger('demande', contexte({}, langue)).objet;
      expect(rediger('relance', contexte({ objetInitial: premier }, langue)).objet).toBe(`Re: ${premier}`);
    }
  });
  it('un profil ne glisse ni retour à la ligne ni contrôle dans un objet', () => {
    const profil = { nom: 'A\r\nBcc: x@example.org\u0007\u2028B', courriels: ['a@example.org'], pays: 'FR' };
    for (const genre of GENRES_LETTRE) for (const langue of LANGUES) {
      const { objet, corps } = rediger(genre, contexte({ profil, objetInitial: 'Objet\r\nX-Autre: 1' }, langue));
      expect(objet).not.toMatch(/[\p{Cc}\u2028\u2029]/u);
      expect(corps.endsWith('A Bcc: x@example.org B')).toBe(true);
    }
  });
});

describe('documents', () => {
  const evenements = [{ quand: 1_797_000_000, quoi: 'relance\nenvoyée' }, { quand: 1_796_000_000, quoi: 'demande envoyée' }];
  it('plainte, mise en demeure et formulaire sont complets', () => {
    for (const langue of LANGUES) for (const pays of ['FR', 'BE', 'CH', 'GB', 'DE']) for (const motif of MOTIFS) for (const issue of [null, 'effacee' as const]) {
      const base = contexte({ motif, issue }, langue);
      const c = { ...base, profil: { ...base.profil, pays } };
      for (const texte of [plainte(c, evenements), miseEnDemeure(c, evenements), miseEnDemeure(c, [], { nom: 'Siège', lignes: ['1 rue Exemple'] }), formulaire(c)]) {
        sain(texte, c.ref);
        expect(texte).toContain(NOM);
      }
      expect(miseEnDemeure(c, evenements).endsWith(NOM)).toBe(true);
      expect(formulaire(c).endsWith(NOM)).toBe(true);
      expect(plainte(c, evenements).indexOf('demande envoyée')).toBeLessThan(plainte(c, evenements).indexOf('relance envoyée'));
    }
  });
});
