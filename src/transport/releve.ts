import { createHash } from 'node:crypto';
import { Espace, type Outils } from '../coeur/espace.js';
import type { CourrierRecu, GenreReponse } from '../coeur/types.js';
import { analyser, TAILLE_MAX } from '../reponses/courrier.js';
import { lireReponse } from '../reponses/lire.js';
import { boiteImap, etatReleve, panneReleve, type AccesImap, type Boite } from './boite.js';
import type { TransportCourrier } from './index.js';

export interface OutilsReleve {
  outils: Outils;
  transport: TransportCourrier;
  /** Messages lus au plus par boîte et par passage. */
  parPassage?: number;
  /** Tests : une autre boîte que l'IMAP. */
  ouvrirBoite?: (acces: AccesImap) => Promise<Boite>;
  lire?: (texte: string) => GenreReponse;
  souci?: (e: unknown) => void;
}
export interface Bilan { lus: number; ranges: number; nonRattaches: number; echecs: number }

/** Lit les nouveaux messages. Ne marque rien, ne supprime rien, ne répond à rien. */
export async function relever(o: OutilsReleve): Promise<Bilan> {
  const bilan: Bilan = { lus: 0, ranges: 0, nonRattaches: 0, echecs: 0 };
  const commune = o.transport.adresseCommune !== null;
  const boites = commune ? [null] : await o.transport.comptesRelies();
  // L'échec d'une boîte n'arrête pas les autres.
  for (const compteId of boites) {
    const panne = panneReleve(o.outils.base, compteId);
    try {
      await uneBoite(o, compteId, bilan);
      await panne.effacer();
    } catch (e) {
      bilan.echecs++;
      if (await panne.lire() === null) await panne.ecrire(o.outils.horloge());
      o.souci?.(e);
    }
  }
  return bilan;
}

async function uneBoite(o: OutilsReleve, compteId: string | null, bilan: Bilan): Promise<void> {
  const acces = await o.transport.accesImap(compteId);
  if (!acces) return;
  const boite = await (o.ouvrirBoite ?? ((a) => boiteImap(o.transport.reseau, a)))(acces);
  try {
    const { uidvalidity, prochain } = await boite.ouvrir();
    const curseur = etatReleve(o.outils.base, compteId);
    const vu = await curseur.lire();
    let apres = vu?.uid ?? 0;
    let depuis: Date | undefined;
    // Jamais lue, ou renumérotée par le serveur : seulement le dernier mois. Les doublons sont écartés au rangement.
    if (!vu || vu.uidvalidity !== uidvalidity) {
      apres = 0;
      depuis = new Date((o.outils.horloge() - 31 * 86_400) * 1000);
    }
    const uids = await boite.uids(apres, depuis);
    for (const uid of uids.slice(0, o.parPassage ?? 50)) {
      const message = await boite.lire(uid, TAILLE_MAX);
      const courrier = message && await analyser(message.brut, message.recu);
      if (courrier) {
        bilan.lus++;
        const rangee = await ranger(o, compteId, courrier);
        if (rangee) bilan.ranges++;
        else if (compteId === null) bilan.nonRattaches++;
      }
      await curseur.ecrire({ uidvalidity, uid });
    }
    if (!uids.length) await curseur.ecrire({ uidvalidity, uid: Math.max(apres, prochain - 1) });
  } finally {
    await boite.fermer();
  }
}

/** Vrai si le courrier est chez quelqu'un. */
async function ranger(o: OutilsReleve, compteId: string | null, courrier: CourrierRecu): Promise<boolean> {
  const compte = compteId ?? await destinataire(o, courrier);
  const lire = o.lire ?? lireReponse;
  if (compte) {
    const espace = new Espace(o.outils, compte, { genre: 'service' });
    // Une réponse automatique ne refuse rien.
    const issue = await espace.recevoir(courrier, (t) => { const g = lire(t); return courrier.automatique && g === 'refus' ? 'recue' : g; });
    if (issue !== 'inconnue') return true;
  }
  // Boîte commune : on ne garde qu'une empreinte, pour compter. Le message reste dans la boîte.
  if (compteId === null) {
    const id = createHash('sha256').update(courrier.messageId).digest('hex');
    await o.outils.base.insertInto('non_rattaches').values({ id, recu: courrier.recu }).onConflict((c) => c.column('id').doNothing()).execute();
  }
  return false;
}

/** À qui est ce courrier de la boîte commune ? Un seul compte, ou personne. */
async function destinataire(o: OutilsReleve, courrier: CourrierRecu): Promise<string | null> {
  const base = o.outils.base;
  const [local, domaine] = o.transport.adresseCommune!.toLowerCase().split('@') as [string, string];
  const sousAdresses = courrier.a.flatMap((a) => {
    const [l = '', d = ''] = a.toLowerCase().split('@');
    const [avant, ref] = l.split('+');
    return d === domaine && avant === local.split('+')[0] && ref ? [ref.toUpperCase()] : [];
  });
  const essais: (() => Promise<{ compte_id: string }[]>)[] = [
    async () => courrier.references.length ? base.selectFrom('lettres').select('compte_id').where('message_id', 'in', courrier.references).where('etat', 'in', ['partie', 'a_verifier']).execute() : [],
    async () => sousAdresses.length ? base.selectFrom('demandes').select('compte_id').where('ref', 'in', sousAdresses).execute() : [],
    async () => {
      const mots = courrier.objet.toUpperCase().match(/\b[A-Z2-9]{8}\b/g)?.slice(0, 20);
      return mots ? base.selectFrom('demandes').select('compte_id').where('ref', 'in', mots).execute() : [];
    },
  ];
  for (const essai of essais) {
    const comptes = new Set((await essai()).map((l) => l.compte_id));
    // Des indices qui désignent deux personnes : on ne montre à aucune.
    if (comptes.size) return comptes.size === 1 ? [...comptes][0]! : null;
  }
  return null;
}

/** Pour l'administration : un nombre, jamais un contenu. */
export async function compterNonRattaches(base: Outils['base']): Promise<number> {
  const { n } = await base.selectFrom('non_rattaches').select((e) => e.fn.countAll<number>().as('n')).executeTakeFirstOrThrow();
  return Number(n);
}
