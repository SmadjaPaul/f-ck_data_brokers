import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import MailComposer from 'nodemailer/lib/mail-composer';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import type { Reseau, ParAdmin } from '../connecteurs/reseau.js';
import type { Envoi, Verdict } from '../coeur/types.js';

export interface Serveur { hote: string; port: number; utilisateur: string; motDePasse: string }

const DELAI = 60_000;
/** Les refus d'identification sont un souci de réglage, pas un refus de la lettre. */
const IDENTIFICATION = [530, 534, 535, 538];

interface Echec extends Error { code?: string; command?: string; responseCode?: number }

/** Ouvre une session identifiée, sur l'adresse vérifiée, toujours en TLS vérifié. */
async function ouvrir(reseau: Reseau, s: Serveur, admin: ParAdmin): Promise<SMTPConnection> {
  const ip = await reseau.resoudre('smtp', s.hote, s.port, admin);
  const delai = reseau.delai ?? DELAI;
  const c = new SMTPConnection({
    host: ip, port: reseau.port('smtp', s.port), secure: s.port === 465, requireTLS: s.port !== 465,
    connectionTimeout: delai, greetingTimeout: delai, socketTimeout: delai,
    tls: { rejectUnauthorized: true, ...(isIP(s.hote) ? {} : { servername: s.hote }), ...(reseau.ca ? { ca: reseau.ca } : {}) },
  });
  await new Promise<void>((rendre, rejeter) => {
    // Cet écouteur reste : une erreur tardive ne doit pas faire tomber le processus.
    c.on('error', rejeter);
    c.connect((e) => (e ? rejeter(e) : rendre()));
    c.once('end', () => rejeter(new Error('Connexion fermée')));
  }).catch((e) => { c.close(); throw e; });
  await new Promise<void>((rendre, rejeter) => {
    c.once('error', rejeter);
    c.once('end', () => rejeter(new Error('Connexion fermée')));
    c.login({ credentials: { user: s.utilisateur, pass: s.motDePasse } }, (e) => (e ? rejeter(e) : rendre()));
  }).catch((e) => { c.close(); throw e; });
  return c;
}

/** Se connecter et s'identifier, sans rien envoyer. */
export async function essayerSmtp(reseau: Reseau, s: Serveur, admin: ParAdmin): Promise<void> {
  const c = await ouvrir(reseau, s, admin);
  c.quit();
}

const adresseSimple = /^[^\s<>(),;:"\\@]+@[^\s<>(),;:"\\@]+$/;

function composer(envoi: Envoi, nom: string | undefined): Promise<Buffer> {
  const propre = nom?.replace(/[\p{Cc}\p{Cf}<>"\\]/gu, ' ').trim().slice(0, 100);
  return new MailComposer({
    from: propre ? { name: propre, address: envoi.expediteur } : envoi.expediteur,
    to: envoi.destinataire, replyTo: envoi.reponseA, subject: envoi.objet, text: envoi.corps, messageId: envoi.messageId,
    ...(envoi.enReponseA ? { inReplyTo: envoi.enReponseA, references: envoi.enReponseA } : {}),
    disableFileAccess: true, disableUrlAccess: true,
  }).compile().build();
}

/**
 * La règle : « partie » seulement si le serveur a accepté le message pour ce destinataire.
 * Tant que le contenu n'a pas commencé à partir, rien n'est envoyé. Après, seul un refus explicite
 * à la fin de DATA tranche ; tout le reste est « incertain ».
 */
export async function envoyerSmtp(reseau: Reseau, s: Serveur, envoi: Envoi, admin: ParAdmin, nom?: string): Promise<Verdict> {
  if (![envoi.expediteur, envoi.destinataire, envoi.reponseA].every((a) => adresseSimple.test(a))) return { etat: 'refusee', erreur: 'Adresse e-mail invalide.' };
  let contenuParti = false;
  let session: SMTPConnection | undefined;
  let minuteur: NodeJS.Timeout | undefined;
  try {
    const message = await composer(envoi, nom);
    const c = session = await ouvrir(reseau, s, admin);
    // Lu seulement quand le serveur a répondu à DATA : c'est là que le contenu commence à partir.
    const flux = new Readable({ read() { contenuParti = true; this.push(message); this.push(null); } });
    const info = await new Promise<{ accepted: unknown[] }>((rendre, rejeter) => {
      minuteur = setTimeout(() => rejeter(new Error('Délai dépassé')), (reseau.delai ?? DELAI) * 2);
      c.once('error', rejeter);
      c.once('end', () => setImmediate(() => rejeter(new Error('Connexion fermée'))));
      c.send({ from: envoi.expediteur, to: [envoi.destinataire] }, flux, (e, i) => (e ? rejeter(e) : rendre(i)));
    });
    c.quit();
    session = undefined;
    return info.accepted.length === 1 ? { etat: 'partie' } : { etat: 'incertain', erreur: 'Le serveur n’a pas dit s’il avait accepté le destinataire.' };
  } catch (e) {
    return verdict(e as Echec, contenuParti);
  } finally {
    clearTimeout(minuteur);
    session?.close();
  }
}

/** Le texte du serveur n'est pas gardé : seul son code. */
function verdict(e: Echec, contenuParti: boolean): Verdict {
  const code = e.responseCode ?? 0;
  const dit = code ? ` (code ${code})` : '';
  if (contenuParti) {
    // La réponse à la fin de DATA, et elle seule.
    const tranche = e.code === 'EMESSAGE' && e.command === 'DATA';
    if (tranche && code >= 500) return { etat: 'refusee', erreur: `Le serveur a refusé la lettre${dit}.` };
    if (tranche && code >= 400) return { etat: 'plus_tard', erreur: `Le serveur n’a pas pris la lettre pour l’instant${dit}.` };
    return { etat: 'incertain', erreur: `La connexion s’est rompue pendant l’envoi${dit}. Regardez vos messages envoyés.` };
  }
  const refus = code >= 500 && !IDENTIFICATION.includes(code) && ['MAIL FROM', 'RCPT TO', 'DATA'].includes(e.command ?? '');
  if (refus || e.code === 'EMESSAGE') return { etat: 'refusee', erreur: `Le serveur a refusé la lettre${dit}.` };
  if (e.code === 'EAUTH') return { etat: 'plus_tard', erreur: `La messagerie refuse l’identifiant ou le mot de passe${dit}.` };
  return { etat: 'plus_tard', erreur: `La messagerie n’a pas pu être jointe${dit}.` };
}
