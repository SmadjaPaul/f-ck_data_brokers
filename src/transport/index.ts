import { isIP } from 'node:net';
import { z } from 'zod';
import type { Base } from '../base/ouvrir.js';
import type { Config } from '../config.js';
import { creerReseau, type Essai, type Reseau } from '../connecteurs/reseau.js';
import type { Envoi, Transport, Verdict } from '../coeur/types.js';
import { Souci } from '../erreurs.js';
import { Coffre } from './coffre.js';
import { envoyerSmtp, essayerSmtp, type Serveur } from './smtp.js';
import { boiteImap, etatReleve, panneReleve, type AccesImap } from './boite.js';

const serveur = (ports: number[]) => z.object({
  hote: z.string().trim().min(1).max(253),
  port: z.coerce.number().int().refine((p) => ports.includes(p), `port permis : ${ports.join(' ou ')}`),
  utilisateur: z.string().min(1).max(320),
  motDePasse: z.string().min(1).max(500),
});
const Messagerie = z.object({ expediteur: z.email().max(254), smtp: serveur([465, 587]), imap: serveur([993]) });
export type Messagerie = z.output<typeof Messagerie>;
const SECRET = 'messagerie';

export interface EtatMessagerie {
  mode: Config['TRANSPORT'];
  reliee: boolean;
  expediteur?: string;
  smtp?: Omit<Serveur, 'motDePasse'>;
  imap?: Omit<Serveur, 'motDePasse'>;
}

export interface OutilsTransport {
  base: Base;
  config: Config;
  /** Tests seulement. */
  essai?: Essai;
}

export type TransportCourrier = ReturnType<typeof creerTransport>;

/**
 * Envoyer et recevoir. `relier` et `delier` reviennent à la personne, depuis le web, avec son propre compte ;
 * après un changement d'expéditeur, l'appelant appelle `espace.reecrire()`.
 */
export function creerTransport({ base, config, essai }: OutilsTransport) {
  const reseau: Reseau = creerReseau(config, essai);
  const coffre = new Coffre(base, config.CLE);
  const commun = config.TRANSPORT === 'expediteur_unique';

  async function messagerie(compteId: string): Promise<Messagerie | null> {
    const clair = await coffre.lire(compteId, SECRET);
    return clair ? (JSON.parse(clair) as Messagerie) : null;
  }
  const smtpCommun = (): Serveur => ({ hote: config.SMTP_HOTE!, port: config.SMTP_PORT, utilisateur: config.SMTP_UTILISATEUR!, motDePasse: config.SMTP_MOT_DE_PASSE! });

  async function identite(compteId: string, ref: string): Promise<{ expediteur: string; reponseA: string } | null> {
    if (commun) {
      const [local, domaine] = config.EXPEDITEUR!.split('@') as [string, string];
      return { expediteur: config.EXPEDITEUR!, reponseA: `${local.split('+')[0]}+${ref}@${domaine}` };
    }
    const m = await messagerie(compteId);
    return m ? { expediteur: m.expediteur, reponseA: m.expediteur } : null;
  }

  async function envoyer(compteId: string, envoi: Envoi): Promise<Verdict> {
    const m = commun ? null : await messagerie(compteId);
    const s = commun ? smtpCommun() : m?.smtp;
    if (!s) return { etat: 'plus_tard', erreur: 'La messagerie n’est plus reliée.' };
    return envoyerSmtp(reseau, s, envoi, { parAdmin: commun });
  }

  /** L'accès IMAP d'une personne (boîte personnelle) ou de la boîte commune. */
  async function accesImap(compteId: string | null): Promise<AccesImap | null> {
    if (compteId === null) {
      return commun && config.IMAP_HOTE ? { ...smtpCommun(), hote: config.IMAP_HOTE, port: config.IMAP_PORT, parAdmin: true } : null;
    }
    const m = commun ? null : await messagerie(compteId);
    return m ? { ...m.imap, parAdmin: false } : null;
  }

  async function relier(compteId: string, valeur: unknown): Promise<void> {
    if (commun) throw new Souci('rienARelier', 409);
    const lu = Messagerie.safeParse(valeur);
    // Le champ et la raison, jamais la valeur : elle peut être un mot de passe.
    if (!lu.success) throw new Souci('messagerieIncomplete', 400, lu.error.issues.map((i) => i.path.join(' ')).join(', '));
    const m = lu.data;
    for (const s of [m.smtp, m.imap]) if (!isIP(s.hote)) s.hote = s.hote.toLowerCase();
    try {
      await essayerSmtp(reseau, m.smtp, {});
    } catch (e) {
      throw e instanceof Souci ? e : new Souci('smtpEnPanne');
    }
    let depart;
    try {
      const boite = await boiteImap(reseau, { ...m.imap, parAdmin: false });
      try { depart = await boite.ouvrir(); } finally { await boite.fermer(); }
    } catch (e) {
      throw e instanceof Souci ? e : new Souci('imapEnPanne');
    }
    const avant = await messagerie(compteId);
    const releve = etatReleve(base, compteId);
    // La même boîte (nouveau mot de passe) : on reprend où on en était, sinon les réponses arrivées pendant la panne seraient perdues.
    const reprend = avant?.imap.hote === m.imap.hote && avant.imap.utilisateur === m.imap.utilisateur && await releve.lire() !== null;
    await coffre.ecrire(compteId, SECRET, JSON.stringify(m));
    // Sinon, on ne lira que ce qui arrive à partir de maintenant : le reste de la boîte ne nous regarde pas.
    if (!reprend) await releve.ecrire({ uidvalidity: depart.uidvalidity, uid: depart.prochain - 1 });
    await panneReleve(base, compteId).effacer();
    // La boîte vient de répondre : ce qu'une panne retenait repart sans attendre.
    await base.updateTable('lettres').set({ erreur: '', pas_avant: 0 }).where('compte_id', '=', compteId).where('etat', '=', 'confirmee').execute();
  }

  async function delier(compteId: string): Promise<void> {
    await coffre.effacer(compteId, SECRET);
    await etatReleve(base, compteId).effacer();
    await panneReleve(base, compteId).effacer();
  }

  async function etat(compteId: string): Promise<EtatMessagerie> {
    if (commun) return { mode: config.TRANSPORT, reliee: true, expediteur: config.EXPEDITEUR! };
    const m = await messagerie(compteId);
    if (!m) return { mode: config.TRANSPORT, reliee: false };
    const sans = ({ hote, port, utilisateur }: Serveur) => ({ hote, port, utilisateur });
    return { mode: config.TRANSPORT, reliee: true, expediteur: m.expediteur, smtp: sans(m.smtp), imap: sans(m.imap) };
  }

  /** Muette plus d'un jour : des réponses attendent peut-être, sans que personne ici le sache. */
  async function sourde(compteId: string, maintenant: number): Promise<boolean> {
    const depuis = await panneReleve(base, commun ? null : compteId).lire();
    return depuis !== null && maintenant - depuis > 86_400;
  }

  const comptesRelies = () => coffre.comptes(SECRET);

  return { mode: config.TRANSPORT, adresseCommune: commun ? config.EXPEDITEUR! : null, identite, envoyer, sourde, relier, delier, etat, accesImap, comptesRelies, reseau } satisfies Transport & Record<string, unknown>;
}
