import { readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { request as requeteHttp, type IncomingMessage } from 'node:http';
import { request as requeteHttps } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { getCACertificates } from 'node:tls';
import type { Config } from '../config.js';
import { Souci } from '../erreurs.js';

/**
 * Toute connexion sortante vers une adresse choisie par quelqu'un passe ici (défense SSRF) :
 * on résout, on vérifie CHAQUE adresse, puis on se connecte à l'adresse vérifiée, jamais au nom.
 */

/** Réservé aux tests : aucune variable d'environnement ne le remplit. */
export interface Essai {
  resoudre?: (hote: string) => Promise<string[]>;
  /** Laisse passer une adresse normalement interdite (le serveur factice local). */
  permettre?: (adresse: string) => boolean;
  /** Le port réellement joint, à la place de celui demandé. */
  port?: (type: string, port: number) => number;
  delai?: number;
}

const liste = (ipv4: [string, number][], ipv6: [string, number][]) => {
  const l = new BlockList();
  for (const [a, n] of ipv4) l.addSubnet(a, n, 'ipv4');
  for (const [a, n] of ipv6) l.addSubnet(a, n, 'ipv6');
  return l;
};

/** Jamais, même pour l'administrateur : cette machine, le lien local, les métadonnées des nuages, la diffusion. */
const JAMAIS = liste(
  [['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4], ['100.100.100.200', 32], ['168.63.129.16', 32]],
  [['::', 127], ['fe80::', 10], ['ff00::', 8], ['fd00:ec2::254', 128], ['fd20:ce::254', 128]],
);
/** Réseaux internes : seulement pour un hôte que l'administrateur a nommé. */
const PRIVEES = liste([['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]], [['fc00::', 7]]);
/** Ce qui n'est pas l'Internet public. En IPv6, seul 2000::/3 est public, moins les blocs spéciaux. */
const SPECIALES = liste(
  [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]],
  // IETF (dont Teredo), documentation, 6to4.
  [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]],
);
const MONDIALES = liste([], [['2000::', 3]]);

/** Vraie pour une adresse de l'Internet public. Les IPv4 déguisées en IPv6 (mappées, NAT64) sont hors de 2000::/3. */
export function adressePublique(adresse: string): boolean {
  const famille = isIP(adresse);
  if (famille === 4) return !SPECIALES.check(adresse, 'ipv4') && !JAMAIS.check(adresse, 'ipv4');
  if (famille !== 6 || adresse.includes('%')) return false;
  return MONDIALES.check(adresse, 'ipv6') && !SPECIALES.check(adresse, 'ipv6') && !JAMAIS.check(adresse, 'ipv6');
}
/** Ce que l'administrateur peut ouvrir en plus : les réseaux privés, rien d'autre. */
function adresseInterne(adresse: string): boolean {
  const type = isIP(adresse) === 4 ? 'ipv4' : 'ipv6';
  return isIP(adresse) !== 0 && !adresse.includes('%') && !JAMAIS.check(adresse, type) && (PRIVEES.check(adresse, type) || adressePublique(adresse));
}

const REFUS = 'Cette adresse de serveur n’est pas autorisée.';

/** Le nom en une seule écriture, ou un refus : « 2130706433 » ou « 0x7f.1 » sont des IP déguisées. */
export function normaliserHote(brut: string): string {
  const hote = brut.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  if (isIP(hote) && !hote.includes('%')) return hote;
  const parties = hote.split('.');
  const valide = hote.length <= 253 && parties.every((p) => /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/.test(p));
  if (!valide || /^(\d+|0x[0-9a-f]*)$/.test(parties.at(-1)!)) throw new Souci(REFUS);
  return hote;
}

export interface OptionsFetch {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  /** Millisecondes, redirections comprises. */
  delai?: number;
  tailleMax?: number;
  redirections?: number;
}
export interface ParAdmin { parAdmin?: boolean }

export type Reseau = ReturnType<typeof creerReseau>;

export function creerReseau(config: Pick<Config, 'HOTES_INTERNES_AUTORISES' | 'CA_PRIVEE'>, essai: Essai = {}) {
  const ca = config.CA_PRIVEE ? [...getCACertificates('default'), readFileSync(config.CA_PRIVEE, 'utf8')] : undefined;
  const internes = new Set(config.HOTES_INTERNES_AUTORISES.map((v) => v.toLowerCase().replace(/\.$/, '')));
  /** Seul un hôte venu de la configuration (parAdmin) profite de la liste. */
  const interne = (type: string, hote: string, { parAdmin }: ParAdmin) => parAdmin === true && internes.has(`${type}:${hote}`);

  async function dns(hote: string): Promise<string[]> {
    if (isIP(hote)) return [hote];
    if (essai.resoudre) return essai.resoudre(hote);
    let minuteur: NodeJS.Timeout | undefined;
    const trop = new Promise<never>((_, rejeter) => { minuteur = setTimeout(() => rejeter(new Error('DNS')), 10_000); });
    try {
      return (await Promise.race([lookup(hote, { all: true, verbatim: true }), trop])).map((a) => a.address);
    } catch {
      throw new Souci('Ce nom de serveur est introuvable.');
    } finally { clearTimeout(minuteur); }
  }

  /** Une adresse IP vérifiée. On s'y connecte avec servername = hote : un DNS qui change ensuite n'y peut rien. */
  async function resoudre(type: string, nom: string, port: number, options: ParAdmin = {}): Promise<string> {
    const hote = normaliserHote(nom);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Souci(REFUS);
    const adresses = await dns(hote);
    const permise = interne(type, hote, options) ? adresseInterne : adressePublique;
    // Une seule adresse interdite suffit : un nom qui mêle public et privé est suspect.
    if (!adresses.length || !adresses.every((a) => permise(a) || essai.permettre?.(a))) throw new Souci(REFUS);
    return adresses[0]!;
  }

  /** fetch pour une adresse qu'on ne maîtrise pas : https, adresse vérifiée à chaque saut, délai et taille bornés. */
  async function fetchSur(type: string, adresse: string | URL, o: OptionsFetch = {}, admin: ParAdmin = {}): Promise<Response> {
    const tailleMax = o.tailleMax ?? 2_000_000;
    const signal = AbortSignal.timeout(o.delai ?? 15_000);
    let url = new URL(adresse);
    let methode = (o.method ?? 'GET').toUpperCase();
    let corps = o.body;
    let entetes: Record<string, string> = Object.fromEntries(Object.entries(o.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const depart = url.hostname;
    for (let saut = 0; ; saut++) {
      const hote = normaliserHote(url.hostname);
      // Une redirection vers un autre hôte ne vient pas de l'administrateur.
      const options = { parAdmin: admin.parAdmin === true && url.hostname === depart };
      if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && interne(type, hote, options)))) throw new Souci('Seules les adresses https sont permises.');
      const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
      const ip = await resoudre(type, hote, port, options);
      const viser: LookupFunction = (_h, choix, rendre) => {
        if (choix.all) rendre(null, [{ address: ip, family: isIP(ip) }]);
        else rendre(null, ip, isIP(ip));
      };
      const reponse = await new Promise<IncomingMessage>((rendre, rejeter) => {
        const q = (url.protocol === 'https:' ? requeteHttps : requeteHttp)({
          protocol: url.protocol, hostname: hote, port: essai.port?.(type, port) ?? port, path: url.pathname + url.search, method: methode,
          headers: { 'accept-encoding': 'identity', ...entetes, host: url.host }, lookup: viser, agent: false, signal, ...(ca ? { ca } : {}), rejectUnauthorized: true,
        }, rendre);
        q.on('error', rejeter);
        q.end(corps);
      });
      const statut = reponse.statusCode ?? 0;
      const suivante = [301, 302, 303, 307, 308].includes(statut) ? reponse.headers.location : undefined;
      if (suivante) {
        reponse.destroy();
        if (saut >= (o.redirections ?? 3)) throw new Souci('Trop de redirections.');
        const neuve = new URL(suivante, url);
        if (statut === 303 || ((statut === 301 || statut === 302) && methode === 'POST')) {
          methode = 'GET';
          corps = undefined;
          delete entetes['content-type'];
          delete entetes['content-length'];
        }
        if (neuve.origin !== url.origin) {
          // Ni les jetons ni le corps ne suivent vers un autre serveur.
          if (corps !== undefined) throw new Souci('Redirection refusée.');
          entetes = Object.fromEntries(Object.entries(entetes).filter(([k]) => ['accept', 'user-agent'].includes(k)));
        }
        url = neuve;
        continue;
      }
      const morceaux: Buffer[] = [];
      let taille = 0;
      for await (const m of reponse as AsyncIterable<Buffer>) {
        taille += m.length;
        if (taille > tailleMax) {
          reponse.destroy();
          throw new Souci('La réponse du serveur est trop grosse.');
        }
        morceaux.push(m);
      }
      const recus = new Headers();
      for (let i = 0; i < reponse.rawHeaders.length; i += 2) recus.append(reponse.rawHeaders[i]!, reponse.rawHeaders[i + 1]!);
      const vide = methode === 'HEAD' || [204, 205, 304].includes(statut);
      return new Response(vide ? null : Buffer.concat(morceaux), { status: statut, headers: recus });
    }
  }

  return { resoudre, fetchSur, ca, port: (type: string, port: number) => essai.port?.(type, port) ?? port, delai: essai.delai };
}
