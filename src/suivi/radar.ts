/** Radar : retrouver ses traces publiques, écarter les homonymes, puis garder, effacer ou demander. */
import type { Selectable } from 'kysely';
import type { TableTraces, Trace } from '../base/schema.js';
import { nouvelId } from '../coeur/empreinte.js';
import type { Profil, Texte } from '../coeur/types.js';
import { Interdit, Souci } from '../erreurs.js';
import { fr } from '../langues/fr/index.js';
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
type Textes = typeof fr.suivi.radar;
const TEXTES: Textes = fr.suivi.radar;
const NOMS = TEXTES.indices;
export const INDICES: readonly { nom: string; gravite: 1 | 2 | 3; motif: RegExp }[] = [
  { nom: NOMS.adresse, gravite: 3, motif: /adresse (postale|personnelle)|domicile|home address|postal address|\b\d{1,4} ?(bis|ter)?,? (rue|avenue|boulevard|chemin|impasse|allee|route|place|cours|lotissement|street|road)\b/ },
  { nom: NOMS.telephone, gravite: 3, motif: /telephone|portable|\bphone|mobile number|(\+33|\b0)[ .-]?[1-9]([ .-]?\d{2}){4}\b/ },
  { nom: NOMS.naissance, gravite: 3, motif: /naissance|\bnee? le\b|birth|\bborn\b/ },
  { nom: NOMS.proches, gravite: 3, motif: /\b(enfants?|fils|filles?|conjointe?|epou(x|se)|ecole|creche|children|son|daughter|spouse|wife|husband|school)\b/ },
  { nom: NOMS.sensible, gravite: 3, motif: /\b(sante|maladie|religion|opinions? politiques?|orientation sexuelle|justice|condamn|tribunal|health|illness|political|sexual orientation|court|convict)/ },
  { nom: NOMS.photo, gravite: 2, motif: /\b(photos?|videos?|pictures?)\b/ },
  { nom: NOMS.travail, gravite: 1, motif: /\b(travail|employeur|metier|etudes|universite|cv|work|employer|job|university|resume)\b/ },
];
const indices = (texte: string) => INDICES.filter((i) => i.motif.test(plat(texte)));
export const gravite = (texte: string): 1 | 2 | 3 => indices(texte).reduce<1 | 2 | 3>((g, i) => Math.max(g, i.gravite) as 1 | 2 | 3, 1);

/** Une page web ordinaire : ni identifiants dans l'adresse, ni autre protocole. */
function lienSur(lien: string): string {
  const refus = new Souci('adressePage');
  const brut = lien.trim().toWellFormed();
  if (brut.length > 1000 || /[\p{C}\s]/u.test(brut) || !/^https?:\/\//i.test(brut) || !URL.canParse(brut)) throw refus;
  const u = new URL(brut);
  if (u.username || u.password || !u.hostname.includes('.')) throw refus;
  u.hash = '';
  return u.href;
}

export interface Recherche { nom: string; url: string }
/** Des recherches prêtes, que la personne ouvre elle-même. Le service n'interroge rien avec son identité. */
export function recherches(profil: Profil, pseudos: readonly string[] = [], textes: Textes = TEXTES): Recherche[] {
  const q = encodeURIComponent;
  const cite = (t: string) => `"${propre(t, 100).replaceAll('"', '')}"`;
  const google = (t: string) => `https://www.google.com/search?q=${q(t)}`;
  const nom = propre(profil.nom, 100);
  const ville = propre(profil.ville ?? '', 80);
  const dit = textes.recherches;
  const liste: Recherche[] = [];
  if (nom) {
    const complet = cite(nom);
    const mots = nom.split(' ');
    liste.push({ nom: dit.nom, url: google(complet) });
    if (ville) liste.push({ nom: dit.ville, url: google(`${complet} ${cite(ville)}`) });
    if (mots.length > 1) liste.push({ nom: dit.inverse, url: google(cite([mots.at(-1), ...mots.slice(0, -1)].join(' '))) });
    liste.push(
      { nom: 'Bing', url: `https://www.bing.com/search?q=${q(complet)}` },
      { nom: 'Qwant', url: `https://www.qwant.com/?q=${q(complet)}` },
      { nom: 'DuckDuckGo', url: `https://duckduckgo.com/?q=${q(complet)}` },
      { nom: dit.images, url: `${google(complet)}&udm=2` },
      { nom: dit.pdf, url: google(`${complet} filetype:pdf`) },
      { nom: dit.telephone, url: google(`${complet} ${textes.telephoneOuAdresse}`) },
      { nom: dit.reseaux, url: google(`${complet} (site:linkedin.com OR site:facebook.com OR site:instagram.com)`) },
      { nom: dit.camarades, url: google(`${complet} site:copainsdavant.linternaute.com`) },
      { nom: dit.annuaire, url: `https://www.pagesjaunes.fr/pagesblanches/recherche?quoiqui=${q(nom)}${ville ? `&ou=${q(ville)}` : ''}` },
      { nom: dit.entreprises, url: `https://annuaire-entreprises.data.gouv.fr/rechercher?terme=${q(nom)}` },
      { nom: dit.registres, url: google(`${complet} (site:pappers.fr OR site:societe.com)`) },
    );
  }
  for (const pseudo of pseudos.slice(0, 5)) if (propre(pseudo, 100)) liste.push({ nom: textes.pseudo(propre(pseudo, 40)), url: google(cite(pseudo)) });
  for (const courriel of profil.courriels.slice(0, 5)) if (propre(courriel, 100)) liste.push({ nom: textes.courriel(propre(courriel, 60)), url: google(cite(courriel)) });
  return liste;
}

export const DEREFERENCEMENT = {
  texte: TEXTES.dereferencement,
  lien: 'https://www.cnil.fr/fr/le-dereferencement-dun-contenu-dans-un-moteur-de-recherche',
} as const;

/** Pour un site qui n'est pas une société connue : la personne envoie elle-même ce texte au contact indiqué par le site. */
export function lettrePage(profil: Profil, trace: Pick<Trace, 'titre' | 'lien' | 'detail'>, textes: Textes = TEXTES): Texte & { dereferencement: { texte: string; lien: string } } {
  const montre = indices(`${trace.titre} ${trace.detail}`).map((i) => Object.entries(NOMS).find(([, nom]) => nom === i.nom)![0] as keyof typeof NOMS);
  const l = textes.lettre;
  return {
    objet: l.objet,
    corps: [
      l.salut,
      `${l.publie(trace.lien)}${montre.length ? `\n\n${l.comprennent(montre.map((c) => textes.indices[c]).join(', '))}` : ''}`,
      l.oppose,
      l.delai,
      l.signature(propre(profil.nom, 100)),
    ].join('\n\n'),
    dereferencement: { texte: textes.dereferencement, lien: DEREFERENCEMENT.lien },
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
    if (!ligne) throw new Souci('traceInconnue', 404);
    return this.vue(ligne);
  }

  /** Une page trouvée par la personne ou son agent. Le service la note, il ne l'ouvre pas. */
  async ajouter(saisie: Saisie): Promise<{ id: string; nouvelle: boolean }> {
    this.preparer();
    const lien = lienSur(saisie.lien);
    const titre = propre(saisie.titre, 150);
    if (!titre) throw new Souci('titrePage');
    const detail = propre(saisie.detail ?? '', 300);
    const source = propre(saisie.source ?? '', 60) || (this.acteur.genre === 'agent' ? propre(this.acteur.nom, 60) : 'vous');
    return this.verrouille(async (t) => {
      const deja = await t.selectFrom('traces').select('id').where('compte_id', '=', this.compteId).where('lien', '=', lien).executeTakeFirst();
      if (deja) return { id: deja.id, nouvelle: false };
      const { n } = await t.selectFrom('traces').select((e) => e.fn.countAll<number>().as('n')).where('compte_id', '=', this.compteId).executeTakeFirstOrThrow();
      if (Number(n) >= TRACES_MAX) throw new Souci('tracesPleines', 429, TRACES_MAX);
      const id = nouvelId();
      await t.insertInto('traces').values({ id, compte_id: this.compteId, source, titre, lien, detail, gravite: gravite(`${titre} ${detail}`), cree: this.horloge() }).execute();
      await this.noter('trace ajoutée', '', t);
      return { id, nouvelle: true };
    });
  }
  /** « C'est moi » ou « ce n'est pas moi ». Un homonyme écarté reste noté : il ne revient pas. */
  async trier(id: string, tri: (typeof TRIS)[number]): Promise<void> {
    this.personne();
    if (!TRIS.includes(tri)) throw new Souci('choixInconnu');
    await this.trace(id);
    await this.base.updateTable('traces').set({ tri, ...(tri === 'moi' ? {} : { decision: '' as const, avis: '' }) }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('trace triée', tri || 'à trier');
  }
  /** L'avis d'un agent. Il s'affiche à côté de la trace et ne décide rien. */
  async conseiller(id: string, choix: Choix, motif: string): Promise<void> {
    if (this.acteur.genre !== 'agent') throw new Interdit('avisDAgent');
    this.preparer();
    const texte = propre(motif, 301);
    if (!CHOIX.includes(choix)) throw new Souci('choisirAvis');
    if (!texte || texte.length > 300 || /:\/\/|www\.|@/i.test(texte)) throw new Souci('motif');
    const trace = await this.trace(id);
    if (trace.tri !== 'moi') throw new Souci('pasTriee', 409);
    if (trace.decision) throw new Souci('dejaDecide', 409);
    const avis: Avis = { choix, motif: texte, agent: propre(this.acteur.nom, 60) };
    await this.base.updateTable('traces').set({ avis: JSON.stringify(avis) }).where('compte_id', '=', this.compteId).where('id', '=', id).execute();
    await this.noter('avis donné sur une trace', choix);
  }
  /** « fait » : la personne a effacé, ou envoyé sa demande. */
  async decider(id: string, decision: (typeof DECISIONS)[number]): Promise<void> {
    this.personne();
    if (!DECISIONS.includes(decision)) throw new Souci('choixInconnu');
    if ((await this.trace(id)).tri !== 'moi') throw new Souci('trierDAbord', 409);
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
