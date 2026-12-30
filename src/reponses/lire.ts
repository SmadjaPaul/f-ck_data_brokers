import type { GenreReponse } from '../coeur/types.js';

/**
 * Lire une réponse, par des règles fixes, jamais un modèle : le texte reçu n'est pas fiable.
 * Une promesse, une condition, une négation ou une exception n'est jamais « effacee ». Dans le doute, « autre ».
 *
 * Les règles voient le texte en minuscules et SANS accents. Toutes les répétitions sont bornées.
 */

/** Jusqu'au bout de la phrase, au plus n caractères. */
const F = (n: number) => `[^.!?;]{0,${n}}`;
const re = (...alternatives: string[]) => new RegExp(alternatives.join('|'));

/** « Aucune pièce d'identité n'est nécessaire » ne demande rien. */
const PAS_BESOIN = new RegExp([
  `\\b(?:aucune?|sans|pas besoin (?:de |d'))${F(30)}(?:piece|justificatif|document|formulaire)${F(80)}`,
  `\\b(?:(?:do|does) not|don't|no) (?:need|have|require)${F(60)}\\b(?:form|id|identification|document|passport|proof)\\b${F(60)}`,
].join('|'), 'g');
/** Formules de politesse et mentions de bas de page : leurs « si » et « ne pas » ne disent rien de la demande. */
const POLITESSE = re(
  `^(?:si vous (?:avez|souhaitez)|pour toute (?:autre )?question|n'hesitez pas|if you (?:have|need) (?:any )?(?:further |other |more |additional )?(?:questions?|concerns?|assistance)|should you have|(?:please )?(?:do not|don't) hesitate|(?:bei|fur) (?:weiteren? )?(?:ruck)?fragen)`,
  `^if you (?:need|require) (?:any )?(?:additional|more|further) information${F(30)}contact`,
  `(?:ne pas repondre|ne repondez pas|(?:do not|don't) reply|reply to this (?:e-?mail|message) (?:is|will) not)`,
);

const DEMANDES: [GenreReponse, RegExp][] = [
  ['rebond', re(
    `n'a (?:pas )?pu (?:etre )?(?:remis|distribue|delivre)`, `adresse (?:e-?mail |electronique )?(?:introuvable|inexistante|n'existe pas)`, `echec (?:de la )?(?:remise|distribution)`,
    `\\bundeliverable\\b`, `delivery (?:status notification(?! \\(delay)|has failed|failed|incomplete)`, `(?:could not|couldn't) be delivered`, `undelivered mail`, `address not found`,
    `mailbox (?:unavailable|not found|is full)`, `user unknown`, `no such (?:user|recipient|address)`, `recipient address rejected`, `unzustellbar`, `konnte nicht zugestellt`)],
  ['piece_identite', re(
    `(?:piece|carte|justificatif|document|preuve|titre|copie)s? (?:(?:nationale?|officielle?) )?d'identite`, `passeport`, `justifi(?:er|ez|catif) (?:de )?votre identite`,
    `(?:copy|scan|photo|proof) of (?:your |a |an )?(?:government[- ]issued |valid )?(?:photo )?(?:id\\b|identity|identification|passport|driver)`, `government[- ]issued (?:photo )?(?:id\\b|identification)`,
    `(?:please|you (?:must|need to|will need to|have to))${F(30)}verify your identity`, `ausweiskopie`, `kopie ihres (?:personal)?ausweises`, `identitatsnachweis`)],
  ['lien', re(
    `(?:cliquez|cliquer) (?:sur|ici)${F(80)}(?:confirm|valid|verifi)`, `(?:confirm|valid|verifi)${F(80)}(?:cliquant|lien (?:suivant|ci-dessous))`,
    `click(?:ing)? (?:on )?(?:the |this )?(?:link|button|here)${F(80)}(?:confirm|verif|validat)`, `(?:confirm|verify|validate)${F(80)}(?:by clicking|the link below|following link)`,
    `klicken sie${F(80)}bestatig`)],
  ['formulaire', re(
    `visit https?://\\S{0,80}opt-?out`,
    `(?:utilis|rempli|complet|pass|soumet|adress|rend)${F(80)}\\b(?:formulaire|portail|espace dedie)`,
    `\\b(?:use|fill (?:out|in)|complete|submit|visit|go to)\\b${F(80)}\\b(?:web ?form|request form|online form|privacy form|opt-?out form|privacy portal|request portal|opt-?out page)`,
    `(?:do(?:es)? not|cannot|can't|don't|doesn't) (?:accept|process)${F(60)}(?:by|via|through) e-?mail`, `(?:nutzen|verwenden|fullen) sie${F(80)}formular`)],
  ['refus', re(
    `(?:ne pouvons (?:pas )?|ne sommes pas en mesure de |refusons de )(?:pas )?(?:donner (?:une )?suite|acceder|satisfaire|traiter|supprimer|effacer|proceder)`,
    `demande (?:est|a ete) (?:refusee|rejetee)`, `refus(?:ons)? (?:de )?votre demande`,
    `(?:cannot|can't|unable to|not able to|will not|won't) (?:be able to )?(?:process|complete|honou?r|fulfil+l?|comply|delete|remove|erase|action)`,
    `request (?:has been|was|is) (?:denied|rejected|declined)`, `(?:data|information|record)s? cannot be (?:removed|deleted|erased)`,
    `(?:have|has) not (?:deleted|removed|erased)${F(60)}\\b(?:because|as|since)\\b`, `request cannot be completed`,
    `konnen (?:wir )?(?:ihrem (?:antrag|anliegen) )?nicht (?:entsprechen|nachkommen|loschen|bearbeiten)`)],
  ['details', re(
    `(?:merci de|veuillez|pourriez-vous|pouvez-vous|nous avons besoin)${F(60)}(?:precis|communiqu|indiqu|fourni|transmett|complement|informations? (?:supplementaire|complementaire))`,
    `(?:please|kindly|could you|can you|we (?:will )?(?:need|require)|you (?:will )?need to)${F(60)}\\b(?:provide|send|supply|confirm|tell us|reply with|date of birth|(?:additional|more|further) (?:information|details))`,
    `(?:additional|more|further) (?:information|details) (?:is|are) (?:required|needed)`, `without (?:additional|more|further) (?:information|details)`,
    `(?:bitte|benotigen wir)${F(60)}(?:anschrift|geburtsdatum|weitere (?:angaben|informationen))`)],
];

const RIEN = re(
  `(?:ne (?:detenons|disposons|possedons|traitons|conservons|avons)|n'avons (?:trouve|identifie|recense|retrouve)?)${F(40)}\\baucune?s? (?:de vos )?(?:donnees?|informations?|fiches?|traces?|enregistrements?|coordonnees)`,
  `aucune (?:donnee|information|fiche|trace)${F(30)}(?:vous concernant|a votre nom|n'a ete (?:trouvee|identifiee|retrouvee))`,
  `ne (?:figurez|apparaissez) (?:pas|dans aucun)`,
  `(?:do(?:es)? not|don't) (?:currently )?(?:hold|have|store|maintain|process|possess)${F(20)}\\b(?:any )?(?:personal )?(?:data|information|records?)\\b`,
  `(?:found|hold|have|identified|located) no (?:personal )?(?:data|information|records?)\\b`,
  `(?:did not|could not|couldn't|cannot|can not|unable to) (?:find|locate|identify) (?:a|any) (?:matching )?(?:personal )?(?:data|information|records?|match)`,
  `keine (?:personenbezogenen )?(?:daten|eintrage|informationen) (?:zu |uber )?(?:ihnen|ihrer person)?${F(30)}(?:gespeichert|gefunden|feststellen)`,
);
/** Une exception, n'importe où : il reste quelque chose. */
const RESTE = re(
  `\\b(?:sauf|hormis|excepte|a l'exception|en dehors de|pour l'instant|encore|except|apart from|other than|yet)\\b`,
  `\\b(?:ausser|bis auf|jedoch|noch nicht)\\b`,
);
/** Dans la phrase même : « aucune donnée » qui parle d'autre chose, ou d'une recherche à laquelle il manque quelque chose. */
const PAS_RIEN = re(
  `\\b(?:autres? que|sans|tant que|si|without|unless|until|if|request|outside|wenn|falls|ohne|aber|weitere)\\b`,
);

const DONNEES = `(?:vos (?:donnees|informations|coordonnees)|votre (?:fiche|profil|adresse|compte|annonce|inscription)|les (?:donnees|informations) (?:vous concernant|personnelles)|l'ensemble (?:de vos|des) (?:donnees|informations|coordonnees)|toutes (?:vos|les) (?:donnees|informations))`;
const EN_DONNEES = `(?:(?:all (?:of )?)?(?:your|the|this|that|these|those)(?: personal)? (?:data|information|records?|details|profile|listing|account))`;
const FAIT = re(
  `${DONNEES}${F(60)}\\b(?:ont|a) (?:bien |ete |toutes |tous |definitivement |donc ){0,4}(?:ete )?(?:supprimee?s?|effacee?s?)\\b`,
  `(?:avons|a) (?:bien |donc |definitivement |procede a (?:la |l')){0,4}(?:supprime|efface|suppression|effacement)${F(30)}(?:vos|votre|vous concernant|de l'ensemble)`,
  `${EN_DONNEES}${F(60)}\\b(?:has|have|was|were|is|are) (?:now |been |all |successfully |permanently ){0,4}(?:deleted|erased|removed)\\b`,
  `\\b(?:we|we have|we've|has|have) (?:now |already |successfully |permanently ){0,3}(?:deleted|erased|removed) ${EN_DONNEES}`,
  `(?:ihre (?:daten|personenbezogenen daten)${F(40)}(?:wurden|sind)|(?:wir )?haben ihre (?:personenbezogenen )?daten)${F(40)}geloscht\\b`,
);
/** Une promesse, une condition, une négation ou une exception, n'importe où dans la réponse. */
const PAS_FAIT = re(
  `\\bn['e] ?(?:ont|a|avons|est|sont)\\b${F(20)}\\b(?:pas|jamais|plus)\\b`,
  `\\b(?:seront|sera|serons|allons|allez|va|vont|ferons|supprimerons|effacerons|si|lorsque|des que|une fois|apres|sous reserve|en cours|sauf|hormis|a l'exception|excepte|en attente|partiellement|partie|certaines?|seulement|uniquement|cependant|toutefois|mais|pas|aucune? (?:suppression|effacement))\\b`,
  `\\b(?:will|shall|would|may|might|can|should|must|going to|once|after(?! (?:a |our |careful )?(?:review|checking|investigation)\\b)|if|unless|until|when|whether|pending|not|cannot|except|excluding|apart from|other than|but|however|partial|partially|only|some|within|soon|shortly|being|process of|yet)\\b|n't\\b`,
  `\\b(?:none|never|neither|nor|nothing|unable|jamais|ni)\\b|\\bno (?:data|information|records?)\\b|\\bn'(?:a|ont)\\b|\\baucune? de\\b`,
  `\\b(?:werden|wird|sobald|falls|wenn|nicht|ausser|bis auf|jedoch|aber|allerdings|teilweise|soweit|nur)\\b`,
  // Il reste quelque chose, ou une seule liste d'envoi est concernée.
  `(?<!\\bne )\\b(?:conservons|gardons)\\b|\\bsont conservee?s\\b|\\bwe (?:retain|keep)\\b|\\bbewahren\\b`,
  `\\b(?:de (?:notre|nos)|from (?:our|the))${F(20)}\\b(?:newsletters?|lettres? d'information|diffusion|mailing|marketing|prospection)\\b`,
);
const OPPOSE = re(
  `(?:opposition|desinscription|desabonnement)${F(60)}(?:prise en compte|enregistree|effective)`, `(?:ajoutee?|inscrite?)${F(40)}liste (?:d'opposition|repoussoir)`, `ne (?:recevrez|serez) plus`,
  `(?:has|have) (?:now |already )?been (?:successfully )?(?:suppressed|opted[- ]out|unsubscribed)`, `(?:added|placed)${F(60)}(?:suppression|opt[- ]?out) list`,
  `(?:will no longer|won't) (?:receive|be contacted)`, `opt[- ]?out (?:request )?(?:has been|was) (?:processed|completed)`,
);
const PAS_OPPOSE = re(`\\bsi\\b|\\bn'(?:a|est) pas\\b|\\b(?:if|once|when|after|until|unless|not|whether|to be)\\b|\\bwill be\\b|\\b(?:sera|seront|but|however|mais|cependant|cannot|unable)\\b|n't\\b`);
const RECU = re(
  `avons (?:bien )?recu`, `accusons (?:bonne )?reception`, `bien (?:recu|enregistre|pris en compte)`, `accuse de reception`, `sera traitee`, `en cours de traitement`, `dans les meilleurs delais`,
  `(?:have|has)(?: been)? received`, `we received`, `acknowledge (?:receipt|your)`, `(?:is )?being processed`, `will (?:respond|process|review|get back)`, `thank you for (?:contacting|your (?:request|e-?mail|message))`,
  `eingang (?:ihre[rs]|bestatig)`, `bestatigen (?:wir )?(?:ihnen )?den (?:eingang|erhalt)`,
);

export function lireReponse(texte: string): GenreReponse {
  const plat = texte.slice(0, 20_000).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/[’‘`´]/g, '\'')
    // Les lignes citées sont les nôtres.
    .split('\n').filter((l) => !l.trimStart().startsWith('>')).join('\n');
  // Les lignes d'un courrier sont coupées au hasard : seul un paragraphe vide ou une ponctuation finit une phrase.
  const phrases = plat.split(/\n\s*\n/).flatMap((p) => p.replace(/\s+/g, ' ').split(/[.!?;](?= |$)/))
    .map((p) => p.trim()).filter((p) => p && !POLITESSE.test(p));
  const demandes = phrases.map((p) => p.replace(PAS_BESOIN, ' '));
  for (const [genre, motif] of DEMANDES) if (demandes.some((p) => motif.test(p))) return genre;
  const fait = phrases.some((p) => FAIT.test(p));
  if (!fait && !phrases.some((p) => RESTE.test(p)) && phrases.some((p) => RIEN.test(p) && !PAS_RIEN.test(p))) return 'rien';
  if (fait && !phrases.some((p) => PAS_FAIT.test(p))) return 'effacee';
  if (!phrases.some((p) => RESTE.test(p)) && phrases.some((p) => OPPOSE.test(p) && !PAS_OPPOSE.test(p))) return 'opposee';
  return phrases.some((p) => RECU.test(p)) ? 'recue' : 'autre';
}
