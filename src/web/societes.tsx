import type { Demande, Lettre } from '../base/schema.js';
import { GENRES_REPONSE, type Courtier, type GenreReponse, type Motif } from '../coeur/types.js';
import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { etatDemande, GENRE_LETTRE, GENRE_REPONSE, jour, lienSur, pluriel } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Page, Visite } from './types.js';

export async function expediteurPret(v: Visite): Promise<boolean> {
  return (await v.d.outils.transport.identite(v.compte.id, 'ESSAI')) !== null;
}
const VIVANTE: readonly Lettre['etat'][] = ['a_confirmer', 'confirmee', 'en_cours', 'a_verifier', 'partie'];
const enPanne = (d: Demande, lettres: readonly Lettre[]) => d.etat === 'brouillon' && !lettres.some((l) => l.demande_id === d.id && VIVANTE.includes(l.etat));

/** Les sociétés à qui une lettre peut être préparée : sans demande, ou dont la lettre n'est jamais partie. */
export async function aPreparer(v: Visite): Promise<Courtier[]> {
  if (!(await v.espace.profil())) return [];
  const lettres = await v.espace.lettres();
  return (await v.espace.courtiers()).filter(({ courtier, demande }) => courtier.courriel && (!demande || enPanne(demande, lettres))).map((c) => c.courtier);
}

/** Celles qu'on propose d'office : pour un francophone, celles qui travaillent en français. Les autres restent au choix. */
export async function conseillees(v: Visite): Promise<Courtier[]> {
  const toutes = await aPreparer(v);
  const proches = ['FR', 'BE', 'CH', 'LU'].includes((await v.espace.profil())?.pays ?? '') ? toutes.filter((c) => c.langue === 'fr') : [];
  return proches.length ? proches : toutes;
}

async function preparer(v: Visite, ids: string[]): Promise<string> {
  if (!ids.length) throw new Souci('Cochez au moins une société.');
  if (!(await expediteurPret(v))) throw new Souci('Reliez d’abord votre messagerie.');
  const faites = await v.espace.preparerDemandes(ids);
  v.dire(faites ? `${pluriel(faites, 'lettre prête', 'lettres prêtes')} à relire.` : 'Rien de nouveau à préparer.');
  return faites ? '/envois' : '/demandes';
}

const fantomes: Page = {
  chemin: '/demandes', qui: 'personne',
  async rendre(v) {
    const profil = await v.espace.profil();
    const neuves = await aPreparer(v);
    const proposees = await conseillees(v);
    const lettres = await v.espace.lettres();
    // D'abord ce qui attend la personne, puis la chasse en cours, puis les attrapés ; par nom à l'intérieur.
    const nom = (d: Demande) => v.d.outils.catalogue.trouver(d.courtier)?.nom ?? d.courtier;
    const rang = (d: Demande) => (d.etat === 'close' ? 2 : etatDemande(d, lettres).ton === 'p-ambre' ? 0 : 1);
    const demandes = (await v.espace.demandes()).sort((a, b) => rang(a) - rang(b) || nom(a).localeCompare(nom(b), 'fr', { numeric: true }));
    const manuelles = profil ? (await v.espace.courtiers()).filter((c) => !c.courtier.courriel).map((c) => c.courtier) : [];
    return {
      titre: 'Fantômes', onglet: 'fantomes',
      corps: (
        <>
          <h1>Fantômes</h1>
          {!profil && <><p>Présentez-vous d’abord : la liste dépend de votre pays.</p><a class="bouton" href="/profil">Remplir mon profil</a></>}
          {neuves.length > 0 && (
            <>
              <p>{pluriel(proposees.length, 'société pourrait', 'sociétés pourraient')} avoir vos données. Rien ne part sans votre accord.</p>
              <Geste action="/demandes/preparer-tout" csrf={csrfDe(v)}><button class="large">Préparer {pluriel(proposees.length, 'lettre', 'lettres')}</button></Geste>
              <details><summary>Choisir une par une{neuves.length > proposees.length ? ` (${neuves.length}, dont l’étranger)` : ''}</summary>
                <Geste action="/demandes/preparer" csrf={csrfDe(v)}>
                  {neuves.map((c) => <label class="case"><input type="checkbox" name="societe" value={c.id} /> {c.nom}</label>)}
                  <button class="second">Préparer les cochées</button>
                </Geste>
              </details>
              <details><summary>Comment s’y prend chacune</summary><ul class="menu">{neuves.map((c) => <li><a href={`/societes/${c.id}`}>{c.nom}</a></li>)}</ul></details>
            </>
          )}
          <ul class="cartes">
            {demandes.map((d) => {
              const etat = etatDemande(d, lettres);
              return <li><a class="fiche" href={`/demandes/${d.id}`}><strong>{nom(d)}</strong><span class={`pastille ${etat.ton}`}>{etat.mot}</span></a></li>;
            })}
          </ul>
          {manuelles.length > 0 && <><h2>À faire soi-même</h2><ul class="menu">{manuelles.map((c) => <li><a href={`/societes/${c.id}`}>{c.nom}</a></li>)}</ul></>}
        </>
      ),
    };
  },
};

const societe: Page = {
  chemin: '/societes/:id', qui: 'personne',
  async rendre(v) {
    const c = v.espace.courtier(v.param('id'));
    const fiche = v.d.fiche(c.id);
    const notes = await v.espace.notes(c.id);
    return {
      titre: c.nom, onglet: 'fantomes',
      corps: (
        <>
          <p class="retour"><a href="/demandes">‹ Tous les fantômes</a></p>
          <h1>{c.nom}</h1>
          {fiche && fiche.demarche.length > 0 && <ol>{fiche.demarche.map((t) => <li>{t}</li>)}</ol>}
          {lienSur(c.formulaire) && <p><a class="bouton" href={lienSur(c.formulaire)} rel="noreferrer noopener">Ouvrir son formulaire</a></p>}
          <details class="coulisses"><summary>Coulisses</summary>
            {lienSur(c.site) && <p><a href={lienSur(c.site)} rel="noreferrer noopener">{c.site}</a></p>}
            {c.courriel && <p>Adresse de contact : {c.courriel}</p>}
            {fiche?.obstacles.map((t) => <p>{t}</p>)}
            {fiche?.remarque && <p>{fiche.remarque}</p>}
            <p class="petit">Vérifié le {c.verifie}. Sources :</p>
            <ul class="petit">{[c.source, ...(fiche?.sources ?? [])].map((s) => <li>{lienSur(s) ? <a href={lienSur(s)} rel="noreferrer noopener">{s}</a> : s}</li>)}</ul>
          </details>
          <details><summary>Mes notes</summary>
            <ul class="journal">{notes.map((n) => <li>{n.texte}<br /><span class="petit">{n.auteur}, le {jour(n.cree)}</span></li>)}</ul>
            <Geste action={`/societes/${c.id}/notes`} csrf={csrfDe(v)}>
              <label for="texte">Ajouter une note</label><textarea id="texte" name="texte" rows={3} maxlength={1000} required></textarea>
              <button class="second">Ajouter</button>
            </Geste>
          </details>
        </>
      ),
    };
  },
};

const MOTIFS: readonly string[] = ['piece_identite', 'formulaire', 'details', 'refus'] satisfies Motif[];

const demande: Page = {
  chemin: '/demandes/:id', qui: 'personne',
  async rendre(v) {
    const e = v.espace;
    const d = await e.demande(v.param('id'));
    const c = v.d.outils.catalogue.trouver(d.courtier);
    const lettres = await e.lettres({ demande: d.id });
    const reponses = await e.reponses(d.id);
    const etat = etatDemande(d, lettres);
    const attend = (etatLettre: Lettre['etat']) => lettres.some((l) => l.etat === etatLettre);
    const motif = MOTIFS.includes(reponses[0]?.genre ?? '') ? reponses[0]!.genre : null;
    const escalade = await e.peutEscalader(d);
    const nonLue = reponses.some((r) => !r.lue);
    const csrf = csrfDe(v);
    const classer = (
      <Geste action={`/demandes/${d.id}/classer`} csrf={csrf}>
        <label for="genre">Qu’ont-ils répondu ?</label>
        <select id="genre" name="genre">{[...GENRES_REPONSE].map((g) => <option value={g} selected={g === reponses[0]?.genre}>{GENRE_REPONSE[g]}</option>)}<option value="abandon">Je laisse tomber</option></select>
        <button class="second">Enregistrer</button>
      </Geste>
    );
    const suiteBouton = (genre: string, texte: string, plus?: string) => (
      <Geste action={`/demandes/${d.id}/suite`} csrf={csrf}><input type="hidden" name="genre" value={genre} />{plus && <input type="hidden" name="motif" value={plus} />}<button class="second">{texte}</button></Geste>
    );
    return {
      titre: c?.nom ?? d.courtier, onglet: 'fantomes',
      corps: (
        <>
          <p class="retour"><a href="/demandes">‹ Tous les fantômes</a></p>
          <h1>{c?.nom ?? d.courtier}</h1>
          <p><span class={`pastille ${etat.ton}`}>{etat.mot}</span></p>
          <p class="phrase">{etat.phrase}</p>
          <ol class="frise" aria-label="Avancement">
            {['Repéré', 'En chasse', 'Attrapé'].map((nom, i) => <li class={i < etat.pas || etat.pas === 2 ? 'fait' : ''} aria-current={i === etat.pas ? 'step' : undefined}>{nom}</li>)}
          </ol>
          {attend('a_verifier') ? <a class="bouton" href="/verifier">Vérifier l’envoi</a>
            : attend('a_confirmer') ? <a class="bouton" href="/envois">Relire et confirmer</a>
              : enPanne(d, lettres) && c?.courriel ? <Geste action="/demandes/preparer" csrf={csrf}><input type="hidden" name="societe" value={d.courtier} /><button>Préparer à nouveau</button></Geste>
                : null}
          {reponses.length > 0 && (
            <>
              <h2>{reponses.length > 1 ? 'Ses réponses' : 'Sa réponse'}</h2>
              <ul class="cartes">{reponses.map((r, i) => (
                <li>
                  <p class="petit">{jour(r.recu)} · de {r.de}</p><p><strong>{r.objet}</strong></p>
                  <details open={i === 0}><summary>Lire le message</summary><pre>{r.texte}</pre></details>
                </li>
              ))}</ul>
              <p class="petit">Ne cliquez sur un lien que si vous reconnaissez la société.</p>
              {nonLue && <Geste action={`/demandes/${d.id}/lu`} csrf={csrf}><button class="second">C’est lu</button></Geste>}
            </>
          )}
          {d.etat !== 'brouillon' && d.etat !== 'close' && (reponses.length > 0 ? <section class="suite">{classer}</section> : <details><summary>Vous avez reçu une réponse ?</summary>{classer}</details>)}
          <details class="coulisses"><summary>Aller plus loin</summary>
            {motif && d.etat !== 'close' && suiteBouton('reponse', 'Préparer une réponse', motif)}
            {d.etat === 'close' && d.issue !== 'abandon' && <><p>La société dit avoir fini. Demandez-lui ce qu’elle a effacé, quand, et qui elle a prévenu.</p>{suiteBouton('preuves', 'Demander des preuves')}</>}
            {(escalade || lettres.some((l) => l.genre === 'dernier_avis' && l.etat === 'partie')) && <p><a href={`/demandes/${d.id}/dossier`}>Mise en demeure et plainte</a></p>}
            {escalade && <><p>Elle n’a pas tenu son délai ou refuse : un dernier avis avant plainte.</p>{suiteBouton('dernier_avis', 'Préparer le dernier avis')}</>}
            <p><a href={`/societes/${d.courtier}`}>Comment s’y prendre avec elle</a></p>
            <p class="petit">Votre référence : {d.ref}{d.envoyee ? ` · envoyée le ${jour(d.envoyee)}` : ''}</p>
            {lettres.length > 0 && <h3>Lettres</h3>}
            {lettres.map((l) => (
              <details><summary>{GENRE_LETTRE[l.genre]} · {MOT_LETTRE[l.etat]}{l.debut ? ` le ${jour(l.debut)}` : ''}</summary>
                <p class="petit">À {l.destinataire}<br />{l.objet}</p><pre>{l.corps}</pre>{l.erreur && <p class="petit">{l.erreur}</p>}
              </details>
            ))}
          </details>
        </>
      ),
    };
  },
};
const MOT_LETTRE: Record<Lettre['etat'], string> = { a_confirmer: 'à confirmer', confirmee: 'prête à partir', en_cours: 'en cours', partie: 'partie', a_verifier: 'à vérifier', refusee: 'refusée', annulee: 'écartée' };

export const pagesSocietes: Page[] = [fantomes, societe, demande];

export const actionsSocietes: Action[] = [
  { chemin: '/demandes/preparer-tout', qui: 'personne', faire: async (v) => preparer(v, (await conseillees(v)).map((c) => c.id)) },
  { chemin: '/demandes/preparer', qui: 'personne', faire: (v) => preparer(v, v.champs('societe')) },
  {
    chemin: '/demandes/:id/classer', qui: 'personne',
    async faire(v) {
      const genre = v.champ('genre');
      if (genre !== 'abandon' && !(GENRES_REPONSE as readonly string[]).includes(genre)) throw new Souci('Choisissez ce qu’ils ont répondu.');
      const id = v.param('id');
      await v.espace.classer(id, genre as GenreReponse | 'abandon');
      for (const r of await v.espace.reponses(id)) await v.espace.marquerLue(r.id);
      v.dire('C’est noté.');
      return `/demandes/${id}`;
    },
  },
  {
    chemin: '/demandes/:id/lu', qui: 'personne',
    async faire(v) {
      const d = await v.espace.demande(v.param('id'));
      for (const r of await v.espace.reponses(d.id)) await v.espace.marquerLue(r.id);
      return `/demandes/${d.id}`;
    },
  },
  {
    chemin: '/demandes/:id/suite', qui: 'personne',
    async faire(v) {
      const { id } = await v.espace.demande(v.param('id'));
      const genre = v.champ('genre');
      const motif = v.champ('motif');
      if (genre !== 'reponse' && genre !== 'preuves' && genre !== 'dernier_avis') throw new Souci('Cette suite n’existe pas.');
      const faite = await v.espace.preparerSuite(id, genre, MOTIFS.includes(motif) ? motif as Motif : undefined);
      v.dire(faite ? 'La lettre est prête à relire.' : 'Cette lettre attend déjà.');
      return '/envois';
    },
  },
  {
    chemin: '/societes/:id/notes', qui: 'personne',
    async faire(v) {
      await v.espace.ajouterNote(v.param('id'), v.champ('texte'));
      v.dire('Note ajoutée.');
      return `/societes/${v.param('id')}`;
    },
  },
];
