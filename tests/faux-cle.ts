/** Un authentificateur WebAuthn logiciel, juste assez pour enregistrer une clé et s'en servir. */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

const sha = (x: string | Buffer) => createHash('sha256').update(x).digest();
/** CBOR réduit à ce qu'il nous faut : entiers, octets, textes et tables. */
function cbor(x: number | string | Buffer | Map<number | string, unknown>): Buffer {
  const tete = (majeur: number, n: number) => (n < 24 ? Buffer.from([(majeur << 5) | n]) : n < 256 ? Buffer.from([(majeur << 5) | 24, n]) : Buffer.from([(majeur << 5) | 25, n >> 8, n & 255]));
  if (typeof x === 'number') return x >= 0 ? tete(0, x) : tete(1, -1 - x);
  if (typeof x === 'string') return Buffer.concat([tete(3, Buffer.byteLength(x)), Buffer.from(x)]);
  if (Buffer.isBuffer(x)) return Buffer.concat([tete(2, x.length), x]);
  return Buffer.concat([tete(5, x.size), ...[...x].flatMap(([k, v]) => [cbor(k), cbor(v as number)])]);
}

export interface Cle { id: Buffer; privee: KeyObject; compteur: number }
const donnees = (rp: string, drapeaux: number, compteur: number, suite = Buffer.alloc(0)) => {
  const n = Buffer.alloc(4);
  n.writeUInt32BE(compteur);
  return Buffer.concat([sha(rp), Buffer.from([drapeaux]), n, suite]);
};
const client = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

export function creerCle(o: { challenge: string; rp: { id: string } }, origine: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(32);
  const publique = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')]]));
  const taille = Buffer.from([0, id.length]);
  // Drapeaux : présence, vérification de la personne, données d'identification jointes.
  const auth = donnees(o.rp.id, 0x45, 0, Buffer.concat([Buffer.alloc(16), taille, id, publique]));
  const attestation = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', auth]]));
  return {
    cle: { id, privee: privateKey, compteur: 0 } as Cle,
    reponse: {
      id: id.toString('base64url'), rawId: id.toString('base64url'), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: client('webauthn.create', o.challenge, origine).toString('base64url'), attestationObject: attestation.toString('base64url'), transports: ['internal'] },
    },
  };
}

export function signer(cle: Cle, o: { challenge: string }, rp: string, origine: string) {
  const auth = donnees(rp, 0x05, ++cle.compteur);
  const vu = client('webauthn.get', o.challenge, origine);
  return {
    id: cle.id.toString('base64url'), rawId: cle.id.toString('base64url'), type: 'public-key', clientExtensionResults: {},
    response: { clientDataJSON: vu.toString('base64url'), authenticatorData: auth.toString('base64url'), signature: sign('sha256', Buffer.concat([auth, sha(vu)]), cle.privee).toString('base64url') },
  };
}
