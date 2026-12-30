import { Souci } from '../erreurs.js';
import { CONSEILS, IDENTIFIANTS, pseudonyme, SORTES } from '../suivi/fils.js';
import { CHOIX, DECISIONS, lettrePage, recherches, TRIS, type Choix } from '../suivi/radar.js';
import type { Fil, SorteFil } from '../base/schema.js';
import { Geste } from './mise-en-page.js';
import { jour, lienSur, pluriel } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Page, Visite } from './types.js';

const CHOIX_DIT: Record<Choix, string> = { garder: 'Garder', effacer: 'Effacer moi-même', demander: 'Demander l’effacement' };
const GRAVITE = ['', 'Peu gênant', 'Gênant', 'Sensible'] as const;
const un = <T extends string>(valeurs: readonly T[], recu: string): T => {
  const trouve = valeurs.find((x) => x === recu);
  if (trouve === undefined) throw new Souci('Ce choix n’existe pas.');
  return trouve;
};
const Lien = ({ url, texte }: { url: string; texte: string }) => <a href={lienSur(url)} rel="noreferrer noopener">{texte}</a>;

const etatTrace = (t: { tri: string; decision: string }): [string, string] =>
  t.tri === 'homonyme' ? ['Pas moi', ''] : !t.tri ? ['À trier', 'p-ambre'] : t.decision === 'fait' ? ['Réglé', 'p-bien'] : t.decision === 'garder' ? ['Gardé', 'p-bien'] : t.decision ? ['À faire', 'p-ambre'] : ['À décider', 'p-ambre'];

const traces: Page = {
  chemin: '/traces', qui: 'personne',
  async rendre(v) {
    const liste = await v.suivi.radar.liste();
    const profil = await v.espace.profil();
    const miennes = liste.filter((t) => t.tri !== 'homonyme');
    const autres = liste.filter((t) => t.tri === 'homonyme');
    const cartes = (l: typeof liste) => <ul class="cartes">{l.map((t) => { const [mot, ton] = etatTrace(t); return <li><a class="fiche" href={`/traces/${t.id}`}><strong>{t.titre}</strong><span class={`pastille ${ton}`}>{mot}</span></a></li>; })}</ul>;
    return {
      titre: 'Mes traces', onglet: 'plus',
      corps: (
        <>
          <h1>Mes traces sur Internet</h1>
          <p>Cherchez-vous, puis notez ici les pages qui parlent de vous. Ce service ne cherche rien à votre place.</p>
          {cartes(miennes)}
          <details open={!liste.length}><summary>Où chercher</summary>
            {profil ? <><p class="petit">Chaque lien ouvre un moteur de recherche avec votre nom.</p><ul class="menu">{recherches(profil).map((r) => <li><Lien url={r.url} texte={r.nom} /></li>)}</ul></>
              : <p><a href="/profil">Remplissez d’abord votre profil.</a></p>}
          </details>
          <details><summary>Noter une page</summary>
            <Geste action="/traces/ajouter" csrf={csrfDe(v)}>
              <label for="titre">De quoi s’agit-il ?</label><input id="titre" name="titre" required maxlength={150} placeholder="Ma fiche dans un annuaire" />
              <label for="lien">Adresse de la page</label><input id="lien" name="lien" type="url" required maxlength={1000} placeholder="https://" />
              <label for="detail">Ce qu’on y voit (facultatif)</label><input id="detail" name="detail" maxlength={300} placeholder="adresse, téléphone, photo…" />
              <button class="large">Noter</button>
            </Geste>
          </details>
          {autres.length > 0 && <details><summary>{pluriel(autres.length, 'page sur un homonyme', 'pages sur des homonymes')}</summary>{cartes(autres)}</details>}
        </>
      ),
    };
  },
};

const trace: Page = {
  chemin: '/traces/:id', qui: 'personne',
  async rendre(v) {
    const t = await v.suivi.radar.trace(v.param('id'));
    const profil = await v.espace.profil();
    const csrf = csrfDe(v);
    const lettre = t.decision === 'demander' && profil ? lettrePage(profil, t) : null;
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <p class="retour"><a href="/traces">‹ Mes traces</a></p>
          <h1>{t.titre}</h1>
          <p><Lien url={t.lien} texte={t.lien} /></p>
          {t.detail && <p>{t.detail}</p>}
          <p class="petit">{GRAVITE[t.gravite]}{t.montre.length ? ` : ${t.montre.join(', ')}` : ''} · noté par {t.source}</p>
          {!t.tri && <section class="suite"><h2>C’est bien vous ?</h2><Geste action={`/traces/${t.id}/trier`} csrf={csrf}><div class="gestes"><button name="tri" value="moi">Oui, c’est moi</button><button class="second" name="tri" value="homonyme">Non, un homonyme</button></div></Geste></section>}
          {t.tri === 'moi' && (
            <section class="suite">
              <h2>{t.decision && t.decision !== 'fait' ? `Choisi : ${CHOIX_DIT[t.decision].toLowerCase()}` : t.decision === 'fait' ? 'C’est réglé' : 'Qu’en faire ?'}</h2>
              {t.avis && !t.decision && <p class="conseil">{t.avis.agent} conseille « {CHOIX_DIT[t.avis.choix].toLowerCase()} » : {t.avis.motif}</p>}
              <Geste action={`/traces/${t.id}/decider`} csrf={csrf}>
                <div class="gestes">
                  {!t.decision && CHOIX.map((c) => <button class="second" name="decision" value={c}>{CHOIX_DIT[c]}</button>)}
                  {(t.decision === 'effacer' || t.decision === 'demander') && <button name="decision" value="fait">C’est fait</button>}
                  {t.decision && <button class="second" name="decision" value="">Changer d’avis</button>}
                </div>
              </Geste>
            </section>
          )}
          {lettre && (
            <>
              <h2>La lettre à envoyer</h2>
              <p>Envoyez-la vous-même au contact indiqué sur le site (souvent dans « mentions légales »).</p>
              <pre class="copier">{lettre.objet}{'\n\n'}{lettre.corps}</pre>
              <p class="petit">{lettre.dereferencement.texte} <Lien url={lettre.dereferencement.lien} texte="Le guide de la CNIL" /></p>
            </>
          )}
          {t.tri === 'homonyme' && <Geste action={`/traces/${t.id}/trier`} csrf={csrf}><button class="second" name="tri" value="">Finalement, à revoir</button></Geste>}
          <Geste action={`/traces/${t.id}/retirer`} csrf={csrf}><button class="second danger">Retirer de ma liste</button></Geste>
        </>
      ),
    };
  },
};

const bouclier: Page = {
  chemin: '/bouclier', qui: 'personne',
  async rendre(v) {
    const niveaux = await v.suivi.gestes.tableau(v.d.config.GUIDE_ALIAS_URL);
    const { faits, total, rang, prochain } = await v.suivi.gestes.resume();
    return {
      titre: 'Mon bouclier', onglet: 'plus',
      corps: (
        <>
          <h1>Mon bouclier</h1>
          <div class="score"><label for="gestes"><strong>{rang}</strong> · {faits} sur {total}</label><progress id="gestes" max={total} value={faits}>{faits}</progress></div>
          <p>De petits gestes pour laisser moins de traces.</p>
          {niveaux.map((n) => (
            <>
              <h2>{n.nom}</h2>
              <ul class="cartes">{n.gestes.map((g) => (
                <li>
                  <details open={g.cle === prochain?.cle}><summary>{g.fait ? '✓ ' : ''}{g.titre} <span class="petit">· {g.duree}</span></summary>
                    <p>{g.pourquoi}</p>
                    <ol>{g.etapes.map((e) => <li>{e}</li>)}</ol>
                    {g.attention && <p class="message">{g.attention}</p>}
                    {g.liens.map((l) => <p><Lien url={l.url} texte={l.nom} /></p>)}
                    <Geste action="/bouclier/cocher" csrf={csrfDe(v)}><input type="hidden" name="geste" value={g.cle} />{g.fait ? <button class="second" name="fait" value="0">Pas encore fait</button> : <button name="fait" value="1">C’est fait</button>}</Geste>
                    <p class="petit">{g.source} Vérifié le {g.verifie_le}.</p>
                  </details>
                </li>
              ))}</ul>
            </>
          ))}
        </>
      ),
    };
  },
};

const SORTE: Record<SorteFil, string> = { libre: 'Sans importance', achats: 'Achats et services', important: 'Important : banque, État, santé, travail' };
const ETAT_FIL: Record<Fil['etat'], [string, string]> = { relie: ['Relié', ''], pret: ['Prêt', 'p-ambre'], coupe: ['Séparé', 'p-bien'] };

const fils: Page = {
  chemin: '/fils', qui: 'personne',
  async rendre(v) {
    const liste = await v.suivi.fils.liste();
    const lues = await v.suivi.radar.fuites(v.d.fuites).catch((e: unknown) => { if (e instanceof Souci) return e.message; throw e; });
    const fuites = typeof lues === 'string' ? [] : lues.fuites;
    const r = await v.suivi.fils.resume(fuites.flatMap((f) => f.fils));
    const p = r.prochain;
    const nom = pseudonyme();
    const guide = v.d.config.GUIDE_ALIAS_URL;
    const csrf = csrfDe(v);
    return {
      titre: 'Mes comptes en ligne', onglet: 'plus',
      corps: (
        <>
          <h1>Mes comptes en ligne</h1>
          <p>Partout la même adresse ? Les sociétés recoupent vos comptes grâce à elle. Donnez une adresse différente à chaque site.</p>
          {p && (
            <section class="suite">
              <h2>{p.fil.service}</h2>
              <p>{p.fuite ? 'Ce service a connu une fuite. ' : ''}{p.partages > 1 ? `Même identifiant que ${pluriel(p.partages - 1, 'autre compte', 'autres comptes')}. ` : ''}{p.conseil}</p>
              {lienSur(guide) && <p><Lien url={guide!} texte="Comment créer une adresse de remplacement" /></p>}
              <Geste action={`/fils/${p.fil.id}/etat`} csrf={csrf}><button name="etat" value="coupe">C’est changé</button></Geste>
            </section>
          )}
          {typeof lues === 'string' && <p class="message">{lues}</p>}
          {fuites.length > 0 && typeof lues !== 'string' && (
            <>
              <h2>Fuites connues de ces services</h2>
              <p class="petit">Cela ne dit pas que votre compte en fait partie.</p>
              <ul class="cartes">{fuites.slice(0, 20).map((f) => (
                <li><details><summary>{f.titre} · {f.date.slice(0, 4)}</summary><p>Ce qui a fuité : {f.donnees.join(', ')}.</p><ul>{f.conseils.map((c) => <li>{c}</li>)}</ul></details></li>
              ))}</ul>
              <p class="petit"><Lien url={lues.attribution.lien} texte={lues.attribution.texte} /></p>
            </>
          )}
          <details open={!liste.length}><summary>Ajouter un compte</summary>
            <Geste action="/fils/declarer" csrf={csrf}>
              <label for="service">Nom du site</label><input id="service" name="service" required maxlength={60} placeholder="Ma boutique" />
              <label for="site">Son adresse web (facultatif)</label><input id="site" name="site" maxlength={200} autocapitalize="none" placeholder="boutique.example" />
              <label for="identifiant">Vous y utilisez</label><select id="identifiant" name="identifiant">{IDENTIFIANTS.map((i) => <option value={i}>{i}</option>)}</select>
              <p class="aide">Jamais votre adresse, votre numéro ni un mot de passe.</p>
              <button class="large">Ajouter</button>
            </Geste>
          </details>
          {liste.length > 0 && <h2>{r.coupes} sur {r.total} séparés</h2>}
          <ul class="cartes">{liste.map((f) => (
            <li>
              <details><summary>{f.service} <span class={`pastille ${ETAT_FIL[f.etat][1]}`}>{ETAT_FIL[f.etat][0]}</span></summary>
                <p>{CONSEILS[f.sorte]}</p><p class="petit">{f.identifiant}, ajouté le {jour(f.cree)}</p>
                <Geste action={`/fils/${f.id}/corriger`} csrf={csrf}>
                  <label for={`s-${f.id}`}>Genre de compte</label><select id={`s-${f.id}`} name="sorte">{SORTES.map((s) => <option value={s} selected={s === f.sorte}>{SORTE[s]}</option>)}</select>
                  <button class="second">Enregistrer</button>
                </Geste>
                <Geste action={`/fils/${f.id}/etat`} csrf={csrf}>{f.etat === 'coupe' ? <button class="second" name="etat" value="relie">Encore la même adresse</button> : <button class="second" name="etat" value="coupe">Adresse changée</button>}</Geste>
                <Geste action={`/fils/${f.id}/retirer`} csrf={csrf}><button class="second danger">Retirer de la liste</button></Geste>
              </details>
            </li>
          ))}</ul>
          <details><summary>Un nom d’emprunt</summary><p class="phrase">{nom.affiche} · {nom.pseudo}</p><p class="petit">{nom.rappel} Rechargez la page pour un autre.</p></details>
        </>
      ),
    };
  },
};

export const pagesSuivi: Page[] = [traces, trace, bouclier, fils];

const geste = (chemin: string, faire: (v: Visite) => Promise<string>): Action => ({ chemin, qui: 'personne', faire });
export const actionsSuivi: Action[] = [
  geste('/traces/ajouter', async (v) => {
    const { id, nouvelle } = await v.suivi.radar.ajouter({ titre: v.champ('titre'), lien: v.champ('lien'), detail: v.champ('detail') });
    if (!nouvelle) v.dire('Cette page était déjà notée.');
    return `/traces/${id}`;
  }),
  geste('/traces/:id/trier', async (v) => {
    await v.suivi.radar.trier(v.param('id'), un(TRIS, v.champ('tri')));
    return `/traces/${v.param('id')}`;
  }),
  geste('/traces/:id/decider', async (v) => {
    await v.suivi.radar.decider(v.param('id'), un(DECISIONS, v.champ('decision')));
    return `/traces/${v.param('id')}`;
  }),
  geste('/traces/:id/retirer', async (v) => {
    await v.suivi.radar.retirer(v.param('id'));
    v.dire('Retirée de votre liste.');
    return '/traces';
  }),
  geste('/bouclier/cocher', async (v) => {
    if (un(['0', '1'], v.champ('fait')) === '1') {
      await v.suivi.gestes.cocher(v.champ('geste'));
      v.dire('Bravo, un fantôme de moins.');
    } else await v.suivi.gestes.decocher(v.champ('geste'));
    return '/bouclier';
  }),
  geste('/fils/declarer', async (v) => {
    const { nouveau } = await v.suivi.fils.declarer({ service: v.champ('service'), sites: v.champ('site') ? [v.champ('site')] : [], identifiant: v.champ('identifiant') });
    v.dire(nouveau ? 'Compte ajouté.' : 'Ce compte était déjà là.');
    return '/fils';
  }),
  geste('/fils/:id/etat', async (v) => {
    await v.suivi.fils[un(['coupe', 'relie'], v.champ('etat')) === 'coupe' ? 'couper' : 'relier'](v.param('id'));
    v.dire('C’est noté.');
    return '/fils';
  }),
  geste('/fils/:id/corriger', async (v) => {
    await v.suivi.fils.corriger(v.param('id'), { sorte: un(SORTES, v.champ('sorte')) });
    v.dire('C’est noté.');
    return '/fils';
  }),
  geste('/fils/:id/retirer', async (v) => {
    await v.suivi.fils.retirer(v.param('id'));
    v.dire('Compte retiré de la liste.');
    return '/fils';
  }),
];
