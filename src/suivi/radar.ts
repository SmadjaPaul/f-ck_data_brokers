/** Radar : retrouver ses traces publiques, écarter les homonymes, puis garder, effacer ou demander. */
import type { Selectable } from 'kysely';
import type { TableTraces, Trace } from '../base/schema.js';
import { nouvelId } from '../coeur/empreinte.js';
import type { Profil, Texte } from '../coeur/types.js';
import { Interdit, Souci } from '../erreurs.js';
import { plat, Porte, propre } from './commun.js';
import type { Fuite, SourceFuites } from './fuites.js';

export const TRIS = ['', 'moi', 'homonyme'] as const;
export const CHOIX = ['garder', 'effacer', 'demander'] as const;
export const DECISIONS = ['', ...CHOIX, 'fait'] as const;
export type Choix = (typeof CHOIX)[number];
export const TRACES_MAX = 500;

export interface Avis { choix: Choix; motif: string; agent: string }
export type TraceVue = Omit<Selectable<TableTraces>, 'avis'> & { avis: Avis | null; montre: string[] };
export interface Saisie { titre: string; lien: string; detail?: string | undefined; source?: string | undefined }

/** Ce qu'une page montre, deviné d'après ce qu'on en a écrit (texte sans accents). Rien n'est ouvert. */
export const INDICES: readonly { nom: string; gravite: 1 | 2 | 3; motif: RegExp }[] = [
  { nom: 'une adresse postale', gravite: 3, motif: /adresse (postale|personnelle)|domicile|\b\d{1,4} ?(bis|ter)?,? (rue|avenue|boulevard|chemin|impasse|allee|route|place|cours|lotissement)\b/ },
  { nom: 'un numéro de téléphone', gravite: 3, motif: /telephone|portable|(\+33|\b0)[ .-]?[1-9]([ .-]?\d{2}){4}\b/ },
  { nom: 'une date de naissance', gravite: 3, motif: /naissance|\bnee? le\b/ },
  { nom: 'des enfants ou des proches', gravite: 3, motif: /\b(enfants?|fils|filles?|conjointe?|epou(x|se)|ecole|creche)\b/ },
  { nom: 'des informations sensibles', gravite: 3, motif: /\b(sante|maladie|religion|opinions? politiques?|orientation sexuelle|justice|condamn|tribunal)/ },
  { nom: 'une photo', gravite: 2, motif: /\b(photos?|videos?)\b/ },
  { nom: 'des données sur le travail ou les études', gravite: 1, motif: /\b(travail|employeur|metier|etudes|universite|cv)\b/ },
];
const indices = (texte: string) => INDICES.filter((i) => i.motif.test(plat(texte)));
export const gravite = (texte: string): 1 | 2 | 3 => indices(texte).reduce<1 | 2 | 3>((g, i) => Math.max(g, i.gravite) as 1 | 2 | 3, 1);

/** Une page web ordinaire : ni identifiants dans l'adresse, ni autre protocole. */
function lienSur(lien: string): string {
  const refus = new Souci('Collez l’adresse complète de la page, qui commence par https://.');
  const brut = lien.trim().toWellFormed();
  if (brut.length > 1000 || /[\p{C}\s]/u.test(brut) || !/^https?:\/\//i.test(brut) || !URL.canParse(brut)) throw refus;
  const u = new URL(brut);
  if (u.username || u.password || !u.hostname.includes('.')) throw refus;
  u.hash = '';
  return u.href;
}

export interface Recherche { nom: string; url: string }
/** Des recherches prêtes, que la personne ouvre elle-même. Le service n'interroge rien avec son identité. */
export function recherches(profil: Profil, pseudos: readonly string[] = []): Recherche[] {
  const q = encodeURIComponent;
  const cite = (t: string) => `"${propre(t, 100).replaceAll('"', '')}"`;
  const google = (t: string) => `https://www.google.com/search?q=${q(t)}`;
  const nom = propre(profil.nom, 100);
  const ville = propre(profil.ville ?? '', 80);
  const liste: Recherche[] = [];
  if (nom) {
    const complet = cite(nom);
    const mots = nom.split(' ');
    liste.push({ nom: 'Votre nom', url: google(complet) });
    if (ville) liste.push({ nom: 'Votre nom et votre ville', url: google(`${complet} ${cite(ville)}`) });
    if (mots.length > 1) liste.push({ nom: 'Votre nom dans l’autre sens', url: google(cite([mots.at(-1), ...mots.slice(0, -1)].join(' '))) });
    liste.push(
      { nom: 'Bing', url: `https://www.bing.com/search?q=${q(complet)}` },
      { nom: 'Qwant', url: `https://www.qwant.com/?q=${q(complet)}` },
      { nom: 'DuckDuckGo', url: `https://duckduckgo.com/?q=${q(complet)}` },
      { nom: 'Vos images', url: `${google(complet)}&udm=2` },
      { nom: 'Documents PDF qui vous citent', url: google(`${complet} filetype:pdf`) },
      { nom: 'Téléphone ou adresse', url: google(`${complet} (téléphone OR adresse OR "né le")`) },
      { nom: 'Réseaux sociaux', url: google(`${complet} (site:linkedin.com OR site:facebook.com OR site:instagram.com)`) },
      { nom: 'Anciens camarades', url: google(`${complet} site:copainsdavant.linternaute.com`) },
      { nom: 'Pages Blanches', url: `https://www.pagesjaunes.fr/pagesblanches/recherche?quoiqui=${q(nom)}${ville ? `&ou=${q(ville)}` : ''}` },
      { nom: 'Annuaire des entreprises (mandats de dirigeant)', url: `https://annuaire-entreprises.data.gouv.fr/rechercher?terme=${q(nom)}` },
      { nom: 'Sites qui recopient les registres', url: google(`${complet} (site:pappers.fr OR site:societe.com)`) },
    );
  }
  for (const pseudo of pseudos.slice(0, 5)) if (propre(pseudo, 100)) liste.push({ nom: `Le pseudo ${propre(pseudo, 40)}`, url: google(cite(pseudo)) });
  for (const courriel of profil.courriels.slice(0, 5)) if (propre(courriel, 100)) liste.push({ nom: `L’adresse ${propre(courriel, 60)}`, url: google(cite(courriel)) });
  return liste;
}

export const DEREFERENCEMENT = {
  texte: 'Effacer la page ne suffit pas toujours : demandez aussi à chaque moteur de recherche de ne plus la montrer quand on cherche votre nom (déréférencement). S’il refuse, la CNIL peut être saisie.',
  lien: 'https://www.cnil.fr/fr/le-dereferencement-dun-contenu-dans-un-moteur-de-recherche',
} as const;

/** Pour un site qui n'est pas une société connue : la personne envoie elle-même ce texte au contact indiqué par le site. */
export function lettrePage(profil: Profil, trace: Pick<Trace, 'titre' | 'lien' | 'detail'>): Texte & { dereferencement: typeof DEREFERENCEMENT } {
  const montre = indices(`${trace.titre} ${trace.detail}`).map((i) => i.nom);
  return {
    objet: 'Demande d’opposition et d’effacement (RGPD, articles 17 et 21)',
    corps: [
      'Madame, Monsieur,',
      `Votre site publie des informations personnelles à mon sujet, à cette adresse :\n${trace.lien}${montre.length ? `\n\nElles comprennent : ${montre.join(', ')}.` : ''}`,
      'Je m’oppose à cette publication (article 21), car elle permet à n’importe qui de me retrouver ou de me démarcher. Merci d’effacer ces informations (article 17) et de demander aux moteurs de recherche de mettre à jour leurs résultats.',
      'L’article 12 vous donne un mois pour me répondre. En cas de refus, merci de m’en donner le motif précis.',
      `Cordialement,\n${propre(profil.nom, 100)}`,
    ].join('\n\n'),
    dereferencement: DEREFERENCEMENT,
  };
}

const compact = (t: string) => plat(t).replace(/[^a-z0-9]/g, '');
/** La fuite concerne-t-elle ce service déclaré ? Même nom, ou même domaine que l'un de ses sites. */
function touche(fuite: Fuite, fil: { service: string; sites: string }): boolean {
  const service = compact(fil.service);
  const noms = [fuite.nom, fuite.titre, fuite.domaine, fuite.domaine.split('.').at(-2) ?? ''].map(compact);
  if (service.length > 1 && noms.includes(service)) return true;
  return !!fuite.domaine && fil.sites.split(' ').some((s) => s === fuite.domaine || s.endsWith(`.${fuite.domaine}`));
}

export class Radar extends Porte {
  private vue({ avis, ...trace }: Selectable<TableTraces>): TraceVue {
    return { ...trace, avis: avis ? (JSON.parse(avis) as Avis) : null, montre: indices(`${trace.titre} ${trace.detail}`).map((i) => i.nom) };
  }
  async liste(): Promise<TraceVue[]> {
    const lignes = await this.base.selectFrom('traces').selectAll().where('compte_id', '=', this.compteId).orderBy('gravite', 'desc').orderBy('cree').orderBy('id').execute();
    return lignes.map((l) => this.vue(l));
  }
  async trace(id: string): Promise<TraceVue> {
    const ligne = await this.base.selectFrom('traces').selectAll().where('compte_id', '=', this.compteId).where('id', '=', id).executeTakeFirst();
    if (!ligne) throw new Souci('Cette trace n’existe pas.', 404);
    return this.vue(ligne);
  }

  /** Une page trouvée par la personne ou son agent. Le service la note, il ne l'ouvre pas. */
  async ajouter(saisie: Saisie): Promise<{ id: string; nouvelle: boolean }> {
    this.preparer();
    const lien = lienSur(saisie.lien);
    const titre = propre(saisie.titre, 150);
    if (!titre) throw new Souci('Donnez un titre à cette page.');
    const detail = propre(saisie.detail ?? '', 300);
    const source = propre(saisie.source ?? '', 60) || (this.acteur.genre === 'agent' ? propre(this.acteur.nom, 60) : 'vous');
    return this.verrouille(async (t) => {
      const deja = await t.selectFrom('traces').select('id').where('compte_id', '=', this.compteId).where('lien', '=', lien).executeTakeFirst();
      if (deja) return { id: deja.id, nouvelle: false };
      const { n } = await t.selectFrom('traces').select((e) => e.fn.countAll<number>().as('n')).where('compte_id', '=', this.compteId).executeTakeFirstOrThrow();
      if (Number(n) >= TRACES_MAX) throw new Souci(`La liste est pleine (${TRACES_MAX} pages).`, 429);
      const id = nouvelId();
      await t.insertInto('traces').values({ id, compte_id: this.compteId, source, titre, lien, detail, gravite: gravite(`${titre} ${detail}`), cree: this.horloge() }).execute();
      await this.noter('trace ajoutée', '', t);
      return { id, nouvelle: true };
    });
  }
  /** « C'est moi » ou « ce n'est pas moi ». Un homonyme écarté reste noté : il ne revient pas. */
  async trier(id: string, tri: (typeof TRIS)[number]): Promise<void> {
    this.personne();
    if (!TRIS.includes(tri)) throw new Souci('Choix inconnu.');
    await this.trace(id);
    await this.base.updateTable('traces').set({ tri, ...(tri === 'moi' ? {} : { decision: '' as const, avis: '' }) }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('trace triée', tri || 'à trier');
  }
  /** L'avis d'un agent. Il s'affiche à côté de la trace et ne décide rien. */
  async conseiller(id: string, choix: Choix, motif: string): Promise<void> {
    if (this.acteur.genre !== 'agent') throw new Interdit('L’avis vient d’un agent : la personne, elle, décide.');
    this.preparer();
    const texte = propre(motif, 301);
    if (!CHOIX.includes(choix)) throw new Souci('Choisissez garder, effacer ou demander.');
    if (!texte || texte.length > 300 || /:\/\/|www\.|@/i.test(texte)) throw new Souci('Le motif tient en 300 caractères au plus, sans lien ni adresse.');
    const trace = await this.trace(id);
    if (trace.tri !== 'moi') throw new Souci('La personne n’a pas encore dit si cette page la concerne.', 409);
    if (trace.decision) throw new Souci('La personne a déjà décidé. N’insistez pas.', 409);
    const avis: Avis = { choix, motif: texte, agent: propre(this.acteur.nom, 60) };
    await this.base.updateTable('traces').set({ avis: JSON.stringify(avis) }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('avis donné sur une trace', choix);
  }
  /** « fait » : la personne a effacé, ou envoyé sa demande. */
  async decider(id: string, decision: (typeof DECISIONS)[number]): Promise<void> {
    this.personne();
    if (!DECISIONS.includes(decision)) throw new Souci('Choix inconnu.');
    if ((await this.trace(id)).tri !== 'moi') throw new Souci('Dites d’abord si cette page vous concerne.', 409);
    await this.base.updateTable('traces').set({ decision }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('décision sur une trace', decision || 'à décider');
  }
  async retirer(id: string): Promise<void> {
    this.personne();
    await this.trace(id);
    await this.base.deleteFrom('traces').where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('trace retirée');
  }

  /** Les fuites publiques des services déclarés. Cela ne dit pas que CE compte est dans la fuite. */
  async fuites(source: SourceFuites): Promise<{ fuites: (Fuite & { fils: string[] })[]; attribution: SourceFuites['attribution'] }> {
    const fils = await this.base.selectFrom('fils').select(['id', 'service', 'sites']).where('compte_id', '=', this.compteId).execute();
    // Sans service déclaré, inutile d'aller chercher la liste.
    const catalogue = fils.length ? await source.catalogue() : [];
    const fuites = catalogue.map((f) => ({ ...f, fils: fils.filter((l) => touche(f, l)).map((l) => l.id) })).filter((f) => f.fils.length);
    return { fuites: fuites.sort((a, b) => b.gravite - a.gravite || b.date.localeCompare(a.date)), attribution: source.attribution };
  }

  async resume(): Promise<{ total: number; aTrier: number; aDecider: number; aFaire: number; faites: number; homonymes: number; prochaine: { id: string; titre: string; gravite: number } | null }> {
    const traces = await this.liste();
    const miennes = traces.filter((t) => t.tri === 'moi');
    const aTrier = traces.filter((t) => !t.tri);
    const aDecider = miennes.filter((t) => !t.decision);
    const aFaire = miennes.filter((t) => t.decision === 'effacer' || t.decision === 'demander');
    const suivante = aTrier[0] ?? aDecider[0] ?? aFaire[0];
    return {
      total: traces.length, aTrier: aTrier.length, aDecider: aDecider.length, aFaire: aFaire.length, faites: miennes.filter((t) => t.decision === 'fait').length,
      homonymes: traces.filter((t) => t.tri === 'homonyme').length, prochaine: suivante ? { id: suivante.id, titre: suivante.titre, gravite: suivante.gravite } : null,
    };
  }
}
