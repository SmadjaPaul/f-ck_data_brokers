import { GENRES_REPONSE, type Contexte, type Motif } from '../coeur/types.js';
import { Souci } from '../erreurs.js';
import { miseEnDemeure, plainte, type Evenement } from '../lettres/index.js';
import { GENRE_LETTRE, GENRE_REPONSE } from './mots.js';
import type { Page } from './types.js';

const MOTIFS: readonly string[] = ['piece_identite', 'formulaire', 'details', 'refus'] satisfies Motif[];

/** Les deux textes que la personne dépose ou poste elle-même. Rien ne part d'ici. */
const dossier: Page = {
  chemin: '/demandes/:id/dossier', qui: 'personne',
  async rendre(v) {
    const d = await v.espace.demande(v.param('id'));
    const courtier = v.espace.courtier(d.courtier);
    const profil = await v.espace.profil();
    if (!profil) throw new Souci('Remplissez d’abord votre profil.');
    const lettres = await v.espace.lettres({ demande: d.id });
    const reponses = await v.espace.reponses(d.id);
    const parties = lettres.filter((l) => l.etat === 'partie');
    const evenements: Evenement[] = [
      ...parties.map((l) => ({ quand: l.debut ?? l.cree, quoi: `${GENRE_LETTRE[l.genre]} envoyée à ${l.destinataire}` })),
      ...reponses.map((r) => ({ quand: r.recu, quoi: `Réponse reçue : ${(GENRES_REPONSE as readonly string[]).includes(r.genre) ? GENRE_REPONSE[r.genre].toLowerCase() : 'autre'}` })),
    ];
    const motif = MOTIFS.includes(reponses[0]?.genre ?? '') ? reponses[0]!.genre as Motif : undefined;
    const c: Contexte = {
      profil, courtier, ref: d.ref, maintenant: v.d.outils.horloge(), envoyee: d.envoyee ?? undefined, objetInitial: undefined, motif, issue: d.issue, mandat: v.d.outils.mandat,
    };
    const france = profil.pays === 'FR';
    return {
      titre: 'Mise en demeure et plainte', onglet: 'fantomes',
      corps: (
        <>
          <p class="retour"><a href={`/demandes/${d.id}`}>‹ {courtier.nom}</a></p>
          <h1>Face à une société qui résiste</h1>
          {parties.length === 0 ? <p class="calme">Rien n’est encore parti vers cette société.</p> : (
            <>
              <h2>1. La mise en demeure</h2>
              <p>À poster en recommandé avec avis de réception. Complétez ce qui est entre crochets.</p>
              <details><summary>Lire et copier</summary><pre class="copier">{miseEnDemeure(c, evenements, v.d.fiche(d.courtier)?.siege)}</pre></details>
              <h2>2. La plainte</h2>
              <p>Gratuite, si rien ne bouge après quinze jours. {france ? 'Elle se dépose sur le site de la CNIL.' : 'Elle se dépose auprès de l’autorité de votre pays.'}</p>
              {france && <p><a class="bouton second" href="https://www.cnil.fr/fr/plaintes" rel="noreferrer noopener">Ouvrir le site de la CNIL</a></p>}
              <details><summary>Lire et copier</summary><pre class="copier">{plainte(c, evenements)}</pre></details>
              <p class="petit">Joignez vos lettres et les réponses reçues : elles sont sur la page de la société.</p>
            </>
          )}
        </>
      ),
    };
  },
};
export const pagesDossier: Page[] = [dossier];
