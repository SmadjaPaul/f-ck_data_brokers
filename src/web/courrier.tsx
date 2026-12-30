import type { Lettre } from '../base/schema.js';
import { empreinte } from '../coeur/empreinte.js';
import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { jour, type Textes } from '../langues/index.js';
import { csrfDe } from './securite.js';
import type { Action, Page, Visite } from './types.js';

async function nomDe(v: Visite, l: Lettre): Promise<string> {
  const d = await v.espace.demande(l.demande_id);
  return v.d.outils.catalogue.trouver(d.courtier)?.nom ?? d.courtier;
}

/** Une lettre partie de l'adresse commune ne laisse rien dans la boîte de la personne. */
const commune = (v: Visite): boolean => v.d.config.TRANSPORT === 'expediteur_unique';

/** Tout ce que la personne confirme : les cinq champs scellés, tels quels. */
const Texte = ({ t, l, ouvert }: { t: Textes['courrier']; l: Lettre; ouvert: boolean }) => (
  <>
    <dl>
      <dt>{t.de}</dt><dd>{l.expediteur}</dd>
      <dt>{t.reponseA}</dt><dd>{l.reponse_a}</dd>
      <dt>{t.a}</dt><dd>{l.destinataire}</dd>
      <dt>{t.objet}</dt><dd>{l.objet}</dd>
    </dl>
    <details open={ouvert}><summary>{t.lire}</summary><pre>{l.corps}</pre></details>
  </>
);

/** Une page vide dit où aller : la maison propose toujours la prochaine chose à faire. */
const Ensuite = ({ t }: { t: Textes['courrier'] }) => <p><a class="bouton second" href="/">{t.ensuite}</a></p>;

const envois: Page = {
  chemin: '/envois', qui: 'personne',
  async rendre(v) {
    const t = v.t.courrier;
    const lettres = await v.espace.lettres({ etats: ['a_confirmer', 'confirmee', 'a_verifier'] });
    const noms = new Map<string, string>();
    for (const l of lettres) noms.set(l.id, await nomDe(v, l));
    lettres.sort((a, b) => noms.get(a.id)!.localeCompare(noms.get(b.id)!, v.langue, { numeric: true }));
    const aConfirmer = lettres.filter((l) => l.etat === 'a_confirmer');
    const pretes = lettres.filter((l) => l.etat === 'confirmee');
    const doutes = lettres.filter((l) => l.etat === 'a_verifier').length;
    const csrf = csrfDe(v);
    return {
      titre: t.titre, onglet: 'courrier',
      corps: (
        <>
          <h1>{aConfirmer.length ? t.relire : t.titre}</h1>
          {doutes > 0 && <p class="message"><a href="/verifier">{t.doutes(doutes)}</a></p>}
          {aConfirmer.length === 0 && <><p class="calme">{t.aucune}</p><Ensuite t={t} /></>}
          {aConfirmer.length > 0 && (
            <Geste action="/envois/confirmer" csrf={csrf}>
              <p>{t.rien}</p>
              {t.aideLangue && <p class="aide">{t.aideLangue}</p>}
              <ul class="cartes">{aConfirmer.map((l, i) => (
                <li>
                  <label class="case"><input type="checkbox" name="lettre" value={l.id} checked /> <strong>{noms.get(l.id)} · {v.t.mots.genreLettre[l.genre]}</strong></label>
                  <input type="hidden" name={`e-${l.id}`} value={empreinte(l)} />
                  <Texte t={t} l={l} ouvert={i === 0} />
                  <button class="second danger" formaction={`/lettres/${l.id}/ecarter`}>{t.ecarter}</button>
                </li>
              ))}</ul>
              <button class="large collant">{t.confirmer}</button>
            </Geste>
          )}
          {pretes.length > 0 && (
            <details><summary>{t.pretes(pretes.length)}</summary>
              <ul class="cartes">{pretes.map((l) => (
                <li>
                  <strong>{noms.get(l.id)} · {v.t.mots.genreLettre[l.genre]}</strong>
                  <Texte t={t} l={l} ouvert={false} />
                  <Geste action={`/lettres/${l.id}/ecarter`} csrf={csrf}><button class="second danger">{t.nePas}</button></Geste>
                </li>
              ))}</ul>
            </details>
          )}
        </>
      ),
    };
  },
};

const verifier: Page = {
  chemin: '/verifier', qui: 'personne',
  async rendre(v) {
    const t = v.t.courrier;
    const doutes = await v.espace.lettres({ etats: ['a_verifier'] });
    const cartes = [];
    for (const l of doutes) {
      cartes.push(
        <li>
          <h2>{await nomDe(v, l)}</h2>
          <p class="petit">{l.debut ? jour(v.t, l.debut) : ''} · {t.aDestinataire(l.destinataire)}<br />{l.objet}</p>
          <Geste action={`/lettres/${l.id}/trancher`} csrf={csrfDe(v)}>
            <div class="gestes"><button name="partie" value="1">{t.partie}</button><button class="second" name="partie" value="0">{t.pasPartie}</button></div>
          </Geste>
        </li>,
      );
    }
    return {
      titre: t.aVerifierTitre, onglet: 'courrier',
      corps: (
        <>
          <h1>{t.aVerifierTitre}</h1>
          {doutes.length ? <><p>{commune(v) ? t.cherchezCommune : t.cherchez}</p><ul class="cartes">{cartes}</ul></> : <><p class="calme">{t.aucunDoute}</p><Ensuite t={t} /></>}
        </>
      ),
    };
  },
};

const revue: Page = {
  chemin: '/revue', qui: 'personne',
  async rendre(v) {
    const t = v.t.courrier;
    const { revue: aFaire } = await v.espace.preferences();
    const lettres = await v.espace.lettres({ etats: ['a_confirmer', 'confirmee', 'a_verifier'] });
    const cartes = [];
    for (const l of lettres) {
      cartes.push(
        <li>
          <strong>{await nomDe(v, l)} · {v.t.mots.genreLettre[l.genre]}</strong>
          <p class="petit">{t.aDestinataire(l.destinataire)}<br />{l.objet}</p>
          {l.etat === 'a_verifier'
            ? <p><a href="/verifier">{t.aVerifier}</a></p>
            : <Geste action={`/lettres/${l.id}/deja-partie`} csrf={csrfDe(v)}><button class="second">{t.dejaEnvoyee}</button></Geste>}
        </li>,
      );
    }
    return {
      titre: t.revueTitre, onglet: 'maison',
      corps: (
        <>
          <h1>{t.apresRestauration}</h1>
          {!aFaire ? <><p class="calme">{t.rienARelire}</p><Ensuite t={t} /></> : (
            <>
              <p>{commune(v) ? t.ancienneCommune : t.ancienne}</p>
              <ul class="cartes">{cartes}</ul>
              <Geste action="/revue/finir" csrf={csrfDe(v)}><button class="large">{t.reprendre}</button></Geste>
            </>
          )}
        </>
      ),
    };
  },
};

export const pagesCourrier: Page[] = [envois, verifier, revue];

export const actionsCourrier: Action[] = [
  {
    chemin: '/envois/confirmer', qui: 'personne',
    async faire(v) {
      const choix = v.champs('lettre').map((id) => ({ lettre: id, empreinte: v.champ(`e-${id}`) }));
      if (!choix.length) throw new Souci('cochezLettre');
      const { confirmees, changees } = await v.espace.confirmer(choix);
      v.dire([
        confirmees ? v.t.courrier.confirmees(confirmees) : '',
        changees ? v.t.courrier.changees(changees) : '',
      ].filter(Boolean).join(' '));
      return changees ? '/envois' : '/';
    },
  },
  {
    chemin: '/lettres/:id/ecarter', qui: 'personne',
    async faire(v) {
      await v.espace.ecarter(v.param('id'));
      v.dire(v.t.courrier.ecartee);
      return '/envois';
    },
  },
  {
    chemin: '/lettres/:id/deja-partie', qui: 'personne',
    async faire(v) {
      await v.espace.dejaPartie(v.param('id'));
      v.dire(v.t.courrier.noteePartie);
      return '/revue';
    },
  },
  {
    chemin: '/lettres/:id/trancher', qui: 'personne',
    async faire(v) {
      const partie = v.champ('partie');
      if (partie !== '0' && partie !== '1') throw new Souci('diteSiPartie');
      await v.espace.trancher(v.param('id'), partie === '1');
      v.dire(partie === '1' ? v.t.courrier.noteePartie : v.t.courrier.noteePas);
      return partie === '1' ? '/verifier' : '/envois';
    },
  },
  {
    chemin: '/revue/finir', qui: 'personne',
    async faire(v) {
      await v.espace.finirRevue();
      v.dire(v.t.courrier.repris);
      return '/';
    },
  },
];
