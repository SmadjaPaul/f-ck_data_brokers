import type { Contexte, GenreLettre, Motif, Redacteur, Texte } from '../coeur/types.js';
import { JOURS_DERNIER_AVIS, ligne, mandataire, objetReponse, paragraphes, puces } from './commun.js';

const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
export const date = (instant: number): string => format.format(instant * 1000);

export function authority(pays: string): string {
  const names: Record<string, string> = { FR: 'the CNIL (France)', GB: 'the Information Commissioner’s Office (ICO)', CH: 'the Federal Data Protection and Information Commissioner' };
  return names[pays] ?? 'the competent data protection authority';
}

const regulation = (c: Contexte): string => c.profil.pays === 'GB' ? 'UK General Data Protection Regulation (UK GDPR)' : 'General Data Protection Regulation (Regulation (EU) 2016/679, GDPR)';

const firstSubject = (c: Contexte): string => `Access, objection and erasure request (GDPR Articles 15, 17 and 21) [${c.ref}]`;

function details(c: Contexte): string {
  const { nom, courriels, ville, codePostal, pays } = c.profil;
  const [first, ...others] = courriels.map(ligne).filter(Boolean);
  const place = [codePostal, ville].map((x) => ligne(x ?? '')).filter(Boolean).join(' ');
  return puces([
    `Name: ${ligne(nom)}`,
    ...(first ? [`Email address: ${first}`] : []),
    ...(others.length ? [`Other email addresses: ${others.join(', ')}`] : []),
    ...(place ? [`Location: ${place}, ${ligne(pays)}`] : [`Country: ${ligne(pays)}`]),
  ]);
}

const mandate = (c: Contexte): string | false => !!mandataire(c) &&
  `Authorisation. I, ${ligne(c.profil.nom)}, authorise ${mandataire(c)} to exercise on my behalf, with ${ligne(c.courtier.nom)}, my rights of access, objection and erasure, and to receive your replies at this address. I gave this authorisation by approving this message; I can withdraw it at any time.`;
const RESERVED = 'This address is reserved for these requests: please use it only to reply and do not add it to your files.';

const letter = (c: Contexte, objet: string, ...blocks: (string | false)[]): Texte => ({
  objet,
  corps: paragraphes('Dear Sir or Madam,', ...blocks, mandate(c), !!c.mandat && RESERVED, `Reference: ${c.ref}`, `Kind regards,\n${ligne(c.profil.nom)}`),
});

const recall = (c: Contexte): string => c.envoyee ? `my request of ${date(c.envoyee)} (reference ${c.ref})` : `my request (reference ${c.ref})`;

export const ANSWERS: Record<Motif, string> = {
  piece_identite: 'You have asked me for an identity document. Article 12(6) of the GDPR allows you to ask for more information where you have reasonable doubts about my identity, not as a matter of course. I do not wish to send this document. Please verify my request from the details already given, or explain what causes your doubt. In the meantime, please apply my objection to marketing and to the disclosure of my data now: doing so reveals nothing to anyone.',
  formulaire: 'You have directed me to a form. I made my request in writing, which is enough. Please act on it using the details already given. If you will not accept a request by email, please state the legal requirement you rely on.',
  details: 'Please act on my request using the details I gave and the information you already hold. If something is missing, please tell me what and why it is needed. If you found nothing, one sentence confirming it is enough.',
  refus: 'You have refused my request. The objection to direct marketing (Article 21(2) and (3) of the GDPR) applies without any condition or reason: please apply it at the very least. For the rest, please state the precise reason for the refusal, as Article 12(4) requires.',
};

export const EVIDENCE = [
  'the date of the erasure and the categories of data erased;',
  'the systems concerned, and when my data will also be gone from your backups;',
  'the names of the recipients my data was disclosed to, and when you told them about the erasure (Article 19);',
  'the source of my data, if you have not told me yet (Article 15);',
  'anything you still keep, for example to avoid contacting me again, with the reason and for how long.',
];
const EVIDENCE_NONE = [
  'the files you searched, and the details you searched with;',
  'if you held my data in the past, the date it was erased and the names of its recipients (Articles 15 and 19).',
];

const kinds: Record<GenreLettre, (c: Contexte) => Texte> = {
  demande: (c) => letter(c, firstSubject(c),
    `I am writing about my own personal data. I am exercising my rights under the ${regulation(c)} with your company, ${ligne(c.courtier.nom)}.`,
    'Access (Article 15). Please tell me whether you process data about me. If you do, please send me a copy and tell me its source, the purposes, how long you keep it and who has received it.',
    'Objection (Article 21). I object to the use of my data for direct marketing, including related profiling. I also object to its publication, sale, rental and disclosure to third parties: this exposes me to unsolicited contact and identity theft. Where any processing relies on my consent, I withdraw it (Article 7(3)).',
    'Erasure (Article 17). Once you have sent the copy, please erase my data and inform its recipients (Article 19). You may keep the strict minimum needed to avoid contacting or listing me again. Please do not touch data about another person who shares my name.',
    `These details are given only so that you can find my data for this request:\n${details(c)}`,
    'Article 12 gives you one month from receipt to answer in writing. If you hold nothing about me, one sentence confirming it is enough. If you refuse any part of this request, please give the precise reason.'),

  relance: (c) => letter(c, objetReponse(c, firstSubject(c)),
    `I am following up on ${recall(c)}. I have not received confirmation that it has been carried out.`,
    'The one-month period in Article 12(3) of the GDPR has passed. Please act on the request now and confirm what was done and when, or state the precise reason for any refusal.',
    `If I hear nothing, I may lodge a complaint with ${authority(c.profil.pays)} under Article 77.`,
    'If you hold nothing about me, one sentence confirming it is enough.'),

  reponse: (c) => letter(c, objetReponse(c, firstSubject(c)), `I am replying about ${recall(c)}.`, ANSWERS[c.motif ?? 'details']),

  preuves: (c) => {
    const said = c.issue === 'rien' ? 'that you hold nothing about me' : c.issue === 'opposee' ? 'that my objection has been recorded' : 'that my request has been dealt with';
    return letter(c, objetReponse(c, firstSubject(c)),
      `You told me ${said}, following ${recall(c)}. Thank you.`,
      `Article 12(3) of the GDPR requires you to tell me what action you took. Please confirm in writing, within one month:\n${puces(c.issue === 'rien' ? EVIDENCE_NONE : EVIDENCE)}`,
      'Article 5(2) requires you to be able to demonstrate compliance. An extract of your request log, without anyone else’s data, is fine.');
  },

  dernier_avis: (c) => letter(c, objetReponse(c, firstSubject(c)),
    `I am writing one last time about ${recall(c)}, which has not been resolved.`,
    `I would rather settle this with you directly. Please act on the request, or offer me by email a way to verify it, within ${JOURS_DERNIER_AVIS} days of this message.`,
    `After that, I will lodge a complaint with ${authority(c.profil.pays)}, with my request and our correspondence.`,
    'If you hold nothing about me, one sentence confirming it will close this request.'),
};

export const redigerEn: Redacteur = (genre, contexte) => kinds[genre](contexte);
