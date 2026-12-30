import { createHash } from 'node:crypto';
import PostalMime, { type Email, type Address } from 'postal-mime';
import type { CourrierRecu } from '../coeur/types.js';

/** Un courrier reçu est une donnée hostile : tout est borné, rien n'est suivi, rien n'est ouvert. */
export const TAILLE_MAX = 2_000_000;
const LIGNES_MAX = 40_000;
const TEXTE_MAX = 20_000;

/** postal-mime ne rend pas la main pendant l'analyse : ce sont ces limites qui bornent le temps. */
const LIMITES = { maxNestingDepth: 20, maxHeadersSize: 64_000, maxPartCount: 100, maxRfc822NestingDepth: 0 };

/** Sans caractères de contrôle, invisibles ou qui inversent le sens de lecture. */
const nettoyer = (t: string) => t.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/\t/g, ' ').replace(/(?!\n)[\p{Cc}\p{Cf}\p{Cs}]/gu, '');
const uneLigne = (t: string, max: number) => nettoyer(t.slice(0, max * 2)).replace(/\s+/g, ' ').trim().slice(0, max);

const ENTITES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', rsquo: '’', lsquo: '‘', laquo: '«', raquo: '»', hellip: '…', ndash: '–', mdash: '—', euro: '€',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', ccedil: 'ç', icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', ucirc: 'û', uuml: 'ü', auml: 'ä', szlig: 'ß', Eacute: 'É',
};
const BLOCS = new Set(['br', 'p', 'div', 'tr', 'li', 'table', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'hr']);
/** Leur contenu n'est pas du texte écrit à la personne. « blockquote » : c'est notre lettre citée. */
const IGNORES = new Set(['script', 'style', 'head', 'title', 'template', 'blockquote', 'noscript']);

/** Le texte visible, en une passe. Ce HTML n'est jamais affiché : il n'y a rien à « assainir », seulement à lire. */
export function htmlEnTexte(html: string): string {
  // Les majuscules ASCII seulement : les positions restent les mêmes que dans l'original.
  const bas = html.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  let sortie = '';
  let i = 0;
  while (i < html.length) {
    const debut = html.indexOf('<', i);
    if (debut < 0) { sortie += html.slice(i); break; }
    sortie += html.slice(i, debut);
    if (bas.startsWith('<!--', debut)) {
      const fin = bas.indexOf('-->', debut + 4);
      i = fin < 0 ? html.length : fin + 3;
      continue;
    }
    const fin = html.indexOf('>', debut);
    if (fin < 0) break;
    const nom = /^<\/?([a-z0-9]{1,12})/.exec(bas.slice(debut, debut + 15))?.[1] ?? '';
    i = fin + 1;
    if (IGNORES.has(nom) && bas[debut + 1] !== '/') {
      const ferme = bas.indexOf(`</${nom}`, i);
      const apres = ferme < 0 ? -1 : bas.indexOf('>', ferme);
      i = apres < 0 ? html.length : apres + 1;
    }
    if (BLOCS.has(nom)) sortie += '\n';
  }
  return sortie.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (tout, e: string) => {
    if (e[0] !== '#') return ENTITES[e] ?? tout;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n <= 0x10ffff ? String.fromCodePoint(n) : tout;
  }).replace(/[^\S\n]+/g, ' ').replace(/ ?\n[\n ]*/g, '\n').trim();
}

/** « Le … a écrit : » et ses équivalents. Les lignes sont bornées avant d'être essayées. */
const ANNONCE = /^(le |on |am |el |il ).{4,200}(a écrit ?:|wrote:|schrieb.{0,100}:|escribió:|ha scritto:)$/i;
const SEPARATEUR = /^(-{2,} ?(original message|message d'origine|ursprüngliche nachricht|forwarded message|message transféré) ?-{2,}|_{20,})$/i;
const DE = /^\*?(de|from|von) ?:/i;
const ENVOYE = /^\*?(envoyé|sent|gesendet|date) ?:/i;

/** Retire notre lettre citée : ce qu'on lit, c'est ce que la société écrit. */
export function sansCitations(texte: string): string {
  const lignes = texte.split('\n');
  const gardees: string[] = [];
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i]!.trim().slice(0, 500);
    if (l.startsWith('>')) continue;
    // Outlook ne préfixe rien : tout ce qui suit l'en-tête recopié est à nous.
    if (SEPARATEUR.test(l) || (DE.test(l) && lignes.slice(i + 1, i + 4).some((s) => ENVOYE.test(s.trim().slice(0, 20))))) break;
    // L'annonce est parfois coupée en deux lignes.
    const deux = `${l} ${(lignes[i + 1] ?? '').trim().slice(0, 300)}`;
    const long = !ANNONCE.test(l) && /^(le|on|am) /i.test(l) && ANNONCE.test(deux);
    if (ANNONCE.test(l) || long) {
      if (long) i++;
      let j = i + 1;
      while (j < lignes.length && !lignes[j]!.trim()) j++;
      // Suivie de lignes « > » : la société a pu répondre dessous. Sinon la citation est nue, on s'arrête.
      if (lignes[j]?.trim().startsWith('>')) continue;
      break;
    }
    gardees.push(lignes[i]!);
  }
  return gardees.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const identifiants = (v: string | undefined) => (v?.slice(-20_000).match(/<[^<>\s]{1,500}>/g) ?? []);
function adresses(liste: Address[] | undefined): string[] {
  return (liste ?? []).slice(0, 50).flatMap((a) => (a.group ? a.group.slice(0, 50).map((m) => m.address) : [a.address])).filter(Boolean);
}

function automatique(mail: Email, de: string): boolean {
  const entete = (nom: string) => mail.headers.find((h) => h.key === nom)?.value.trim().slice(0, 100).toLowerCase();
  const soumis = entete('auto-submitted');
  return (soumis !== undefined && !soumis.startsWith('no')) || /^(bulk|auto_reply|junk|list)/.test(entete('precedence') ?? '')
    || entete('x-auto-response-suppress') !== undefined || /^(mailer-daemon|postmaster)@/i.test(de) || (entete('content-type') ?? '').startsWith('multipart/report');
}

/** null : trop gros ou illisible. Ne lève jamais. */
export async function analyser(brut: Buffer | string, recu: number): Promise<CourrierRecu | null> {
  try {
    let octets = typeof brut === 'string' ? Buffer.from(brut) : brut;
    if (octets.length > TAILLE_MAX) return null;
    for (let i = 0, n = 0; (i = octets.indexOf(10, i) + 1) > 0;) {
      if (++n === LIGNES_MAX) { octets = octets.subarray(0, i); break; }
    }
    const mail = await PostalMime.parse(octets, LIMITES);
    const de = uneLigne(mail.from?.address ?? '', 320);
    const auto = automatique(mail, de);
    const corps = mail.text?.trim() ? mail.text.slice(0, 200_000) : htmlEnTexte((mail.html ?? '').slice(0, 500_000));
    const references = [...identifiants(mail.inReplyTo), ...identifiants(mail.references).slice(-48)];
    // Un avis de non-remise ne porte notre Message-ID que dans la lettre qu'il renvoie.
    if (auto) references.push(...[...octets.toString('latin1').matchAll(/^message-id: ?(<[^<>\s]{1,500}>)/gim)].slice(0, 10).map((m) => m[1]!));
    const autres = mail.headers.filter((h) => h.key === 'delivered-to' || h.key === 'x-original-to').slice(0, 5).map((h) => h.value.slice(0, 320).replace(/[<>]/g, ''));
    return {
      messageId: uneLigne(identifiants(mail.messageId)[0] ?? '', 500) || `<${createHash('sha256').update(octets).digest('hex')}@sans-identifiant>`,
      de,
      objet: uneLigne(mail.subject ?? '', 500),
      texte: sansCitations(nettoyer(corps)).slice(0, TEXTE_MAX),
      references: [...new Set(references.map(nettoyer))],
      a: [...new Set([...adresses(mail.to), ...adresses(mail.cc), ...autres].map((x) => uneLigne(x, 320)))].slice(0, 20),
      recu,
      automatique: auto,
    };
  } catch {
    return null;
  }
}
