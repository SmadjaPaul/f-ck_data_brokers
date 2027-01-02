import { describe, expect, it } from 'vitest';
import { comptesDe, domaine, exposes, faible, lignes, lireCsv, sha1 } from '../statique/mots-calcul.js';
import { csp } from '../src/web/securite.js';

const BITWARDEN = [
  'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp',
  ',0,login,"Boutique, la grande",,,0,https://www.boutique.example/compte?x=1,moi@exemple.org,Tr0ub4dor&3-cheval-agrafe,',
  ',0,login,Forum,,,0,forum.example,moi@exemple.org,azerty,',
  ',0,login,Jeux,"une note\nsur deux lignes",,0,https://jeux.example,autre,azerty,',
  ',0,note,Une note,,,0,,,,',
].join('\r\n');

describe('lecture de l’export', () => {
  it('lit les guillemets, les virgules et les sauts de ligne dans un champ', () => {
    expect(lireCsv('a,"b,""c""",d\n"x\ny",2,3\n')).toEqual([['a', 'b,"c"', 'd'], ['x\ny', '2', '3']]);
  });
  it('garde le nom, le domaine et le mot de passe, jamais l’identifiant', () => {
    const comptes = comptesDe(BITWARDEN)!;
    expect(comptes.map((c) => [c.nom, c.site])).toEqual([['Boutique, la grande', 'boutique.example'], ['Forum', 'forum.example'], ['Jeux', 'jeux.example'], ['Une note', '']]);
    expect(JSON.stringify(comptes)).not.toContain('exemple.org');
  });
  it('un fichier sans mot de passe n’est pas un export', () => {
    expect(comptesDe('name,url\nA,b.example\n')).toBeNull();
    expect(comptesDe('')).toEqual([]);
  });
  it('le domaine seul', () => {
    expect(domaine('https://www.Exemple.org/a?b=1#c')).toBe('exemple.org');
    expect(domaine('android://abc')).toBe('');
    expect(domaine('localhost')).toBe('');
  });
});

describe('contrôle dans le navigateur', () => {
  it('faible : court, une seule sorte, suite ou mot courant', () => {
    for (const m of ['abc', 'azerty', 'Password1', 'aaaaaaaaaaaa', 'motdepasse2020', '1234567890']) expect(faible(m), m).toBe(true);
    expect(faible('Tr0ub4dor&3-cheval-agrafe')).toBe(false);
    expect(faible('correct cheval agrafe pile')).toBe(false);
  });
  it('exposé, réutilisé, faible : des drapeaux, jamais le mot de passe ; seuls 5 caractères d’empreinte partent', async () => {
    const demandes: string[] = [];
    const vus = await sha1('azerty');
    const chercher = async (p: string) => { demandes.push(p); return p === vus.slice(0, 5) ? `${vus.slice(5)}:12\r\n0000000000000000000000000000000000A:3` : '0000000000000000000000000000000000B:1'; };
    const envoi = await lignes(comptesDe(BITWARDEN)!, chercher);
    expect(envoi).toEqual([
      { n: 'Boutique, la grande', s: 'boutique.example', m: [] },
      { n: 'Forum', s: 'forum.example', m: ['expose', 'reutilise', 'faible'] },
      { n: 'Jeux', s: 'jeux.example', m: ['expose', 'reutilise', 'faible'] },
      { n: 'Une note', s: '', m: [] },
    ]);
    expect(demandes.every((p) => p.length === 5)).toBe(true);
    expect(JSON.stringify(envoi)).not.toMatch(/azerty|Tr0ub4dor|exemple\.org/);
    expect(await exposes([vus], async () => '')).toEqual(new Set());
    expect((await lignes([{ nom: 'x'.repeat(150), site: 'long.example', mot: 'Tr0ub4dor&3-cheval-agrafe' }], async () => ''))[0]!.n).toHaveLength(60);
  });
});

describe('page', () => {
  it('seule la page du contrôle peut joindre le service des fuites', () => {
    expect(csp('mots')).toContain('connect-src \'self\' https://api.pwnedpasswords.com');
    expect(csp(true)).not.toContain('pwnedpasswords');
    expect(csp(false)).not.toContain('connect-src');
  });
});
