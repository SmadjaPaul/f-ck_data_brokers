import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Base } from '../base/ouvrir.js';

/** Le SEUL module qui lit la table `secrets`. */
export class Coffre {
  private readonly cle: Buffer;
  constructor(private readonly base: Base, cle: string) {
    this.cle = Buffer.from(hkdfSync('sha256', cle, '', 'chasse-aux-fantomes/coffre/v1', 32));
  }
  /** Le compte et le nom sont liés au chiffré : une valeur déplacée ne se déchiffre pas. */
  private lien(compteId: string, nom: string): Buffer {
    return Buffer.from(JSON.stringify([compteId, nom]));
  }
  async ecrire(compteId: string, nom: string, valeur: string): Promise<void> {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.cle, iv, { authTagLength: 16 }).setAAD(this.lien(compteId, nom));
    const corps = Buffer.concat([c.update(valeur, 'utf8'), c.final()]);
    const chiffre = 'v1.' + Buffer.concat([iv, c.getAuthTag(), corps]).toString('base64url');
    await this.base.insertInto('secrets').values({ compte_id: compteId, nom, chiffre }).onConflict((o) => o.columns(['compte_id', 'nom']).doUpdateSet({ chiffre })).execute();
  }
  /** null : rien, ou illisible (clé changée, valeur déplacée ou abîmée). La personne reliera à nouveau. */
  async lire(compteId: string, nom: string): Promise<string | null> {
    const ligne = await this.base.selectFrom('secrets').select('chiffre').where('compte_id', '=', compteId).where('nom', '=', nom).executeTakeFirst();
    if (!ligne?.chiffre.startsWith('v1.')) return null;
    try {
      const o = Buffer.from(ligne.chiffre.slice(3), 'base64url');
      const d = createDecipheriv('aes-256-gcm', this.cle, o.subarray(0, 12), { authTagLength: 16 }).setAAD(this.lien(compteId, nom)).setAuthTag(o.subarray(12, 28));
      return Buffer.concat([d.update(o.subarray(28)), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
  async effacer(compteId: string, nom: string): Promise<void> {
    await this.base.deleteFrom('secrets').where('compte_id', '=', compteId).where('nom', '=', nom).execute();
  }
  /** Les comptes actifs qui ont ce secret. */
  async comptes(nom: string): Promise<string[]> {
    const lignes = await this.base.selectFrom('secrets').innerJoin('comptes', 'comptes.id', 'secrets.compte_id').select('secrets.compte_id').where('secrets.nom', '=', nom).where('comptes.etat', '=', 'actif').execute();
    return lignes.map((l) => l.compte_id);
  }
}
