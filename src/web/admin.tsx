import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { jour } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Dependances, Page, Visite } from './types.js';

const cleDAcces = (d: Dependances) => d.identite.mode === 'passkey';
const lien = (v: Visite, secret: string) => `${v.d.config.URL_PUBLIQUE}/cle#${secret}`;

/** L'administration ne connaît que les comptes. Jamais ce qu'ils contiennent : ni sociétés, ni lettres, ni réponses. */
const administration: Page = {
  chemin: '/admin', qui: 'admin',
  async rendre(v) {
    const comptes = await v.d.base.selectFrom('comptes').select(['id', 'nom', 'courriel', 'role', 'etat', 'vu']).orderBy('cree').orderBy('id').execute();
    const csrf = csrfDe(v);
    return {
      titre: 'Administration', onglet: 'plus',
      corps: (
        <>
          <h1>Administration</h1>
          <p>Vous gérez les accès. Ce que chacun chasse reste chez lui.</p>
          {cleDAcces(v.d) ? (
            <Geste action="/admin/inviter" csrf={csrf}>
              <label for="nom">Nom de la personne à inviter</label><input id="nom" name="nom" required maxlength={80} />
              <label class="case"><input type="checkbox" name="admin" value="1" /> Elle pourra aussi administrer</label>
              <button class="large">Créer son lien d’invitation</button>
            </Geste>
          ) : <p class="message">Les accès se donnent dans l’annuaire. Ici, vous pouvez suspendre ou supprimer.</p>}
          <h2>Comptes</h2>
          <ul class="cartes">{comptes.map((c) => (
            <li>
              <h3>{c.nom}</h3>
              <p class="petit">{c.courriel && `${c.courriel} · `}{c.role === 'admin' ? 'administre · ' : ''}{c.etat === 'actif' ? `vu le ${jour(c.vu)}` : 'suspendu'}</p>
              {c.id !== v.compte.id && (
                <details><summary>Gérer</summary>
                  <Geste action={`/admin/comptes/${c.id}/${c.etat === 'actif' ? 'suspendre' : 'reactiver'}`} csrf={csrf}><button class="second">{c.etat === 'actif' ? 'Suspendre' : 'Réactiver'}</button></Geste>
                  {cleDAcces(v.d) && (
                    <Geste action={`/admin/comptes/${c.id}/recuperer`} csrf={csrf}>
                      <p class="petit">Clé perdue ? Ce lien ouvre son compte : ne le donnez qu’à cette personne. Elle le verra dans son journal.</p>
                      <button class="second">Créer un lien de récupération</button>
                    </Geste>
                  )}
                  <Geste action={`/admin/comptes/${c.id}/supprimer`} csrf={csrf}>
                    <label class="case"><input type="checkbox" name="oui" value="1" required /> Effacer ce compte et tout son contenu</label>
                    <button class="second danger">Supprimer</button>
                  </Geste>
                </details>
              )}
            </li>
          ))}</ul>
        </>
      ),
    };
  },
};

async function autre(v: Visite): Promise<{ id: string; nom: string; role: string }> {
  const compte = await v.d.base.selectFrom('comptes').select(['id', 'nom', 'role']).where('id', '=', v.param('id')).executeTakeFirst();
  if (!compte) throw new Souci('Ce compte n’existe pas.', 404);
  if (compte.id === v.compte.id) throw new Souci('Pour votre propre compte, passez par les réglages.');
  return compte;
}

const liens = (v: Visite, c: { role: string }) => (cleDAcces(v.d) && c.role === 'admin' ? ' Les invitations pas encore utilisées sont annulées aussi.' : '');

export const pagesAdmin: Page[] = [administration];

export const actionsAdmin: Action[] = [
  {
    chemin: '/admin/inviter', qui: 'admin', si: cleDAcces,
    async faire(v) {
      const secret = await v.d.identite.inviter(v.champ('nom'), v.champ('admin') === '1' ? 'admin' : 'personne');
      v.dire('Invitation créée, valable 7 jours, une seule fois.', { titre: 'Son lien', valeur: lien(v, secret) });
      return '/admin';
    },
  },
  ...(['suspendre', 'reactiver'] as const).map((geste): Action => ({
    chemin: `/admin/comptes/:id/${geste}`, qui: 'admin',
    async faire(v) {
      const c = await autre(v);
      await v.d.identite.suspendre(c.id, geste === 'suspendre');
      v.dire(geste === 'suspendre' ? `Compte suspendu.${liens(v, c)}` : 'Compte réactivé.');
      return '/admin';
    },
  })),
  {
    chemin: '/admin/comptes/:id/recuperer', qui: 'admin', si: cleDAcces,
    async faire(v) {
      const c = await autre(v);
      v.dire('Lien créé, valable 7 jours, une seule fois.', { titre: `Lien pour ${c.nom}`, valeur: lien(v, await v.d.identite.recuperer(c.id)) });
      return '/admin';
    },
  },
  {
    chemin: '/admin/comptes/:id/supprimer', qui: 'admin',
    async faire(v) {
      const c = await autre(v);
      if (v.champ('oui') !== '1') throw new Souci('Cochez la case pour confirmer.');
      await v.d.identite.supprimer(c.id);
      v.dire(`Compte supprimé.${liens(v, c)}`);
      return '/admin';
    },
  },
];
