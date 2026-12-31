import { readFile } from 'node:fs/promises';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Espace } from '../coeur/espace.js';
import { direSouci, Souci } from '../erreurs.js';
import { NOM_PROVISOIRE, type Session } from '../identite/identite.js';
import { choisirLangue, estLangue, LANGUES, type Langue } from '../langues/index.js';
import { actionsAdmin, pagesAdmin } from './admin.js';
import { actionsCourrier, pagesCourrier } from './courrier.js';
import { maison } from './maison.js';
import { MiseEnPage, Scene, type Cadre } from './mise-en-page.js';
import { actionsReglages, pagesReglages } from './reglages.js';
import { csp, ENTETES, jetonCsrf, memeJeton, poserCsrf } from './securite.js';
import { Suivi } from '../suivi/suivi.js';
import { pagesDossier } from './dossier.js';
import { actionsSuivi, pagesSuivi } from './suivi.js';
import { actionsSocietes, pagesSocietes } from './societes.js';
import type { Action, Dependances, Flash, Page, Visite } from './types.js';

/** Toutes les pages et tous les gestes d'une personne connectée. Les tests les parcourent tous. */
export const PAGES: readonly Page[] = [maison, ...pagesSocietes, ...pagesDossier, ...pagesCourrier, ...pagesSuivi, ...pagesReglages, ...pagesAdmin];
export const ACTIONS: readonly Action[] = [...actionsSocietes, ...actionsCourrier, ...actionsSuivi, ...actionsReglages, ...actionsAdmin];

const statiques: Record<string, string> = { '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.js': 'text/javascript; charset=utf-8' };

export interface Options {
  journaliser?: (message: string) => void;
  /** Le serveur MCP, s'il est actif : il a sa propre authentification, sans cookie. */
  mcp?: ((requete: Request) => Response | Promise<Response>) | undefined;
}

export function creerWeb(d: Dependances, options: Options = {}): Hono {
  const app = new Hono();
  /** Ce que la personne connectée a choisi, pour la requête en cours. */
  const choisies = new WeakMap<Context, Langue>();
  const origine = new URL(d.config.URL_PUBLIQUE).origin;
  /** Messages en attente, par session. Une seule copie du service : la mémoire suffit. */
  const flashs = new Map<string, Flash>();

  /** La langue de la personne connectée si elle en a choisi une, sinon celle du navigateur. */
  const langueDe = (c: Context): Langue => choisies.get(c) ?? choisirLangue(c.req.header('accept-language'));
  const textesDe = (c: Context) => LANGUES[langueDe(c)];
  const connaitre = async (c: Context, session: Session) => {
    const choisie = await new Espace(d.outils, session.compte.id, { genre: 'personne' }).langue();
    if (estLangue(choisie)) choisies.set(c, choisie);
  };

  const rendre = (c: Context, cadre: Omit<Cadre, 'langue'>, statut: 200 | 400 | 403 | 404 | 409 | 429 | 500 = 200) => {
    c.header('content-security-policy', csp(cadre.script ?? false));
    return c.html(<MiseEnPage {...cadre} langue={langueDe(c)} />, statut);
  };
  /** Après un geste refusé, le formulaire d'où il vient : un chemin de chez nous, jamais une autre adresse. */
  const pageDOrigine = (c: Context): string | null => {
    const referent = c.req.method === 'POST' ? URL.parse(c.req.header('referer') ?? '') : null;
    return referent?.origin === origine && !referent.pathname.startsWith('//') ? referent.pathname : null;
  };
  const souci = (c: Context, texte: string, statut: 400 | 403 | 404 | 409 | 429 | 500) => {
    const t = textesDe(c).commun;
    const retour = pageDOrigine(c);
    return rendre(c, {
      titre: t.oups,
      corps: (
        <>
          <h1>{t.oups}</h1>
          <p class="message mal" role="alert">{texte}</p>
          {retour && <p><a class="bouton" href={retour}>{t.reessayer}</a></p>}
          <p><a class="bouton second" href="/">{t.revenir}</a></p>
        </>
      ),
    }, statut);
  };

  app.use(async (c, next) => {
    await next();
    for (const [nom, valeur] of Object.entries(ENTETES)) c.res.headers.set(nom, valeur);
    if (!c.res.headers.has('content-security-policy')) c.res.headers.set('content-security-policy', csp(false));
    if (origine.startsWith('https:')) c.res.headers.set('strict-transport-security', 'max-age=31536000');
  });
  app.onError((e, c) => {
    if (e instanceof Souci) return souci(c, direSouci(textesDe(c).soucis, e.code, e.params), e.statut);
    // Le type de l'erreur seulement : son message peut citer une adresse ou un texte.
    options.journaliser?.(`erreur web : ${e.name} ${(e as NodeJS.ErrnoException).code ?? ''}`);
    return souci(c, textesDe(c).commun.erreur, 500);
  });
  app.notFound((c) => souci(c, textesDe(c).commun.pageInconnue, 404));

  const { mcp } = options;
  if (mcp && d.config.MCP_ACTIF) app.all('/mcp', bodyLimit({ maxSize: 256 * 1024 }), (c) => mcp(c.req.raw));

  app.use(bodyLimit({ maxSize: 256 * 1024, onError: (c) => souci(c, textesDe(c).commun.tropLong, 400) }));
  // Aucun POST ne vient d'ailleurs que de nos pages.
  app.use(async (c, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== origine) return souci(c, textesDe(c).commun.origine, 403);
    return next();
  });

  app.get('/statique/:nom', async (c) => {
    const nom = c.req.param('nom');
    const type = statiques[nom.slice(nom.lastIndexOf('.'))];
    if (!type || !/^[a-z0-9-]+\.[a-z]+$/.test(nom)) return c.notFound();
    const contenu = await readFile(new URL(`../../statique/${nom}`, import.meta.url)).catch(() => null);
    return contenu ? c.body(new Uint8Array(contenu), 200, { 'content-type': type }) : c.notFound();
  });

  app.all('/api/auth/*', (c) => d.identite.porte(c.req.raw) ?? c.notFound());
  app.get('/connexion', (c) => (d.identite.mode === 'oidc' ? d.identite.entrer() : c.redirect('/cle', 303)));
  // Better Auth ajoute `?error=<code>`. Seul « pas de droit » dit refus ; un état de connexion perdu (onglet resté ouvert, retour arrière, cookie bloqué) demande de recommencer.
  // `access_denied` : l'annuaire lui-même a refusé la personne.
  app.get('/refus', (c) => ['unable_to_get_user_info', 'access_denied'].includes(c.req.query('error') ?? 'unable_to_get_user_info')
    ? souci(c, textesDe(c).commun.refus, 403)
    : souci(c, textesDe(c).commun.connexionInterrompue, 400));
  app.get('/bienvenue', (c) => {
    const t = textesDe(c).commun.bienvenue;
    return rendre(c, {
      titre: t.titre,
      corps: (
        <>
          <Scene />
          <h1>{t.accroche}</h1>
          <p>{t.quoi}</p>
          <p>{t.accord}</p>
          <p><a class="bouton large" href="/connexion">{t.entrer}</a></p>
        </>
      ),
    });
  });
  app.get('/cle', async (c) => {
    if (d.identite.mode !== 'passkey') return c.notFound();
    const session = await d.identite.session(c.req.raw.headers);
    const t = textesDe(c).commun.cle;
    return rendre(c, {
      titre: t.titre, script: true,
      corps: (
        <div id="cle" data-attente={t.attente} data-annule={t.annule} data-echec={t.echec} data-incompatible={t.incompatible}>
          <Scene />
          {session ? (
            <>
              <h1>{t.ajouterTitre}</h1>
              <p>{t.ajouterAide}</p>
              <button class="large" type="button" data-geste="ajouter">{t.ajouter}</button>
              <p><a href="/reglages">{t.retour}</a></p>
              <p class="petit">{t.autreCompte}</p>
            </>
          ) : (
            <>
              <h1>{t.entrerTitre}</h1>
              <p>{t.entrerAide}</p>
              <button class="large" type="button" data-geste="entrer">{t.entrer}</button>
              <details id="invitation"><summary>{t.invitation}</summary>
                <label for="code">{t.code}</label><input id="code" autocomplete="off" autocapitalize="none" />
                <button class="second" type="button" data-geste="creer">{t.creer}</button>
              </details>
            </>
          )}
          <p id="etat" role="status"></p>
          <noscript><p class="message mal">{t.sansScript}</p></noscript>
        </div>
      ),
    });
  });

  const visite = (c: Context, session: Session, champs: Record<string, unknown>) => {
    const textes = (nom: string): string[] => [champs[nom] ?? []].flat().filter((x): x is string => typeof x === 'string');
    const v: Visite = {
      d,
      compte: session.compte,
      langue: langueDe(c),
      t: textesDe(c),
      espace: new Espace(d.outils, session.compte.id, { genre: 'personne' }),
      suivi: new Suivi(d.base, session.compte.id, { genre: 'personne' }, d.outils.horloge, d.config.SONDES_PAR_JOUR),
      param: (nom) => c.req.param(nom) ?? '',
      champ: (nom) => textes(nom)[0] ?? '',
      champs: textes,
      dire: (texte, secret) => { flashs.set(session.id, { texte, secret }); },
      cookies: (valeurs) => { for (const x of valeurs) c.header('set-cookie', x, { append: true }); },
      entetes: c.req.raw.headers,
    };
    poserCsrf(v, jetonCsrf(d.identite.cleCsrf, session.id));
    return v;
  };

  /** Ouvert à cette personne ? Sinon la page n'existe pas pour elle. */
  const ouvert = (route: Page | Action, session: Session) => (route.qui !== 'admin' || session.compte.role === 'admin') && (route.si?.(d) ?? true);

  for (const page of PAGES) {
    app.get(page.chemin, async (c) => {
      const session = await d.identite.session(c.req.raw.headers);
      // Avec un annuaire, droit à la connexion : qui y est déjà connecté ne voit rien passer.
      if (!session) return c.redirect(d.identite.mode === 'oidc' && c.req.method === 'GET' ? '/connexion' : '/bienvenue', 303);
      await connaitre(c, session);
      if (!ouvert(page, session)) return c.notFound();
      const vue = await page.rendre(visite(c, session, {}));
      const flash = flashs.get(session.id);
      flashs.delete(session.id);
      const nom = session.compte.nom === NOM_PROVISOIRE ? textesDe(c).commun.administrateur : session.compte.nom;
      return rendre(c, { ...vue, nom, flash });
    });
  }
  for (const action of ACTIONS) {
    app.post(action.chemin, async (c) => {
      const session = await d.identite.session(c.req.raw.headers);
      if (!session) return souci(c, textesDe(c).commun.reconnectez, 403);
      await connaitre(c, session);
      const champs = await c.req.parseBody({ all: true });
      const recu = champs['csrf'];
      if (typeof recu !== 'string' || !memeJeton(recu, jetonCsrf(d.identite.cleCsrf, session.id))) return souci(c, textesDe(c).commun.expiree, 403);
      if (!ouvert(action, session)) return c.notFound();
      return c.redirect(await action.faire(visite(c, session, champs)), 303);
    });
  }
  return app;
}
