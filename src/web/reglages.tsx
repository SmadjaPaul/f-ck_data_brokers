import { z } from 'zod';
import { NOM_PROVISOIRE } from '../identite/identite.js';
import { creer, lister, NIVEAUX, retirer, type Niveau } from '../identite/jetons.js';
import { Souci } from '../erreurs.js';
import { Geste } from './mise-en-page.js';
import { estLangue, jour, LANGUES, nomPays, redire, type Textes } from '../langues/index.js';
import { PAYS } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Dependances, Page, Visite } from './types.js';

const boitePersonnelle = (d: Dependances) => d.config.TRANSPORT === 'boite_personnelle';
const cleDAcces = (d: Dependances) => d.identite.mode === 'passkey';

const plus: Page = {
  chemin: '/plus', qui: 'personne',
  async rendre(v) {
    const t = v.t.reglages.plus;
    const liens: [string, string][] = [
      ['/traces', t.traces], ['/bouclier', t.bouclier], ['/fils', t.fils],
      ['/profil', t.profil],
      ...(boitePersonnelle(v.d) ? [['/messagerie', t.messagerie] as [string, string]] : []),
      ['/agents', t.agents], ['/reglages', t.reglages],
      ...(v.compte.role === 'admin' ? [['/admin', t.admin] as [string, string]] : []),
    ];
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <ul class="menu">{liens.map(([href, texte]) => <li><a href={href}>{texte}</a></li>)}</ul>
          <Geste action="/deconnexion" csrf={csrfDe(v)}><button class="second">{t.deconnecter}</button></Geste>
        </>
      ),
    };
  },
};

const profil: Page = {
  chemin: '/profil', qui: 'personne',
  async rendre(v) {
    const t = v.t.reglages.profil;
    const p = await v.espace.profil();
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <p>{t.ecrit}</p>
          <Geste action="/profil" csrf={csrfDe(v)}>
            <label for="nom">{t.nom}</label><input id="nom" name="nom" required maxlength={120} autocomplete="name" value={p?.nom ?? ''} />
            <label for="courriels">{t.courriels}</label>
            <textarea id="courriels" name="courriels" required rows={3} autocapitalize="none" aria-describedby="aide-courriels">{p?.courriels.join('\n') ?? v.compte.courriel}</textarea>
            <p class="aide" id="aide-courriels">{t.aideCourriels}</p>
            <label for="ville">{t.ville}</label><input id="ville" name="ville" maxlength={80} autocomplete="address-level2" value={p?.ville ?? ''} />
            <label for="codePostal">{t.codePostal}</label><input id="codePostal" name="codePostal" maxlength={12} autocomplete="postal-code" value={p?.codePostal ?? ''} />
            <label for="pays">{t.pays}</label>
            <select id="pays" name="pays">{PAYS.map((code) => <option value={code} selected={code === (p?.pays ?? 'FR')}>{nomPays(v.t, code)}</option>)}</select>
            <button class="large">{t.enregistrer}</button>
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
    const t = v.t.reglages.messagerie;
    const etat = await v.d.messagerie.etat(v.compte.id);
    const profil = await v.espace.profil();
    const formulaire = (
      <Geste action="/messagerie" csrf={csrfDe(v)}>
        <label for="adresse">{t.adresse}</label><input id="adresse" name="adresse" type="email" required autocapitalize="none" value={etat.adresse ?? profil?.courriels[0] ?? ''} />
        <label for="motDePasse">{t.motDePasse}</label><input id="motDePasse" name="motDePasse" type="password" required autocomplete="new-password" aria-describedby="aide-mdp" />
        <p class="aide" id="aide-mdp">{t.aideMotDePasse}</p>
        <details class="coulisses"><summary>{t.technique}</summary>
          <p class="aide">{t.aideTechnique}</p>
          <label for="smtpHote">{t.smtp}</label><input id="smtpHote" name="smtpHote" autocapitalize="none" placeholder="smtp.example.org" />
          <label for="imapHote">{t.imap}</label><input id="imapHote" name="imapHote" autocapitalize="none" placeholder="imap.example.org" />
          <label for="preset">{t.ports}</label>
          <select id="preset" name="preset"><option value="tls">{t.habituels}</option><option value="starttls">{t.starttls}</option></select>
          <label for="identifiant">{t.identifiant}</label><input id="identifiant" name="identifiant" autocapitalize="none" />
        </details>
        <button class="large">{t.tester}</button>
      </Geste>
    );
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          {etat.probleme && <p class="message mal" role="alert">{etat.probleme}</p>}
          {etat.reliee ? (
            <>
              <p class="message bien">{etat.adresse ? t.reliee_a(etat.adresse) : t.reliee}</p>
              <details><summary>{t.changer}</summary>{formulaire}</details>
              <Geste action="/messagerie/delier" csrf={csrfDe(v)}><button class="second danger">{t.oublier}</button></Geste>
            </>
          ) : <><p>{t.partiront}</p>{formulaire}</>}
        </>
      ),
    };
  },
};

async function mesCles(v: Visite) {
  if (!cleDAcces(v.d)) return null;
  const cles = await v.d.identite.cles(v.compte.id);
  const t = v.t.reglages;
  return (
    <>
      <h2>{t.cles}</h2>
      <ul class="cartes">{cles.map((c) => (
        <li>{t.ajouteeLe(c.nom || t.cleSansNom, jour(v.t, c.cree))}
          {cles.length > 1 && <Geste action={`/cles/${c.id}/retirer`} csrf={csrfDe(v)}><button class="second danger">{t.retirer}</button></Geste>}
        </li>
      ))}</ul>
      <p><a class="bouton second" href="/cle">{t.ajouterCle}</a></p>
    </>
  );
}

const reglages: Page = {
  chemin: '/reglages', qui: 'personne',
  async rendre(v) {
    const prefs = await v.espace.preferences();
    const journal = await v.espace.journal(50);
    const csrf = csrfDe(v);
    const t = v.t.reglages;
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <p>{prefs.pause ? t.enPause : t.partent}</p>
          <Geste action="/reglages/pause" csrf={csrf}><input type="hidden" name="pause" value={prefs.pause ? '0' : '1'} /><button class="large">{prefs.pause ? t.reprendre : t.pause}</button></Geste>
          <details><summary>{t.langue}</summary>
            <Geste action="/reglages/langue" csrf={csrf}>
              <label for="langue">{t.langue}</label>
              <select id="langue" name="langue" aria-describedby="aide-langue">{Object.entries(LANGUES).map(([code, x]) => <option value={code} lang={code} selected={code === v.langue}>{x.commun.nomLangue}</option>)}</select>
              <p class="aide" id="aide-langue">{t.langueAide}</p>
              <button class="second">{t.enregistrer}</button>
            </Geste>
          </details>
          <details><summary>{t.parJour}</summary>
            <Geste action="/reglages/plafond" csrf={csrf}>
              <label for="plafond">{t.plafond(v.d.config.PLAFOND)}</label>
              <input id="plafond" name="plafond" type="number" min={1} max={v.d.config.PLAFOND} value={prefs.plafond} required />
              <button class="second">{t.enregistrer}</button>
            </Geste>
          </details>
          {await mesCles(v)}
          <details class="coulisses"><summary>{t.journal}</summary>
            <ul class="journal">{journal.map((j) => <li><time>{jour(v.t, j.quand)}</time> {ligneJournal(v.t, j)} <small>({acteur(v.t, j.acteur)})</small></li>)}</ul>
          </details>
          <details class="coulisses"><summary>{t.toutSupprimer}</summary>
            <p>{t.definitif}</p>
            <Geste action="/reglages/supprimer" csrf={csrf}>
              <label class="case"><input type="checkbox" name="oui" value="1" required /> {t.oui}</label>
              <button class="second danger">{t.supprimer}</button>
            </Geste>
          </details>
        </>
      ),
    };
  },
};

/** Le journal est gardé en français : on le redit à l'affichage. */
function ligneJournal(t: Textes, j: { action: string; detail: string }): string {
  const action = redire(t, (x) => x.mots.journal, j.action);
  return j.detail ? t.mots.journalLigne(action, redire(t, (x) => x.mots.journalDetail, j.detail)) : action;
}
const acteur = (t: Textes, qui: string): string => (qui.startsWith('agent : ') ? t.mots.agent(qui.slice('agent : '.length)) : redire(t, (x) => x.mots.acteurs, qui));

const agents: Page = {
  chemin: '/agents', qui: 'personne',
  async rendre(v) {
    const jetons = await lister(v.d.base, v.d.outils.horloge, v.compte.id);
    const actif = v.d.config.MCP_ACTIF;
    const t = v.t.reglages.agents;
    const niveau: Record<Niveau, string> = { lire: t.lire, preparer: t.preparer };
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <p>{t.aide}</p>
          {!actif && <p class="message">{t.inactif}</p>}
          {actif && (
            <Geste action="/agents" csrf={csrfDe(v)}>
              <label for="nom">{t.nom}</label><input id="nom" name="nom" required maxlength={60} />
              <fieldset><legend>{t.pouvoir}</legend>
                {NIVEAUX.map((n, i) => <label class="case"><input type="radio" name="niveau" value={n} checked={i === 0} /> {niveau[n]}</label>)}
              </fieldset>
              <button class="large">{t.creer}</button>
            </Geste>
          )}
          {actif && !cleDAcces(v.d) && <p class="petit">{t.presence}</p>}
          <h2>{t.relies}</h2>
          {jetons.length === 0 && <p class="calme">{t.aucun}</p>}
          <ul class="cartes">{jetons.map((j) => (
            <li>
              <h3>{j.nom}</h3><p>{niveau[j.niveau]}</p>
              <p class="petit">{j.vu ? t.visite(jour(v.t, j.vu)) : t.jamais} {t.fin(jour(v.t, j.expire))}</p>
              <Geste action={`/agents/${j.id}/couper`} csrf={csrfDe(v)}><button class="second danger">{t.couper}</button></Geste>
            </li>
          ))}</ul>
          {actif && <details class="coulisses"><summary>{t.relier}</summary><p>{t.adresse}</p><pre class="copier">{v.d.config.URL_PUBLIQUE}/mcp</pre><p class="petit">{t.entete}</p></details>}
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
      if (!lu.success) throw new Souci('profilInvalide');
      const { ville, codePostal, ...p } = lu.data;
      await v.espace.changerProfil({ ...p, ...(ville ? { ville } : {}), ...(codePostal ? { codePostal } : {}) });
      // Le premier administrateur n'a pas encore de nom : il prend celui qu'il vient de donner.
      if (v.compte.nom === NOM_PROVISOIRE) await v.d.base.updateTable('comptes').set({ nom: p.nom }).where('id', '=', v.compte.id).execute();
      v.dire(v.t.reglages.profil.enregistre);
      return '/';
    },
  },
  {
    chemin: '/messagerie', qui: 'personne', si: boitePersonnelle,
    async faire(v) {
      const adresse = z.email().max(254).safeParse(v.champ('adresse').trim());
      const motDePasse = v.champ('motDePasse');
      if (!adresse.success || !motDePasse || motDePasse.length > 500) throw new Souci('messagerieManque');
      const domaine = adresse.data.split('@')[1]!;
      const hotes = z.tuple([hote, hote]).safeParse([v.champ('smtpHote').trim() || `smtp.${domaine}`, v.champ('imapHote').trim() || `imap.${domaine}`]);
      if (!hotes.success) throw new Souci('hoteInvalide');
      const [smtpPort, imapPort] = PRESETS[v.champ('preset') === 'starttls' ? 'starttls' : 'tls'];
      await v.d.messagerie.relier(v.compte.id, {
        adresse: adresse.data, identifiant: v.champ('identifiant').trim() || adresse.data, motDePasse, smtpHote: hotes.data[0], smtpPort, imapHote: hotes.data[1], imapPort,
      });
      // L'expéditeur a pu changer : les lettres pas encore parties sont réécrites, à confirmer de nouveau.
      await v.espace.reecrire();
      v.dire(v.t.reglages.messagerie.faite);
      return '/';
    },
  },
  {
    chemin: '/messagerie/delier', qui: 'personne', si: boitePersonnelle,
    async faire(v) {
      await v.d.messagerie.delier(v.compte.id);
      await v.espace.reecrire();
      v.dire(v.t.reglages.messagerie.oubliee);
      return '/messagerie';
    },
  },
  {
    chemin: '/reglages/pause', qui: 'personne',
    async faire(v) {
      await v.espace.changerPreferences({ pause: v.champ('pause') === '1' });
      v.dire(v.champ('pause') === '1' ? v.t.reglages.pausee : v.t.reglages.reprise);
      return '/reglages';
    },
  },
  {
    chemin: '/reglages/langue', qui: 'personne',
    async faire(v) {
      const langue = v.champ('langue');
      if (!estLangue(langue)) throw new Souci('choixAbsent');
      await v.espace.changerLangue(langue);
      // Le mot est déjà dit dans la nouvelle langue.
      v.dire(LANGUES[langue].reglages.enregistre);
      return '/reglages';
    },
  },
  {
    chemin: '/reglages/plafond', qui: 'personne',
    async faire(v) {
      const plafond = Number(v.champ('plafond'));
      if (!Number.isFinite(plafond)) throw new Souci('pasUnNombre');
      await v.espace.changerPreferences({ plafond });
      v.dire(v.t.reglages.enregistre);
      return '/reglages';
    },
  },
  {
    chemin: '/reglages/supprimer', qui: 'personne',
    async faire(v) {
      if (v.champ('oui') !== '1') throw new Souci('cochezCase');
      // Sans annuaire, un service sans administrateur ne pourrait plus inviter personne.
      if (cleDAcces(v.d) && v.compte.role === 'admin') {
        const autres = await v.d.base.selectFrom('comptes').select(['role', 'etat']).where('id', '!=', v.compte.id).execute();
        // Un administrateur suspendu ne peut réactiver personne, pas même lui.
        if (autres.length && !autres.some((c) => c.role === 'admin' && c.etat === 'actif')) throw new Souci('seulAdmin');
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
      v.dire(v.t.reglages.cleRetiree);
      return '/reglages';
    },
  },
  {
    chemin: '/agents', qui: 'personne', si: (d) => d.config.MCP_ACTIF,
    async faire(v) {
      const niveau = v.champ('niveau') === 'preparer' ? 'preparer' : 'lire';
      const { secret } = await creer(v.d.base, v.d.outils.horloge, v.compte.id, v.champ('nom'), niveau);
      v.dire(v.t.reglages.agents.ajoute, { titre: v.t.reglages.agents.jeton, valeur: secret });
      return '/agents';
    },
  },
  {
    chemin: '/agents/:id/couper', qui: 'personne',
    async faire(v) {
      await retirer(v.d.base, v.d.outils.horloge, v.compte.id, v.param('id'));
      v.dire(v.t.reglages.agents.coupe);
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
