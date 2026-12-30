import { createServer as serveurHttp, type IncomingHttpHeaders, type RequestListener } from 'node:http';
import { createServer as serveurHttps } from 'node:https';
import type { AddressInfo, Server } from 'node:net';
import * as fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { adressePublique, creerReseau, normaliserHote, type Essai } from '../src/connecteurs/reseau.js';
import { certificats, config, HOTE } from './serveurs.js';

/** Un saut de redirection se demande dans l'adresse : ?s=307&vers=… ; le reste dit ce qu'on a reçu. */
interface Vu { url: string; methode: string; entetes: IncomingHttpHeaders; corps: string }
const INTERNE = 'interne.example';

const ouverts: Server[] = [];
afterEach(() => { for (const s of ouverts.splice(0)) { (s as ReturnType<typeof serveurHttp>).closeAllConnections(); s.close(); } });

async function scene(clair = false) {
  const vus: Vu[] = [];
  const repondre: RequestListener = (q, r) => {
    let corps = '';
    q.on('data', (m: Buffer) => { corps += m.toString(); });
    q.on('end', () => {
      vus.push({ url: q.url!, methode: q.method!, entetes: q.headers, corps });
      const params = new URL(q.url!, 'http://x.example').searchParams;
      const vers = params.get('vers');
      const statut = Number(params.get('s') ?? 200);
      if (vers) r.writeHead(statut || 302, { location: vers }).end();
      else r.writeHead(statut, { 'x-un': 'oui', 'set-cookie': ['a=1', 'b=2'] }).end(statut === 204 || statut === 304 ? undefined : 'x'.repeat(100));
    });
  };
  const { key, cert } = certificats();
  const s = clair ? serveurHttp(repondre) : serveurHttps({ key, cert }, repondre);
  ouverts.push(s);
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const port = (s.address() as AddressInfo).port;
  const ports: number[] = [];
  const essai: Essai = { resoudre: async () => ['127.0.0.1'], permettre: (a) => a === '127.0.0.1', port: (_, p) => { ports.push(p); return port; } };
  const reseau = creerReseau(config({ HOTES_INTERNES_AUTORISES: `oidc:${INTERNE}` }), essai);
  return { vus, ports, reseau };
}
const vers = (cible: string, statut = 302) => `?s=${statut}&vers=${encodeURIComponent(cible)}`;

describe('noms de serveur', () => {
  const morceau = fc.stringMatching(/^[a-z0-9_]([a-z0-9_-]{0,8}[a-z0-9_])?$/);
  const nom = fc.array(morceau, { minLength: 1, maxLength: 3 }).map((p) => [...p, 'example'].join('.'));
  it('une seule écriture : majuscules, espaces et point final s’effacent', async () => {
    await fc.assert(fc.property(nom, (n) => {
      expect(normaliserHote(` ${n.toUpperCase()}. `)).toBe(n);
    }));
    expect(normaliserHote('[2606:4700::1111]')).toBe('2606:4700::1111');
    for (const bord of [`${'a'.repeat(63)}.example`, `${'a.'.repeat(126)}a`, 'x.1a', 'x.a1', 'x.0xg', '_x.example']) expect(normaliserHote(bord), bord).toBe(bord);
  });
  it('tout ce qui n’est ni un nom ni une IP franche est refusé', () => {
    const refus = [
      `${'a'.repeat(64)}.example`, `${'a.'.repeat(126)}aa`, '-a.example', 'a-.example', 'a..b', 'a b.example', 'a/b.example', 'é.example', 'ok.exa mple', 'ex!.example', 'a.example!',
      'x.12', 'x.0x', 'x.0x1f', '1.2.3', 'a[1::]', '[::1]x', 'x[::1]', '[exemple', 'fe80::1%lo', '::1::', 'example.123',
    ];
    for (const hote of refus) expect(() => normaliserHote(hote), hote).toThrow();
  });
});

describe('réseaux privés', () => {
  const PRIVEES = ['10.0.0.1', '172.16.0.1', '192.168.1.1', '100.64.0.1', 'fc00::1', 'fd12:3456::1'];
  const admin = (a: string) => creerReseau(config({ HOTES_INTERNES_AUTORISES: `smtp:${HOTE.toUpperCase()}.` }), { resoudre: async () => [a] }).resoudre('smtp', HOTE, 465, { parAdmin: true });
  it('chacun s’ouvre à un hôte nommé par l’administrateur, l’Internet public aussi', async () => {
    for (const a of [...PRIVEES, '1.1.1.1', '2606:4700:4700::1111']) expect(await admin(a)).toBe(a);
  });
  it('mais rien qui ne soit une adresse sans zone', async () => {
    for (const a of ['nom.example', '', 'fc00::1%eth0', '2606:4700::1%eth0']) {
      expect(adressePublique(a), a).toBe(false);
      await expect(admin(a), a).rejects.toThrow();
    }
  });
  it('port entre 1 et 65535', async () => {
    const r = creerReseau(config(), { resoudre: async () => ['1.1.1.1'] });
    for (const port of [1, 25, 65535]) await expect(r.resoudre('smtp', HOTE, port)).resolves.toBe('1.1.1.1');
    for (const port of [-1, 0, 65536, 1.5, NaN]) await expect(r.resoudre('smtp', HOTE, port), String(port)).rejects.toThrow();
  });
  it('sans faux DNS, le vrai résout puis vérifie ; une IP ne passe pas par le DNS', async () => {
    const r = creerReseau(config(), { permettre: (a) => a === '127.0.0.1' || a === '::1' });
    await expect(r.resoudre('smtp', 'localhost', 465)).resolves.toMatch(/^(127\.0\.0\.1|::1)$/);
    await expect(r.resoudre('smtp', 'introuvable.invalid', 465)).rejects.toThrow('introuvable');
    const faux = creerReseau(config(), { resoudre: async () => ['10.0.0.1'] });
    await expect(faux.resoudre('smtp', '1.1.1.1', 465)).resolves.toBe('1.1.1.1');
  });
});

describe('redirections', () => {
  it('méthode et corps selon le code', async () => {
    const s = await scene();
    for (const statut of [301, 302, 303, 307, 308]) for (const methode of ['get', 'post', 'put']) {
      const enGet = statut === 303 || ((statut === 301 || statut === 302) && methode === 'post');
      const body = methode === 'get' ? undefined : 'corps';
      await s.reseau.fetchSur('oidc', `https://${HOTE}/${vers('/fin', statut)}`, { method: methode, headers: { 'Content-Type': 'text/x', 'Content-Length': String(body?.length ?? 0) }, ...(body ? { body } : {}) });
      const fin = s.vus.at(-1)!;
      const cas = `${statut} ${methode}`;
      expect(fin.methode, cas).toBe(enGet ? 'GET' : methode.toUpperCase());
      expect(fin.corps, cas).toBe(enGet ? '' : body ?? '');
      expect(fin.entetes['content-type'], cas).toBe(enGet ? undefined : 'text/x');
    }
  });
  it('vers un autre serveur : ni jetons ni corps', async () => {
    const s = await scene();
    const headers = { Authorization: 'Bearer j', Cookie: 'c=1', Accept: 'text/x', 'User-Agent': 'essai' };
    const autre = `https://${HOTE}:8443/fin`;
    await s.reseau.fetchSur('oidc', `https://${HOTE}/${vers(autre)}`, { headers });
    expect(s.vus.at(-1)!.entetes).toMatchObject({ accept: 'text/x', 'user-agent': 'essai', host: `${HOTE}:8443` });
    for (const e of ['authorization', 'cookie']) expect(s.vus.at(-1)!.entetes[e]).toBeUndefined();
    await s.reseau.fetchSur('oidc', `https://${HOTE}/${vers('/fin')}`, { headers });
    expect(s.vus.at(-1)!.entetes).toMatchObject({ authorization: 'Bearer j', cookie: 'c=1' });
    await expect(s.reseau.fetchSur('oidc', `https://${HOTE}/${vers(autre, 307)}`, { method: 'POST', body: 'x' })).rejects.toThrow('Redirection');
    await s.reseau.fetchSur('oidc', `https://${HOTE}/${vers(autre, 303)}`, { method: 'POST', body: 'x' });
    expect(s.vus.at(-1)!.corps).toBe('');
  });
  it('exactement le nombre permis', async () => {
    const s = await scene();
    const chaine = (n: number): string => (n ? `/${vers(chaine(n - 1))}` : '/fin');
    for (const [redirections, permis] of [[undefined, 3], [0, 0], [1, 1]] as const) {
      const o = redirections === undefined ? {} : { redirections };
      expect((await s.reseau.fetchSur('oidc', `https://${HOTE}${chaine(permis)}`, o)).status).toBe(200);
      await expect(s.reseau.fetchSur('oidc', `https://${HOTE}${chaine(permis + 1)}`, o)).rejects.toThrow('redirections');
    }
  });
});

describe('http et administrateur', () => {
  it('http seulement vers un hôte interne que l’administrateur a donné, et lui seul', async () => {
    const s = await scene(true);
    const admin = { parAdmin: true };
    expect((await s.reseau.fetchSur('oidc', `http://${INTERNE}/`, {}, admin)).status).toBe(200);
    expect((await s.reseau.fetchSur('oidc', `http://${INTERNE}/${vers('/fin')}`, {}, admin)).status).toBe(200);
    expect(s.ports.every((p) => p === 80)).toBe(true);
    for (const [url, qui, type] of [[`http://${INTERNE}/`, {}, 'oidc'], [`http://${INTERNE}/`, admin, 'smtp'], [`http://${HOTE}/`, admin, 'oidc'], [`ftp://${INTERNE}/`, admin, 'oidc'], [`http://nom@${INTERNE}/`, admin, 'oidc'], [`http://:mdp@${INTERNE}/`, admin, 'oidc']] as const) {
      await expect(s.reseau.fetchSur(type, url, {}, qui), url).rejects.toThrow();
    }
    // Une redirection vers un autre hôte perd le privilège.
    await expect(s.reseau.fetchSur('oidc', `http://${INTERNE}/${vers(`http://${HOTE}/`)}`, {}, admin)).rejects.toThrow();
  });
  it('un autre hôte, même nommé, ne profite pas de la redirection d’un hôte public', async () => {
    const s = await scene(true);
    const reseau = creerReseau(config({ HOTES_INTERNES_AUTORISES: `oidc:${INTERNE},oidc:${HOTE}` }), { resoudre: async () => ['127.0.0.1'], permettre: (a) => a === '127.0.0.1', port: (_, p) => s.reseau.port('oidc', p) });
    await expect(reseau.fetchSur('oidc', `http://${HOTE}/${vers(`http://${INTERNE}/`)}`, {}, { parAdmin: true })).rejects.toThrow('https');
  });
});

describe('réponse rendue', () => {
  it('statut, en-têtes et corps ; rien pour HEAD et les réponses sans corps', async () => {
    const s = await scene();
    for (const [statut, methode] of [[200, 'GET'], [201, 'POST'], [404, 'GET'], [200, 'HEAD'], [204, 'GET'], [205, 'GET'], [304, 'GET']] as const) {
      const r = await s.reseau.fetchSur('oidc', `https://${HOTE}/?s=${statut}`, { method: methode });
      expect(r.status).toBe(statut);
      expect(r.headers.get('x-un')).toBe('oui');
      expect(r.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
      expect(r.body === null, `${statut} ${methode}`).toBe(methode === 'HEAD' || [204, 205, 304].includes(statut));
    }
    expect(s.ports.every((p) => p === 443)).toBe(true);
  });
  it('une redirection sans adresse est rendue telle quelle', async () => {
    const s = await scene();
    expect((await s.reseau.fetchSur('oidc', `https://${HOTE}/?s=302`)).status).toBe(302);
  });
  it('la taille permise passe, un octet de plus non', async () => {
    const s = await scene();
    expect((await (await s.reseau.fetchSur('oidc', `https://${HOTE}/`, { tailleMax: 100 })).text())).toHaveLength(100);
    await expect(s.reseau.fetchSur('oidc', `https://${HOTE}/`, { tailleMax: 99 })).rejects.toThrow('grosse');
  });
});
