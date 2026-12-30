import { GENRES_REPONSE, type Contexte, type Motif } from '../coeur/types.js';
import { Souci } from '../erreurs.js';
import { LANGUES, type Langue } from '../langues/index.js';
import { languePlainte, miseEnDemeure, plainte, type Evenement } from '../lettres/index.js';
import type { Page } from './types.js';

const MOTIFS: readonly string[] = ['piece_identite', 'formulaire', 'details', 'refus'] satisfies Motif[];

/** Les deux textes que la personne dépose ou poste elle-même. Rien ne part d'ici. */
const dossier: Page = {
  chemin: '/demandes/:id/dossier', qui: 'personne',
  async rendre(v) {
    const t = v.t.courrier.dossier;
    const d = await v.espace.demande(v.param('id'));
    const courtier = v.espace.courtier(d.courtier);
    const profil = await v.espace.profil();
    if (!profil) throw new Souci('remplirProfil');
    const lettres = await v.espace.lettres({ demande: d.id });
    const reponses = await v.espace.reponses(d.id);
    const parties = lettres.filter((l) => l.etat === 'partie');
    // La chronologie est dans la langue du document, pas dans celle de l'interface.
    const evenements = (langue: Langue): Evenement[] => {
      const { mots } = LANGUES[langue];
      return [
        ...parties.map((l) => ({ quand: l.debut ?? l.cree, quoi: mots.lettreEnvoyee(mots.genreLettre[l.genre], l.destinataire) })),
        ...reponses.map((r) => ({ quand: r.recu, quoi: mots.reponseRecue((GENRES_REPONSE as readonly string[]).includes(r.genre) ? mots.genreReponse[r.genre] : mots.autre) })),
      ];
    };
    const motif = MOTIFS.includes(reponses[0]?.genre ?? '') ? reponses[0]!.genre as Motif : undefined;
    const c: Contexte = {
      profil, courtier, ref: d.ref, maintenant: v.d.outils.horloge(), envoyee: d.envoyee ?? undefined, objetInitial: undefined, motif, issue: d.issue, mandat: v.d.outils.mandat,
    };
    const france = profil.pays === 'FR';
    return {
      titre: t.titre, onglet: 'fantomes',
      corps: (
        <>
          <p class="retour"><a href={`/demandes/${d.id}`}>‹ {courtier.nom}</a></p>
          <h1>{t.face}</h1>
          {parties.length === 0 ? <p class="calme">{t.rienParti}</p> : (
            <>
              {t.aideLangue && <p class="aide">{t.aideLangue}</p>}
              <h2>{t.mise}</h2>
              <p>{t.poster}</p>
              <details><summary>{t.copier}</summary><pre class="copier" lang={courtier.langue}>{miseEnDemeure(c, evenements(courtier.langue), v.d.fiche(d.courtier)?.siege)}</pre></details>
              <h2>{t.plainte}</h2>
              <p>{france ? t.gratuiteCnil : t.gratuite}</p>
              {france && <p><a class="bouton second" href="https://www.cnil.fr/fr/plaintes" rel="noreferrer noopener">{t.cnil}</a></p>}
              <details><summary>{t.copier}</summary><pre class="copier" lang={languePlainte(profil.pays)}>{plainte(c, evenements(languePlainte(profil.pays)))}</pre></details>
              <p class="petit">{t.joindre}</p>
            </>
          )}
        </>
      ),
    };
  },
};
export const pagesDossier: Page[] = [dossier];
