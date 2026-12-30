import type { Lettre } from '../base/schema.js';
import { empreinte } from '../coeur/empreinte.js';
import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { GENRE_LETTRE, jour, pluriel } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Page, Visite } from './types.js';

async function nomDe(v: Visite, l: Lettre): Promise<string> {
  const d = await v.espace.demande(l.demande_id);
  return v.d.outils.catalogue.trouver(d.courtier)?.nom ?? d.courtier;
}

/** Tout ce que la personne confirme : les cinq champs scellés, tels quels. */
const Texte = ({ l, ouvert }: { l: Lettre; ouvert: boolean }) => (
  <>
    <dl>
      <dt>De</dt><dd>{l.expediteur}</dd>
      <dt>Réponse à</dt><dd>{l.reponse_a}</dd>
      <dt>À</dt><dd>{l.destinataire}</dd>
      <dt>Objet</dt><dd>{l.objet}</dd>
    </dl>
    <details open={ouvert}><summary>Lire la lettre</summary><pre>{l.corps}</pre></details>
  </>
);

const envois: Page = {
  chemin: '/envois', qui: 'personne',
  async rendre(v) {
    const lettres = await v.espace.lettres({ etats: ['a_confirmer', 'confirmee', 'a_verifier'] });
    const noms = new Map<string, string>();
    for (const l of lettres) noms.set(l.id, await nomDe(v, l));
    lettres.sort((a, b) => noms.get(a.id)!.localeCompare(noms.get(b.id)!, 'fr', { numeric: true }));
    const aConfirmer = lettres.filter((l) => l.etat === 'a_confirmer');
    const pretes = lettres.filter((l) => l.etat === 'confirmee');
    const doutes = lettres.filter((l) => l.etat === 'a_verifier').length;
    const csrf = csrfDe(v);
    return {
      titre: 'Courrier', onglet: 'courrier',
      corps: (
        <>
          <h1>{aConfirmer.length ? 'Relire et confirmer' : 'Courrier'}</h1>
          {doutes > 0 && <p class="message"><a href="/verifier">{pluriel(doutes, 'envoi à vérifier', 'envois à vérifier')}</a></p>}
          {aConfirmer.length === 0 && <p class="calme">Aucune lettre à confirmer.</p>}
          {aConfirmer.length > 0 && (
            <Geste action="/envois/confirmer" csrf={csrf}>
              <p>Rien ne part sans vous. Décochez ce que vous ne voulez pas envoyer.</p>
              <ul class="cartes">{aConfirmer.map((l, i) => (
                <li>
                  <label class="case"><input type="checkbox" name="lettre" value={l.id} checked /> <strong>{noms.get(l.id)} · {GENRE_LETTRE[l.genre]}</strong></label>
                  <input type="hidden" name={`e-${l.id}`} value={empreinte(l)} />
                  <Texte l={l} ouvert={i === 0} />
                  <button class="second danger" formaction={`/lettres/${l.id}/ecarter`}>Écarter cette lettre</button>
                </li>
              ))}</ul>
              <button class="large collant">Confirmer les lettres cochées</button>
            </Geste>
          )}
          {pretes.length > 0 && (
            <details><summary>{pluriel(pretes.length, 'lettre prête à partir', 'lettres prêtes à partir')}</summary>
              <ul class="cartes">{pretes.map((l) => (
                <li>
                  <strong>{noms.get(l.id)} · {GENRE_LETTRE[l.genre]}</strong>
                  <Texte l={l} ouvert={false} />
                  <Geste action={`/lettres/${l.id}/ecarter`} csrf={csrf}><button class="second danger">Ne pas l’envoyer</button></Geste>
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
    const doutes = await v.espace.lettres({ etats: ['a_verifier'] });
    const cartes = [];
    for (const l of doutes) {
      cartes.push(
        <li>
          <h2>{await nomDe(v, l)}</h2>
          <p class="petit">{l.debut ? jour(l.debut) : ''} · à {l.destinataire}<br />{l.objet}</p>
          <Geste action={`/lettres/${l.id}/trancher`} csrf={csrfDe(v)}>
            <div class="gestes"><button name="partie" value="1">Elle est partie</button><button class="second" name="partie" value="0">Elle n’est pas partie</button></div>
          </Geste>
        </li>,
      );
    }
    return {
      titre: 'Envois à vérifier', onglet: 'courrier',
      corps: (
        <>
          <h1>Envois à vérifier</h1>
          {doutes.length ? <><p>Cherchez chaque message dans vos « envoyés », puis dites ce que vous voyez. Rien n’est renvoyé sans vous.</p><ul class="cartes">{cartes}</ul></> : <p class="calme">Aucun doute en cours.</p>}
        </>
      ),
    };
  },
};

const revue: Page = {
  chemin: '/revue', qui: 'personne',
  async rendre(v) {
    const { revue: aFaire } = await v.espace.preferences();
    const lettres = await v.espace.lettres({ etats: ['a_confirmer', 'confirmee', 'a_verifier'] });
    const cartes = [];
    for (const l of lettres) {
      cartes.push(
        <li>
          <strong>{await nomDe(v, l)} · {GENRE_LETTRE[l.genre]}</strong>
          <p class="petit">à {l.destinataire}<br />{l.objet}</p>
          {l.etat === 'a_verifier'
            ? <a href="/verifier">À vérifier</a>
            : <Geste action={`/lettres/${l.id}/ecarter`} csrf={csrfDe(v)}><button class="second danger">Déjà envoyée : l’écarter</button></Geste>}
        </li>,
      );
    }
    return {
      titre: 'Relire après restauration', onglet: 'maison',
      corps: (
        <>
          <h1>Après une restauration</h1>
          {!aFaire ? <p class="calme">Rien à relire.</p> : (
            <>
              <p>Le service est reparti d’une ancienne sauvegarde. Certaines de ces lettres sont peut-être déjà parties : regardez vos « envoyés ».</p>
              <ul class="cartes">{cartes}</ul>
              <Geste action="/revue/finir" csrf={csrfDe(v)}><button class="large">J’ai vérifié, reprendre les envois</button></Geste>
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
      if (!choix.length) throw new Souci('Cochez au moins une lettre.');
      const { confirmees, changees } = await v.espace.confirmer(choix);
      v.dire([
        confirmees ? `${pluriel(confirmees, 'lettre confirmée', 'lettres confirmées')} : départ sous peu.` : '',
        changees ? `${pluriel(changees, 'lettre a changé', 'lettres ont changé')} depuis votre lecture : relisez.` : '',
      ].filter(Boolean).join(' '));
      return changees ? '/envois' : '/';
    },
  },
  {
    chemin: '/lettres/:id/ecarter', qui: 'personne',
    async faire(v) {
      await v.espace.ecarter(v.param('id'));
      v.dire('Lettre écartée.');
      return (await v.espace.preferences()).revue ? '/revue' : '/envois';
    },
  },
  {
    chemin: '/lettres/:id/trancher', qui: 'personne',
    async faire(v) {
      const partie = v.champ('partie');
      if (partie !== '0' && partie !== '1') throw new Souci('Dites si elle est partie.');
      await v.espace.trancher(v.param('id'), partie === '1');
      v.dire(partie === '1' ? 'Noté : elle est partie.' : 'Noté : relisez-la avant de la renvoyer.');
      return partie === '1' ? '/verifier' : '/envois';
    },
  },
  {
    chemin: '/revue/finir', qui: 'personne',
    async faire(v) {
      await v.espace.finirRevue();
      v.dire('Les envois reprennent.');
      return '/';
    },
  },
];
