import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hacher } from '../src/coeur/empreinte.js';
import { DUREE_INVITATION } from '../src/identite/invitations.js';
import { creer, DUREE_JETON, lister, NIVEAUX, PRESENCE, retirer, verifier } from '../src/identite/jetons.js';
import { banc, installer, type Banc } from './banc.js';
import { COURTIERS } from './outils.js';

describe('annuaire OIDC, de bout en bout', () => {
  let b: Banc;
  beforeAll(async () => { b = await banc(); });
  afterAll(() => b.fermer());
  const comptes = () => b.base.selectFrom('comptes').selectAll().orderBy('cree').execute();

  it('crée le compte à la première connexion, avec une session courte et fermée aux scripts', async () => {
    const { n, retour, vers, id } = await b.entrer({ sub: 's1', name: 'Ana Exemple', email: 'ana@example.org' });
    expect(vers).toBe(`${b.config.URL_PUBLIQUE}/`);
    const cookie = retour.headers.getSetCookie().find((c) => c.includes('session_token='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=43200/i);
    expect((await n.aller('/')).status).toBe(200);
    expect(await comptes()).toMatchObject([{ id, courriel: 'ana@example.org', role: 'personne', etat: 'actif' }]);
    expect(b.annuaire.etat.avecDefi).toBeGreaterThan(0);
    const [compte] = await b.base.selectFrom('auth_account' as never).selectAll().execute() as Record<string, unknown>[];
    expect([compte!['accessToken'], compte!['idToken']]).toEqual([null, null]);
  });
  it('désigne la personne par émetteur et sujet, jamais par son adresse', async () => {
    const meme = await b.entrer({ sub: 's1', name: 'Ana Renommée', email: 'neuve@example.org' });
    const autre = await b.entrer({ sub: 's2', name: 'Autre Sujet', email: 'neuve@example.org' });
    expect(autre.id).not.toBe(meme.id);
    expect((await comptes()).map((c) => c.id).sort()).toEqual([meme.id, autre.id].sort());
  });
  it('un annuaire qui ne donne pas de nom, ou un nom vide : la personne garde un nom lisible', async () => {
    for (const [i, name] of ['', '  ', '\u200b'].entries()) {
      const { vers } = await b.entrer({ sub: `vide${i}`, name });
      expect(vers).toBe(`${b.config.URL_PUBLIQUE}/`);
    }
    for (const c of await comptes()) expect(c.nom.trim()).not.toBe('');
  });
  it('sans le bon groupe : ni compte, ni session ; le groupe est revu à chaque fois', async () => {
    const avant = (await comptes()).length;
    for (const groups of [[], ['voisins']]) {
      const { n, vers } = await b.entrer({ sub: 's3', name: 'Intrus', groups });
      expect(vers).toContain('/refus');
      expect((await n.aller('/')).status).toBe(303);
    }
    expect(await comptes()).toHaveLength(avant);
    expect((await b.entrer({ sub: 's1', name: 'Ana', groups: ['chefs'] })).retour.status).toBeLessThan(400);
    expect((await comptes()).find((c) => c.nom === 'Ana')!.role).toBe('admin');
    expect((await b.entrer({ sub: 's1', name: 'Ana', groups: [] })).vers).toContain('/refus');
    await b.entrer({ sub: 's1', name: 'Ana' });
    expect((await comptes()).find((c) => c.nom === 'Ana')!.role).toBe('personne');
  });
  it('suspendu ou supprimé : refusé tout de suite, et pas de retour par une vieille session', async () => {
    const chef = await b.entrer({ sub: 'chef', name: 'Cheffe', groups: ['chefs'] });
    const { n, id } = await b.entrer({ sub: 's4', name: 'Sam Exemple' });
    await chef.n.faire(`/admin/comptes/${id}/suspendre`);
    expect((await n.aller('/')).headers.get('location')).toBe('/connexion');
    expect((await b.entrer({ sub: 's4', name: 'Sam Exemple' })).vers).not.toBe(`${b.config.URL_PUBLIQUE}/`);
    await chef.n.faire(`/admin/comptes/${id}/reactiver`);
    const retour = await b.entrer({ sub: 's4', name: 'Sam Exemple' });
    expect((await retour.n.aller('/')).status).toBe(200);
    await chef.n.faire(`/admin/comptes/${id}/supprimer`, { oui: '1' });
    expect((await retour.n.aller('/')).status).toBe(303);
    expect((await comptes()).map((c) => c.id)).not.toContain(id);
  });
  it('retiré des groupes : agents coupés et accords retirés dès le refus, sans toucher à une suspension', async () => {
    const chef = await b.entrer({ sub: 'chef', name: 'Cheffe', groups: ['chefs'] });
    const { n, id } = await b.entrer({ sub: 's6', name: 'Max Exemple' });
    await installer(n, 'Max Exemple', [COURTIERS[0]!.id]);
    const heure = () => b.temps.t;
    const accorder = async () => {
      await b.base.updateTable('lettres').set({ etat: 'confirmee', empreinte_confirmee: 'x' }).where('compte_id', '=', id).execute();
      return (await creer(b.base, heure, id, 'robot')).secret;
    };
    const etat = async (secret: string) => [await verifier(b.base, heure, secret) !== null, (await b.base.selectFrom('lettres').select('etat').where('compte_id', '=', id).executeTakeFirstOrThrow()).etat];
    let secret = await accorder();
    // Une panne de l'annuaire refuse l'entrée sans rien couper.
    b.annuaire.etat.panne = true;
    expect((await b.entrer({ sub: 's6', name: 'Max Exemple' })).vers).toContain('/refus');
    b.annuaire.etat.panne = false;
    expect(await etat(secret)).toEqual([true, 'confirmee']);

    expect((await b.entrer({ sub: 's6', name: 'Max Exemple', groups: ['voisins'] })).vers).toContain('/refus');
    expect(await etat(secret)).toEqual([false, 'a_confirmer']);
    expect((await n.aller('/')).status).toBe(303);
    expect((await (await b.entrer({ sub: 's6', name: 'Max Exemple' })).n.aller('/')).status).toBe(200);

    secret = await accorder();
    await chef.n.faire(`/admin/comptes/${id}/suspendre`);
    await b.entrer({ sub: 's6', name: 'Max Exemple', groups: [] });
    await b.entrer({ sub: 's6', name: 'Max Exemple' });
    expect((await b.base.selectFrom('comptes').select('etat').where('id', '=', id).executeTakeFirstOrThrow()).etat).toBe('suspendu');
  });
  it('sans session : droit à l’annuaire, sans boucle ; un refus et une déconnexion s’arrêtent sur une page', async () => {
    const n = b.navigateur();
    expect((await n.aller('/')).headers.get('location')).toBe('/connexion');
    expect(new URL((await n.aller('/connexion')).headers.get('location')!).origin).toBe(new URL(b.config.OIDC_EMETTEUR!).origin);
    for (const arret of ['/bienvenue', '/refus']) expect((await n.aller(arret)).headers.get('location'), arret).toBeNull();
  });
  it('se déconnecter ferme la session, tout supprimer efface aussi l’identité', async () => {
    const { n } = await b.entrer({ sub: 's5', name: 'Lou Exemple' });
    const copie = new Map(n.bocal);
    await n.envoyer('/deconnexion');
    for (const [k, v] of copie) n.bocal.set(k, v);
    expect((await n.aller('/')).status).toBe(303);
    const { n: n2, id } = await b.entrer({ sub: 's5', name: 'Lou Exemple' });
    expect((await n2.envoyer('/reglages/supprimer')).status).toBe(400);
    expect((await n2.envoyer('/reglages/supprimer', { oui: '1' })).status).toBe(303);
    for (const table of ['auth_user', 'auth_session', 'auth_account']) {
      const restes = await b.base.selectFrom(table as never).selectAll().execute() as Record<string, unknown>[];
      expect(restes.filter((r) => r['id'] === id || r['userId'] === id), table).toEqual([]);
    }
  });
});

describe('clé d’accès et invitations', () => {
  let b: Banc;
  beforeAll(async () => { b = await banc({ PASSKEY: '1' }); });
  afterAll(() => b.fermer());
  const premier = () => b.journal.map((m) => /\/cle#([\w-]+)/.exec(m)?.[1]).find(Boolean)!;
  const lienDe = (page: string) => /\/cle#([\w-]+)/.exec(page)![1]!;

  it('le premier administrateur vient du journal, une seule fois ; puis les invitations', async () => {
    const code = premier();
    expect(code).toBeTruthy();
    // Le code n'est pas gardé en clair.
    expect((await b.base.selectFrom('invitations').selectAll().execute()).map((i) => i.empreinte)).toEqual([hacher(code)]);
    expect((await b.enregistrerCle(null)).statut).toBeGreaterThanOrEqual(400);
    expect((await b.enregistrerCle('faux')).statut).toBeGreaterThanOrEqual(400);
    const chef = await b.enregistrerCle(code);
    expect(chef.statut).toBe(200);
    expect((await chef.n.aller('/admin')).status).toBe(200);
    expect((await b.enregistrerCle(code)).statut).toBeGreaterThanOrEqual(400);

    const code2 = lienDe(await chef.n.faire('/admin/inviter', { nom: 'Invitée' }));
    // Deux navigateurs commencent avec le même lien : un seul termine.
    const [x, y] = await Promise.all([b.enregistrerCle(code2), b.enregistrerCle(code2)]);
    expect([x.statut, y.statut].filter((s) => s === 200)).toHaveLength(1);
    const invitee = x.statut === 200 ? x : y;
    expect((await invitee.n.aller('/')).status).toBe(200);
    expect((await invitee.n.aller('/admin')).status).toBe(404);
    expect((await b.base.selectFrom('comptes').select('id').execute()).length).toBe(2);

    const code3 = lienDe(await chef.n.faire('/admin/inviter', { nom: 'Trop tard' }));
    b.temps.t += DUREE_INVITATION + 1;
    expect((await b.enregistrerCle(code3)).statut).toBeGreaterThanOrEqual(400);
    b.temps.t -= DUREE_INVITATION + 1;

    // Se reconnecter avec sa clé, en ajouter une seconde, retirer la première mais jamais la dernière.
    const retour = await b.entrerAvec(invitee.cle!);
    expect(retour.statut).toBe(200);
    expect((await retour.n.aller('/reglages')).status).toBe(200);
    const id = (await b.base.selectFrom('comptes').select('id').where('nom', '=', 'Invitée').executeTakeFirstOrThrow()).id;
    const [seule] = await b.application.identite.cles(id);
    expect((await retour.n.envoyer(`/cles/${seule!.id}/retirer`)).status).toBe(400);
    expect((await b.enregistrerCle(null, retour.n)).statut).toBe(200);
    expect(await b.application.identite.cles(id)).toHaveLength(2);
    expect((await chef.n.envoyer(`/cles/${seule!.id}/retirer`)).status).toBe(404);
    await retour.n.faire(`/cles/${seule!.id}/retirer`);
    expect((await b.entrerAvec(invitee.cle!)).statut).toBeGreaterThanOrEqual(400);

    // Récupération : visible de la personne, et le lien ne sert qu'à son compte.
    const code4 = lienDe(await chef.n.faire(`/admin/comptes/${id}/recuperer`));
    expect((await b.enregistrerCle(code4, chef.n)).statut).toBeGreaterThanOrEqual(400);
    const neuve = await b.enregistrerCle(code4);
    expect(neuve.statut).toBe(200);
    expect((await b.base.selectFrom('comptes').select('id').execute()).length).toBe(2);
    expect(await neuve.n.lire('/reglages')).toContain('récupération');

    // Suspendu : la clé n'ouvre plus rien.
    await chef.n.faire(`/admin/comptes/${id}/suspendre`);
    expect((await neuve.n.aller('/')).status).toBe(303);
    expect((await b.entrerAvec(neuve.cle!)).statut).toBeGreaterThanOrEqual(400);

    // Le seul administrateur ne peut pas laisser les autres sans personne.
    expect((await chef.n.envoyer('/reglages/supprimer', { oui: '1' })).status).toBe(400);
    await chef.n.faire(`/admin/comptes/${id}/supprimer`, { oui: '1' });
    expect((await chef.n.envoyer('/reglages/supprimer', { oui: '1' })).status).toBe(303);
  });
  it('seule la page de clé d’accès a du JavaScript', async () => {
    const n = b.navigateur();
    const r = await n.aller('/cle');
    expect(r.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(await r.text()).toContain('/statique/cle.js');
    expect((await n.aller('/statique/cle.js')).headers.get('content-type')).toContain('javascript');
    for (const chemin of ['/statique/..%2Fpackage.json', '/statique/inconnu.svg', '/statique/style.map']) expect((await n.aller(chemin)).status).toBe(404);
    expect((await n.aller('/connexion')).headers.get('location')).toBe('/cle');
  });
});

describe('clé d’accès : administrateurs et traces', () => {
  const lienDe = (page: string) => /\/cle#([\w-]+)/.exec(page)![1]!;
  async function depart() {
    const b = await banc({ PASSKEY: '1' });
    const chef = await b.enregistrerCle(b.journal.map((m) => /\/cle#([\w-]+)/.exec(m)?.[1]).find(Boolean)!);
    const entrer = async (nom: string, admin = false) => {
      const e = await b.enregistrerCle(lienDe(await chef.n.faire('/admin/inviter', { nom, ...(admin ? { admin: '1' } : {}) })));
      return { ...e, id: (await b.base.selectFrom('comptes').select('id').where('nom', '=', nom).executeTakeFirstOrThrow()).id };
    };
    return { b, chef, entrer };
  }
  it('un administrateur suspendu ne compte pas, et ses liens gardés d’avance tombent', async () => {
    const { b, chef, entrer } = await depart();
    await entrer('Personne');
    for (const geste of ['suspendre', 'supprimer']) {
      const second = await entrer(`Second ${geste}`, true);
      const reserve = lienDe(await second.n.faire('/admin/inviter', { nom: 'Porte dérobée', admin: '1' }));
      await chef.n.faire(`/admin/comptes/${second.id}/${geste}`, { oui: '1' });
      expect((await b.enregistrerCle(reserve)).statut, geste).toBeGreaterThanOrEqual(400);
      expect((await chef.n.envoyer('/reglages/supprimer', { oui: '1' })).status, geste).toBe(400);
    }
    await b.fermer();
  });
  it('un compte supprimé ne laisse pas son nom ; les connexions abandonnées ne s’entassent pas', async () => {
    const { b, chef, entrer } = await depart();
    const p = await entrer('Nom à oublier');
    await p.n.envoyer('/reglages/supprimer', { oui: '1' });
    expect(JSON.stringify(await b.base.selectFrom('invitations').selectAll().execute())).not.toContain('Nom à oublier');

    const attente = () => b.base.selectFrom('auth_verification' as never).selectAll().execute();
    for (let i = 0; i < 5; i++) await b.appelCle(b.navigateur(), 'generate-authenticate-options', null);
    expect((await attente()).length).toBeGreaterThanOrEqual(5);
    await b.base.updateTable('auth_verification' as never).set({ expiresAt: new Date(0).toISOString() } as never).execute();
    b.temps.t += 60;
    await b.appelCle(chef.n, 'generate-authenticate-options', null);
    expect(await attente()).toHaveLength(1);
    await b.fermer();
  });
});

describe('jetons des agents', () => {
  let b: Banc;
  beforeAll(async () => { b = await banc(); });
  afterAll(() => b.fermer());

  it('haché, limité dans le temps, coupé net, et seulement pour un compte actif', async () => {
    const { id } = await b.entrer({ sub: 'a' });
    const heure = () => b.temps.t;
    for (const niveau of NIVEAUX) {
      const { secret, id: jeton } = await creer(b.base, heure, id, niveau, niveau);
      expect(await verifier(b.base, heure, secret)).toEqual({ compteId: id, nom: niveau, niveau });
      // Avec un annuaire, un jeton s'endort si la personne ne se connecte plus.
      const { vu } = await b.base.selectFrom('comptes').select('vu').where('id', '=', id).executeTakeFirstOrThrow();
      expect(await verifier(b.base, () => vu + PRESENCE - 1, secret, PRESENCE)).not.toBeNull();
      expect(await verifier(b.base, () => vu + PRESENCE, secret, PRESENCE)).toBeNull();
      expect(JSON.stringify(await b.base.selectFrom('jetons').selectAll().execute())).not.toContain(secret);
      await expect(retirer(b.base, heure, 'un-autre', jeton)).rejects.toThrow();
      await b.application.identite.suspendre(id, true);
      expect(await verifier(b.base, heure, secret)).toBeNull();
      await b.application.identite.suspendre(id, false);
      b.temps.t += DUREE_JETON;
      expect(await verifier(b.base, heure, secret)).toBeNull();
      b.temps.t -= DUREE_JETON;
      await retirer(b.base, heure, id, jeton);
      expect(await verifier(b.base, heure, secret)).toBeNull();
    }
    expect(await lister(b.base, heure, id)).toEqual([]);
    expect((await creer(b.base, heure, id, 'x')).secret).not.toBe((await creer(b.base, heure, id, 'x')).secret);
    expect((await lister(b.base, heure, id)).map((j) => j.niveau)).toEqual(['lire', 'lire']);
  });
});
