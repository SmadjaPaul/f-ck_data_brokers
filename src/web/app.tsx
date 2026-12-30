import { readFile } from 'node:fs/promises';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Espace } from '../coeur/espace.js';
import { Souci } from '../erreurs.js';
import type { Session } from '../identite/identite.js';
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
  const origine = new URL(d.config.URL_PUBLIQUE).origin;
  /** Messages en attente, par session. Une seule copie du service : la mémoire suffit. */
  const flashs = new Map<string, Flash>();

  const rendre = (c: Context, cadre: Cadre, statut: 200 | 400 | 403 | 404 | 409 | 429 | 500 = 200) => {
    c.header('content-security-policy', csp(cadre.script ?? false));
    return c.html(<MiseEnPage {...cadre} />, statut);
  };
  const souci = (c: Context, texte: string, statut: 400 | 403 | 404 | 409 | 429 | 500, nom?: string) =>
    rendre(c, { titre: 'Oups', nom, corps: <><h1>Oups</h1><p class="message mal" role="alert">{texte}</p><p><a class="bouton second" href="/">Revenir à la maison</a></p></> }, statut);

  app.use(async (c, next) => {
    await next();
    for (const [nom, valeur] of Object.entries(ENTETES)) c.res.headers.set(nom, valeur);
    if (!c.res.headers.has('content-security-policy')) c.res.headers.set('content-security-policy', csp(false));
    if (origine.startsWith('https:')) c.res.headers.set('strict-transport-security', 'max-age=31536000');
  });
  app.onError((e, c) => {
    if (e instanceof Souci) return souci(c, e.message, e.statut);
    // Le type de l'erreur seulement : son message peut citer une adresse ou un texte.
    options.journaliser?.(`erreur web : ${e.name} ${(e as NodeJS.ErrnoException).code ?? ''}`);
    return souci(c, 'Quelque chose s’est mal passé. Réessayez dans un moment.', 500);
  });
  app.notFound((c) => souci(c, 'Cette page n’existe pas.', 404));

  const { mcp } = options;
  if (mcp && d.config.MCP_ACTIF) app.all('/mcp', bodyLimit({ maxSize: 256 * 1024 }), (c) => mcp(c.req.raw));

  app.use(bodyLimit({ maxSize: 256 * 1024, onError: (c) => souci(c, 'C’est trop long.', 400) }));
  // Aucun POST ne vient d'ailleurs que de nos pages.
  app.use(async (c, next) => {
    if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== origine) return souci(c, 'Cette demande ne vient pas de ce service.', 403);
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
  app.get('/refus', (c) => souci(c, 'Connexion refusée. Votre compte n’a pas accès à ce service, ou il est suspendu : voyez avec la personne qui l’administre.', 403));
  app.get('/bienvenue', (c) => rendre(c, {
    titre: 'Bienvenue',
    corps: (
      <>
        <Scene />
        <h1>Chassez les fantômes de vos données</h1>
        <p>Des sociétés gardent des informations sur vous. Ce service leur écrit et suit leurs réponses.</p>
        <p>Rien ne part sans votre accord.</p>
        <p><a class="bouton large" href="/connexion">Se connecter</a></p>
      </>
    ),
  }));
  app.get('/cle', async (c) => {
    if (d.identite.mode !== 'passkey') return c.notFound();
    const session = await d.identite.session(c.req.raw.headers);
    return rendre(c, {
      titre: 'Clé d’accès', script: true,
      corps: (
        <div id="cle">
          <Scene />
          {session ? (
            <>
              <h1>Ajouter une clé d’accès</h1>
              <p>Pour entrer aussi depuis cet appareil.</p>
              <button class="large" type="button" data-geste="ajouter">Ajouter une clé</button>
              <p><a href="/reglages">Retour aux réglages</a></p>
              <p class="petit">Vous avez reçu un lien pour un autre compte ? Déconnectez-vous d’abord.</p>
            </>
          ) : (
            <>
              <h1>Entrer</h1>
              <p>Avec la clé de cet appareil : empreinte, visage ou code.</p>
              <button class="large" type="button" data-geste="entrer">Utiliser ma clé d’accès</button>
              <details id="invitation"><summary>J’ai une invitation</summary>
                <label for="code">Code d’invitation</label><input id="code" autocomplete="off" autocapitalize="none" />
                <button class="second" type="button" data-geste="creer">Créer ma clé</button>
              </details>
            </>
          )}
          <p id="etat" role="status"></p>
          <noscript><p class="message mal">Cette page a besoin de JavaScript.</p></noscript>
        </div>
      ),
    });
  });

  const visite = (c: Context, session: Session, champs: Record<string, unknown>) => {
    const textes = (nom: string): string[] => [champs[nom] ?? []].flat().filter((x): x is string => typeof x === 'string');
    const v: Visite = {
      d,
      compte: session.compte,
      espace: new Espace(d.outils, session.compte.id, { genre: 'personne' }),
      suivi: new Suivi(d.base, session.compte.id, { genre: 'personne' }, d.outils.horloge),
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
      if (!ouvert(page, session)) return c.notFound();
      const vue = await page.rendre(visite(c, session, {}));
      const flash = flashs.get(session.id);
      flashs.delete(session.id);
      return rendre(c, { ...vue, nom: session.compte.nom, flash });
    });
  }
  for (const action of ACTIONS) {
    app.post(action.chemin, async (c) => {
      const session = await d.identite.session(c.req.raw.headers);
      if (!session) return souci(c, 'Reconnectez-vous.', 403);
      const champs = await c.req.parseBody({ all: true });
      const recu = champs['csrf'];
      if (typeof recu !== 'string' || !memeJeton(recu, jetonCsrf(d.identite.cleCsrf, session.id))) return souci(c, 'Cette page a expiré. Rechargez-la.', 403);
      if (!ouvert(action, session)) return c.notFound();
      return c.redirect(await action.faire(visite(c, session, champs)), 303);
    });
  }
  return app;
}
