import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { jour } from '../langues/index.js';
import { NOM_PROVISOIRE } from '../identite/identite.js';
import { csrfDe } from './securite.js';
import type { Action, Dependances, Page, Visite } from './types.js';

const cleDAcces = (d: Dependances) => d.identite.mode === 'passkey';
const lien = (v: Visite, secret: string) => `${v.d.config.URL_PUBLIQUE}/cle#${secret}`;

/** L'administration ne connaît que les comptes. Jamais ce qu'ils contiennent : ni sociétés, ni lettres, ni réponses. */
const administration: Page = {
  chemin: '/admin', qui: 'admin',
  async rendre(v) {
    const comptes = await v.d.base.selectFrom('comptes').select(['id', 'nom', 'courriel', 'role', 'etat', 'vu']).orderBy('cree').orderBy('id').execute();
    // Le journal des recherches : qui, quand, sorte et valeur masquée. Jamais le résultat, jamais la valeur entière.
    const recherches = await v.d.base.selectFrom('journal').innerJoin('comptes', 'comptes.id', 'journal.compte_id')
      .select(['journal.id', 'journal.quand', 'journal.detail', 'comptes.nom']).where('journal.action', '=', 'recherche faite')
      .orderBy('journal.quand', 'desc').orderBy('journal.id').limit(100).execute();
    const csrf = csrfDe(v);
    const t = v.t.reglages.admin;
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <p>{t.aide}</p>
          {cleDAcces(v.d) ? (
            <Geste action="/admin/inviter" csrf={csrf}>
              <label for="nom">{t.nom}</label><input id="nom" name="nom" required maxlength={80} />
              <label class="case"><input type="checkbox" name="admin" value="1" /> {t.aussi}</label>
              <button class="large">{t.inviter}</button>
            </Geste>
          ) : <p class="message">{t.annuaire}</p>}
          <h2>{t.comptes}</h2>
          <ul class="cartes">{comptes.map((c) => (
            <li>
              <h3>{c.nom === NOM_PROVISOIRE ? v.t.commun.administrateur : c.nom}</h3>
              <p class="petit">{c.courriel && `${c.courriel} · `}{c.role === 'admin' ? `${t.administre} · ` : ''}{c.etat === 'actif' ? t.vu(jour(v.t, c.vu)) : t.suspendu}</p>
              {c.id !== v.compte.id && (
                <details><summary>{t.gerer}</summary>
                  <Geste action={`/admin/comptes/${c.id}/${c.etat === 'actif' ? 'suspendre' : 'reactiver'}`} csrf={csrf}><button class="second">{c.etat === 'actif' ? t.suspendre : t.reactiver}</button></Geste>
                  {cleDAcces(v.d) && (
                    <Geste action={`/admin/comptes/${c.id}/recuperer`} csrf={csrf}>
                      <p class="petit">{t.perdue}</p>
                      <button class="second">{t.recuperer}</button>
                    </Geste>
                  )}
                  <Geste action={`/admin/comptes/${c.id}/supprimer`} csrf={csrf}>
                    <label class="case"><input type="checkbox" name="oui" value="1" required /> {t.effacer}</label>
                    <button class="second danger">{t.supprimer}</button>
                  </Geste>
                </details>
              )}
            </li>
          ))}</ul>
          <h2>{t.recherches}</h2>
          <p class="petit">{t.recherchesAide}</p>
          {recherches.length === 0 ? <p class="petit">{t.aucuneRecherche}</p> : (
            <ul class="cartes">{recherches.map((r) => (
              <li><p class="petit">{jour(v.t, r.quand)} · {r.nom === NOM_PROVISOIRE ? v.t.commun.administrateur : r.nom} · {r.detail}</p></li>
            ))}</ul>
          )}
        </>
      ),
    };
  },
};

async function autre(v: Visite): Promise<{ id: string; nom: string; role: string }> {
  const compte = await v.d.base.selectFrom('comptes').select(['id', 'nom', 'role']).where('id', '=', v.param('id')).executeTakeFirst();
  if (!compte) throw new Souci('compteInconnu', 404);
  if (compte.id === v.compte.id) throw new Souci('compteAMoi');
  return compte;
}

const liens = (v: Visite, c: { role: string }) => (cleDAcces(v.d) && c.role === 'admin' ? ` ${v.t.reglages.admin.invitationsAnnulees}` : '');

export const pagesAdmin: Page[] = [administration];

export const actionsAdmin: Action[] = [
  {
    chemin: '/admin/inviter', qui: 'admin', si: cleDAcces,
    async faire(v) {
      const secret = await v.d.identite.inviter(v.champ('nom'), v.champ('admin') === '1' ? 'admin' : 'personne');
      v.dire(v.t.reglages.admin.invitation, { titre: v.t.reglages.admin.sonLien, valeur: lien(v, secret) });
      return '/admin';
    },
  },
  ...(['suspendre', 'reactiver'] as const).map((geste): Action => ({
    chemin: `/admin/comptes/:id/${geste}`, qui: 'admin',
    async faire(v) {
      const c = await autre(v);
      await v.d.identite.suspendre(v.compte.id, c.id, geste === 'suspendre');
      v.dire(geste === 'suspendre' ? `${v.t.reglages.admin.compteSuspendu}${liens(v, c)}` : v.t.reglages.admin.compteReactive);
      return '/admin';
    },
  })),
  {
    chemin: '/admin/comptes/:id/recuperer', qui: 'admin', si: cleDAcces,
    async faire(v) {
      const c = await autre(v);
      v.dire(v.t.reglages.admin.lienCree, { titre: v.t.reglages.admin.lienPour(c.nom), valeur: lien(v, await v.d.identite.recuperer(c.id)) });
      return '/admin';
    },
  },
  {
    chemin: '/admin/comptes/:id/supprimer', qui: 'admin',
    async faire(v) {
      const c = await autre(v);
      if (v.champ('oui') !== '1') throw new Souci('cochezCase');
      await v.d.identite.supprimer(v.compte.id, c.id);
      v.dire(`${v.t.reglages.admin.compteSupprime}${liens(v, c)}`);
      return '/admin';
    },
  },
];
