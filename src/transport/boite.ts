import { isIP } from 'node:net';
import { ImapFlow } from 'imapflow';
import type { Base } from '../base/ouvrir.js';
import type { Reseau } from '../connecteurs/reseau.js';
import type { Serveur } from './smtp.js';

export interface AccesImap extends Serveur { parAdmin: boolean }
export interface Message { brut: Buffer; recu: number }
/** Une boîte aux lettres, en lecture seule. */
export interface Boite {
  ouvrir(): Promise<{ uidvalidity: string; prochain: number }>;
  /** Les UID plus grands que `apres`, dans l'ordre, et arrivés depuis `depuis` s'il est donné. */
  uids(apres: number, depuis?: Date): Promise<number[]>;
  /** Au plus `tailleMax` octets ; rien n'est marqué comme lu. */
  lire(uid: number, tailleMax: number): Promise<Message | null>;
  fermer(): Promise<void>;
}

export async function boiteImap(reseau: Reseau, a: AccesImap): Promise<Boite> {
  const ip = await reseau.resoudre('imap', a.hote, a.port, { parAdmin: a.parAdmin });
  const delai = reseau.delai ?? 60_000;
  const client = new ImapFlow({
    host: ip, port: reseau.port('imap', a.port), secure: true, auth: { user: a.utilisateur, pass: a.motDePasse }, logger: false,
    tls: { rejectUnauthorized: true, ...(reseau.ca ? { ca: reseau.ca } : {}) }, ...(isIP(a.hote) ? {} : { servername: a.hote }),
    connectionTimeout: delai, greetingTimeout: delai, socketTimeout: delai, disableAutoIdle: true, disableCompression: true,
    // Une ligne ou un littéral démesurés d'un serveur hostile coupent la connexion.
    maxLineLength: 1_000_000, maxLiteralSize: 4_000_000,
  });
  // Sans écouteur, une coupure ferait tomber le processus.
  client.on('error', () => {});
  return {
    async ouvrir() {
      await client.connect();
      // readOnly : EXAMINE, aucun drapeau ne peut changer.
      const boite = await client.mailboxOpen('INBOX', { readOnly: true });
      return { uidvalidity: String(boite.uidValidity), prochain: boite.uidNext };
    },
    async uids(apres, depuis) {
      const trouves = await client.search({ uid: `${apres + 1}:*`, ...(depuis ? { since: depuis } : {}) }, { uid: true });
      // Une recherche refusée ne doit pas faire avancer le curseur.
      if (trouves === false || trouves === undefined) throw new Error('Recherche IMAP refusée');
      // « n:* » rend le dernier message même s'il est plus ancien que n.
      return trouves.filter((u) => u > apres).sort((x, y) => x - y);
    },
    async lire(uid, tailleMax) {
      const m = await client.fetchOne(String(uid), { source: { maxLength: tailleMax }, internalDate: true }, { uid: true });
      if (!m || !m.source) return null;
      const date = new Date(m.internalDate ?? Date.now()).getTime();
      return { brut: m.source.subarray(0, tailleMax), recu: Math.floor((Number.isFinite(date) ? date : Date.now()) / 1000) };
    },
    async fermer() {
      try { await client.logout(); } catch { client.close(); }
    },
  };
}

export interface Curseur { uidvalidity: string; uid: number }
/** Une petite valeur propre à une boîte : dans les réglages de la personne, ou globale pour la boîte commune. */
function memoire<T>(base: Base, compteId: string | null, cle: string) {
  return {
    async lire(): Promise<T | null> {
      const ligne = compteId === null
        ? await base.selectFrom('globaux').select('valeur').where('cle', '=', cle).executeTakeFirst()
        : await base.selectFrom('reglages').select('valeur').where('compte_id', '=', compteId).where('cle', '=', cle).executeTakeFirst();
      return ligne ? (JSON.parse(ligne.valeur) as T) : null;
    },
    async ecrire(v: T): Promise<void> {
      const valeur = JSON.stringify(v);
      if (compteId === null) await base.insertInto('globaux').values({ cle, valeur }).onConflict((o) => o.column('cle').doUpdateSet({ valeur })).execute();
      else await base.insertInto('reglages').values({ compte_id: compteId, cle, valeur }).onConflict((o) => o.columns(['compte_id', 'cle']).doUpdateSet({ valeur })).execute();
    },
    async effacer(): Promise<void> {
      if (compteId === null) await base.deleteFrom('globaux').where('cle', '=', cle).execute();
      else await base.deleteFrom('reglages').where('compte_id', '=', compteId).where('cle', '=', cle).execute();
    },
  };
}
/** Jusqu'où la boîte a été lue. */
export const etatReleve = (base: Base, compteId: string | null) => memoire<Curseur>(base, compteId, 'releve');
/** Depuis quand la boîte ne se lit plus. Rien : la dernière lecture a réussi. */
export const panneReleve = (base: Base, compteId: string | null) => memoire<number>(base, compteId, 'releve_panne');
