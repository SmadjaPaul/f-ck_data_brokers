import type { Contexte, GenreLettre, Motif, Redacteur, Texte } from '../coeur/types.js';
import { JOURS_DERNIER_AVIS, ligne, mandataire, objetReponse, paragraphes, puces } from './commun.js';

const format = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
export const date = (instant: number): string => format.format(instant * 1000).replace(/^1 /, '1er ');

/** L'autorité où porter plainte, selon le pays de la personne. */
export function autorite(pays: string): string {
  const noms: Record<string, string> = { FR: 'la CNIL', BE: 'l’Autorité de protection des données', LU: 'la CNPD', CH: 'le Préposé fédéral à la protection des données', GB: 'l’ICO' };
  return noms[pays] ?? 'l’autorité de protection des données compétente';
}

const reglement = (c: Contexte): string => c.profil.pays === 'GB' ? 'règlement général sur la protection des données du Royaume-Uni (UK GDPR)' : 'règlement (UE) 2016/679 (RGPD)';

const premierObjet = (c: Contexte): string => `Demande d’accès, d’opposition et d’effacement (RGPD, articles 15, 17 et 21) [${c.ref}]`;

function reperes(c: Contexte): string {
  const { nom, courriels, ville, codePostal } = c.profil;
  const [premier, ...autres] = courriels.map(ligne).filter(Boolean);
  const lieu = [codePostal, ville].map((x) => ligne(x ?? '')).filter(Boolean).join(' ');
  return puces([
    `Nom : ${ligne(nom)}`,
    ...(premier ? [`Adresse e-mail : ${premier}`] : []),
    ...(autres.length ? [`Autres adresses e-mail : ${autres.join(', ')}`] : []),
    ...(lieu ? [`Lieu : ${lieu}`] : []),
  ]);
}

/** Ce que la CNIL demande à un mandat : son objet, qui le donne, qui le reçoit. Confirmer la lettre, c'est le donner. */
const mandat = (c: Contexte): string | false => !!mandataire(c) &&
  `Mandat. Moi, ${ligne(c.profil.nom)}, je donne mandat à ${mandataire(c)} pour exercer en mon nom, auprès de ${ligne(c.courtier.nom)}, mes droits d’accès, d’opposition et d’effacement, et pour recevoir vos réponses à cette adresse. J’ai donné ce mandat en validant ce message ; je peux le retirer à tout moment.`;
const RESERVEE = 'Cette adresse est réservée à ces demandes : merci de ne l’utiliser que pour répondre et de ne pas l’ajouter à vos fichiers.';

/** Salutation, corps, puis la référence, la mention de mandat et la signature. */
const lettre = (c: Contexte, objet: string, ...blocs: (string | false)[]): Texte => ({
  objet,
  corps: paragraphes('Madame, Monsieur,', ...blocs, mandat(c), !!c.mandat && RESERVEE, `Référence : ${c.ref}`, `Cordialement,\n${ligne(c.profil.nom)}`),
});

const rappel = (c: Contexte): string => c.envoyee ? `ma demande du ${date(c.envoyee)} (référence ${c.ref})` : `ma demande (référence ${c.ref})`;

export const REPONSES: Record<Motif, string> = {
  piece_identite: 'Vous me demandez une pièce d’identité. L’article 12, paragraphe 6, du RGPD permet de demander des informations supplémentaires en cas de doute raisonnable sur l’identité, pas de façon systématique. Je ne souhaite pas transmettre ce document. Merci de vérifier ma demande avec les informations déjà fournies, ou de m’expliquer ce qui justifie votre doute. En attendant, merci d’appliquer dès maintenant mon opposition à la prospection et à la diffusion de mes données : elle ne révèle rien à personne.',
  formulaire: 'Vous me renvoyez vers un formulaire. J’ai fait ma demande par écrit, ce qui suffit. Merci de la traiter avec les informations déjà fournies. Si vous refusez une demande par e-mail, merci de m’indiquer la règle sur laquelle vous vous appuyez.',
  details: 'Merci de traiter ma demande avec les informations fournies et celles que vous détenez déjà. S’il vous en manque une, merci de me dire laquelle et pourquoi elle est nécessaire. Si vous n’avez rien trouvé, une phrase pour me le confirmer suffit.',
  refus: 'Vous refusez ma demande. L’opposition à la prospection (article 21, paragraphes 2 et 3, du RGPD) s’applique sans condition et sans motif : merci de l’appliquer au minimum. Pour le reste, merci de m’indiquer le motif précis du refus, comme l’exige l’article 12, paragraphe 4.',
};

/** Ce qui permet de croire à un effacement. Le RGPD ne donne pas droit à un « certificat » : on demande les faits. */
export const PREUVES = [
  'la date de l’effacement et les catégories de données effacées ;',
  'les systèmes concernés, et la date à laquelle mes données auront aussi disparu des sauvegardes ;',
  'le nom des destinataires à qui mes données ont été transmises, et la date à laquelle vous les avez informés de l’effacement (article 19) ;',
  'la source de mes données, si vous ne me l’avez pas encore donnée (article 15) ;',
  'ce que vous gardez malgré tout, par exemple pour ne plus me contacter, avec la raison et la durée.',
];
const PREUVES_RIEN = [
  'les fichiers dans lesquels vous avez cherché, et les informations utilisées pour chercher ;',
  'si vous avez détenu mes données par le passé, la date de leur effacement et le nom des destinataires (articles 15 et 19).',
];

const genres: Record<GenreLettre, (c: Contexte) => Texte> = {
  demande: (c) => lettre(c, premierObjet(c),
    `Je vous écris au sujet de mes propres données personnelles. J’exerce les droits que me donne le ${reglement(c)} auprès de votre société, ${ligne(c.courtier.nom)}.`,
    'Accès (article 15). Merci de me dire si vous traitez des données qui me concernent. Si c’est le cas, merci de m’en envoyer une copie et de m’indiquer leur source, les finalités, la durée de conservation et le nom des destinataires à qui vous les avez transmises.',
    'Opposition (article 21). Je m’oppose à l’utilisation de mes données à des fins de prospection, y compris au profilage qui y est lié. Je m’oppose aussi à leur publication, à leur vente, à leur location et à leur transmission à des tiers : cette diffusion m’expose au démarchage et à l’usurpation d’identité. Si un traitement repose sur mon consentement, je le retire (article 7, paragraphe 3).',
    'Effacement (article 17). Une fois la copie envoyée, merci d’effacer mes données et d’en informer les destinataires (article 19). Vous pouvez garder le strict nécessaire pour ne plus me contacter ni me réinscrire. Merci de ne pas toucher aux données d’une personne qui porterait le même nom.',
    `Voici de quoi retrouver mes données. Ces informations servent uniquement à traiter cette demande :\n${reperes(c)}`,
    'L’article 12 vous donne un mois à compter de la réception pour me répondre par écrit. Si vous ne détenez rien sur moi, une phrase pour me le confirmer suffit. Si vous refusez une partie de la demande, merci de m’en donner le motif précis.'),

  relance: (c) => lettre(c, objetReponse(c, premierObjet(c)),
    `Je reviens vers vous au sujet de ${rappel(c)}. Je n’ai pas reçu la confirmation qu’elle a été traitée.`,
    'Le délai d’un mois prévu par l’article 12, paragraphe 3, du RGPD est écoulé. Merci de traiter la demande maintenant et de me confirmer ce qui a été fait et à quelle date, ou de m’indiquer le motif précis d’un refus.',
    `Sans réponse de votre part, je pourrai adresser une réclamation à ${autorite(c.profil.pays)}, comme le prévoit l’article 77.`,
    'Si vous ne détenez rien sur moi, une phrase pour me le confirmer suffit.'),

  reponse: (c) => lettre(c, objetReponse(c, premierObjet(c)), `Je vous réponds au sujet de ${rappel(c)}.`, REPONSES[c.motif ?? 'details']),

  preuves: (c) => {
    const dit = c.issue === 'rien' ? 'ne rien détenir sur moi' : c.issue === 'opposee' ? 'avoir enregistré mon opposition' : 'avoir traité ma demande';
    return lettre(c, objetReponse(c, premierObjet(c)),
      `Vous m’avez indiqué ${dit}, à la suite de ${rappel(c)}. Merci.`,
      `L’article 12, paragraphe 3, du RGPD prévoit que vous m’informiez des mesures prises. Merci de me préciser par écrit, sous un mois :\n${puces(c.issue === 'rien' ? PREUVES_RIEN : PREUVES)}`,
      'L’article 5, paragraphe 2, vous demande de pouvoir démontrer que vous respectez le règlement. Un extrait de votre registre des demandes, sans donnée sur d’autres personnes, me convient.');
  },

  dernier_avis: (c) => lettre(c, objetReponse(c, premierObjet(c)),
    `Je reviens une dernière fois vers vous au sujet de ${rappel(c)}, qui n’a pas abouti.`,
    `Je préfère régler cela directement avec vous. Merci de traiter la demande, ou de me proposer par e-mail un moyen de la vérifier, sous ${JOURS_DERNIER_AVIS} jours à compter de ce message.`,
    `Passé ce délai, j’adresserai une réclamation à ${autorite(c.profil.pays)}, avec ma demande et nos échanges.`,
    'Si vous ne détenez rien sur moi, une phrase pour me le confirmer clôt cette demande.'),
};

export const redigerFr: Redacteur = (genre, contexte) => genres[genre](contexte);
