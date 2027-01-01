import { direSouci, Souci } from '../erreurs.js';
import { jour, jourDit, redire, type Textes } from '../langues/index.js';
import { FILS_MAX, IDENTIFIANTS, pseudonyme, SORTES } from '../suivi/fils.js';
import type { GesteVu } from '../suivi/gestes.js';
import { SORTES_IDENTIFIANT } from '../suivi/sondes.js';
import { CHOIX, DECISIONS, lettrePage, recherches, TRIS } from '../suivi/radar.js';
import type { Fil } from '../base/schema.js';
import { Geste } from './mise-en-page.js';
import { lienSur } from './mots.js';
import { csrfDe } from './securite.js';
import type { Action, Page, Visite } from './types.js';

const un = <T extends string>(valeurs: readonly T[], recu: string): T => {
  const trouve = valeurs.find((x) => x === recu);
  if (trouve === undefined) throw new Souci('choixAbsent');
  return trouve;
};
const Lien = ({ url, texte }: { url: string; texte: string }) => <a href={lienSur(url)} rel="noreferrer noopener">{texte}</a>;

const etatTrace = (e: Textes['suivi']['traces']['etats'], t: { tri: string; decision: string }): [string, string] =>
  t.tri === 'homonyme' ? [e.pasMoi, ''] : !t.tri ? [e.aTrier, 'p-ambre'] : t.decision === 'fait' ? [e.regle, 'p-bien'] : t.decision === 'garder' ? [e.garde, 'p-bien'] : t.decision ? [e.aFaire, 'p-ambre'] : [e.aDecider, 'p-ambre'];

/** Un geste de prévention dans la langue voulue. Sans traduction, il reste tel qu'écrit dans les données. */
export function geste(textes: Textes, g: GesteVu): GesteVu {
  const t = textes.gestes[g.cle];
  if (!t) return g;
  // Le lien du guide des alias de l'installation s'ajoute devant ceux des données.
  const ajoutes = g.liens.length - t.liens.length;
  return {
    ...g, titre: t.titre, pourquoi: t.pourquoi, etapes: t.etapes, duree: t.duree, attention: t.attention, source: t.source,
    liens: g.liens.map((l, i) => ({ url: l.url, nom: i < ajoutes ? textes.suivi.bouclier.guideAlias : t.liens[i - ajoutes]! })),
  };
}

const traces: Page = {
  chemin: '/traces', qui: 'personne',
  async rendre(v) {
    const t = v.t.suivi.traces;
    const liste = await v.suivi.radar.liste();
    const profil = await v.espace.profil();
    const miennes = liste.filter((t) => t.tri !== 'homonyme');
    const autres = liste.filter((t) => t.tri === 'homonyme');
    const cartes = (l: typeof liste) => <ul class="cartes">{l.map((x) => { const [mot, ton] = etatTrace(t.etats, x); return <li><a class="fiche" href={`/traces/${x.id}`}><strong>{x.titre}</strong><span class={`pastille ${ton}`}>{mot}</span></a></li>; })}</ul>;
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.h1}</h1>
          <p>{t.aide}</p>
          {cartes(miennes)}
          <details open={!liste.length}><summary>{t.ou}</summary>
            {profil ? <><p class="petit">{t.moteur}</p><ul class="menu">{recherches(profil, [], v.t.suivi.radar).map((r) => <li><Lien url={r.url} texte={r.nom} /></li>)}</ul></>
              : <p><a href="/profil">{t.profilDabord}</a></p>}
          </details>
          <details><summary>{t.noter}</summary>
            <Geste action="/traces/ajouter" csrf={csrfDe(v)}>
              <label for="titre">{t.quoi}</label><input id="titre" name="titre" required maxlength={150} placeholder={t.exempleTitre} />
              <label for="lien">{t.adresse}</label><input id="lien" name="lien" type="url" required maxlength={1000} placeholder="https://" />
              <label for="detail">{t.voit}</label><input id="detail" name="detail" maxlength={300} placeholder={t.exempleDetail} />
              <button class="large">{t.bouton}</button>
            </Geste>
          </details>
          {autres.length > 0 && <details><summary>{t.homonymes(autres.length)}</summary>{cartes(autres)}</details>}
        </>
      ),
    };
  },
};

const trace: Page = {
  chemin: '/traces/:id', qui: 'personne',
  async rendre(v) {
    const d = v.t.suivi.traces;
    const t = await v.suivi.radar.trace(v.param('id'));
    const profil = await v.espace.profil();
    const csrf = csrfDe(v);
    const lettre = t.decision === 'demander' && profil ? lettrePage(profil, t, v.t.suivi.radar) : null;
    const montre = t.montre.map((x) => redire(v.t, (y) => y.suivi.radar.indices, x));
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <p class="retour"><a href="/traces">{d.retour}</a></p>
          <h1>{t.titre}</h1>
          <p><Lien url={t.lien} texte={t.lien} /></p>
          {t.detail && <p>{t.detail}</p>}
          <p class="petit">{d.gravite[t.gravite]}{montre.length ? d.montre(montre.join(', ')) : ''} · {d.notePar(t.source === 'vous' ? v.t.mots.vous : t.source)}</p>
          {!t.tri && <section class="suite"><h2>{d.cEstVous}</h2><Geste action={`/traces/${t.id}/trier`} csrf={csrf}><div class="gestes"><button name="tri" value="moi">{d.ouiMoi}</button><button class="second" name="tri" value="homonyme">{d.nonHomonyme}</button></div></Geste></section>}
          {t.tri === 'moi' && (
            <section class="suite">
              <h2>{t.decision && t.decision !== 'fait' ? d.choisi(d.choix[t.decision]) : t.decision === 'fait' ? d.regle : d.queFaire}</h2>
              {t.avis && !t.decision && <p class="conseil">{d.conseille(t.avis.agent, d.choix[t.avis.choix], t.avis.motif)}</p>}
              <Geste action={`/traces/${t.id}/decider`} csrf={csrf}>
                <div class="gestes">
                  {!t.decision && CHOIX.map((c) => <button class="second" name="decision" value={c}>{d.choix[c]}</button>)}
                  {(t.decision === 'effacer' || t.decision === 'demander') && <button name="decision" value="fait">{d.fait}</button>}
                  {t.decision && <button class="second" name="decision" value="">{d.changerAvis}</button>}
                </div>
              </Geste>
            </section>
          )}
          {lettre && (
            <>
              <h2>{d.lettre}</h2>
              <p>{d.envoyez}</p>
              <pre class="copier">{lettre.objet}{'\n\n'}{lettre.corps}</pre>
              <p class="petit">{lettre.dereferencement.texte} <Lien url={lettre.dereferencement.lien} texte={d.guideCnil} /></p>
            </>
          )}
          {t.tri === 'homonyme' && <Geste action={`/traces/${t.id}/trier`} csrf={csrf}><button class="second" name="tri" value="">{d.revoir}</button></Geste>}
          <Geste action={`/traces/${t.id}/retirer`} csrf={csrf}><button class="second danger">{d.retirer}</button></Geste>
        </>
      ),
    };
  },
};

const bouclier: Page = {
  chemin: '/bouclier', qui: 'personne',
  async rendre(v) {
    const t = v.t.suivi.bouclier;
    const niveaux = await v.suivi.gestes.tableau(v.d.config.GUIDE_ALIAS_URL);
    const { faits, total, rang, prochain } = await v.suivi.gestes.resume();
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <div class="score"><label for="gestes"><strong>{redire(v.t, (x) => x.suivi.bouclier.rangs, rang)}</strong> · {t.surTotal(faits, total)}</label><progress id="gestes" max={total} value={faits}>{faits}</progress></div>
          <p>{t.aide}</p>
          {niveaux.map((n) => (
            <>
              <h2>{redire(v.t, (x) => x.suivi.bouclier.niveaux, n.nom)}</h2>
              <ul class="cartes">{n.gestes.map((x) => geste(v.t, x)).map((g) => (
                <li>
                  <details open={g.cle === prochain?.cle}><summary>{g.fait ? '✓ ' : ''}{g.titre} <span class="petit">· {g.duree}</span></summary>
                    <p>{g.pourquoi}</p>
                    <ol>{g.etapes.map((e) => <li>{e}</li>)}</ol>
                    {g.attention && <p class="message">{g.attention}</p>}
                    {g.liens.map((l) => <p><Lien url={l.url} texte={l.nom} /></p>)}
                    <Geste action="/bouclier/cocher" csrf={csrfDe(v)}><input type="hidden" name="geste" value={g.cle} />{g.fait ? <button class="second" name="fait" value="0">{t.pasEncore}</button> : <button name="fait" value="1">{t.fait}</button>}</Geste>
                    <p class="petit">{t.verifie(g.source, jourDit(v.t, g.verifie_le))}</p>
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

const TON_FIL: Record<Fil['etat'], string> = { relie: '', pret: 'p-ambre', coupe: 'p-bien' };

const fils: Page = {
  chemin: '/fils', qui: 'personne',
  async rendre(v) {
    const t = v.t.suivi.fils;
    const dit = (table: (x: Textes) => Readonly<Record<string, string>>, texte: string) => redire(v.t, table, texte);
    const liste = await v.suivi.fils.liste();
    const lues = await v.suivi.radar.fuites(v.d.fuites).catch((e: unknown) => { if (e instanceof Souci) return direSouci(v.t.soucis, e.code, e.params); throw e; });
    const fuites = typeof lues === 'string' ? [] : lues.fuites;
    const r = await v.suivi.fils.resume(fuites.flatMap((f) => f.fils));
    const p = r.prochain;
    const nom = pseudonyme(t);
    const guide = v.d.config.GUIDE_ALIAS_URL;
    const csrf = csrfDe(v);
    return {
      titre: t.titre, onglet: 'plus', script: 'mots',
      corps: (
        <>
          <h1>{t.titre}</h1>
          <p>{t.aide}</p>
          <details id="mots" data-lecture={t.mots.lecture} data-illisible={t.mots.illisible} data-trop={t.mots.trop} data-echec={t.mots.echec}>
            <summary>{t.mots.titre}</summary>
            <p>{t.mots.aide}</p>
            <p class="petit">{t.mots.garanties}</p>
            <form id="mots-forme" method="post" action="/fils/mots"><input type="hidden" name="csrf" value={csrf} /><input type="hidden" id="mots-lignes" name="lignes" />
              <label for="mots-fichier">{t.mots.fichier}</label><input id="mots-fichier" type="file" accept=".csv,text/csv" />
              <p id="mots-etat" class="petit" role="status"></p>
            </form>
            <noscript><p class="message mal">{v.t.commun.cle.sansScript}</p></noscript>
          </details>
          {p && (
            <section class="suite">
              <h2>{p.fil.service}</h2>
              <p>{p.fuite ? t.fuite : ''}{p.partages > 1 ? t.partage(p.partages - 1) : ''}{t.conseils[p.fil.sorte]}</p>
              {lienSur(guide) && <p><Lien url={guide!} texte={t.creerAlias} /></p>}
              <Geste action={`/fils/${p.fil.id}/etat`} csrf={csrf}><button name="etat" value="coupe">{t.change}</button></Geste>
            </section>
          )}
          {typeof lues === 'string' && <p class="message">{lues}</p>}
          {fuites.length > 0 && typeof lues !== 'string' && (
            <>
              <h2>{t.fuites}</h2>
              <p class="petit">{t.pasForcement}</p>
              <ul class="cartes">{fuites.slice(0, 20).map((f) => (
                <li><details><summary>{f.titre} · {f.date.slice(0, 4)}</summary><p>{t.aFuite(f.donnees.map((x) => dit((y) => y.suivi.fuites.categories, x)).join(', '))}</p><ul>{f.conseils.map((c) => <li>{dit((y) => y.suivi.fuites.conseils, c)}</li>)}</ul></details></li>
              ))}</ul>
              <p class="petit"><Lien url={lues.attribution.lien} texte={dit((y) => ({ attribution: y.suivi.fuites.attribution }), lues.attribution.texte)} /></p>
            </>
          )}
          <details open={!liste.length}><summary>{t.ajouter}</summary>
            <Geste action="/fils/declarer" csrf={csrf}>
              <label for="service">{t.nomSite}</label><input id="service" name="service" required maxlength={60} placeholder={t.exempleNom} />
              <label for="site">{t.adresseSite}</label><input id="site" name="site" maxlength={200} autocapitalize="none" placeholder="boutique.example" />
              <label for="identifiant">{t.utilisez}</label><select id="identifiant" name="identifiant">{IDENTIFIANTS.map((i) => <option value={i}>{dit((y) => y.suivi.fils.identifiants, i)}</option>)}</select>
              <p class="aide">{t.jamais}</p>
              <button class="large">{t.bouton}</button>
            </Geste>
          </details>
          {liste.length > 0 && <h2>{t.separes(r.coupes, r.total)}</h2>}
          <ul class="cartes">{liste.map((f) => (
            <li>
              <details><summary>{f.service} <span class={`pastille ${TON_FIL[f.etat]}`}>{t.etats[f.etat]}</span></summary>
                <p>{t.conseils[f.sorte]}</p><p class="petit">{t.ajouteLe(dit((y) => ({ ...y.suivi.fils.identifiants, aPreciser: y.suivi.fils.aPreciser }), f.identifiant), jour(v.t, f.cree))}</p>
                <Geste action={`/fils/${f.id}/corriger`} csrf={csrf}>
                  <label for={`s-${f.id}`}>{t.genre}</label><select id={`s-${f.id}`} name="sorte">{SORTES.map((s) => <option value={s} selected={s === f.sorte}>{t.sortes[s]}</option>)}</select>
                  <button class="second">{t.enregistrer}</button>
                </Geste>
                <Geste action={`/fils/${f.id}/etat`} csrf={csrf}>{f.etat === 'coupe' ? <button class="second" name="etat" value="relie">{t.encore}</button> : <button class="second" name="etat" value="coupe">{t.changee}</button>}</Geste>
                <Geste action={`/fils/${f.id}/retirer`} csrf={csrf}><button class="second danger">{t.retirer}</button></Geste>
              </details>
            </li>
          ))}</ul>
          <details><summary>{t.emprunt}</summary><p class="phrase">{nom.affiche} · {nom.pseudo}</p><p class="petit">{nom.rappel} {t.autre}</p></details>
        </>
      ),
    };
  },
};

const adresses: Page = {
  chemin: '/adresses', qui: 'personne',
  async rendre(v) {
    const t = v.t.suivi.adresses;
    const liste = await v.suivi.sondes.liste();
    const csrf = csrfDe(v);
    const actif = Boolean(v.d.moteur);
    return {
      titre: t.titre, onglet: 'plus',
      corps: (
        <>
          <h1>{t.h1}</h1>
          <p>{t.aide}</p>
          <p class="petit">{t.cadre}</p>
          {!actif && <p class="message">{t.sansMoteur}</p>}
          <details open={!liste.length}><summary>{t.ajouter}</summary>
            <Geste action="/adresses/ajouter" csrf={csrf}>
              <label for="sorte">{t.genre}</label><select id="sorte" name="sorte">{SORTES_IDENTIFIANT.map((s) => <option value={s}>{t.sortes[s]}</option>)}</select>
              <label for="valeur">{t.valeur}</label><input id="valeur" name="valeur" required maxlength={200} autocapitalize="none" />
              <label for="libelle">{t.libelle}</label><input id="libelle" name="libelle" maxlength={40} placeholder={t.exempleLibelle} />
              <label class="ligne"><input type="checkbox" name="miens" value="1" required /> {t.miens}</label>
              <button class="large">{t.bouton}</button>
            </Geste>
          </details>
          <ul class="cartes">{liste.map((a) => (
            <li>
              <strong>{a.valeur}</strong> <span class="pastille">{t.sortes[a.sorte]}</span>{a.libelle ? <> · {a.libelle}</> : null}
              <p class="petit">{a.vu ? t.cherche(jour(v.t, a.vu)) : t.jamaisCherche}</p>
              {actif && (a.sorte === 'courriel' || a.sorte === 'pseudo') && <Geste action={`/adresses/${a.id}/chercher`} csrf={csrf}><button class="second">{t.chercher}</button></Geste>}
              <Geste action={`/adresses/${a.id}/retirer`} csrf={csrf}><button class="second danger">{t.retirer}</button></Geste>
            </li>
          ))}</ul>
          {liste.length > 0 && <p><a href="/traces">{t.voirTraces}</a></p>}
          <p class="petit">{t.rienTrouve}</p>
        </>
      ),
    };
  },
};

export const pagesSuivi: Page[] = [traces, trace, bouclier, fils, adresses];

const action = (chemin: string, faire: (v: Visite) => Promise<string>): Action => ({ chemin, qui: 'personne', faire });
export const actionsSuivi: Action[] = [
  action('/traces/ajouter', async (v) => {
    const { id, nouvelle } = await v.suivi.radar.ajouter({ titre: v.champ('titre'), lien: v.champ('lien'), detail: v.champ('detail') });
    if (!nouvelle) v.dire(v.t.suivi.traces.deja);
    return `/traces/${id}`;
  }),
  action('/traces/:id/trier', async (v) => {
    await v.suivi.radar.trier(v.param('id'), un(TRIS, v.champ('tri')));
    return `/traces/${v.param('id')}`;
  }),
  action('/traces/:id/decider', async (v) => {
    await v.suivi.radar.decider(v.param('id'), un(DECISIONS, v.champ('decision')));
    return `/traces/${v.param('id')}`;
  }),
  action('/traces/:id/retirer', async (v) => {
    await v.suivi.radar.retirer(v.param('id'));
    v.dire(v.t.suivi.traces.retiree);
    return '/traces';
  }),
  action('/bouclier/cocher', async (v) => {
    if (un(['0', '1'], v.champ('fait')) === '1') {
      await v.suivi.gestes.cocher(v.champ('geste'));
      v.dire(v.t.suivi.bouclier.bravo);
    } else await v.suivi.gestes.decocher(v.champ('geste'));
    return '/bouclier';
  }),
  action('/adresses/ajouter', async (v) => {
    const { nouveau } = await v.suivi.sondes.ajouter(un(SORTES_IDENTIFIANT, v.champ('sorte')), v.champ('valeur'), v.champ('libelle'), v.champ('miens') === '1');
    v.dire(nouveau ? v.t.suivi.adresses.ajoutee : v.t.suivi.adresses.deja);
    return '/adresses';
  }),
  action('/adresses/:id/chercher', async (v) => {
    if (!v.d.moteur) throw new Souci('moteurIndisponible');
    const r = await v.suivi.sondes.chercher(v.param('id'), v.d.moteur);
    v.dire(v.t.suivi.adresses.resultat(r.trouvees, r.nouvelles));
    return r.nouvelles ? '/traces' : '/adresses';
  }),
  action('/adresses/:id/retirer', async (v) => {
    await v.suivi.sondes.retirer(v.param('id'));
    v.dire(v.t.suivi.adresses.retiree);
    return '/adresses';
  }),
  action('/fils/declarer', async (v) => {
    const { nouveau } = await v.suivi.fils.declarer({ service: v.champ('service'), sites: v.champ('site') ? [v.champ('site')] : [], identifiant: v.champ('identifiant') });
    v.dire(nouveau ? v.t.suivi.fils.ajoute : v.t.suivi.fils.deja);
    return '/fils';
  }),
  action('/fils/mots', async (v) => {
    let lignes: unknown;
    try { lignes = JSON.parse(v.champ('lignes')); } catch { throw new Souci('listeRefusee', 400, FILS_MAX); }
    const b = await v.suivi.fils.controlerMots(lignes);
    v.dire(v.t.suivi.fils.mots.fait(b.vus, b.ajoutes, b.refuses));
    return '/fils';
  }),
  action('/fils/:id/etat', async (v) => {
    await v.suivi.fils[un(['coupe', 'relie'], v.champ('etat')) === 'coupe' ? 'couper' : 'relier'](v.param('id'));
    v.dire(v.t.suivi.fils.note);
    return '/fils';
  }),
  action('/fils/:id/corriger', async (v) => {
    await v.suivi.fils.corriger(v.param('id'), { sorte: un(SORTES, v.champ('sorte')) });
    v.dire(v.t.suivi.fils.note);
    return '/fils';
  }),
  action('/fils/:id/retirer', async (v) => {
    await v.suivi.fils.retirer(v.param('id'));
    v.dire(v.t.suivi.fils.retire);
    return '/fils';
  }),
];
