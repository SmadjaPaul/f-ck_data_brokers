import type { Demande, Lettre } from '../base/schema.js';
import { GENRES_REPONSE, type Courtier, type GenreReponse, type Motif } from '../coeur/types.js';
import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { jour, jourDit } from '../langues/index.js';
import { direErreur, etatDemande, lienSur } from './mots.js';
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

/** Pour un francophone, quand il ne reste que des sociétés qui écrivent en anglais : un lot à part, à dire comme tel. Un reste mixte garde le texte ordinaire. */
export function toutEtranger(pays: string, restantes: readonly { langue: string }[]): boolean {
  return ['FR', 'BE', 'CH', 'LU'].includes(pays) && restantes.length > 0 && restantes.every((c) => c.langue !== 'fr');
}

export async function lotEtranger(v: Visite): Promise<boolean> {
  return toutEtranger((await v.espace.profil())?.pays ?? '', await aPreparer(v));
}

async function preparer(v: Visite, ids: string[]): Promise<string> {
  if (!ids.length) throw new Souci('cochezSociete');
  if (!(await expediteurPret(v))) throw new Souci('relierMessagerie');
  const faites = await v.espace.preparerDemandes(ids);
  v.dire(faites ? v.t.fantomes.pretes(faites) : v.t.fantomes.rienDeNeuf);
  return faites ? '/envois' : '/demandes';
}

const fantomes: Page = {
  chemin: '/demandes', qui: 'personne',
  async rendre(v) {
    const t = v.t.fantomes;
    const profil = await v.espace.profil();
    const neuves = await aPreparer(v);
    // Sans boîte reliée, préparer ne mènerait qu'à une erreur : le geste proposé est de la relier.
    const pret = neuves.length === 0 || await expediteurPret(v);
    const proposees = await conseillees(v);
    const lettres = await v.espace.lettres();
    // D'abord ce qui attend la personne, puis la chasse en cours, puis les attrapés ; par nom à l'intérieur.
    const nom = (d: Demande) => v.d.outils.catalogue.trouver(d.courtier)?.nom ?? d.courtier;
    const rang = (d: Demande) => (d.etat === 'close' ? 2 : etatDemande(d, lettres, v.t).ton === 'p-ambre' ? 0 : 1);
    const demandes = (await v.espace.demandes()).sort((a, b) => rang(a) - rang(b) || nom(a).localeCompare(nom(b), v.langue, { numeric: true }));
    const manuelles = profil ? (await v.espace.courtiers()).filter((c) => !c.courtier.courriel).map((c) => c.courtier) : [];
    return {
      titre: t.titre, onglet: 'fantomes',
      corps: (
        <>
          <h1>{t.titre}</h1>
          {!profil && <><p>{t.presentez}</p><a class="bouton" href="/profil">{t.remplir}</a></>}
          {neuves.length > 0 && (
            <>
              <p>{t.pourraient(proposees.length)}</p>
              {!pret ? <><p>{v.t.maison.boite.texte}</p><a class="bouton large" href="/messagerie">{v.t.maison.boite.bouton}</a></> : (
                <>
                  <Geste action="/demandes/preparer-tout" csrf={csrfDe(v)}><button class="large">{t.preparerTout(proposees.length)}</button></Geste>
                  <details><summary>{t.uneParUne}{neuves.length > proposees.length ? ` ${t.dontEtranger(neuves.length)}` : ''}</summary>
                    <Geste action="/demandes/preparer" csrf={csrfDe(v)}>
                      {neuves.map((c) => <label class="case"><input type="checkbox" name="societe" value={c.id} /> {c.nom}</label>)}
                      <button class="second">{t.preparerCochees}</button>
                    </Geste>
                  </details>
                </>
              )}
              <details><summary>{t.comment}</summary><ul class="menu">{neuves.map((c) => <li><a href={`/societes/${c.id}`}>{c.nom}</a></li>)}</ul></details>
            </>
          )}
          <ul class="cartes">
            {demandes.map((d) => {
              const etat = etatDemande(d, lettres, v.t);
              return <li><a class="fiche" href={`/demandes/${d.id}`}><strong>{nom(d)}</strong><span class={`pastille ${etat.ton}`}>{etat.mot}</span></a></li>;
            })}
          </ul>
          {manuelles.length > 0 && <><h2>{t.soiMeme}</h2><ul class="menu">{manuelles.map((c) => <li><a href={`/societes/${c.id}`}>{c.nom}</a></li>)}</ul></>}
        </>
      ),
    };
  },
};

const societe: Page = {
  chemin: '/societes/:id', qui: 'personne',
  async rendre(v) {
    const t = v.t.fantomes;
    const c = v.espace.courtier(v.param('id'));
    const fiche = v.d.fiche(c.id, v.langue);
    const notes = await v.espace.notes(c.id);
    return {
      titre: c.nom, onglet: 'fantomes',
      corps: (
        <>
          <p class="retour"><a href="/demandes">{t.retour}</a></p>
          <h1>{c.nom}</h1>
          {t.ficheEnFrancais && fiche && <p class="petit">{t.ficheEnFrancais}</p>}
          {fiche && fiche.demarche.length > 0 && <ol lang="fr">{fiche.demarche.map((x) => <li>{x}</li>)}</ol>}
          {lienSur(c.formulaire) && <p><a class="bouton" href={lienSur(c.formulaire)} rel="noreferrer noopener">{t.formulaire}</a></p>}
          <details class="coulisses"><summary>{t.coulisses}</summary>
            {lienSur(c.site) && <p><a href={lienSur(c.site)} rel="noreferrer noopener">{c.site}</a></p>}
            {c.courriel && <p>{t.contact(c.courriel)}</p>}
            {fiche?.obstacles.map((x) => <p>{x}</p>)}
            {fiche?.remarque && <p lang="fr">{fiche.remarque}</p>}
            <p class="petit">{t.verifie(jourDit(v.t, c.verifie))}</p>
            <ul class="petit">{[c.source, ...(fiche?.sources ?? [])].map((s) => <li>{lienSur(s) ? <a href={lienSur(s)} rel="noreferrer noopener">{s}</a> : s}</li>)}</ul>
          </details>
          <details><summary>{t.notes}</summary>
            <ul class="journal">{notes.map((n) => <li>{n.texte}<br /><span class="petit">{t.noteDe(n.auteur === 'vous' ? v.t.mots.vous : n.auteur, jour(v.t, n.cree))}</span></li>)}</ul>
            <Geste action={`/societes/${c.id}/notes`} csrf={csrfDe(v)}>
              <label for="texte">{t.ajouterNote}</label><textarea id="texte" name="texte" rows={3} maxlength={1000} required></textarea>
              <button class="second">{t.ajouter}</button>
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
    const t = v.t.fantomes;
    const d = await e.demande(v.param('id'));
    const c = v.d.outils.catalogue.trouver(d.courtier);
    const lettres = await e.lettres({ demande: d.id });
    const reponses = await e.reponses(d.id);
    const etat = etatDemande(d, lettres, v.t);
    const attend = (etatLettre: Lettre['etat']) => lettres.some((l) => l.etat === etatLettre);
    const motif = MOTIFS.includes(reponses[0]?.genre ?? '') ? reponses[0]!.genre : null;
    const escalade = await e.peutEscalader(d);
    const renvoi = await e.aRenvoyer(d);
    const relance = !!c?.courriel && await e.peutRelancer(d);
    // La dernière lettre de son genre, refusée : le dire, sinon rien ne le montre.
    const refusee = lettres.find((l, i) => l.etat === 'refusee' && !lettres.slice(i + 1).some((n) => n.genre === l.genre));
    const nonLue = reponses.some((r) => !r.lue);
    const csrf = csrfDe(v);
    const classer = (
      <Geste action={`/demandes/${d.id}/classer`} csrf={csrf}>
        <label for="genre">{t.quoiRepondu}</label>
        <select id="genre" name="genre">{[...GENRES_REPONSE].map((g) => <option value={g} selected={g === reponses[0]?.genre}>{v.t.mots.genreReponse[g]}</option>)}<option value="abandon">{t.laisser}</option></select>
        <button class="second">{t.enregistrer}</button>
      </Geste>
    );
    const suiteBouton = (genre: string, texte: string, plus?: string) => (
      <Geste action={`/demandes/${d.id}/suite`} csrf={csrf}><input type="hidden" name="genre" value={genre} />{plus && <input type="hidden" name="motif" value={plus} />}<button class="second">{texte}</button></Geste>
    );
    return {
      titre: c?.nom ?? d.courtier, onglet: 'fantomes',
      corps: (
        <>
          <p class="retour"><a href="/demandes">{t.retour}</a></p>
          <h1>{c?.nom ?? d.courtier}</h1>
          <p><span class={`pastille ${etat.ton}`}>{etat.mot}</span></p>
          <p class="phrase">{etat.phrase}</p>
          <ol class="frise" aria-label={t.avancement}>
            {t.etapes.map((nom, i) => <li class={i < etat.pas || etat.pas === 2 ? 'fait' : ''} aria-current={i === etat.pas ? 'step' : undefined}>{nom}</li>)}
          </ol>
          {refusee && d.etat !== 'brouillon' && d.etat !== 'close' && <p class="message">{v.t.mots.etats.refusee.phrase}</p>}
          {attend('a_verifier') ? <a class="bouton" href="/verifier">{t.verifierEnvoi}</a>
            : attend('a_confirmer') ? <a class="bouton" href="/envois">{t.relire}</a>
              : renvoi ? <Geste action={`/demandes/${d.id}/renvoyer`} csrf={csrf}><p>{v.t.mots.genreReponse.rebond}</p><button>{t.aNouveau}</button></Geste>
                : enPanne(d, lettres) && c?.courriel ? <Geste action="/demandes/preparer" csrf={csrf}><input type="hidden" name="societe" value={d.courtier} /><button>{t.aNouveau}</button></Geste>
                  : relance ? suiteBouton('relance', t.relancer)
                    : null}
          {refusee && d.etat === 'brouillon' && <Geste action={`/lettres/${refusee.id}/ecarter`} csrf={csrf}><button class="second">{t.laisser}</button></Geste>}
          {reponses.length > 0 && (
            <>
              <h2>{t.reponses(reponses.length)}</h2>
              <ul class="cartes">{reponses.map((r, i) => (
                <li>
                  <p class="petit">{t.recueDe(jour(v.t, r.recu), r.de)}</p><p><strong>{r.objet}</strong></p>
                  <details open={i === 0}><summary>{t.lire}</summary><pre>{r.texte}</pre></details>
                </li>
              ))}</ul>
              <p class="petit">{t.prudence}</p>
              {nonLue && <Geste action={`/demandes/${d.id}/lu`} csrf={csrf}><button class="second">{t.lu}</button></Geste>}
            </>
          )}
          {d.etat !== 'brouillon' && d.etat !== 'close' && (reponses.length > 0 ? <section class="suite">{classer}</section> : <details><summary>{t.recuReponse}</summary>{classer}</details>)}
          <details class="coulisses"><summary>{t.plusLoin}</summary>
            {motif && d.etat !== 'close' && suiteBouton('reponse', t.preparerReponse, motif)}
            {d.etat === 'close' && d.issue !== 'abandon' && <><p>{t.finiTexte}</p>{suiteBouton('preuves', t.preuves)}</>}
            {(escalade || lettres.some((l) => l.genre === 'dernier_avis' && l.etat === 'partie')) && <p><a href={`/demandes/${d.id}/dossier`}>{t.dossier}</a></p>}
            {escalade && <><p>{t.delai}</p>{suiteBouton('dernier_avis', t.dernierAvis)}</>}
            <p><a href={`/societes/${d.courtier}`}>{t.commentFaire}</a></p>
            <p class="petit">{t.reference(d.ref)}{d.envoyee ? ` · ${t.envoyeeLe(jour(v.t, d.envoyee))}` : ''}</p>
            {lettres.length > 0 && <h3>{t.lettres}</h3>}
            {lettres.map((l) => (
              <details><summary>{v.t.mots.genreLettre[l.genre]} · {l.debut ? t.letat(v.t.mots.etatLettre[l.etat], jour(v.t, l.debut)) : v.t.mots.etatLettre[l.etat]}</summary>
                <p class="petit">{t.a(l.destinataire)}<br />{l.objet}</p><pre lang={c?.langue}>{l.corps}</pre>{l.erreur && <p class="petit">{direErreur(v.t, l.erreur)}</p>}
              </details>
            ))}
          </details>
        </>
      ),
    };
  },
};

export const pagesSocietes: Page[] = [fantomes, societe, demande];

export const actionsSocietes: Action[] = [
  { chemin: '/demandes/preparer-tout', qui: 'personne', faire: async (v) => preparer(v, (await conseillees(v)).map((c) => c.id)) },
  { chemin: '/demandes/preparer', qui: 'personne', faire: (v) => preparer(v, v.champs('societe')) },
  {
    chemin: '/demandes/:id/classer', qui: 'personne',
    async faire(v) {
      const genre = v.champ('genre');
      if (genre !== 'abandon' && !(GENRES_REPONSE as readonly string[]).includes(genre)) throw new Souci('choisirReponse');
      const id = v.param('id');
      await v.espace.classer(id, genre as GenreReponse | 'abandon');
      for (const r of await v.espace.reponses(id)) await v.espace.marquerLue(r.id);
      v.dire(v.t.fantomes.note);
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
      if (genre !== 'relance' && genre !== 'reponse' && genre !== 'preuves' && genre !== 'dernier_avis') throw new Souci('suiteInconnue');
      const faite = await v.espace.preparerSuite(id, genre, MOTIFS.includes(motif) ? motif as Motif : undefined);
      v.dire(faite ? v.t.fantomes.lettrePrete : v.t.fantomes.lettreAttend);
      return '/envois';
    },
  },
  {
    chemin: '/demandes/:id/renvoyer', qui: 'personne',
    async faire(v) {
      const faite = await v.espace.renvoyer(v.param('id'));
      v.dire(faite ? v.t.fantomes.lettrePrete : v.t.fantomes.lettreAttend);
      return '/envois';
    },
  },
  {
    chemin: '/societes/:id/notes', qui: 'personne',
    async faire(v) {
      await v.espace.ajouterNote(v.param('id'), v.champ('texte'));
      v.dire(v.t.fantomes.noteAjoutee);
      return `/societes/${v.param('id')}`;
    },
  },
];
