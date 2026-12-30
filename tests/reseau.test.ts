import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { adressePublique, creerReseau, type Essai } from '../src/connecteurs/reseau.js';
import { certificats, config, HOTE } from './serveurs.js';

const PUBLIQUE = '93.184.215.14';
const INTERDITES = [
  '127.0.0.1', '127.255.255.254', '0.0.0.0', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '169.254.169.254', '100.100.100.200', '168.63.129.16',
  '192.0.2.1', '198.51.100.1', '203.0.113.1', '198.18.0.1', '192.0.0.8', '192.88.99.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
  '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', `::ffff:${PUBLIQUE}`, '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b:1::a00:1', '2002:7f00:1::', '2002:a00:1::',
  '2001::1', '2001:db8::1', '3fff::1', 'fc00::1', 'fd00:ec2::254', 'fe80::1', 'fe80::1%eth0', 'ff02::1', '100::1',
];
const PERMISES = [PUBLIQUE, '1.1.1.1', '2606:4700:4700::1111', '2a00:1450:4007:80b::200e'];

const reseau = (adresses: string[], internes = '', essai: Essai = {}) => creerReseau(config({ HOTES_INTERNES_AUTORISES: internes }), { resoudre: async () => adresses, ...essai });

describe('adresses', () => {
  it('seul l’Internet public passe', async () => {
    for (const a of INTERDITES) {
      expect(adressePublique(a), a).toBe(false);
      await expect(reseau([a]).resoudre('smtp', HOTE, 465), a).rejects.toThrow();
    }
    for (const a of PERMISES) expect(await reseau([a]).resoudre('smtp', HOTE, 465)).toBe(a);
  });
  it('une seule adresse interdite parmi d’autres suffit à refuser', async () => {
    await expect(reseau([PUBLIQUE, '10.0.0.1']).resoudre('smtp', HOTE, 465)).rejects.toThrow();
    await expect(reseau([]).resoudre('smtp', HOTE, 465)).rejects.toThrow();
  });
  it('les écritures exotiques d’une IP sont refusées, même sans faux DNS', async () => {
    const r = creerReseau(config());
    for (const hote of ['127.0.0.1', '[::1]', '2130706433', '0x7f000001', '0x7f.0.0.1', '017700000001', '127.1', '127.0.0.1.', '0', '::ffff:127.0.0.1', 'localhost', 'a@b', 'a b', 'fe80::1%lo', 'exemple.example/x', '']) {
      await expect(r.resoudre('smtp', hote, 465), hote).rejects.toThrow();
    }
  });
  it('hôte interne : listé par type, et seulement si l’administrateur l’a donné', async () => {
    const r = reseau(['10.1.2.3'], `smtp:${HOTE}`);
    expect(await r.resoudre('smtp', HOTE.toUpperCase(), 465, { parAdmin: true })).toBe('10.1.2.3');
    await expect(r.resoudre('smtp', HOTE, 465)).rejects.toThrow();
    await expect(r.resoudre('imap', HOTE, 993, { parAdmin: true })).rejects.toThrow();
    await expect(r.resoudre('smtp', 'autre.example', 465, { parAdmin: true })).rejects.toThrow();
  });
  it('bouclage et métadonnées : jamais, même pour l’administrateur', async () => {
    for (const a of ['127.0.0.1', '::1', '169.254.169.254', '::ffff:169.254.169.254', 'fd00:ec2::254', 'fe80::1', '0.0.0.0', '100.100.100.200', '64:ff9b::a9fe:a9fe', '2002:a9fe:a9fe::']) {
      await expect(reseau([a], `smtp:${HOTE}`).resoudre('smtp', HOTE, 465, { parAdmin: true }), a).rejects.toThrow();
    }
  });
});

describe('fetchSur', () => {
  let fermer = () => {};
  afterEach(() => fermer());
  async function serveur() {
    const { key, cert } = certificats();
    const vus: { url: string; autorisation: string | undefined }[] = [];
    const s = createServer({ key, cert }, (q, r) => {
      vus.push({ url: q.url ?? '', autorisation: q.headers.authorization });
      const vers = new URL(q.url ?? '/', 'https://x.example').searchParams.get('vers');
      if (vers) r.writeHead(302, { location: vers }).end();
      else if (q.url === '/gros') r.end('x'.repeat(5000));
      else if (q.url === '/lent') return;
      else r.end('bonjour');
    });
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
    fermer = () => { s.closeAllConnections(); s.close(); };
    const port = (s.address() as AddressInfo).port;
    return { vus, essai: { permettre: (a: string) => a === '127.0.0.1', port: () => port } satisfies Essai };
  }
  const local = async (essai: Essai, adresses: Record<string, string> = {}, internes = '') =>
    creerReseau(config({ HOTES_INTERNES_AUTORISES: internes }), { ...essai, resoudre: async (h) => [adresses[h] ?? '127.0.0.1'] });

  it('répond, avec le certificat vérifié contre le nom', async () => {
    const s = await serveur();
    const r = await local(s.essai);
    expect(await (await r.fetchSur('oidc', `https://${HOTE}/`)).text()).toBe('bonjour');
    await expect(r.fetchSur('oidc', 'https://autre.example/')).rejects.toThrow();
  });
  it('https seulement, sans identifiants dans l’adresse', async () => {
    const r = await local((await serveur()).essai);
    for (const url of [`http://${HOTE}/`, `file:///etc/passwd`, `https://nom:mdp@${HOTE}/`]) await expect(r.fetchSur('oidc', url), url).rejects.toThrow();
  });
  it('chaque saut est revérifié : redirection vers l’intérieur refusée', async () => {
    const s = await serveur();
    const r = await local(s.essai, { 'interne.example': '10.0.0.5' }, 'oidc:interne.example');
    for (const vers of ['https://interne.example/', 'https://169.254.169.254/', 'https://[::1]/', `http://${HOTE}/`, 'file:///etc/passwd']) {
      await expect(r.fetchSur('oidc', `https://${HOTE}/?vers=${encodeURIComponent(vers)}`, {}, { parAdmin: true }), vers).rejects.toThrow();
    }
    await expect(r.fetchSur('oidc', `https://${HOTE}/?vers=${encodeURIComponent(`/?vers=/?vers=%2F%3Fvers%3D%2F%3Fvers%3D%2F`)}`, { redirections: 1 })).rejects.toThrow('redirections');
  });
  it('le jeton ne suit pas vers un autre serveur', async () => {
    const s = await serveur();
    const r = await local(s.essai);
    await r.fetchSur('oidc', `https://${HOTE}/?vers=/suite`, { headers: { Authorization: 'Bearer j' } });
    expect(s.vus.at(-1)!.autorisation).toBe('Bearer j');
    await expect(r.fetchSur('oidc', `https://${HOTE}/?vers=https://autre.example/`, { headers: { Authorization: 'Bearer j' } })).rejects.toThrow(); // certificat d'un autre nom
    expect(s.vus.filter((v) => v.url === '/')).toEqual([]);
  });
  it('rebinding : l’adresse vérifiée est celle qu’on joint, le DNS n’est lu qu’une fois', async () => {
    const s = await serveur();
    let appels = 0;
    const r = creerReseau(config(), { ...s.essai, resoudre: async () => [appels++ ? '10.0.0.1' : '127.0.0.1'] });
    expect((await r.fetchSur('oidc', `https://${HOTE}/`)).status).toBe(200);
    expect(appels).toBe(1);
    await expect(r.fetchSur('oidc', `https://${HOTE}/`)).rejects.toThrow();
  });
  it('taille et délai bornés', async () => {
    const r = await local((await serveur()).essai);
    await expect(r.fetchSur('oidc', `https://${HOTE}/gros`, { tailleMax: 100 })).rejects.toThrow('grosse');
    await expect(r.fetchSur('oidc', `https://${HOTE}/lent`, { delai: 200 })).rejects.toThrow();
  });
});
