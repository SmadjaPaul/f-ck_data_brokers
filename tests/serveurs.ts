/** Des serveurs de courrier factices, en local, avec une autorité de certification inventée à chaque lancement. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as tls from 'node:tls';
import type { Essai } from '../src/connecteurs/reseau.js';
import { lireConfig, type Config } from '../src/config.js';

export const HOTE = 'courrier.example';

let faits: { ca: string; key: Buffer; cert: Buffer } | undefined;
export function certificats() {
  if (faits) return faits;
  const d = mkdtempSync(join(tmpdir(), 'tls-'));
  const f = (n: string) => join(d, n);
  const openssl = (...a: string[]) => execFileSync('openssl', a, { stdio: 'ignore' });
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-subj', '/CN=Autorite factice', '-addext', 'keyUsage=critical,keyCertSign');
  openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('s.key'), '-out', f('s.csr'), '-subj', `/CN=${HOTE}`);
  writeFileSync(f('ext'), `subjectAltName=DNS:${HOTE}`);
  openssl('x509', '-req', '-in', f('s.csr'), '-CA', f('ca.pem'), '-CAkey', f('ca.key'), '-CAcreateserial', '-days', '2', '-out', f('s.pem'), '-extfile', f('ext'));
  return (faits = { ca: f('ca.pem'), key: readFileSync(f('s.key')), cert: readFileSync(f('s.pem')) });
}

export function config(plus: Record<string, string> = {}): Config {
  return lireConfig({ URL_PUBLIQUE: 'http://localhost', CLE: 'une-cle-de-test-inventee-pour-les-tests', CA_PRIVEE_FICHIER: certificats().ca, ...plus });
}

async function ecouter(serveur: Server): Promise<number> {
  await new Promise<void>((r) => serveur.listen(0, '127.0.0.1', r));
  return (serveur.address() as AddressInfo).port;
}

export type Etape = 'banniere' | 'ehlo' | 'starttls' | 'auth' | 'mail' | 'rcpt' | 'data' | 'contenu' | 'fin' | 'apres';
/** Une réponse à la place de la normale, « coupe » (on ferme) ou « silence ». */
export type Scenario = Partial<Record<Etape, string>>;

export async function fauxSmtp(scenario: Scenario = {}, mode: 'tls' | 'starttls' | 'clair' = 'tls', groupe = false) {
  const recus: string[] = [];
  const commandes: string[] = [];
  const ouverts = new Set<Socket>();
  const { key, cert } = certificats();
  const session = (s: Socket, saluer: boolean, chiffre: boolean) => {
    ouverts.add(s);
    s.on('error', () => {});
    let tampon = '';
    let contenu: string | null = null;
    /** Vrai si la session continue normalement. */
    const dire = (etape: Etape, normal: string) => {
      const r = scenario[etape] ?? normal;
      if (r === 'coupe') { s.destroy(); return false; }
      if (r === 'silence') return false;
      s.write(r + '\r\n');
      return r === normal;
    };
    const ligne = (l: string) => {
      if (contenu !== null) {
        if (l !== '.') { contenu += l + '\r\n'; return; }
        const message = contenu;
        contenu = null;
        if (dire('fin', '250 2.0.0 pris')) recus.push(message);
        if (scenario.apres === 'coupe') s.destroy();
        return;
      }
      commandes.push(l);
      const c = l.slice(0, 4).toUpperCase();
      if (c === 'EHLO') dire('ehlo', `250-${HOTE}\r\n${mode === 'starttls' && !chiffre ? '250-STARTTLS\r\n' : ''}${groupe ? '250-PIPELINING\r\n' : ''}250 AUTH PLAIN`);
      else if (c === 'STAR') {
        if (mode !== 'starttls') { s.write('502 pas ici\r\n'); return; }
        if (!dire('starttls', '220 allez-y')) return;
        s.removeAllListeners('data');
        session(new tls.TLSSocket(s, { isServer: true, key, cert }), false, true);
      } else if (c === 'AUTH') dire('auth', '235 2.7.0 bienvenue');
      else if (c === 'MAIL') dire('mail', '250 ok');
      else if (c === 'RCPT') dire('rcpt', '250 ok');
      else if (c === 'DATA') { if (dire('data', '354 envoyez')) contenu = ''; }
      else if (c === 'QUIT') s.end('221 au revoir\r\n');
      else s.write('250 ok\r\n');
    };
    s.on('data', (m: Buffer) => {
      // La coupure au milieu du contenu : dès les premiers octets reçus.
      if (contenu !== null && scenario.contenu === 'coupe') { s.destroy(); return; }
      tampon += m.toString('utf8');
      for (let i = tampon.indexOf('\r\n'); i >= 0; i = tampon.indexOf('\r\n')) {
        const l = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        ligne(l);
      }
    });
    if (saluer) dire('banniere', `220 ${HOTE} ESMTP`);
  };
  const serveur = mode === 'tls' ? tls.createServer({ key, cert }, (s) => session(s, true, true)) : createServer((s) => session(s, true, false));
  serveur.on('tlsClientError', () => {});
  const port = await ecouter(serveur);
  return { port, recus, commandes, fermer: () => { for (const s of ouverts) s.destroy(); serveur.close(); } };
}

/** Juste assez d'IMAP pour ImapFlow : ouvrir en lecture seule, chercher, lire. */
export async function fauxImap(messages: { uid: number; brut: string }[] = [], motDePasse = 'secret-app', uidvalidity = 7) {
  const commandes: string[] = [];
  const ouverts = new Set<Socket>();
  const { key, cert } = certificats();
  const serveur = tls.createServer({ key, cert }, (s) => {
    ouverts.add(s);
    s.on('error', () => {});
    let tampon = '';
    let attente = '';
    const dire = (l: string) => s.write(l + '\r\n');
    s.on('data', (m: Buffer) => {
      tampon += m.toString('latin1');
      for (let i = tampon.indexOf('\r\n'); i >= 0; i = tampon.indexOf('\r\n')) {
        const l = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        commandes.push(l);
        const verifier = (etiquette: string, donne: string) => dire(donne.includes(motDePasse) ? `${etiquette} OK identifié` : `${etiquette} NO [AUTHENTICATIONFAILED] refus`);
        if (attente) { verifier(attente, Buffer.from(l, 'base64').toString()); attente = ''; continue; }
        const [t = '', verbe = '', ...reste] = l.split(' ');
        const v = verbe.toUpperCase();
        const arg = reste.join(' ');
        if (v === 'CAPABILITY') { dire('* CAPABILITY IMAP4rev1 AUTH=PLAIN'); dire(`${t} OK`); }
        else if (v === 'LOGIN') verifier(t, arg);
        else if (v === 'AUTHENTICATE') { attente = t; dire('+'); }
        else if (v === 'SELECT' || v === 'EXAMINE') {
          dire(`* ${messages.length} EXISTS`);
          dire(`* OK [UIDVALIDITY ${uidvalidity}] ok`);
          dire(`* OK [UIDNEXT ${Math.max(0, ...messages.map((x) => x.uid)) + 1}] ok`);
          dire(`${t} OK [${v === 'EXAMINE' ? 'READ-ONLY' : 'READ-WRITE'}] ok`);
        } else if (v === 'UID' && /^SEARCH/i.test(arg)) {
          const depuis = Number(/(\d+):\*/.exec(arg)?.[1] ?? 1);
          const dernier = Math.max(0, ...messages.map((x) => x.uid));
          dire(`* SEARCH ${messages.filter((x) => x.uid >= Math.min(depuis, dernier)).map((x) => x.uid).join(' ')}`);
          dire(`${t} OK`);
        } else if (v === 'UID' && /^FETCH/i.test(arg)) {
          const uid = Number(arg.split(' ')[1]);
          const max = Number(/<0\.(\d+)>/.exec(arg)?.[1] ?? 1e9);
          const message = messages.find((x) => x.uid === uid);
          if (message) {
            const octets = Buffer.from(message.brut).subarray(0, max);
            s.write(`* ${messages.indexOf(message) + 1} FETCH (UID ${uid} INTERNALDATE "01-Jan-2027 10:00:00 +0000" BODY[]<0> {${octets.length}}\r\n`);
            s.write(octets);
            dire(')');
          }
          dire(`${t} OK`);
        } else if (v === 'LOGOUT') { dire('* BYE'); s.end(`${t} OK\r\n`); }
        else dire(`${t} OK`);
      }
    });
    dire('* OK IMAP4rev1 prêt');
  });
  serveur.on('tlsClientError', () => {});
  const port = await ecouter(serveur);
  return { port, commandes, messages, fermer: () => { for (const s of ouverts) s.destroy(); serveur.close(); } };
}

/** Le nom inventé mène au serveur local ; la boucle locale n'est ouverte que pour lui. */
export const essai = (ports: { smtp?: number; imap?: number }, delai = 2000): Essai => ({
  resoudre: async () => ['127.0.0.1'],
  permettre: (a) => a === '127.0.0.1',
  port: (type, port) => ports[type as 'smtp' | 'imap'] ?? port,
  delai,
});
