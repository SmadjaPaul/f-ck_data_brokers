/** Un annuaire OIDC de poche, sur localhost : découverte, clés, code + PKCE, jetons signés, « userinfo ». */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Membre { sub: string; name?: string; email?: string; groups?: string[] }

export async function fauxAnnuaire(client = { id: 'fantomes', secret: 'secret-de-test' }) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const codes = new Map<string, { membre: Membre; defi: string; nonce: string; redirection: string }>();
  const acces = new Map<string, Membre>();
  const etat = { membre: { sub: 'personne' } as Membre, emetteur: '', avecDefi: 0, panne: false };
  const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
  const jeton = (corps: object) => {
    const tete = `${b64({ alg: 'RS256', kid: 'k' })}.${b64(corps)}`;
    return `${tete}.${sign('sha256', Buffer.from(tete), privateKey).toString('base64url')}`;
  };

  const serveur = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url!, etat.emetteur);
      const repondre = (statut: number, corps: unknown, entetes: Record<string, string> = {}) => {
        res.writeHead(statut, { 'content-type': 'application/json', ...entetes });
        res.end(JSON.stringify(corps));
      };
      switch (url.pathname) {
        case '/.well-known/openid-configuration':
          return repondre(200, {
            issuer: etat.emetteur, authorization_endpoint: `${etat.emetteur}/entrer`, token_endpoint: `${etat.emetteur}/jeton`,
            userinfo_endpoint: `${etat.emetteur}/moi`, jwks_uri: `${etat.emetteur}/cles`, id_token_signing_alg_values_supported: ['RS256'],
          });
        case '/cles': return repondre(200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] });
        case '/entrer': {
          const code = randomUUID();
          const p = url.searchParams;
          if (p.get('code_challenge_method') === 'S256') etat.avecDefi++;
          codes.set(code, { membre: etat.membre, defi: p.get('code_challenge') ?? '', nonce: p.get('nonce') ?? '', redirection: p.get('redirect_uri')! });
          const retour = new URL(p.get('redirect_uri')!);
          retour.searchParams.set('code', code);
          retour.searchParams.set('state', p.get('state')!);
          return repondre(302, {}, { location: retour.toString() });
        }
        case '/jeton': {
          let brut = '';
          for await (const morceau of req) brut += String(morceau);
          const f = new URLSearchParams(brut);
          const lu = codes.get(f.get('code') ?? '');
          codes.delete(f.get('code') ?? '');
          const [id, secret] = req.headers.authorization?.startsWith('Basic ')
            ? Buffer.from(req.headers.authorization.slice(6), 'base64').toString().split(':')
            : [f.get('client_id'), f.get('client_secret')];
          const defi = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
          if (!lu || id !== client.id || secret !== client.secret || defi !== lu.defi || f.get('redirect_uri') !== lu.redirection) return repondre(400, { error: 'invalid_grant' });
          const acceder = randomUUID();
          acces.set(acceder, lu.membre);
          const t = Math.floor(Date.now() / 1000);
          return repondre(200, {
            access_token: acceder, token_type: 'Bearer', expires_in: 60,
            id_token: jeton({ iss: etat.emetteur, aud: client.id, sub: lu.membre.sub, name: lu.membre.name, email: lu.membre.email, nonce: lu.nonce, iat: t, exp: t + 60 }),
          });
        }
        // Les groupes ne sont donnés qu'ici, comme chez plusieurs annuaires.
        case '/moi': {
          const membre = acces.get(req.headers.authorization?.slice(7) ?? '');
          if (etat.panne) return repondre(503, {});
          return membre ? repondre(200, membre) : repondre(401, {});
        }
        default: return repondre(404, {});
      }
    })();
  });
  await new Promise<void>((pret) => serveur.listen(0, '127.0.0.1', pret));
  etat.emetteur = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
  return { etat, client, fermer: () => new Promise<void>((fini) => { serveur.closeAllConnections(); serveur.close(() => fini()); }) };
}
