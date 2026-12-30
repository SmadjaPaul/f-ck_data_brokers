import { z } from 'zod';
import { NOM_PROVISOIRE } from '../identite/identite.js';
import { creer, lister, NIVEAUX, retirer, type Niveau } from '../identite/jetons.js';
import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { jour, PAYS } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Dependances, Page, Visite } from './types.js';

const boitePersonnelle = (d: Dependances) => d.config.TRANSPORT === 'boite_personnelle';
const cleDAcces = (d: Dependances) => d.identite.mode === 'passkey';

const plus: Page = {
  chemin: '/plus', qui: 'personne',
  async rendre(v) {
    const liens: [string, string][] = [
      ['/traces', 'Mes traces sur Internet'], ['/bouclier', 'Mon bouclier'], ['/fils', 'Mes comptes en ligne'],
      ['/profil', 'Mon profil'],
      ...(boitePersonnelle(v.d) ? [['/messagerie', 'Ma messagerie'] as [string, string]] : []),
      ['/agents', 'Mes agents'], ['/reglages', 'Réglages'],
      ...(v.compte.role === 'admin' ? [['/admin', 'Administration'] as [string, string]] : []),
    ];
    return {
      titre: 'Plus', onglet: 'plus',
      corps: (
        <>
          <h1>Plus</h1>
          <ul class="menu">{liens.map(([href, texte]) => <li><a href={href}>{texte}</a></li>)}</ul>
          <Geste action="/deconnexion" csrf={csrfDe(v)}><button class="second">Se déconnecter</button></Geste>
        </>
      ),
    };
  },
};

const profil: Page = {
  chemin: '/profil', qui: 'personne',
  async rendre(v) {
    const p = await v.espace.profil();
    return {
      titre: 'Mon profil', onglet: 'plus',
      corps: (
        <>
          <h1>Mon profil</h1>
          <p>Ce qui sera écrit dans vos lettres, rien de plus.</p>
          <Geste action="/profil" csrf={csrfDe(v)}>
            <label for="nom">Prénom et nom</label><input id="nom" name="nom" required maxlength={120} autocomplete="name" value={p?.nom ?? ''} />
            <label for="courriels">Vos adresses e-mail</label>
            <textarea id="courriels" name="courriels" required rows={3} autocapitalize="none" aria-describedby="aide-courriels">{p?.courriels.join('\n') ?? v.compte.courriel}</textarea>
            <p class="aide" id="aide-courriels">Une par ligne : toutes celles qu’une société pourrait connaître.</p>
            <label for="ville">Ville (facultatif)</label><input id="ville" name="ville" maxlength={80} autocomplete="address-level2" value={p?.ville ?? ''} />
            <label for="codePostal">Code postal (facultatif)</label><input id="codePostal" name="codePostal" maxlength={12} autocomplete="postal-code" value={p?.codePostal ?? ''} />
            <label for="pays">Pays</label>
            <select id="pays" name="pays">{PAYS.map(([code, nom]) => <option value={code} selected={code === (p?.pays ?? 'FR')}>{nom}</option>)}</select>
            <button class="large">Enregistrer</button>
          </Geste>
        </>
      ),
    };
  },
};

const PRESETS = { tls: [465, 993], starttls: [587, 993] } as const;

const messagerie: Page = {
  chemin: '/messagerie', qui: 'personne', si: boitePersonnelle,
  async rendre(v) {
    const etat = await v.d.messagerie.etat(v.compte.id);
    const profil = await v.espace.profil();
    const formulaire = (
      <Geste action="/messagerie" csrf={csrfDe(v)}>
        <label for="adresse">Votre adresse e-mail</label><input id="adresse" name="adresse" type="email" required autocapitalize="none" value={etat.adresse ?? profil?.courriels[0] ?? ''} />
        <label for="motDePasse">Mot de passe d’application</label><input id="motDePasse" name="motDePasse" type="password" required autocomplete="new-password" aria-describedby="aide-mdp" />
        <p class="aide" id="aide-mdp">Pas votre mot de passe habituel : créez-en un « d’application » chez votre fournisseur. Il est chiffré ici.</p>
        <details class="coulisses"><summary>Réglages techniques</summary>
          <p class="aide">Cherchez « réglages mail » chez votre fournisseur. Vide : smtp. et imap. suivis de votre domaine.</p>
          <label for="smtpHote">Serveur d’envoi (SMTP)</label><input id="smtpHote" name="smtpHote" autocapitalize="none" placeholder="smtp.example.org" />
          <label for="imapHote">Serveur de réception (IMAP)</label><input id="imapHote" name="imapHote" autocapitalize="none" placeholder="imap.example.org" />
          <label for="preset">Ports</label>
          <select id="preset" name="preset"><option value="tls">Habituels (465 et 993)</option><option value="starttls">Envoi en STARTTLS (587 et 993)</option></select>
          <label for="identifiant">Identifiant (vide : votre adresse)</label><input id="identifiant" name="identifiant" autocapitalize="none" />
        </details>
        <button class="large">Tester et enregistrer</button>
      </Geste>
    );
    return {
      titre: 'Ma messagerie', onglet: 'plus',
      corps: (
        <>
          <h1>Ma messagerie</h1>
          {etat.probleme && <p class="message mal" role="alert">{etat.probleme}</p>}
          {etat.reliee ? (
            <>
              <p class="message bien">Boîte reliée{etat.adresse ? ` : ${etat.adresse}` : ''}.</p>
              <details><summary>Changer mes réglages</summary>{formulaire}</details>
              <Geste action="/messagerie/delier" csrf={csrfDe(v)}><button class="second danger">Oublier ma boîte</button></Geste>
            </>
          ) : <><p>Vos lettres partiront de votre adresse.</p>{formulaire}</>}
        </>
      ),
    };
  },
};

async function mesCles(v: Visite) {
  if (!cleDAcces(v.d)) return null;
  const cles = await v.d.identite.cles(v.compte.id);
  return (
    <>
      <h2>Mes clés d’accès</h2>
      <ul class="cartes">{cles.map((c) => (
        <li>{c.nom} · ajoutée le {jour(c.cree)}
          {cles.length > 1 && <Geste action={`/cles/${c.id}/retirer`} csrf={csrfDe(v)}><button class="second danger">Retirer</button></Geste>}
        </li>
      ))}</ul>
      <p><a class="bouton second" href="/cle">Ajouter une clé</a></p>
    </>
  );
}

const reglages: Page = {
  chemin: '/reglages', qui: 'personne',
  async rendre(v) {
    const prefs = await v.espace.preferences();
    const journal = await v.espace.journal(50);
    const csrf = csrfDe(v);
    return {
      titre: 'Réglages', onglet: 'plus',
      corps: (
        <>
          <h1>Réglages</h1>
          <p>{prefs.pause ? 'Les envois sont en pause.' : 'Les lettres confirmées partent toutes seules.'}</p>
          <Geste action="/reglages/pause" csrf={csrf}><input type="hidden" name="pause" value={prefs.pause ? '0' : '1'} /><button class="large">{prefs.pause ? 'Reprendre les envois' : 'Mettre en pause'}</button></Geste>
          <details><summary>Nombre de lettres par jour</summary>
            <Geste action="/reglages/plafond" csrf={csrf}>
              <label for="plafond">Lettres par 24 heures (au plus {v.d.config.PLAFOND})</label>
              <input id="plafond" name="plafond" type="number" min={1} max={v.d.config.PLAFOND} value={prefs.plafond} required />
              <button class="second">Enregistrer</button>
            </Geste>
          </details>
          {await mesCles(v)}
          <details class="coulisses"><summary>Journal de bord</summary>
            <ul class="journal">{journal.map((j) => <li><time>{jour(j.quand)}</time> {j.action}{j.detail ? ` : ${j.detail}` : ''} <small>({j.acteur})</small></li>)}</ul>
          </details>
          <details class="coulisses"><summary>Tout supprimer</summary>
            <p>Votre profil, vos lettres, les réponses et votre compte sont effacés d’ici. C’est définitif. Les lettres déjà parties restent chez les sociétés.</p>
            <Geste action="/reglages/supprimer" csrf={csrf}>
              <label class="case"><input type="checkbox" name="oui" value="1" required /> Oui, tout effacer</label>
              <button class="second danger">Supprimer mon compte</button>
            </Geste>
          </details>
        </>
      ),
    };
  },
};

const NIVEAU: Record<Niveau, string> = { lire: 'Regarder seulement', preparer: 'Préparer des lettres (jamais les envoyer)' };

const agents: Page = {
  chemin: '/agents', qui: 'personne',
  async rendre(v) {
    const jetons = await lister(v.d.base, v.d.outils.horloge, v.compte.id);
    const actif = v.d.config.MCP_ACTIF;
    return {
      titre: 'Mes agents', onglet: 'plus',
      corps: (
        <>
          <h1>Mes agents</h1>
          <p>Un agent vous aide à chasser. C’est toujours vous qui confirmez les envois.</p>
          {!actif && <p class="message">L’accès des agents n’est pas activé sur ce service.</p>}
          {actif && (
            <Geste action="/agents" csrf={csrfDe(v)}>
              <label for="nom">Nom de l’agent</label><input id="nom" name="nom" required maxlength={60} />
              <fieldset><legend>Que peut-il faire ?</legend>
                {NIVEAUX.map((n, i) => <label class="case"><input type="radio" name="niveau" value={n} checked={i === 0} /> {NIVEAU[n]}</label>)}
              </fieldset>
              <button class="large">Créer son jeton</button>
            </Geste>
          )}
          {actif && !cleDAcces(v.d) && <p class="petit">Sans connexion de votre part pendant 30 jours, vos agents et vos envois attendent votre retour.</p>}
          <h2>Déjà reliés</h2>
          {jetons.length === 0 && <p class="calme">Aucun agent pour l’instant.</p>}
          <ul class="cartes">{jetons.map((j) => (
            <li>
              <h3>{j.nom}</h3><p>{NIVEAU[j.niveau]}</p>
              <p class="petit">{j.vu ? `Dernière visite le ${jour(j.vu)}.` : 'Pas encore venu.'} Fin le {jour(j.expire)}.</p>
              <Geste action={`/agents/${j.id}/couper`} csrf={csrfDe(v)}><button class="second danger">Couper l’accès</button></Geste>
            </li>
          ))}</ul>
          {actif && <details class="coulisses"><summary>Comment le relier</summary><p>Adresse du serveur MCP :</p><pre class="copier">{v.d.config.URL_PUBLIQUE}/mcp</pre><p class="petit">Le jeton se donne en en-tête « Authorization: Bearer ».</p></details>}
        </>
      ),
    };
  },
};

export const pagesReglages: Page[] = [plus, profil, messagerie, reglages, agents];

const ligne = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}]*$/u);
const Profil = z.object({
  nom: ligne(120).min(1),
  courriels: z.array(z.email().max(254)).min(1).max(10),
  ville: ligne(80), codePostal: ligne(12), pays: z.string().regex(/^[A-Z]{2}$/),
});
const hote = z.string().regex(/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i);

export const actionsReglages: Action[] = [
  {
    chemin: '/profil', qui: 'personne',
    async faire(v) {
      const lu = Profil.safeParse({
        nom: v.champ('nom'), courriels: v.champ('courriels').split(/[\s,;]+/).filter(Boolean),
        ville: v.champ('ville'), codePostal: v.champ('codePostal'), pays: v.champ('pays'),
      });
      if (!lu.success) throw new Souci('Vérifiez votre nom et vos adresses e-mail (une par ligne, dix au plus).');
      const { ville, codePostal, ...p } = lu.data;
      await v.espace.changerProfil({ ...p, ...(ville ? { ville } : {}), ...(codePostal ? { codePostal } : {}) });
      // Le premier administrateur n'a pas encore de nom : il prend celui qu'il vient de donner.
      if (v.compte.nom === NOM_PROVISOIRE) await v.d.base.updateTable('comptes').set({ nom: p.nom }).where('id', '=', v.compte.id).execute();
      v.dire('Profil enregistré.');
      return '/';
    },
  },
  {
    chemin: '/messagerie', qui: 'personne', si: boitePersonnelle,
    async faire(v) {
      const adresse = z.email().max(254).safeParse(v.champ('adresse').trim());
      const motDePasse = v.champ('motDePasse');
      if (!adresse.success || !motDePasse || motDePasse.length > 500) throw new Souci('Donnez votre adresse et le mot de passe d’application.');
      const domaine = adresse.data.split('@')[1]!;
      const hotes = z.tuple([hote, hote]).safeParse([v.champ('smtpHote').trim() || `smtp.${domaine}`, v.champ('imapHote').trim() || `imap.${domaine}`]);
      if (!hotes.success) throw new Souci('Ce nom de serveur n’est pas valide.');
      const [smtpPort, imapPort] = PRESETS[v.champ('preset') === 'starttls' ? 'starttls' : 'tls'];
      await v.d.messagerie.relier(v.compte.id, {
        adresse: adresse.data, identifiant: v.champ('identifiant').trim() || adresse.data, motDePasse, smtpHote: hotes.data[0], smtpPort, imapHote: hotes.data[1], imapPort,
      });
      // L'expéditeur a pu changer : les lettres pas encore parties sont réécrites, à confirmer de nouveau.
      await v.espace.reecrire();
      v.dire('Boîte reliée.');
      return '/';
    },
  },
  {
    chemin: '/messagerie/delier', qui: 'personne', si: boitePersonnelle,
    async faire(v) {
      await v.d.messagerie.delier(v.compte.id);
      await v.espace.reecrire();
      v.dire('Boîte oubliée. Les lettres pas encore parties sont écartées.');
      return '/messagerie';
    },
  },
  {
    chemin: '/reglages/pause', qui: 'personne',
    async faire(v) {
      await v.espace.changerPreferences({ pause: v.champ('pause') === '1' });
      v.dire(v.champ('pause') === '1' ? 'Envois en pause.' : 'Les envois reprennent.');
      return '/reglages';
    },
  },
  {
    chemin: '/reglages/plafond', qui: 'personne',
    async faire(v) {
      const plafond = Number(v.champ('plafond'));
      if (!Number.isFinite(plafond)) throw new Souci('Donnez un nombre.');
      await v.espace.changerPreferences({ plafond });
      v.dire('Enregistré.');
      return '/reglages';
    },
  },
  {
    chemin: '/reglages/supprimer', qui: 'personne',
    async faire(v) {
      if (v.champ('oui') !== '1') throw new Souci('Cochez la case pour confirmer.');
      // Sans annuaire, un service sans administrateur ne pourrait plus inviter personne.
      if (cleDAcces(v.d) && v.compte.role === 'admin') {
        const autres = await v.d.base.selectFrom('comptes').select(['role', 'etat']).where('id', '!=', v.compte.id).execute();
        // Un administrateur suspendu ne peut réactiver personne, pas même lui.
        if (autres.length && !autres.some((c) => c.role === 'admin' && c.etat === 'actif')) throw new Souci('Vous êtes le seul administrateur : supprimez d’abord les autres comptes.');
      }
      v.cookies(await v.d.identite.deconnecter(v.entetes));
      await v.d.identite.supprimer(v.compte.id);
      return '/bienvenue';
    },
  },
  {
    chemin: '/cles/:id/retirer', qui: 'personne', si: cleDAcces,
    async faire(v) {
      await v.d.identite.retirerCle(v.compte.id, v.param('id'));
      v.dire('Clé retirée.');
      return '/reglages';
    },
  },
  {
    chemin: '/agents', qui: 'personne', si: (d) => d.config.MCP_ACTIF,
    async faire(v) {
      const niveau = v.champ('niveau') === 'preparer' ? 'preparer' : 'lire';
      const { secret } = await creer(v.d.base, v.d.outils.horloge, v.compte.id, v.champ('nom'), niveau);
      v.dire('Agent ajouté.', { titre: 'Son jeton', valeur: secret });
      return '/agents';
    },
  },
  {
    chemin: '/agents/:id/couper', qui: 'personne',
    async faire(v) {
      await retirer(v.d.base, v.d.outils.horloge, v.compte.id, v.param('id'));
      v.dire('Accès coupé.');
      return '/agents';
    },
  },
  {
    chemin: '/deconnexion', qui: 'personne',
    async faire(v) {
      v.cookies(await v.d.identite.deconnecter(v.entetes));
      return '/bienvenue';
    },
  },
];
