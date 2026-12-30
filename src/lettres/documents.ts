/**
 * Les textes que la personne dépose ou poste elle-même : plainte, mise en demeure, formulaire d'un site.
 * Rien ici ne part tout seul.
 */
import type { Contexte } from '../coeur/types.js';
import { ligne, paragraphes, puces, UN_MOIS } from './commun.js';
import * as en from './en.js';
import * as fr from './fr.js';

export interface Evenement { quand: number; quoi: string }
/** Une adresse postale sourcée. Jamais devinée. */
export interface Siege { nom: string; lignes: readonly string[] }

const FRANCOPHONES = ['FR', 'BE', 'CH', 'LU', 'MC'];
/** La plainte suit le pays de la personne. */
export const languePlainte = (pays: string): 'fr' | 'en' => (FRANCOPHONES.includes(pays) ? 'fr' : 'en');
const derouler = (evenements: readonly Evenement[], date: (t: number) => string, deuxPoints: string): string =>
  puces([...evenements].sort((a, b) => a.quand - b.quand).map((e) => `${date(e.quand)}${deuxPoints}${ligne(e.quoi)}`));
const enRetard = (c: Contexte): boolean => c.envoyee !== undefined && c.envoyee + UN_MOIS <= c.maintenant;
const signature = (c: Contexte): string => [...c.profil.courriels.slice(0, 1).map(ligne), ligne(c.profil.nom)].join('\n');
const contact = (c: Contexte): string | undefined => c.courtier.courriel ?? c.courtier.formulaire;

/** À coller dans le téléservice de la CNIL ou de l'autorité compétente. La langue suit le pays de la personne. */
export function plainte(c: Contexte, evenements: readonly Evenement[]): string {
  const societe = ligne(c.courtier.nom);
  const refus = c.motif === 'refus' || c.motif === 'piece_identite';
  const sansPreuve = c.issue === 'effacee' || c.issue === 'rien' || c.issue === 'opposee';
  if (languePlainte(c.profil.pays) === 'fr') {
    return paragraphes(
      `Objet : plainte contre ${societe} pour non-respect de mes droits (RGPD, articles 12, 15, 17 et 21) [${c.ref}]`,
      'Madame, Monsieur,',
      `J’ai exercé mes droits d’accès, d’opposition et d’effacement auprès de ${societe} (${c.courtier.site}), à l’adresse ${contact(c) ?? 'indiquée sur son site'}. Référence de ma demande : ${c.ref}.`,
      `Déroulé :\n${derouler(evenements, fr.date, ' : ')}`,
      sansPreuve ? 'La société dit avoir répondu à ma demande, mais je n’ai pas obtenu le détail des mesures prises (article 12, paragraphe 3). Je ne peux donc pas savoir ce qu’il est advenu de mes données, ni si leurs destinataires ont été informés (article 19).'
        : refus ? 'La société a refusé ma demande ou l’a soumise à une condition que je conteste.'
        : `À ce jour, ma demande n’a pas été traitée de façon complète${enRetard(c) ? ', alors que le délai d’un mois de l’article 12, paragraphe 3, est écoulé' : ''}.`,
      'Je vous demande d’intervenir pour que mes droits soient respectés, conformément à l’article 77 du RGPD.',
      'Pièces à joindre : la demande initiale, les relances, toutes les réponses reçues et, s’il y en a un, l’avis de réception du courrier recommandé.',
      signature(c));
  }
  return paragraphes(
    `Subject: complaint against ${societe} for failing to respect my rights (GDPR Articles 12, 15, 17 and 21) [${c.ref}]`,
    'Dear Sir or Madam,',
    `I exercised my rights of access, objection and erasure with ${societe} (${c.courtier.site}), at ${contact(c) ?? 'the address given on its website'}. Reference of my request: ${c.ref}.`,
    `Timeline:\n${derouler(evenements, en.date, ': ')}`,
    sansPreuve ? 'The company says it has answered my request, but I have not been told what action it took (Article 12(3)). I cannot know what happened to my data, or whether its recipients were informed (Article 19).'
      : refus ? 'The company refused my request or made it subject to a condition that I dispute.'
      : `To date my request has not been fully dealt with${enRetard(c) ? ', although the one-month period in Article 12(3) has passed' : ''}.`,
    'I ask you to intervene so that my rights are respected, under Article 77 of the GDPR.',
    'Documents to attach: the original request, the follow-ups and all replies received.',
    signature(c));
}

/** À imprimer et poster en recommandé avec avis de réception. Sans adresse sourcée, la personne la complète. */
export function miseEnDemeure(c: Contexte, evenements: readonly Evenement[], siege?: Siege): string {
  const destinataire = siege ? [siege.nom, ...siege.lignes].map(ligne) : [ligne(c.courtier.nom)];
  const nom = ligne(c.profil.nom);
  const courriel = ligne(c.profil.courriels[0] ?? '');
  const sansPreuve = c.issue === 'effacee' || c.issue === 'rien' || c.issue === 'opposee';
  const refus = c.motif === 'refus' || c.motif === 'piece_identite';
  if (c.courtier.langue === 'fr') {
    return paragraphes(
      `${nom}\n[Votre adresse postale]`,
      [destinataire[0]!, 'À l’attention du délégué à la protection des données', ...(siege ? destinataire.slice(1) : ['[Adresse du siège]'])].join('\n'),
      'Lettre recommandée avec avis de réception',
      `[Ville], le ${fr.date(c.maintenant)}`,
      `Objet : mise en demeure de respecter mes droits (RGPD, articles 12, 15, 17, 19 et 21)\nRéférence : ${c.ref}`,
      'Madame, Monsieur,',
      `J’ai exercé auprès de vous mes droits d’accès, d’opposition et d’effacement :\n${derouler(evenements, fr.date, ' : ')}`,
      sansPreuve ? 'Vous m’avez répondu, mais je n’ai pas obtenu le détail des mesures prises.'
        : refus ? 'Vous avez refusé ma demande, ou vous l’avez soumise à une condition que je conteste.'
        : `Ma demande n’a pas été traitée de façon complète${enRetard(c) ? ', alors que le délai d’un mois prévu par l’article 12, paragraphe 3, est écoulé' : ''}.`,
      courriel ? `Mon adresse e-mail dans vos échanges : ${courriel}.` : false,
      `Je vous mets en demeure, sous quinze jours à compter de la réception de cette lettre, de traiter entièrement ma demande et de m’indiquer par écrit :\n${puces(fr.PREUVES)}`,
      `Sans réponse complète dans ce délai, je saisirai ${fr.autorite(c.profil.pays)} (article 77) et je me réserve le droit d’agir en justice (articles 79 et 82).`,
      'Pièces jointes : copie de ma demande et de nos échanges.',
      'Cordialement,\n\n[Signature]',
      nom);
  }
  return paragraphes(
    `${nom}\n[Your postal address]`,
    [destinataire[0]!, 'For the attention of the Data Protection Officer', ...(siege ? destinataire.slice(1) : ['[Registered office address]'])].join('\n'),
    'Sent by recorded delivery',
    `[City], ${en.date(c.maintenant)}`,
    `Subject: formal notice to respect my rights (GDPR Articles 12, 15, 17, 19 and 21)\nReference: ${c.ref}`,
    'Dear Sir or Madam,',
    `I exercised my rights of access, objection and erasure with you:\n${derouler(evenements, en.date, ': ')}`,
    sansPreuve ? 'You replied, but I have not been told what action you took.'
      : refus ? 'You refused my request, or made it subject to a condition that I dispute.'
      : `My request has not been fully dealt with${enRetard(c) ? ', although the one-month period in Article 12(3) has passed' : ''}.`,
    courriel ? `My email address in our correspondence: ${courriel}.` : false,
    `I formally require you, within fifteen days of receiving this letter, to deal with my request in full and to confirm in writing:\n${puces(en.EVIDENCE)}`,
    `Without a complete answer within that period, I will refer the matter to ${en.authority(c.profil.pays)} (Article 77), and I reserve the right to take legal action (Articles 79 and 82).`,
    'Enclosed: copy of my request and of our correspondence.',
    'Yours faithfully,\n\n[Signature]',
    nom);
}

/** Texte court pour un formulaire web. */
export function formulaire(c: Contexte): string {
  const nom = ligne(c.profil.nom);
  return c.courtier.langue === 'fr'
    ? `J’exerce mes droits au titre du RGPD sur mes propres données : accès et copie (article 15), opposition à la prospection et à leur diffusion (article 21), puis effacement (article 17). Merci de me répondre sous un mois (article 12) et de ne pas toucher aux données d’une personne qui porterait le même nom. Référence ${c.ref}. ${nom}`
    : `I am exercising my GDPR rights over my own data: access and a copy (Article 15), objection to marketing and to its disclosure (Article 21), then erasure (Article 17). Please answer within one month (Article 12) and do not touch data about another person who shares my name. Reference ${c.ref}. ${nom}`;
}
